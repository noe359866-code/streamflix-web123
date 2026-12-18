import { isLiveFetcher } from '../compat.js';
import { feedItems } from '../feed.js';
import { episodeMatches } from '../episodes.js';
import { requireArray, collectResults, isAnimationMeta } from '../provider-support.js';
import { PUBLIC_TRACKERS, comparableTitle, consistentHash, decodeXml, hashOf, impliesAnotherMovie, magnetUri, matches, normalize, parseSize, safeBytes, safeSeeders, sanitizeTrackers, text, urlWith, xmlLink, xmlText } from '../common.js';
import { LOCAL_AUDIO_LABELS, audioLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { endpoints, json, magnetTrackerList } from './support.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import { parseTorznabItems } from './torznab.js';
import { NYAA_TRACKERS } from './nyaa.js';

// Solo Anime (1), Raws (7), Drama (8) y Non-English (10); nunca Hentai (4, 12-14), JAV (15) ni packs Batch (11).
const TOKYOTOSHO_ALLOWED_CATEGORIES = new Set(['anime', 'raws', 'drama', 'non-english']);
export function parseTokyoToshoRss(xml) {
  const items = [];
  for (const block of feedItems(xml)) {
    const category = xmlText(block, 'category').toLowerCase();
    if (!TOKYOTOSHO_ALLOWED_CATEGORIES.has(category)) continue;
    const name = xmlText(block, 'title');
    const magnet = decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(magnet);
    if (!name || !hash) continue;
    const description = xmlText(block, 'description');
    const size = parseSize(description.match(/\bSize:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i)?.[1] || '');
    // El RSS de TokyoTosho no publica seeders: se deja undefined para no mostrar un "👤 0" engañoso.
    items.push({ source: 'TokyoTosho', name, hash, magnet, size });
    if (items.length >= 50) break;
  }
  return items;
}
export async function queryTokyoTosho(fetcher, query) {
  const url = urlWith(endpoints.tokyotosho, { filter: '1,7,8,10', magnet: '1', terms: query });
  // Un HTTP 500 se registra como fallo; no es evidencia suficiente de una búsqueda vacía.
  const xml = await text(fetcher, url, 'application/xml, text/xml;q=0.9, */*;q=0.8');
  return parseTokyoToshoRss(xml);
}

export function parseNekoBtTitle(rawTitle) {
  const raw = String(rawTitle || '').trim();
  const tagBlock = raw.match(/\s*\{Tags:([^}]*)\}\s*$/i);
  if (!tagBlock) return { name: raw, languages: '' };
  const cleanName = raw.slice(0, tagBlock.index).trim();
  const audioField = tagBlock[1].match(/(?:^|;)A=([^;]*)/i)?.[1] || '';
  const codes = audioField.split(',').map(code => code.trim()).filter(Boolean);
  return {
    name: cleanName || raw,
    languages: audioLanguageTags(codes, LOCAL_AUDIO_LABELS)
  };
}

// El RSS de AniRena solo publica título, categoría, enlace a la ficha y fecha: ni hash ni seeders.
// El .torrent está en la ruta hermana (/torrents/<uuid>.torrent), así que se deriva sin pedir la ficha.
export function parseAniRenaRss(xml) {
  const items = [];
  for (const block of feedItems(xml, { allowFeed: true })) {
    const name = xmlText(block, 'title');
    const topicUrl = xmlLink(block).replace(/^http:/i, 'https:');
    const uuid = /\/torrent\/([0-9a-f][0-9a-f-]{15,})/i.exec(topicUrl)?.[1] || '';
    if (!name || !uuid) continue;
    items.push({
      source: 'AniRena',
      name,
      size: 0,
      detailUrl: `https://www.anirena.com/torrent/${uuid}`,
      torrentUrl: `https://www.anirena.com/torrents/${uuid}.torrent`
    });
    if (items.length >= 60) break;
  }
  return items;
}

