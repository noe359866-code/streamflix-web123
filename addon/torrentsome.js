import { checkCancellation, collectResults, isAnimationMeta, requireSearchPage, selectDetailRows } from './provider-support.js';
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, matches, parseSize, sanitizeTrackers, text, urlWith } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './providers/support.js';
import { animeReleaseMatches } from './providers/anime.js';

// Torrentsome (토렌트썸): tablón público coreano. La búsqueda
// `GET /search/index?keywords=<texto>&search_type=0&order=time&page=1` devuelve
// `div.topic-item` con categoría, título completo en `title`, tamaño y enlace `/v/:id`.
// El magnet está solo en la ficha (`/v/:id`, junto a `Info Hash` y `Total Size`),
// así que se abren como máximo 4 fichas ya compatibles con título/año/episodio.
// El entero grande del listado/cabecera son VISITAS (조회수), no seeders: queda `undefined`.
// El número del dominio rota (`torrentsome276.com`): `TORRENTSOME_BASE_URL` lo fija sin tocar código.
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 60;
const MAX_DETAILS = 4;
const MAX_TITLE = 300;

const MOVIE_CATEGORIES = new Set(['해외영화', '한국영화', '넷플릭스 영화', '다큐·교양', '애니메이션']);
const SERIES_CATEGORIES = new Set(['해외드라마', '한국드라마', '넷플릭스 시리즈', '다큐·교양', '애니메이션']);
const BLOCKED_CATEGORY = /개봉예정|예능|음악|스포츠|유튜브|만화|게임|모바일|유틸|전자북|강좌|19\+|성인|온라인/i;
const TRUNCATED = /(?:…|\.\.\.)\s*$/;

function attr(attributes, name) {
  const match = String(attributes).match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return htmlText(match?.[1] ?? match?.[2] ?? '');
}

// Algunas filas escriben «2.71G» sin la B final; `parseSize` exige unidad con B.
export function looseSize(value) {
  const clean = String(value || '').trim();
  const match = clean.match(/^(\d[\d.,]*)\s*([kmgt])i?b?$/i);
  if (match) return parseSize(`${match[1]} ${match[2].toUpperCase()}B`);
  return parseSize(clean);
}

export function torrentsomeLanguageTags(name, category = '', detail = null) {
  const value = String(name || '');
  const domestic = category === '한국영화' || category === '한국드라마';
  // Sin `\b` alrededor de hangul: en JS `\b` solo separa `[A-Za-z0-9_]` y fallaría en « 더빙 ».
  const dubbed = /더빙|\bkorean\s+(?:dub(?:bed)?|audio)\b/i.test(value);
  // KORSUB / [자막] / 자체자막 / adjunto .smi son subtítulos en coreano, no pista de doblaje.
  const koreanSubs = /\bkorsub\b|한글\s*자막|자체\s*자막|\[\s*(?:정식\s*)?자막\s*\]|\.smi\b/i.test(value) || detail?.koreanSubtitleFile === true;
  return mergeLanguageTags(
    dubbed || domestic ? '[Korean]' : '',
    koreanSubs && !dubbed && !domestic ? '[Sub Korean]' : '',
    bracketLanguageTags(value)
  );
}

/**
 * Parseo estructural de `div.topic-item`: los `<div>` internos van anidados, así
 * que se corta por el inicio de cada tarjeta y no por el primer `</div>`.
 */
