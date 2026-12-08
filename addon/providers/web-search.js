import { collectResults, sourceUnavailable, checkCancellation, requireSearchPage } from '../provider-support.js';
import { PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText, magnetUri, matches, parseSize, sanitizeTrackers, text } from '../common.js';
import { endpoints, httpsMirrorUrls, UPSTREAM_COOLDOWN_MS, isAntiBotChallenge } from './support.js';

// Torrentela no publica API ni feed de búsqueda: se lee su tabla de resultados por título.
export function parseTorrentelaSearch(html, base = 'https://torrentela.com') {
  const source = String(html || '');
  if (!source.trim() || isAntiBotChallenge(source)) throw new Error('HTML inválido');
  // La página de cero resultados mantiene la maqueta pero anuncia «0 Torrents» y no trae filas.
  if (/\b0\s+Torrents\b/i.test(source) || /No se encontraron resultados/i.test(source)) return [];
  const items = [];
  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => match[1]);
    if (cells.length < 4) continue;
    const detail = row.match(/href\s*=\s*(["'])([^"']*\/torrent\/\d+\/[^"']*)\1[^>]*>([\s\S]*?)<\/a\s*>/i);
    if (!detail) continue;
    const name = htmlText(detail[3]);
    const size = parseSize(htmlText(cells[2]));
    const seeders = Math.max(0, Number(htmlText(cells[3]).replace(/[^\d]/g, '')) || 0);
    const peers = cells[4] ? Math.max(0, Number(htmlText(cells[4]).replace(/[^\d]/g, '')) || 0) : 0;
    const uploader = cells[5] && !/^<\s*(?:img|svg|a)/i.test(cells[5].trim()) ? htmlText(cells[5]) : '';
    // La bandera de idioma es una imagen por cada fila; el texto alternativo no siempre viene en el HTML.
    const languageFlag = row.match(/(?:\/lang\/|images\/flags\/)([a-z]{2,3})\.(?:svg|png)/i)?.[1]?.toLowerCase() || '';
    const languageTags = languageFlag === 'es' ? ' [Español]'
      : languageFlag === 'e2' ? ' [Latino]'
      : languageFlag === 'en' ? ' [English]'
      : languageFlag === 'pt' ? ' [Portuguese]'
      : languageFlag === 'fr' ? ' [French]'
      : languageFlag === 'de' ? ' [German]'
      : languageFlag === 'it' ? ' [Italian]'
      : languageFlag === 'ru' ? ' [Russian]'
      : languageFlag === 'jp' ? ' [Japanese]'
      : languageFlag === 'zh' ? ' [Chinese]'
      : languageFlag === 'hi' ? ' [Hindi]'
      : languageFlag === 'ta' ? ' [Tamil]'
      : '';
    let detailHref;
    try {
      const url = new URL(detail[2], base);
      if (url.protocol !== 'https:' || url.hostname !== new URL(base).hostname) continue;
      detailHref = url.toString();
    } catch { continue; }
    items.push({
      source: 'Torrentela',
      name: `${name}${languageTags}`,
      // No hay magnet en la tabla: el detalle expone el .torrent. Sin hash no sirve como stream de Stremio.
      detailUrl: detailHref,
      seeders,
      ...(peers > 0 ? { peers } : {}),
      ...(uploader ? { uploader } : {}),
      size: Number.isSafeInteger(size) ? size : 0
    });
    if (items.length >= 75) break;
  }
  requireSearchPage(source, items.length > 0);
  return items;
}