export function parseAcgRipXml(xml) {
  const items = [];
  for (const block of feedItems(xml, { allowFeed: true })) {
    // <title> es el único campo fiable: la <description> trae HTML e imágenes.
    const name = xmlText(block, 'title');
    const pageUrl = xmlLink(block).replace(/^http:/i, 'https:');
    const id = /\/t\/(\d+)/i.exec(pageUrl)?.[1] || '';
    if (!name || !id) continue;
    const size = safeBytes(xmlText(block, 'size'));
    items.push({ source: 'ACG.RIP', name, size, torrentUrl: `https://acg.rip/t/${id}.torrent` });
    if (items.length >= 6) break;
  }
  return items;
}

// Numeración suelta de episodio («Obra - 11», «Obra Ep. 03») que no debe colarse como película.
const EPISODE_LIKE_RELEASE = /\bS\d{1,3}[\s._-]*E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\s[-–]\s*\d{1,3}(?:v\d+)?(?=$|[\s._\[\]()])|\b(?:ep|episode|episodio|cap)\s*\.?\s*\d{1,3}\b/i;

// El designador de episodio se valida en `episodeMatches`; se retira antes de buscar secuelas
// para que «Obra - 2» no parezca «Obra 2», mientras «Obra 2 - 05» u «Obra II - 11» sí se rechazan.
const ANIME_EPISODE_TOKEN = /\s[-–]\s*\d{1,3}(?:v\d+)?(?=$|[\s._[\]()])|\b(?:ep|episode|episodio|cap)\s*\.?\s*\d{1,3}\b|\[\s*\d{1,3}\s*\]/gi;

const CJK_PREFIX_BEFORE_LATIN = /^[\s\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{P}\d]+?(?=[A-Za-z])/u;

function singleAnimeSegmentMatches(segment, normalizedTitle) {
  const normSegment = comparableTitle(segment);
  if (!normSegment.startsWith(`${normalizedTitle} `) && normSegment !== normalizedTitle) return false;
  const withoutEpisode = String(segment).replace(ANIME_EPISODE_TOKEN, ' ');
  return !impliesAnotherMovie(withoutEpisode, normalizedTitle);
}

function animeTitleSegmentMatches(segment, normalizedTitle) {
  if (singleAnimeSegmentMatches(segment, normalizedTitle)) return true;
  // Releases de DMHY / indexadores coreanos y chinos anteponen el título local sin «/»:
  // «弹珠汽水瓶里的千岁同学 Chitose kun wa Ramune Bin no Naka - 22» o «무파사: 라이온 킹 Mufasa…».
  // El sufijo latino sigue teniendo que empezar exactamente por el título pedido y pasar secuela/episodio.
  const latinSuffix = String(segment).replace(CJK_PREFIX_BEFORE_LATIN, '');
  return latinSuffix !== segment && singleAnimeSegmentMatches(latinSuffix, normalizedTitle);
}

// AniRena y ACG.RIP numeran sin temporada ("Serie - 10", "2nd Season - 10"), cosa que `matches` rechaza a propósito.
// Aquí se acepta, pero se descartan números de resolución/bitrate, numeración absoluta de series largas,
// secuelas («Serie II - 10») y obras distintas que solo contienen el título buscado como subtítulo.
export function animeReleaseMatches(title, name, type, season, episode, year) {
  if (type !== 'series') return matches(title, name, type, season, episode, year) && !EPISODE_LIKE_RELEASE.test(String(name || ''));
  if (matches(title, name, type, season, episode, year)) return true;
  const normalizedTitle = comparableTitle(title);
  if (!normalizedTitle) return false;
  // Quita prefijos de fansub («[Erai-raws] …») y admite alias separados por « / »
  // («[LoliHouse] 中文名 / Romaji Title - 10»), exigiendo que un segmento empiece por el título.
  const stripped = String(name || '').replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+\s*/u, '');
  const segments = [stripped, ...stripped.split('/')].map(part => part.trim()).filter(Boolean);
  if (!segments.some(segment => animeTitleSegmentMatches(segment, normalizedTitle))) return false;
  return episodeMatches(name, season, episode);
}

/**
 * Filtro común para índices anime consultados por título: en series de animación
 * valida también «Título - 02» y marca el item como verificado para que
 * `selectStreams` no lo descarte al no llevar etiqueta `SxxEyy`.
 */
