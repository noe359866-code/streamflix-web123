import { episodeMatches } from '../episodes.js';
import { requireArray, collectResults } from '../provider-support.js';
import { PUBLIC_TRACKERS, decodeXml, hashOf, magnetUri, matches, normalize, parseSize, sanitizeTrackers, text, urlWith, xmlText } from '../common.js';
import { endpoints, json, magnetTrackerList } from './support.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import { parseTorznabItems } from './torznab.js';
import { NYAA_TRACKERS } from './nyaa.js';

// Solo Anime (1), Raws (7), Drama (8) y Non-English (10); nunca Hentai (4, 12-14), JAV (15) ni packs Batch (11).
const TOKYOTOSHO_ALLOWED_CATEGORIES = new Set(['anime', 'raws', 'drama', 'non-english']);
export function parseTokyoToshoRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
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

const NEKOBT_AUDIO_CODES = {
  es419: 'Latino', 'es-419': 'Latino', esla: 'Latino', 'es-la': 'Latino', esmx: 'Latino', 'es-mx': 'Latino',
  eses: 'Castellano', 'es-es': 'Castellano',
  es: 'Español', spa: 'Español',
  en: 'English', eng: 'English', enm: 'English',
  fr: 'French', frfr: 'French', 'fr-fr': 'French',
  pt: 'Portuguese', ptpt: 'Portuguese', 'pt-pt': 'Portuguese',
  ptbr: 'PT-BR', 'pt-br': 'PT-BR',
  de: 'German', dede: 'German', 'de-de': 'German',
  it: 'Italian', itit: 'Italian', 'it-it': 'Italian',
  ja: 'Japanese', jp: 'Japanese', jpn: 'Japanese',
  ko: 'Korean', kr: 'Korean',
  ru: 'Russian',
  zh: 'Chinese', zhhans: 'Chinese', zhhant: 'Chinese', 'zh-hans': 'Chinese', 'zh-hant': 'Chinese', yue: 'Chinese',
  tr: 'Turkish', tur: 'Turkish',
  ar: 'Arabic', ara: 'Arabic',
  pl: 'Polish', pol: 'Polish',
  hu: 'Hungarian', hun: 'Hungarian',
  th: 'Thai', tha: 'Thai',
  nl: 'Dutch', nld: 'Dutch',
  sv: 'Swedish', swe: 'Swedish',
  da: 'Danish', dan: 'Danish',
  no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian',
  fi: 'Finnish', fin: 'Finnish',
  el: 'Greek', ell: 'Greek', gre: 'Greek',
  he: 'Hebrew', heb: 'Hebrew',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  ro: 'Romanian', ron: 'Romanian',
  cs: 'Czech', ces: 'Czech',
  hi: 'Hindi', hin: 'Hindi', 'hi-in': 'Hindi',
  ta: 'Tamil', tam: 'Tamil', 'ta-in': 'Tamil'
};

export function parseNekoBtTitle(rawTitle) {
  const raw = String(rawTitle || '').trim();
  const tagBlock = raw.match(/\s*\{Tags:([^}]*)\}\s*$/i);
  if (!tagBlock) return { name: raw, languages: '' };
  const cleanName = raw.slice(0, tagBlock.index).trim();
  const audioField = tagBlock[1].match(/(?:^|;)A=([^;]*)/i)?.[1] || '';
  const mapped = [];
  for (const code of audioField.split(',').map(c => c.trim().toLowerCase()).filter(Boolean)) {
    const label = NEKOBT_AUDIO_CODES[code];
    if (label && !mapped.includes(label)) mapped.push(label);
  }
  return {
    name: cleanName || raw,
    languages: mapped.map(label => `[${label}]`).join(' ')
  };
}

