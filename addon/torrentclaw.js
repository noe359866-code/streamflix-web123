// TorrentClaw (https://torrentclaw.com/api/docs): agregador con metadatos TMDB, puntuación de
// calidad y verificación TrueSpec. La API pública oculta infoHash, magnet y .torrent salvo que se
// envíe una clave (gratuita), así que esta fuente solo se activa con TORRENTCLAW_API_KEY.
import { PUBLIC_TRACKERS, hashOf, magnetUri } from './common.js';
import { parseTorrent, selectVideoFile } from './torrent-file.js';

export const TORRENTCLAW_BASE = 'https://torrentclaw.com';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const SEARCH_LIMIT = 50;
const MAX_PACK_FILES = 2;
const RESOLUTIONS = new Set(['480p', '720p', '1080p', '2160p']);

// Solo audio: los subtítulos nunca cuentan como doblaje (igual que en el resto de fuentes).
const AUDIO_LANGUAGE_LABELS = {
  es: 'Español', spa: 'Español',
  'es-419': 'Latino', 'es-la': 'Latino', 'es-mx': 'Latino', es419: 'Latino', esla: 'Latino', esmx: 'Latino',
  'es-es': 'Castellano', eses: 'Castellano',
  en: 'Inglés', eng: 'Inglés', 'en-us': 'Inglés', 'en-gb': 'Inglés',
  pt: 'Portugués', por: 'Portugués', 'pt-pt': 'Portugués', 'pt-br': 'Portugués BR', ptbr: 'Portugués BR',
  fr: 'Francés', fra: 'Francés', fre: 'Francés',
  de: 'Alemán', deu: 'Alemán', ger: 'Alemán',
  it: 'Italiano', ita: 'Italiano',
  ja: 'Japonés', jpn: 'Japonés', jp: 'Japonés',
  ko: 'Coreano', kor: 'Coreano', kr: 'Coreano',
  ru: 'Ruso', rus: 'Ruso',
  zh: 'Chino', zho: 'Chino', chi: 'Chino', cn: 'Chino', 'zh-cn': 'Chino', 'zh-tw': 'Chino',
  ar: 'Árabe', ara: 'Árabe',
  hi: 'Hindi', hin: 'Hindi',
  ta: 'Tamil', tam: 'Tamil',
  tr: 'Turco', tur: 'Turco',
  pl: 'Polaco', pol: 'Polaco',
  nl: 'Holandés', nld: 'Holandés', dut: 'Holandés',
  sv: 'Sueco', swe: 'Sueco',
  da: 'Danés', dan: 'Danés',
  no: 'Noruego', nor: 'Noruego', nob: 'Noruego', nb: 'Noruego',
  fi: 'Finlandés', fin: 'Finlandés',
  el: 'Griego', ell: 'Griego', gre: 'Griego',
  he: 'Hebreo', heb: 'Hebreo',
  uk: 'Ucraniano', ukr: 'Ucraniano',
  ro: 'Rumano', ron: 'Rumano', rum: 'Rumano',
  cs: 'Checo', ces: 'Checo', cze: 'Checo',
  hu: 'Húngaro', hun: 'Húngaro',
  th: 'Tailandés', tha: 'Tailandés'
};