export function filterAnimeItems(items, { type, meta, season, episode }) {
  const animation = isAnimationMeta(meta);
  return (Array.isArray(items) ? items : []).flatMap(item => {
    if (!item || typeof item.name !== 'string') return [];
    if (type === 'series' && animation) {
      if (!animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year)) return [];
      return [{ ...item, verified: true }];
    }
    if (type !== 'series') {
      return matches(meta.name, item.name, type, season, episode, meta.year) && !EPISODE_LIKE_RELEASE.test(item.name) ? [item] : [];
    }
    return matches(meta.name, item.name, type, season, episode, meta.year) ? [item] : [];
  });
}

// AniRena publica el grupo al inicio del título.
export function anirenaCandidateTitle(name) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const parts = clean.split(' ');
  const multiWordGroup = !/^(?:\[[^\]]+\]\s*)+/.test(clean) && /^[A-Z][\w-]*$/.test(parts[0] || '');
  const cut = multiWordGroup ? 1 : 0;
  return parts.slice(cut).join(' ').replace(/^\s*-\s*/, '').trim();
}

async function readTorrentHashes(fetcher, candidates) {
  const live = isLiveFetcher(fetcher);
  return collectResults(candidates.slice(0, 2).map(async item => {
    const torrent = await readTorrent(fetcher, item.torrentUrl, live ? 6000 : 8000);
    return { ...item, hash: torrent.infoHash, torrent };
  }));
}