// AniRena y ACG.RIP publican el hash solo dentro del .torrent: se leen como máximo dos y se deduce el idioma del audio.
// Ojo: las listas de ambos sitios rotulan los subtítulos (MultiSub, 简繁日外挂), no el audio.
const HARDSUB_TAG = /(?:软|硬|外挂|内封|内嵌|簡繁|简繁|繁日|简日|简繁日|繁化|中字|字幕|CHS|CHT|GB|BIG5)/i;
// Los subtítulos no son idioma de audio: se reconocen para no confundirlos, pero no se anuncian como doblaje.
const LATIN_SUB_TAG = /Multi-?Subs?|Multi-?Sub/i;
const DUAL_AUDIO_TAG = /Dual-?Audio|Multi-?Audio|DUAL\b/i;
const ENGLISH_SUB_TAG = /\bEN\b|Eng(?:lish)?Sub|\[EN\]/i;
const CHINESE_SUBTITLE_TEXT = /[\u4e00-\u9fff]/;

// El RSS de AniRena solo publica título, categoría, enlace a la ficha y fecha: ni hash ni seeders.
// El .torrent está en la ruta hermana (/torrents/<uuid>.torrent), así que se deriva sin pedir la ficha.
export function parseAniRenaRss(xml) {
  if (!/<(?:rss|feed)\b/i.test(String(xml))) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const topicUrl = xmlText(block, 'link').replace(/^http:/i, 'https:');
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
  if (!/<(?:rss|feed)\b/i.test(String(xml))) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    // <title> es el único campo fiable: la <description> trae HTML e imágenes.
    const name = xmlText(block, 'title');
    const pageUrl = xmlText(block, 'link').replace(/^http:/i, 'https:');
    const id = /\/t\/(\d+)/i.exec(pageUrl)?.[1] || '';
    if (!name || !id) continue;
    const size = Math.max(0, Number(xmlText(block, 'size')) || 0);
    items.push({ source: 'ACG.RIP', name, size, torrentUrl: `https://acg.rip/t/${id}.torrent` });
    if (items.length >= 6) break;
  }
  return items;
}

// AniRena y ACG.RIP numeran sin temporada ("Serie - 10", "2nd Season - 10"), cosa que `matches` rechaza a propósito.
// Aquí se acepta, pero se descartan números de resolución/bitrate y la numeración absoluta de series largas.
export function animeReleaseMatches(title, name, type, season, episode, year) {
  if (type !== 'series') return matches(title, name, type, season, episode, year);
  const normalizedTitle = normalize(title);
  if (!normalizedTitle || !(` ${normalize(name)} `.includes(` ${normalizedTitle} `))) return false;
  return episodeMatches(name, season, episode);
}

function tagNames(torrent, meta, type, season, episode) {
  const all = String(torrent?.name || '')
    .split('/').join(' ')
    .replace(/\.[a-z0-9]{2,4}\b/gi, ' ');
  const episodePattern = new RegExp(`\\bS0*${season}E0*${episode}(?!\\d)`, 'i');
  const parts = all.split(/\s+/);
  const tags = [];
  for (let i = 0; i < parts.length; i++) {
    if ((parts[i].startsWith('S') && episodePattern.test(parts[i])) || (type === 'movie' && parts[i].includes(String(meta?.year || '')))) {
      tags.push(...parts.slice(i + 1));
      break;
    }
  }
  // Los fansubs chinos ponen la temporada al final: "Título 2nd Season - 10 [..]".
  return tags.length || type === 'movie' ? tags : parts;
}

// AniRena lista el grupo entre corchetes: "[Erai-raws] Título - 10 [1080p ..]".
export function anirenaCandidateTitle(name) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const parts = clean.split(' ');
  const multiWordGroup = !/^(?:\[[^\]]+\]\s*)+/.test(clean) && /^[A-Z][\w-]*$/.test(parts[0] || '');
  const cut = multiWordGroup ? 1 : 0;
  return parts.slice(cut).join(' ').replace(/^\s*-\s*/, '').trim();
}