async function queryTorrentela(fetcher, type, query, trackHealth = false) {
  const base = (process.env.TORRENTELA_BASE_URL?.trim() || endpoints.torrentela).replace(/\/+$/, '');
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return [];
  } catch { return []; }
  const slug = String(query || '').trim().toLowerCase().replace(/['’ʼ`´]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (!slug) return [];
  // `lang-all` no filtra por los idiomas del visitante: imprescindible para no perder los doblajes en español.
  const url = `${base}/all/torrents/${encodeURIComponent(slug)}/lang-all.html`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', trackHealth ? 5000 : 8000);
  return parseTorrentelaSearch(html, base);
}

// La ficha de Torrentela imprime el info-hash; el magnet y el .torrent viven en botones que no siempre están en el HTML.
export function parseTorrentelaDetail(html) {
  const source = String(html || '');
  if (!source || isAntiBotChallenge(source)) return null;
  const rawMagnet = source.match(/magnet:\?[^"'<>\s]+/i)?.[0] || '';
  const magnetHash = rawMagnet ? hashOf(decodeXml(rawMagnet)) : null;
  let trackersInMagnet = [];
  if (magnetHash) {
    try { trackersInMagnet = new URL(decodeXml(rawMagnet)).searchParams.getAll('tr'); } catch { /* conservar hash */ }
  }
  // El hash se muestra como texto plano (normalmente en mayúsculas) bajo el título del torrent.
  const textHash = source.match(/(?<![0-9a-f])([0-9a-f]{40})(?![0-9a-f])/i)?.[1] || '';
  const hash = magnetHash || hashOf(textHash);
  if (!hash) return null;
  return { hash, magnetTrackers: sanitizeTrackers(trackersInMagnet) };
}

export async function queryTorrentelaStreams(fetcher, type, meta, season, episode, query) {
  const candidates = await queryTorrentela(fetcher, type, query, fetcher === fetch);
  const picked = candidates
    .filter(item => matches(meta.name, item.name, type, season, episode, meta.year))
    .sort((a, b) => (Number(b.seeders) || 0) - (Number(a.seeders) || 0))
    .slice(0, 3);
  const items = await collectResults(picked.map(async item => {
    const html = await text(fetcher, item.detailUrl, 'text/html, */*;q=0.8', fetcher === fetch ? 6000 : 8000);
    const detail = parseTorrentelaDetail(html);
    if (!detail) return null;
    return {
      source: 'Torrentela',
      name: item.name,
      hash: detail.hash,
      magnet: magnetUri(detail.hash, item.name, [...PUBLIC_TRACKERS, ...detail.magnetTrackers]),
      size: item.size,
      seeders: item.seeders
    };
  }));
  return items.filter(Boolean);
}

const rutorCooldownUntil = new Map();
function normalizeRutorEpisodeTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/\[?\b[CС]езоны?\s*:?\s*(\d{1,2})\s*[,;/-]?\s*(?:[CС]ери[ияй]|Эпизод|Выпуски?)\s*:?\s*(\d{1,3})(?:\s*из\s*\d+)?\]?/giu, (_, s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`)
    .replace(/\[S(\d{1,2})x(\d{1,3})\]/gi, (_, s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`);
}

function rutorAudioTags(rawTitle) {
  const value = String(rawTitle || '');
  const hasCyrillic = /[\u0400-\u04FF]/.test(value);
  const pipeTail = value.includes('|') ? value.split('|').slice(1).join(' ') : '';
  const hasOriginalTrack = /\b(?:A|Original|Sub|Eng|English)\b/i.test(pipeTail) || /\b(?:Eng|English)\b/i.test(value);
  const hasRussianDub = hasCyrillic || /\b(?:D|P|P1|P2|L|L1|L2|Dub|Rus|Лицензия|Дубляж)\b/iu.test(pipeTail);
  const tags = [];
  if (hasRussianDub) tags.push('[Russian]');
  if (hasOriginalTrack) tags.push('[English]');
  return tags.join(' ');
}

export function parseRutorHtml(html) {
  const items = [];
  for (const [, row] of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    if (!/magnet:\?xt=urn:btih:/i.test(row)) continue;
    const rawMagnet = decodeXml(row.match(/href\s*=\s*(["'])(magnet:\?[^"']+)\1/i)?.[2] || '');
    const hash = hashOf(rawMagnet);
    if (!hash) continue;
    let title = '';
    for (const [, attrs, inner] of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = htmlHref(attrs);
      if (/^(?:https?:\/\/[^/]+)?\/torrent\/\d+/i.test(href)) {
        title = htmlText(inner);
        if (title) break;
      }
    }
    if (!title) continue;
    const normalizedTitle = normalizeRutorEpisodeTitle(title);
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => m[1]);
    let size = 0;
    for (const cell of cells) {
      const textCell = htmlText(cell);
      if (/^\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?)$/i.test(textCell)) {
        size = parseSize(textCell);
        if (size > 0) break;
      }
    }
    const greenMatch = row.match(/class=["'][^"']*\bgreen\b[^"']*["'][^>]*>([\s\S]*?)<\//i)
      || row.match(/arrowup\.gif["'][^>]*>\s*(?:&nbsp;|\s)*(\d+)/i);
    const seedersText = greenMatch ? htmlText(greenMatch[1]) : '';
    const seeders = Math.max(0, Number(seedersText.replace(/\D+/g, '')) || 0);
    let trList = [];
    try { trList = new URL(rawMagnet).searchParams.getAll('tr'); } catch { /* ignorar */ }
    const languages = rutorAudioTags(normalizedTitle);
    items.push({
      source: 'RuTor',
      name: normalizedTitle,
      hash,
      magnet: magnetUri(hash, normalizedTitle, sanitizeTrackers([...PUBLIC_TRACKERS, ...trList])),
      size,
      seeders,
      ...(languages ? { languages } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryRutor(fetcher, type, imdb, rssQuery, trackHealth = false) {
  const all = httpsMirrorUrls(process.env.RUTOR_BASE_URL?.trim(), endpoints.rutor);
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (rutorCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) throw sourceUnavailable();
  // En películas buscamos por IMDb ID exacto en título/descripción (010) ordenado por seeders (2);
  // en series buscamos por título + episodio en el nombre (100) para evitar descargar decenas de packs sin episodio individual.
  const searchPath = type === 'movie' && /^tt\d+$/i.test(String(imdb || ''))
    ? `/search/0/0/010/2/${encodeURIComponent(imdb)}`
    : `/search/0/0/100/2/${encodeURIComponent(rssQuery)}`;
  let lastError = sourceUnavailable();
  for (const base of bases.length ? bases : all) {
    try {
      const html = await text(fetcher, `${base}${searchPath}`, 'text/html, */*;q=0.8', trackHealth ? 5000 : 8000);
      if (!/<table\b/i.test(html) || isAntiBotChallenge(html)) throw new Error('HTML inválido');
      if (trackHealth) rutorCooldownUntil.delete(base);
      return parseRutorHtml(html);
    } catch (error) {
      checkCancellation();
      lastError = error;
      if (trackHealth) rutorCooldownUntil.set(base, Date.now() + UPSTREAM_COOLDOWN_MS);
    }
  }
  throw lastError;
}