function languageTag(codes) {
  const labels = [];
  for (const code of Array.isArray(codes) ? codes : []) {
    const label = AUDIO_LANGUAGE_LABELS[String(code || '').trim().toLowerCase().replace(/_/g, '-')];
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels.map(label => `[${label}]`).join(' ');
}

// Une el idioma declarado por el indexador con el analizado por TrueSpec en las pistas de audio.
function audioLanguages(torrent) {
  const codes = [
    ...(Array.isArray(torrent?.languages) ? torrent.languages : []),
    ...(Array.isArray(torrent?.trueSpec?.audioTracks) ? torrent.trueSpec.audioTracks.map(track => track?.lang) : [])
  ].filter(code => typeof code === 'string' && code.trim());
  return [...new Set(codes)];
}

function displayName(rawTitle, torrent, languages) {
  const tags = [];
  if (!/\b(?:2160p|1080p|720p|480p|4k)\b/i.test(rawTitle) && RESOLUTIONS.has(String(torrent?.quality || ''))) tags.push(torrent.quality);
  const tag = languageTag(languages);
  if (tag) tags.push(tag);
  return [rawTitle, ...tags].join(' ').replace(/\s+/g, ' ').trim();
}

function safeSize(value) {
  const size = Number(value);
  return Number.isSafeInteger(size) && size > 0 ? size : 0;
}

function seasonAndEpisode(torrent) {
  const season = Number.isInteger(torrent?.season) ? torrent.season : null;
  const episode = Number.isInteger(torrent?.episode) ? torrent.episode : null;
  return { season, episode };
}

/**
 * Convierte la respuesta de /api/v1/search en candidatos internos.
 * Solo se aceptan fichas cuyo IMDb ID coincide con el solicitado (búsqueda por `imdbid`), así que
 * el título de la ficha no necesita volver a compararse: los metadatos los garantiza la API.
 */
export function parseTorrentClawResults(data, { imdb, type, season, episode } = {}) {
  const target = String(imdb || '').trim().toLowerCase();
  if (!/^tt\d+$/.test(target)) return [];
  const results = Array.isArray(data?.results) ? data.results : [];
  const items = [];
  for (const content of results) {
    if (!content || String(content.imdbId || '').trim().toLowerCase() !== target) continue;
    if (type === 'movie' && content.contentType !== 'movie') continue;
    if (type === 'series' && content.contentType !== 'show') continue;
    for (const torrent of Array.isArray(content.torrents) ? content.torrents : []) {
      const rawTitle = String(torrent?.rawTitle || '').replace(/\s+/g, ' ').trim();
      const hash = hashOf(torrent?.infoHash) || hashOf(torrent?.magnetUrl);
      if (!rawTitle || !hash) continue;
      const { season: torrentSeason, episode: torrentEpisode } = seasonAndEpisode(torrent);
      let needsFile = false;
      if (type === 'series') {
        if (torrentSeason !== season) continue;
        if (torrentEpisode === null) {
          // Pack de temporada: hay que abrir el .torrent para fijar fileIdx del episodio pedido.
          const packEpisodes = Array.isArray(torrent?.packEpisodes) ? torrent.packEpisodes : null;
          if (packEpisodes && !packEpisodes.includes(episode)) continue;
          needsFile = true;
        } else if (torrentEpisode !== episode) continue;
      } else if (torrentSeason !== null || torrentEpisode !== null) continue;

      const languages = audioLanguages(torrent);
      const rawMagnet = typeof torrent?.magnetUrl === 'string' && torrent.magnetUrl.startsWith('magnet:?') ? torrent.magnetUrl : '';
      const existingTrackers = rawMagnet && hashOf(rawMagnet) === hash ? magnetTrackers(rawMagnet) : [];
      const size = safeSize(torrent?.sizeBytes);
      const seeders = Number(torrent?.seeders);
      items.push({
        source: 'TorrentClaw',
        name: displayName(rawTitle, torrent, languages),
        hash,
        // La ficha ya viene identificada por IMDb; TrueSpec solo añade metadatos del archivo real.
        verified: true,
        magnet: magnetUri(hash, rawTitle, [...existingTrackers, ...PUBLIC_TRACKERS]),
        ...(size ? { size } : {}),
        ...(Number.isFinite(seeders) && seeders >= 0 ? { seeders: Math.floor(seeders) } : {}),
        ...(languages.length ? { languages: languageTag(languages) } : {}),
        ...(needsFile ? { needsFile: true, torrentUrl: String(torrent?.torrentUrl || '') } : {})
      });
    }
  }
  return items;
}

function magnetTrackers(magnet) {
  try { return new URL(magnet).searchParams.getAll('tr'); } catch { return []; }
}

async function readPackTorrent(fetcher, torrentUrl, apiKey) {
  let url;
  try {
    const parsed = new URL(String(torrentUrl || ''), TORRENTCLAW_BASE);
    if (parsed.protocol !== 'https:' || parsed.hostname !== new URL(TORRENTCLAW_BASE).hostname) return null;
    url = parsed.toString();
  } catch { return null; }
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(6000),
    headers: {
      Accept: 'application/x-bittorrent, application/octet-stream;q=0.9, */*;q=0.5',
      Authorization: `Bearer ${apiKey}`,
      'User-Agent': USER_AGENT
    }
  });
  if (!response.ok) return null;
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > 4 * 1024 * 1024) return null;
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > 4 * 1024 * 1024) return null;
  return parseTorrent(buffer);
}

/**
 * Busca por IMDb exacto y, para series, por temporada. Devuelve solo streams con infoHash real.
 * Sin clave la API responde metadatos pero omite hashes y magnets, así que no se consulta.
 */
export async function queryTorrentClaw(fetcher, { type, imdb, season, episode, apiKey = process.env.TORRENTCLAW_API_KEY } = {}) {
  const key = String(apiKey || '').trim();
  const normalizedImdb = String(imdb || '').trim();
  if (!key || !/^tt\d+$/i.test(normalizedImdb) || !['movie', 'series'].includes(type)) return [];
  const params = new URLSearchParams({
    imdbid: normalizedImdb,
    type: type === 'movie' ? 'movie' : 'show',
    limit: String(SEARCH_LIMIT)
  });
  if (type === 'series') params.set('season', String(season));
  const response = await fetcher(`${TORRENTCLAW_BASE}/api/v1/search?${params}`, {
    signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${key}`,
      'User-Agent': USER_AGENT
    }
  });
  if (!response.ok) throw new Error(`TorrentClaw HTTP ${response.status}`);
  const data = await response.json();
  const parsed = parseTorrentClawResults(data, { imdb: normalizedImdb, type, season, episode });
  const direct = parsed.filter(item => !item.needsFile);
  const packs = parsed.filter(item => item.needsFile).slice(0, MAX_PACK_FILES);
  const resolved = [];
  for (const item of packs) {
    try {
      const torrent = await readPackTorrent(fetcher, item.torrentUrl, key);
      if (!torrent) continue;
      const selection = selectVideoFile(torrent, { type, season, episode });
      if (!selection) continue;
      resolved.push({
        ...item,
        ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
        size: selection.size || item.size || 0,
        ...(torrent.size > (selection.size || 0) ? { totalSize: torrent.size } : {})
      });
    } catch { /* un pack ilegible no impide devolver los demás resultados */ }
  }
  return [...direct, ...resolved].map(({ needsFile, torrentUrl, ...stream }) => stream);
}