async function readTorrentHashes(fetcher, candidates) {
  return collectResults(candidates.slice(0, 2).map(async item => {
    const torrent = await readTorrent(fetcher, item.torrentUrl, fetcher === fetch ? 6000 : 8000);
    return { ...item, hash: torrent.infoHash, torrent };
  }));
}

// Devuelve solo AUDIO: los subtítulos se reconocen pero nunca cuentan como doblaje.
// AniRena/ACG.RIP publican audio japonés salvo que digan "Dual-Audio" (japonés + inglés).
function animeLanguages(item, { hasChineseSubs = false } = {}) {
  const name = String(item.name || '');
  const tags = tagNames(item.torrent, item.meta, item.type, item.season, item.episode);
  const joined = `${name} ${tags.join(' ')}`;
  const languages = [];
  if (DUAL_AUDIO_TAG.test(joined)) languages.push('Japonés', 'Inglés');
  else if (!CHINESE_SUBTITLE_TEXT.test(name)) languages.push('Japonés');
  // Con subtítulos en chino el audio puede ser japonés o mandarín; se anuncia el idioma del subtítulo.
  if (HARDSUB_TAG.test(joined) || hasChineseSubs || CHINESE_SUBTITLE_TEXT.test(name)) languages.push('Chino');
  // "[MultiSub]" (Erai-raws) suele incluir subtítulo en español de España y Latinoamérica.
  if (LATIN_SUB_TAG.test(joined)) languages.push('Español');
  if (ENGLISH_SUB_TAG.test(joined)) languages.push('Inglés');
  return languages.length ? `[${[...new Set(languages)].join('] [')}]` : '';
}

export async function queryAniRenaStreams(fetcher, type, meta, season, episode, query) {
  const xml = await text(fetcher, urlWith(`${endpoints.anirena}/rss`, { q: query }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  const candidates = parseAniRenaRss(xml)
    .filter(item => animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, 2);
  const hashes = await readTorrentHashes(fetcher, candidates);
  const items = [];
  for (const item of hashes) {
    const enriched = { ...item, meta, type, season, episode };
    const languages = animeLanguages(enriched);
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
      ...(languages ? { languages } : {})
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
    const enriched = { ...item, meta, type, season, episode };
    const languages = animeLanguages(enriched, { hasChineseSubs: true });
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
      ...(languages ? { languages } : {})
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

    const size = Number(resource.size);
    const providerName = ({ dmhy: 'DMHY', mikan: 'Mikan', moe: 'Bangumi Moe', ani: 'ANi' })[resource.provider];
    const languages = animeLanguages({ name, meta, type, season, episode });
    items.set(hash, {
      source: providerName ? `AnimeGarden · ${providerName}` : 'AnimeGarden',
      name,
      hash,
      verified: true,
      magnet: magnetUri(hash, name, [...sourceTrackers, ...PUBLIC_TRACKERS]),
      ...(Number.isFinite(size) && size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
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
      languages: [item.languages, parsed.languages].filter(Boolean).join(' ')
    };
  });
}

export function parseAnimeToshoJson(list) {
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const entry of list.slice(0, 100)) {
    // En episodios individuales rechazamos packs multi-archivo cuando AnimeTosho expone num_files > 1 sin fileIdx.
    const numFiles = Number(entry?.num_files);
    if (Number.isInteger(numFiles) && numFiles > 2) continue;
    const rawMagnet = typeof entry?.magnet_uri === 'string' ? entry.magnet_uri : '';
    const hash = hashOf(entry?.info_hash) || hashOf(rawMagnet);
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
    const size = Number(entry?.total_size) || 0;
    const seeders = Number.isFinite(Number(entry?.seeders)) ? Math.max(0, Number(entry.seeders)) : undefined;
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
    if (!normShow || (!(` ${normShow} `.includes(` ${normTarget} `)) && !(` ${normTarget} `.includes(` ${normShow} `)))) continue;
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