export function parseTorrentsomeListHtml(html) {
  const source = String(html || '');
  const marker = /<div\b[^>]*class=["'][^"']*\btopic-item\b[^"']*["'][^>]*>/gi;
  const starts = [...source.matchAll(marker)];
  const items = [];
  const seen = new Set();
  for (let i = 0; i < starts.length && items.length < MAX_ITEMS; i++) {
    const from = starts[i].index;
    const to = i + 1 < starts.length ? starts[i + 1].index : source.length;
    const row = source.slice(from, to);
    // Solo se conserva el ID numérico y se reconstruye `${base}/v/${id}`: el href nunca se navega.
    const anchor = row.match(/<a\b([^>]*?)href=["'](?:https?:\/\/[^/"'\s]+)?\/v\/(\d+)(?:[/?#][^"']*)?["']([^>]*)>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const [, beforeAttrs, id, afterAttrs, inner] = anchor;
    if (!id || seen.has(id)) continue;
    const category = htmlText(inner.match(/<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '')
      .replace(/\s+/g, ' ').trim().replace(/^(?:\[|【)\s*|\s*(?:\]|】)$/g, '');
    const visible = htmlText(inner.replace(/<span\b[^>]*>[\s\S]*?<\/span>/i, ' '));
    const titled = attr(`${beforeAttrs} ${afterAttrs}`, 'title');
    const name = (titled || visible).replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_TITLE) continue;
    // Celdas hoja de la fila: número de fila | título | tamaño | fecha MM.dd.
    const leafCells = [...row.matchAll(/<div\b[^>]*>([^<>]*)<\/div>/gi)].map(m => htmlText(m[1]));
    const sizeCell = leafCells.find(cell => /^\d[\d.,]*\s*[kmgt]i?b?$/i.test(cell));
    const size = looseSize(sizeCell || '');
    seen.add(id);
    items.push({
      id,
      path: `/v/${id}`,
      name,
      category,
      truncated: TRUNCATED.test(name),
      ...(size > 0 ? { size } : {})
    });
  }
  return items;
}

export function parseTorrentsomeDetailHtml(html) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en ficha de Torrentsome');
  const rawMagnet = source.match(/<a\b[^>]*href=["'](magnet:\?[^"']+)["']/i)?.[1]
    || source.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '';
  const magnet = rawMagnet.replace(/&amp;/g, '&');
  const magnetHash = hashOf(magnet);
  if (!magnetHash) return null;
  const declaredRaw = source.match(/Info\s*Hash\s*:\s*([a-f\d]{40}|[a-z2-7]{32})\b/i)?.[1] || '';
  const declaredHash = declaredRaw ? hashOf(declaredRaw) : null;
  if (declaredRaw && (!declaredHash || declaredHash !== magnetHash)) return null;
  const heading = source.match(/<h1\b[^>]*class=["'][^"']*\btext-base\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title = heading ? htmlText(heading[1]) : '';
  const totalSize = looseSize(source.match(/Total\s*Size\s*:\s*(\d[\d.,]*\s*[kmgt]i?b?)/i)?.[1] || '');
  const koreanSubtitleFile = /[>\s][^<>\r\n]{1,240}\.smi\s*<\/(?:div|p|li|span)>/i.test(source);
  return {
    hash: magnetHash,
    trackers: magnetTrackerList(magnet),
    title: title && title.length <= MAX_TITLE ? title : '',
    size: totalSize,
    koreanSubtitleFile
  };
}

export function torrentsomeBases(env = process.env) {
  return httpsMirrorUrls(env.TORRENTSOME_BASE_URL, [endpoints.torrentsome]);
}

function rowEligible(row, { type, meta, season, episode }) {
  if (!meta?.name) return true;
  const animationEpisode = type === 'series' && isAnimationMeta(meta) && row.category === '애니메이션';
  if (animationEpisode && !row.truncated) {
    return animeReleaseMatches(meta.name, row.name, type, season, episode, meta.year) ? 'anime' : false;
  }
  // Un título recortado con «…» solo se abre si lo visible ya apunta a esta obra y año;
  // tras leer el `<h1>` completo en la ficha se vuelve a exigir `matches`.
  const comparable = row.truncated ? row.name.replace(TRUNCATED, '').trim() : row.name;
  return matches(meta.name, comparable, type, season, episode, meta.year) ? 'standard' : false;
}

export async function queryTorrentsome(fetcher, type, query, context = {}, env = process.env) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const [base] = torrentsomeBases(env);
  if (!search || !base) return [];
  // `search_type=0` incluye también 넷플릭스 (3) y 애니메이션 (5); el filtro fino es local.
  const listUrl = urlWith(`${base}/search/index`, { keywords: search, search_type: '0', order: 'time', page: '1' });
  const headers = { 'User-Agent': USER_AGENT };
  const listHtml = await text(fetcher, listUrl, 'text/html, */*;q=0.8', 8000, headers);
  const allRows = parseTorrentsomeListHtml(listHtml);
  const emptyMarker = /검색결과\s*0개|torrentsome/i;
  requireSearchPage(listHtml, allRows.length > 0 || /검색결과\s*0개/.test(listHtml), emptyMarker);
  checkCancellation();

  const typedRows = allRows.filter(row => {
    const allowed = type === 'series' ? SERIES_CATEGORIES : MOVIE_CATEGORIES;
    return !BLOCKED_CATEGORY.test(row.category) && (!row.category || allowed.has(row.category));
  });
  const { meta, season, episode } = context;
  let ordered;
  if (meta?.name) {
    ordered = typedRows.flatMap(row => {
      const mode = rowEligible(row, context);
      return mode ? [{ ...row, _animeVerified: mode === 'anime' }] : [];
    }).slice(0, MAX_DETAILS);
  } else {
    ordered = selectDetailRows(typedRows, { type, query, maxDetails: MAX_DETAILS }).map(row => ({ ...row, _animeVerified: false }));
  }
  if (!ordered.length) return [];

  const results = await collectResults(ordered.map(async row => {
    // `row.path` es `/v/<dígitos>` construido aquí: nunca sale del origen validado.
    const body = await text(fetcher, `${base}${row.path}`, 'text/html, */*;q=0.8', 8000, headers);
    const found = parseTorrentsomeDetailHtml(body);
    if (!found) return [];
    const name = row.truncated && found.title ? found.title : row.name;
    const verified = row._animeVerified && !row.truncated;
    if (meta?.name && !verified) {
      const ok = type === 'series' && isAnimationMeta(meta) && row.category === '애니메이션'
        ? animeReleaseMatches(meta.name, name, type, season, episode, meta.year)
        : matches(meta.name, name, type, season, episode, meta.year);
      if (!ok) return [];
    }
    const languages = torrentsomeLanguageTags(name, row.category, found);
    const size = found.size || row.size || 0;
    return [{
      source: 'Torrentsome',
      name,
      hash: found.hash,
      ...(verified ? { verified: true } : {}),
      magnet: magnetUri(found.hash, name, sanitizeTrackers([...found.trackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    }];
  }));
  return results.filter(item => item.name && item.hash);
}