export async function queryAniRenaStreams(fetcher, type, meta, season, episode, query) {
  const xml = await text(fetcher, urlWith(`${endpoints.anirena}/rss`, { q: query }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  const candidates = parseAniRenaRss(xml)
    .filter(item => animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, 2);
  const hashes = await readTorrentHashes(fetcher, candidates);
  const items = [];
  for (const item of hashes) {
    const selection = selectVideoFile(item.torrent, { type, season, episode });
    if (!selection) continue;
    items.push({
      source: 'AniRena',
      name: item.name,
      hash: item.hash,
      // Ya validado con animeReleaseMatches: la numeración de anime no pasa el `matches` genérico.
      verified: true,
      magnet: magnetUri(item.hash, item.name, [...PUBLIC_TRACKERS, ...item.torrent.trackers]),
      size: selection?.size || item.size || item.torrent.size,
      ...(item.seeders !== undefined ? { seeders: item.seeders } : {}),
      ...(selection?.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
    });
  }
  return items;
}

export async function queryAcgRipStreams(fetcher, type, meta, season, episode, query) {
  const xml = await text(fetcher, urlWith(`${endpoints.acgrip}/.xml`, { term: query }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  const candidates = parseAcgRipXml(xml)
    .filter(item => animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, 2);
  const hashes = await readTorrentHashes(fetcher, candidates);
  const items = [];
  for (const item of hashes) {
    const selection = selectVideoFile(item.torrent, { type, season, episode });
    if (!selection) continue;
    items.push({
      source: 'ACG.RIP',
      name: item.name,
      hash: item.hash,
      verified: true,
      magnet: magnetUri(item.hash, item.name, [...PUBLIC_TRACKERS, ...item.torrent.trackers]),
      size: selection?.size || item.size || item.torrent.size,
      ...(selection?.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
    });
  }
  return items;
}

function trackerFragmentList(fragment) {
  return new URLSearchParams(String(fragment || '').replace(/^[?&]+/, '')).getAll('tr');
}

function animeGardenBangumiId(meta) {
  const candidates = [meta?.bangumi_id, meta?.bangumiId, meta?.bangumi_subject_id, meta?.bangumiSubjectId, meta?.bangumi?.id];
  for (const value of candidates) {
    const subjectId = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (Number.isSafeInteger(subjectId) && subjectId > 0) return subjectId;
  }
  return undefined;
}

export async function queryAnimeGardenStreams(fetcher, type, meta, season, episode) {
  const search = String(meta?.name || '').trim();
  if (!search) return [];
  const params = { type: '动画', pageSize: 100, tracker: 'true' };
  const subject = animeGardenBangumiId(meta);
  if (subject) params.subject = subject;
  else params.search = search;
  const url = urlWith(endpoints.animegarden, params);
  const data = await json(fetcher, url);
  const items = new Map();
  for (const resource of requireArray(data?.resources).slice(0, 100)) {
    const name = String(resource?.title || '').trim();
    const sourceMagnet = String(resource?.magnet || '').trim();
    const hash = hashOf(sourceMagnet);
    if (!name || !hash || !animeReleaseMatches(search, name, type, season, episode, meta.year)) continue;

    const sourceTrackers = sanitizeTrackers([
      ...magnetTrackerList(sourceMagnet),
      ...trackerFragmentList(resource.tracker)
    ]).slice(0, 24);
    const existing = items.get(hash);
    if (existing) {
      existing.magnet = magnetUri(hash, existing.name, [
        ...magnetTrackerList(existing.magnet), ...sourceTrackers, ...PUBLIC_TRACKERS
      ]);
      const size = Number(resource.size);
      if (!existing.size && Number.isFinite(size) && size > 0) existing.size = size;
      continue;
    }

    const size = safeBytes(resource.size);
    const providerName = ({ dmhy: 'DMHY', mikan: 'Mikan', moe: 'Bangumi Moe', ani: 'ANi' })[resource.provider];
    items.set(hash, {
      source: providerName ? `AnimeGarden · ${providerName}` : 'AnimeGarden',
      name,
      hash,
      verified: true,
      magnet: magnetUri(hash, name, [...sourceTrackers, ...PUBLIC_TRACKERS]),
      ...(size > 0 ? { size } : {}),
    });
  }
  return [...items.values()];
}

export async function queryNekoBt(fetcher, type, meta, season, episode, rssQuery) {
  const params = { t: 'search', batch: 'false' };
  const tvdbId = Number(meta?.tvdb_id);
  const tmdbId = Number(meta?.moviedb_id);
  if (type === 'series' && Number.isInteger(tvdbId) && tvdbId > 0) {
    params.tvdbid = String(tvdbId);
    params.q = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  } else if (type === 'movie' && Number.isInteger(tmdbId) && tmdbId > 0) {
    params.tmdbid = String(tmdbId);
  } else {
    params.q = rssQuery;
  }
  const xml = await text(fetcher, urlWith(endpoints.nekobt, params), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  return parseTorznabItems(xml, 'nekoBT').map(item => {
    const parsed = parseNekoBtTitle(item.name);
    return {
      ...item,
      name: parsed.name,
      languages: mergeLanguageTags(item.languages, parsed.languages)
    };
  });
}

export function parseAnimeToshoJson(list) {
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const entry of list.slice(0, 100)) {
    // Sin lista de archivos no hay fileIdx fiable: con 2+ archivos Stremio abriría el
    // índice 0 aunque el episodio pedido fuera otro (o el segundo archivo del par).
    const numFiles = Number(entry?.num_files);
    if (Number.isInteger(numFiles) && numFiles > 1) continue;
    const rawMagnet = typeof entry?.magnet_uri === 'string' ? entry.magnet_uri : '';
    const hash = consistentHash(entry?.info_hash, rawMagnet);
    if (!hash) continue;
    let magnetDn = '';
    let magnetTrackers = [];
    if (rawMagnet.startsWith('magnet:?')) {
      try {
        const u = new URL(rawMagnet);
        magnetDn = u.searchParams.get('dn') || '';
        magnetTrackers = u.searchParams.getAll('tr');
      } catch { /* ignorar magnet malformado */ }
    }
    const rawTitle = String(entry?.title || entry?.torrent_name || magnetDn || '').trim();
    if (!rawTitle) continue;
    const parsedTags = parseNekoBtTitle(magnetDn || rawTitle);
    const cleanTitle = parseNekoBtTitle(rawTitle).name || parsedTags.name;
    const trackersMerged = sanitizeTrackers([...NYAA_TRACKERS, ...magnetTrackers]);
    const size = safeBytes(entry?.total_size);
    const seeders = safeSeeders(entry?.seeders);
    items.push({
      source: entry?.is_seadex ? 'AnimeTosho ★' : 'AnimeTosho',
      name: cleanTitle,
      hash,
      magnet: magnetUri(hash, cleanTitle, trackersMerged),
      size,
      ...(seeders !== undefined ? { seeders } : {}),
      ...(parsedTags.languages ? { languages: parsedTags.languages } : {})
    });
  }
  return items;
}

export async function queryAnimeTosho(fetcher, rssQuery) {
  const data = await json(fetcher, urlWith(endpoints.animetosho, { q: rssQuery }));
  return parseAnimeToshoJson(requireArray(data));
}

export function parseSubsPleaseJson(data, metaName, season, episode) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const normTarget = normalize(metaName);
  if (!normTarget) return [];
  const items = [];
  for (const entry of Object.values(data)) {
    if (!entry || typeof entry !== 'object') continue;
    const show = String(entry.show || '').trim();
    const epRaw = String(entry.episode || '').trim();
    // Rechazar packs batch ("01-10", "01-28") o especiales no numéricos.
    if (!show || !/^\d{1,3}(?:v\d+)?$/i.test(epRaw)) continue;
    const epNum = Number(epRaw.match(/^\d+/)?.[0]);
    if (epNum !== episode) continue;
    const seasonMatch = show.match(/\b(?:S|Season\s*)(\d{1,2})\s*$/i) || show.match(/\b(\d{1,2})(?:nd|rd|th)\s+Season\b/i);
    const showSeason = seasonMatch ? Number(seasonMatch[1]) : 1;
    if (showSeason !== season) continue;
    const baseShow = show
      .replace(/\s*\b(?:S|Season\s*)\d{1,2}\s*$/i, '')
      .replace(/\s*\b\d{1,2}(?:nd|rd|th)\s+Season\b/i, '')
      .trim();
    const normShow = normalize(baseShow);
    const showContainsTarget = ` ${normShow} `.includes(` ${normTarget} `);
    const targetContainsShow = ` ${normTarget} `.includes(` ${normShow} `);
    if (!normShow || (!showContainsTarget && !targetContainsShow)) continue;
    // Una coincidencia por subcadena no basta si el título largo añade una secuela
    // («Example 2» no es «Example»). Conservar alias parciales sin aceptar esa ambigüedad.
    const longerTitle = showContainsTarget ? baseShow : metaName;
    const shorterTitle = showContainsTarget ? metaName : baseShow;
    if (impliesAnotherMovie(longerTitle, comparableTitle(shorterTitle))) continue;
    const epCode = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
    for (const dl of Array.isArray(entry.downloads) ? entry.downloads : []) {
      const rawMagnet = String(dl?.magnet || '').trim();
      const hash = hashOf(rawMagnet);
      if (!hash) continue;
      let size = 0;
      let trList = [];
      try {
        const u = new URL(rawMagnet);
        const xl = Number(u.searchParams.get('xl'));
        if (Number.isSafeInteger(xl) && xl > 0) size = xl;
        trList = u.searchParams.getAll('tr');
      } catch { /* conservar hash */ }
      const resDigits = String(dl?.res || '').replace(/p$/i, '').trim();
      const resLabel = /^(?:2160|1080|720|480)$/.test(resDigits) ? `${resDigits}p` : '';
      const name = `[SubsPlease] ${metaName} - ${epCode}${resLabel ? ` (${resLabel})` : ''} [Japanese]`;
      items.push({
        source: 'SubsPlease',
        verified: true,
        name,
        hash,
        magnet: magnetUri(hash, name, sanitizeTrackers([...NYAA_TRACKERS, ...trList])),
        size,
        languages: '[Japanese]'
      });
    }
  }
  return items;
}

export async function querySubsPlease(fetcher, type, meta, season, episode) {
  if (type !== 'series') return [];
  const cleanName = String(meta?.name || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!cleanName) return [];
  const epPadded = String(episode).padStart(2, '0');
  const q = season > 1 ? `${cleanName} S${season} ${epPadded}` : `${cleanName} ${epPadded}`;
  const data = await json(fetcher, urlWith(endpoints.subsplease, { f: 'search', tz: 'UTC', s: q }));
  if (Array.isArray(data) || Object.values(data).some(entry => !entry || typeof entry !== 'object' || !Array.isArray(entry.downloads))) throw new SyntaxError('Respuesta SubsPlease inválida');
  return parseSubsPleaseJson(data, meta.name, season, episode);
}
