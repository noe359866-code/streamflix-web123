// Motor de puntuaciones multiplataforma estilo WuPlay para Magnetar.
// Combina, según disponibilidad y preferencias del usuario:
//   0. Modo local sin APIs (ratings.offline): JSON incrustado o RATINGS_LOCAL_FILE; no realiza peticiones externas
//   1. Fuentes primarias: MDBList opcional, índice estático, Cinemeta y TMDb con credenciales
//   2. Agregador público opcional (ratings.publicAggregator): Rating Aggregator de ElfHosted,
//      sin clave del usuario; el servicio alojado utiliza sus propias claves compartidas
//   3. Búsqueda pública opcional (Wikidata CC0 + páginas públicas de RT, Metacritic,
//      Letterboxd y FilmAffinity). La resolución automática la ejecuta en paralelo como respaldo

import { Buffer } from 'node:buffer';
import { isLiveFetcher, runtimeFetch } from './compat.js';
import { isPublicHttpUrl } from './destinations.js';
import { fetchUpstream } from './request.js';
import { budgetMs, withDeadline } from './errors.js';
import { getCinemetaMetadata } from './cinemeta-meta.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';
import { applyPosterProvider, effectiveTmdbEnv, isValidMdblistKey } from './catalog-options.js';

export const RATING_SOURCE_IDS = Object.freeze([
  'imdb', 'tomatoes', 'popcorn', 'metacritic', 'metacriticuser',
  'letterboxd', 'trakt', 'tmdb', 'filmaffinity', 'rogerebert', 'mal', 'mdblist'
]);

export const DEFAULT_RATING_SOURCES = RATING_SOURCE_IDS;

// Los datos incrustados viajan en el token de configuración; se mantienen pequeños
// para no generar URLs gigantes. El operador puede usar un archivo local mayor.
export const MAX_EMBEDDED_LOCAL_RATINGS = 24;
export const MAX_EMBEDDED_LOCAL_RATINGS_BYTES = 4000;
const MAX_LOCAL_FILE_RATINGS = 10_000;
const MAX_LOCAL_FILE_BYTES = 8 * 1024 * 1024;

export const RATING_SOURCE_META = Object.freeze({
  imdb: Object.freeze({ label: 'IMDb', short: 'IMDb', scale: 10 }),
  tomatoes: Object.freeze({ label: 'Rotten Tomatoes', short: 'RT', scale: 100, percent: true }),
  popcorn: Object.freeze({ label: 'Popcornmeter', short: 'Popcorn', scale: 100, percent: true }),
  metacritic: Object.freeze({ label: 'Metacritic', short: 'MC', scale: 100 }),
  metacriticuser: Object.freeze({ label: 'Metacritic User', short: 'MC User', scale: 10 }),
  letterboxd: Object.freeze({ label: 'Letterboxd', short: 'LB', scale: 5 }),
  trakt: Object.freeze({ label: 'Trakt', short: 'Trakt', scale: 100, percent: true }),
  tmdb: Object.freeze({ label: 'TMDb', short: 'TMDb', scale: 10 }),
  filmaffinity: Object.freeze({ label: 'FilmAffinity', short: 'FA', scale: 10 }),
  rogerebert: Object.freeze({ label: 'Roger Ebert', short: 'Ebert', scale: 4 }),
  mal: Object.freeze({ label: 'MyAnimeList', short: 'MAL', scale: 10 }),
  mdblist: Object.freeze({ label: 'MDBList', short: 'MDB', scale: 100, percent: true })
});

const MDBLIST_ORIGIN = 'https://api.mdblist.com';
export const PUBLIC_AGGREGATOR_ORIGIN = 'https://rating-aggregator.elfhosted.com';
const WIKIDATA_ENDPOINT = 'https://query.wikidata.org/sparql';
const RT_ORIGIN = 'https://www.rottentomatoes.com';
const MC_ORIGIN = 'https://www.metacritic.com';
const LB_ORIGIN = 'https://letterboxd.com';
const FA_ORIGIN = 'https://www.filmaffinity.com';
const PUBLIC_UA = 'Mozilla/5.0 (compatible; MagnetarRatings/1.0; +https://github.com/noe359866-code/streamflix-web123)';

const MDBLIST_CACHE_TTL_MS = 6 * 60 * 60_000;
const PUBLIC_AGGREGATOR_CACHE_TTL_MS = 6 * 60 * 60_000;
const PUBLIC_CACHE_TTL_MS = 24 * 60 * 60_000;
const STATIC_CACHE_TTL_MS = 60 * 60_000;
const EPISODE_CACHE_TTL_MS = 6 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 512;
const MAX_SEASON_MAP_EPISODES = 24;
const PUBLIC_AGGREGATOR_TIMEOUT_MS = 2200;
const AUTOMATIC_PUBLIC_STAGE_TIMEOUT_MS = 1500;
const PUBLIC_LOOKUP_SOURCES = Object.freeze(['tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'filmaffinity']);
const MAX_PUBLIC_AGGREGATOR_BYTES = 64 * 1024;
const MAX_PUBLIC_AGGREGATOR_DESCRIPTION = 8192;

const ratingsCache = new Map();
const inflightRequests = new Map();
let localFileCache = null;

const ALLOWED_LINK_HOSTS = new Set([
  'www.imdb.com', 'imdb.com',
  'www.rottentomatoes.com', 'rottentomatoes.com',
  'www.metacritic.com', 'metacritic.com',
  'letterboxd.com', 'www.letterboxd.com',
  'trakt.tv', 'www.trakt.tv',
  'www.themoviedb.org', 'themoviedb.org',
  'www.filmaffinity.com', 'filmaffinity.com',
  'www.rogerebert.com', 'rogerebert.com',
  'myanimelist.net', 'www.myanimelist.net',
  'mdblist.com', 'www.mdblist.com'
]);

const MDBLIST_SOURCE_ALIASES = {
  imdb: 'imdb',
  tomatoes: 'tomatoes',
  popcorn: 'popcorn',
  metacritic: 'metacritic',
  metacriticuser: 'metacriticuser',
  letterboxd: 'letterboxd',
  trakt: 'trakt',
  tmdb: 'tmdb',
  rogerebert: 'rogerebert',
  myanimelist: 'mal',
  mal: 'mal',
  mdblist: 'mdblist',
  filmaffinity: 'filmaffinity'
};

export function clearRatingsCache() {
  ratingsCache.clear();
  inflightRequests.clear();
  localFileCache = null;
}

function pruneCache(now = Date.now()) {
  for (const [key, entry] of ratingsCache) {
    if (!entry || entry.expiresAt <= now) ratingsCache.delete(key);
  }
  while (ratingsCache.size >= MAX_CACHE_ENTRIES) {
    ratingsCache.delete(ratingsCache.keys().next().value);
  }
}

async function cachedLookup(cacheKey, ttlMs, live, producer) {
  if (!live) return producer();
  const now = Date.now();
  const existing = ratingsCache.get(cacheKey);
  if (existing && existing.expiresAt > now) {
    ratingsCache.delete(cacheKey);
    ratingsCache.set(cacheKey, existing);
    return existing.value;
  }
  if (inflightRequests.has(cacheKey)) return inflightRequests.get(cacheKey);
  const promise = Promise.resolve()
    .then(producer)
    .then(value => {
      if (value != null && ttlMs > 0) {
        pruneCache();
        ratingsCache.set(cacheKey, { value, expiresAt: Date.now() + ttlMs });
      }
      return value;
    })
    .finally(() => {
      if (inflightRequests.get(cacheKey) === promise) inflightRequests.delete(cacheKey);
    });
  inflightRequests.set(cacheKey, promise);
  return promise;
}

export function normalizeRatingsConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const allowedKeys = new Set(['enabled', 'includeMeta', 'episodes', 'publicLookup', 'publicAggregator', 'offline', 'sources', 'local']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) return null;
  }
  for (const boolKey of ['enabled', 'includeMeta', 'episodes', 'publicLookup', 'publicAggregator', 'offline']) {
    if (raw[boolKey] !== undefined && typeof raw[boolKey] !== 'boolean') return null;
  }
  let sources = [...DEFAULT_RATING_SOURCES];
  if (raw.sources !== undefined) {
    if (!Array.isArray(raw.sources) || raw.sources.length === 0 || raw.sources.length > RATING_SOURCE_IDS.length) return null;
    const seen = new Set();
    sources = [];
    for (const id of raw.sources) {
      if (typeof id !== 'string' || !RATING_SOURCE_IDS.includes(id) || seen.has(id)) return null;
      seen.add(id);
      sources.push(id);
    }
  }
  const local = raw.local === undefined
    ? []
    : normalizeLocalRatings(raw.local, MAX_EMBEDDED_LOCAL_RATINGS, MAX_EMBEDDED_LOCAL_RATINGS_BYTES);
  if (local === null) return null;
  return {
    enabled: raw.enabled === true,
    includeMeta: raw.includeMeta === true,
    episodes: raw.episodes === true,
    publicLookup: raw.publicLookup === true,
    ...(raw.publicAggregator !== undefined ? { publicAggregator: raw.publicAggregator } : {}),
    ...(raw.offline !== undefined ? { offline: raw.offline } : {}),
    ...(local.length ? { local } : {}),
    sources
  };
}

export function isValidRatingsIndexUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (!isPublicHttpUrl(parsed.href)) return null;
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    return parsed.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function parseEpisodeRef(type, id) {
  const raw = String(id || '').trim();
  const parts = raw.split(':');
  if (raw.startsWith('tmdb:')) {
    const tmdbId = /^\d{1,12}$/.test(parts[1] || '') ? Number(parts[1]) : null;
    const season = type === 'series' && /^\d{1,4}$/.test(parts[2] || '') ? Number(parts[2]) : null;
    const episode = type === 'series' && /^\d{1,5}$/.test(parts[3] || '') ? Number(parts[3]) : null;
    return { imdbId: null, tmdbId, season, episode };
  }
  const imdbId = /^tt\d{5,12}$/i.test(parts[0] || '') ? parts[0].toLowerCase() : null;
  const season = type === 'series' && /^\d{1,4}$/.test(parts[1] || '') ? Number(parts[1]) : null;
  const episode = type === 'series' && /^\d{1,5}$/.test(parts[2] || '') ? Number(parts[2]) : null;
  return { imdbId, tmdbId: null, season, episode };
}

function safeHttpsUrl(candidate) {
  if (typeof candidate !== 'string' || !candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    if (!ALLOWED_LINK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function safeRelativePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.startsWith('//')) return null;
  if (/[\s\\\u0000-\u001f]/.test(rawPath)) return null;
  return rawPath;
}

function finitePositive(raw, max) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > max) return null;
  return num;
}

const LOCAL_ENTRY_KEYS = new Set([
  'id', 'type', 'name', 'description', 'certification', 'urls', 'seasons',
  ...RATING_SOURCE_IDS
]);
const LOCAL_EPISODE_KEYS = new Set(['e', 'episode', 'r', 'rating', 'value', 'v', 'votes', 'source']);

function localScoreNumber(raw, max) {
  if (!['number', 'string'].includes(typeof raw)) return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 && value <= max ? value : null;
}

function roundedLocalScore(source, value) {
  const meta = RATING_SOURCE_META[source];
  if (meta?.percent || source === 'metacritic') return Math.round(value);
  return Number(value.toFixed(source === 'letterboxd' ? 2 : 1));
}

function normalizeLocalSeasons(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const seasonEntries = Object.entries(raw);
  if (seasonEntries.length > 100) return null;
  const seasons = {};
  const seenEpisodes = new Set();
  let totalEpisodes = 0;
  for (const [seasonKey, rows] of seasonEntries) {
    if (!/^\d{1,4}$/.test(seasonKey) || !Array.isArray(rows) || rows.length > 1000) return null;
    const season = Number(seasonKey);
    const normalizedRows = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
      for (const key of Object.keys(row)) if (!LOCAL_EPISODE_KEYS.has(key)) return null;
      const episode = localScoreNumber(row.e ?? row.episode, 99_999);
      const value = localScoreNumber(row.r ?? row.rating ?? row.value, 10);
      if (episode == null || !Number.isInteger(episode) || value == null) return null;
      const episodeKey = `${season}:${episode}`;
      if (seenEpisodes.has(episodeKey)) return null;
      seenEpisodes.add(episodeKey);
      totalEpisodes++;
      if (totalEpisodes > 5000) return null;
      const source = row.source === undefined ? 'imdb' : row.source;
      if (!['imdb', 'tmdb'].includes(source)) return null;
      const rawVotes = row.v ?? row.votes;
      let votes = null;
      if (rawVotes != null) {
        if (!['number', 'string'].includes(typeof rawVotes) || (typeof rawVotes === 'string' && !rawVotes.trim())) return null;
        votes = Number(rawVotes);
        if (!Number.isInteger(votes) || votes < 0 || votes > 1_000_000_000_000) return null;
      }
      normalizedRows.push({
        e: episode,
        r: Number(value.toFixed(1)),
        ...(votes != null ? { v: votes } : {}),
        ...(source === 'tmdb' ? { source } : {})
      });
    }
    normalizedRows.sort((a, b) => a.e - b.e);
    seasons[String(season)] = normalizedRows;
  }
  return seasons;
}

/**
 * Valida y compacta las entradas locales. El mismo formato sirve para el array
 * `ratings.local` del token y para `RATINGS_LOCAL_FILE` (array o `{titles: []}`).
 */
export function normalizeLocalRatings(
  raw,
  maxEntries = MAX_EMBEDDED_LOCAL_RATINGS,
  maxBytes = MAX_EMBEDDED_LOCAL_RATINGS_BYTES
) {
  if (!Array.isArray(raw) || raw.length > maxEntries) return null;
  const output = [];
  const seenTitles = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    for (const key of Object.keys(entry)) if (!LOCAL_ENTRY_KEYS.has(key)) return null;
    if (typeof entry.id !== 'string') return null;
    const rawId = entry.id.trim();
    let id = null;
    if (/^tt\d{5,12}$/i.test(rawId)) id = rawId.toLowerCase();
    else {
      const tmdb = rawId.match(/^tmdb:([1-9]\d{0,11})$/i);
      if (tmdb) id = `tmdb:${Number(tmdb[1])}`;
    }
    if (!id) return null;
    if (entry.type !== undefined && !['movie', 'series'].includes(entry.type)) return null;
    // Los IDs TMDb de películas y series pueden coincidir; exigen tipo explícito.
    if (id.startsWith('tmdb:') && !entry.type) return null;
    const titleKey = id.startsWith('tmdb:') ? `${entry.type}:${id}` : id;
    if (seenTitles.has(titleKey)) return null;
    seenTitles.add(titleKey);

    const normalized = { id, ...(entry.type ? { type: entry.type } : {}) };
    if (entry.name !== undefined) {
      if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim().length > 200) return null;
      normalized.name = entry.name.trim();
    }
    if (entry.description !== undefined) {
      if (typeof entry.description !== 'string' || entry.description.trim().length > 2000) return null;
      if (entry.description.trim()) normalized.description = entry.description.trim();
    }
    if (entry.certification !== undefined) {
      if (typeof entry.certification !== 'string' || !entry.certification.trim() || entry.certification.trim().length > 16) return null;
      normalized.certification = entry.certification.trim();
    }

    let hasScores = false;
    for (const source of RATING_SOURCE_IDS) {
      if (entry[source] === undefined) continue;
      const value = localScoreNumber(entry[source], RATING_SOURCE_META[source].scale);
      if (value == null) return null;
      normalized[source] = roundedLocalScore(source, value);
      hasScores = true;
    }

    if (entry.urls !== undefined) {
      if (!entry.urls || typeof entry.urls !== 'object' || Array.isArray(entry.urls)) return null;
      const urls = {};
      for (const [source, candidate] of Object.entries(entry.urls)) {
        if (!RATING_SOURCE_IDS.includes(source)) return null;
        const url = safeHttpsUrl(candidate);
        if (!url) return null;
        urls[source] = url;
      }
      if (Object.keys(urls).length) normalized.urls = urls;
    }

    const seasons = normalizeLocalSeasons(entry.seasons);
    if (seasons === null) return null;
    if (seasons !== undefined) normalized.seasons = seasons;
    const hasEpisodes = seasons && Object.values(seasons).some(rows => rows.length > 0);
    if (!hasScores && !hasEpisodes && !normalized.name && !normalized.certification) return null;
    output.push(normalized);
  }
  return Buffer.byteLength(JSON.stringify(output), 'utf8') <= maxBytes ? output : null;
}

export function parseMdblistPayload(data, type, imdbId) {
  if (!data || typeof data !== 'object' || data.error || !Array.isArray(data.ratings)) return null;
  const ids = data.ids && typeof data.ids === 'object' ? data.ids : {};
  const scores = {};
  for (const item of data.ratings) {
    if (!item || typeof item !== 'object') continue;
    const mapped = MDBLIST_SOURCE_ALIASES[String(item.source || '').toLowerCase()];
    if (!mapped) continue;
    const meta = RATING_SOURCE_META[mapped];
    // MDBList reporta TMDB en escala 0-100; la normalizamos a /10 para coherencia con la API oficial de TMDb.
    let normalizedValue = mapped === 'tmdb'
      ? finitePositive(item.value, 100)
      : finitePositive(item.value, meta.scale);
    if (normalizedValue == null) continue;
    if (mapped === 'tmdb' && normalizedValue > 10) normalizedValue = Number((normalizedValue / 10).toFixed(1));
    else if (mapped === 'tmdb') normalizedValue = Number(normalizedValue.toFixed(1));

    const rel = safeRelativePath(item.url);
    let url = null;
    if (mapped === 'imdb' && imdbId) url = `https://www.imdb.com/title/${imdbId}/`;
    else if ((mapped === 'tomatoes' || mapped === 'popcorn') && rel) url = safeHttpsUrl(`${RT_ORIGIN}${rel}`);
    else if ((mapped === 'metacritic' || mapped === 'metacriticuser') && rel) {
      url = safeHttpsUrl(`${MC_ORIGIN}${rel.startsWith('/movie/') || rel.startsWith('/tv/') ? rel : `/${type === 'series' ? 'tv' : 'movie'}${rel}`}`);
    } else if (mapped === 'letterboxd' && rel) url = safeHttpsUrl(`${LB_ORIGIN}${rel}`);
    else if (mapped === 'trakt' && ids.trakt) url = safeHttpsUrl(`https://trakt.tv/${type === 'series' ? 'shows' : 'movies'}/${encodeURIComponent(String(ids.trakt))}`);
    else if (mapped === 'tmdb' && ids.tmdb) url = safeHttpsUrl(`https://www.themoviedb.org/${type === 'series' ? 'tv' : 'movie'}/${encodeURIComponent(String(ids.tmdb))}`);
    else if (mapped === 'rogerebert' && rel) url = safeHttpsUrl(`https://www.rogerebert.com/reviews/${rel.replace(/^\//, '')}`);
    else if (mapped === 'mal' && ids.mal) url = safeHttpsUrl(`https://myanimelist.net/anime/${encodeURIComponent(String(ids.mal))}`);
    else if (mapped === 'mdblist' && imdbId) url = safeHttpsUrl(`https://mdblist.com/${type === 'series' ? 'show' : 'movie'}/${imdbId}`);

    scores[mapped] = {
      source: mapped,
      value: normalizedValue,
      scale: meta.scale,
      votes: Number.isFinite(Number(item.votes)) && Number(item.votes) > 0 ? Math.round(Number(item.votes)) : null,
      url: url || (imdbId ? `https://www.imdb.com/title/${imdbId}/` : null)
    };
  }
  const certification = typeof data.certification === 'string' && data.certification.trim()
    ? data.certification.trim().slice(0, 16)
    : null;
  if (!Object.keys(scores).length && !certification) return null;
  return { scores, certification, ids: { tmdb: ids.tmdb || null, trakt: ids.trakt || null, mal: ids.mal || null } };
}

export function parseRottenTomatoesScoresHtml(html) {
  if (typeof html !== 'string' || !html) return null;
  const match = html.match(/<script[^>]*id=["']media-scorecard-json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    const json = JSON.parse(match[1]);
    const parsePct = node => {
      if (!node || typeof node !== 'object') return null;
      const raw = String(node.scorePercent ?? node.score ?? '').trim().replace(/%$/, '');
      if (!/^\d{1,3}$/.test(raw)) return null;
      const value = Number(raw);
      return value >= 0 && value <= 100 ? value : null;
    };
    const critics = parsePct(json.criticsScore);
    const audience = parsePct(json.audienceScore);
    if (critics === null && audience === null) return null;
    return {
      tomatoes: critics,
      popcorn: audience,
      criticsCertified: json.criticsScore?.certified === true,
      audienceCertified: json.audienceScore?.certified === true
    };
  } catch {
    return null;
  }
}

export function parseMetacriticScoreHtml(html) {
  if (typeof html !== 'string' || !html) return null;
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const block of blocks) {
    try {
      const data = JSON.parse(block[1]);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        const raw = item?.aggregateRating?.ratingValue;
        const score = Number(raw);
        if (Number.isFinite(score) && score >= 0 && score <= 100) {
          return Math.round(score);
        }
      }
    } catch { /* ignorar bloque malformado */ }
  }
  return null;
}

export function parseLetterboxdScoreHtml(html) {
  if (typeof html !== 'string' || !html) return null;
  const meta = html.match(/<meta[^>]+name=["']twitter:data2["'][^>]+content=["']([\d.]+)\s*out of\s*5["']/i)
    || html.match(/<meta[^>]+content=["']([\d.]+)\s*out of\s*5["'][^>]+name=["']twitter:data2["']/i);
  if (meta) {
    const score = finitePositive(meta[1], 5);
    if (score != null) return Number(score.toFixed(2));
  }
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const block of blocks) {
    try {
      const rawText = block[1].replace(/^\s*\/\*\s*<!\[CDATA\[\s*\*\//, '').replace(/\/\*\s*\]\]>\s*\*\/\s*$/, '');
      const data = JSON.parse(rawText);
      const score = finitePositive(data?.aggregateRating?.ratingValue, 5);
      if (score != null) return Number(score.toFixed(2));
    } catch { /* ignorar */ }
  }
  return null;
}

export function parseFilmAffinityScoreHtml(html) {
  if (typeof html !== 'string' || !html) return null;
  const match = html.match(/itemprop=["']ratingValue["'][^>]*content=["']([\d.,]+)["']/i)
    || html.match(/id=["']movie-rat-avg["'][^>]*>\s*([\d.,]+)\s*</i);
  if (!match) return null;
  const score = finitePositive(match[1].replace(',', '.'), 10);
  return score != null ? Number(score.toFixed(1)) : null;
}

export function parseWikidataIds(data) {
  const bindings = data?.results?.bindings;
  if (!Array.isArray(bindings) || !bindings.length) return {};
  const row = bindings[0] || {};
  const get = key => (typeof row[key]?.value === 'string' && row[key].value.trim() ? row[key].value.trim() : null);
  const rt = get('rt');
  const mc = get('mc');
  const lb = get('lb');
  const fa = get('fa');
  return {
    rt: rt && /^[a-z0-9_/-]+$/i.test(rt) ? rt.replace(/^\/+/, '') : null,
    mc: mc && /^[a-z0-9_/-]+$/i.test(mc) ? mc.replace(/^\/+/, '') : null,
    lb: lb && /^[a-z0-9_-]+$/i.test(lb) ? lb : null,
    fa: fa && /^\d{1,12}$/.test(fa) ? fa : null
  };
}

export function parseCinemetaMeta(data) {
  const meta = data?.meta;
  if (!meta || typeof meta !== 'object') return null;
  const imdbScore = finitePositive(meta.imdbRating, 10);
  return {
    name: typeof meta.name === 'string' ? meta.name.trim() : null,
    imdb: imdbScore != null ? Number(imdbScore.toFixed(1)) : null,
    certification: typeof meta.certification === 'string' && meta.certification.trim() ? meta.certification.trim().slice(0, 16) : null,
    meta
  };
}

export function parseTmdbEpisodeRatings(seasonData, currentEpisode = null) {
  if (!seasonData || typeof seasonData !== 'object' || !Array.isArray(seasonData.episodes)) return null;
  const episodes = [];
  let current = null;
  for (const ep of seasonData.episodes) {
    const number = Number(ep?.episode_number);
    if (!Number.isInteger(number) || number < 1) continue;
    const score = finitePositive(ep?.vote_average, 10);
    if (score == null) continue;
    const entry = {
      episode: number,
      value: Number(score.toFixed(1)),
      votes: Number.isFinite(Number(ep?.vote_count)) ? Math.round(Number(ep.vote_count)) : null,
      source: 'tmdb'
    };
    episodes.push(entry);
    if (currentEpisode != null && number === currentEpisode) current = entry;
  }
  if (!episodes.length) return null;
  return { current, episodes };
}

export function parseStaticIndexPayload(data, imdbId) {
  if (!data || typeof data !== 'object') return null;
  const scores = {};
  const set = (source, rawVal, url) => {
    const meta = RATING_SOURCE_META[source];
    if (!meta) return;
    const val = finitePositive(rawVal, meta.scale);
    if (val == null) return;
    scores[source] = {
      source,
      value: meta.percent || source === 'metacritic' ? Math.round(val) : Number(val.toFixed(source === 'letterboxd' ? 2 : 1)),
      scale: meta.scale,
      votes: null,
      url: safeHttpsUrl(url) || (imdbId ? `https://www.imdb.com/title/${imdbId}/` : null)
    };
  };
  if (data.imdb != null) set('imdb', data.imdb, imdbId ? `https://www.imdb.com/title/${imdbId}/` : null);
  if (data.tomatoes != null) set('tomatoes', data.tomatoes, data.rtUrl);
  if (data.popcorn != null) set('popcorn', data.popcorn, data.rtUrl);
  if (data.metacritic != null) set('metacritic', data.metacritic, data.mcUrl);
  if (data.metacriticuser != null) set('metacriticuser', data.metacriticuser, data.mcUrl);
  if (data.letterboxd != null) set('letterboxd', data.letterboxd, data.lbUrl);
  if (data.filmaffinity != null) set('filmaffinity', data.filmaffinity, data.faUrl);
  if (data.trakt != null) set('trakt', data.trakt, null);
  if (data.tmdb != null) set('tmdb', data.tmdb, null);
  return Object.keys(scores).length ? { scores } : null;
}

// Rating Aggregator expone una tarjeta Stremio, no un JSON de notas estructurado.
// Se reconocen sólo líneas con una etiqueta y una escala conocidas; el resto se ignora.
function publicAggregatorLinePattern(labels) {
  return new RegExp(
    `(?:^|\\s)(?:${labels.join('|')})(?:\\s*\\([^)]*\\))?(?:\\s*[:=-]\\s*|\\s+)` +
    '(\\d+(?:[.,]\\d+)?)(?:\\s*\\/\\s*(100|10|5|4)|\\s*(%))?\\s*$',
    'i'
  );
}

const PUBLIC_AGGREGATOR_PATTERNS = Object.freeze([
  ['metacriticuser', publicAggregatorLinePattern(['MC Users?', 'Metacritic User'])],
  ['popcorn', publicAggregatorLinePattern(['RT Users?', 'Popcornmeter', 'Popcorn'])],
  ['tomatoes', publicAggregatorLinePattern(['RT', 'Rotten Tomatoes'])],
  ['metacritic', publicAggregatorLinePattern(['MC', 'Metacritic'])],
  ['imdb', publicAggregatorLinePattern(['IMDb'])],
  ['tmdb', publicAggregatorLinePattern(['TMDb'])],
  ['letterboxd', publicAggregatorLinePattern(['LB', 'Letterboxd'])],
  ['trakt', publicAggregatorLinePattern(['Trakt'])],
  ['filmaffinity', publicAggregatorLinePattern(['FA', 'FilmAffinity'])],
  ['rogerebert', publicAggregatorLinePattern(['Ebert', 'Roger Ebert'])],
  ['mal', publicAggregatorLinePattern(['MAL', 'MyAnimeList'])],
  ['mdblist', publicAggregatorLinePattern(['MDB', 'MDBList'])]
]);

export function parsePublicAggregatorPayload(data, imdbId) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.streams) || data.streams.length > 16) return null;
  if (typeof imdbId !== 'string' || !/^tt\d{5,12}$/i.test(imdbId)) return null;
  const normalizedImdbId = imdbId.toLowerCase();
  const scores = {};
  for (const stream of data.streams.slice(0, 8)) {
    if (!stream || typeof stream !== 'object') continue;
    const description = typeof stream.description === 'string' && stream.description.trim()
      ? stream.description
      : typeof stream.title === 'string' ? stream.title : '';
    if (!description || description.length > MAX_PUBLIC_AGGREGATOR_DESCRIPTION) continue;
    const rows = description.split(/\n|\s\|\s/).slice(0, 64);
    for (const row of rows) {
      const line = row.trim();
      if (!line) continue;
      for (const [source, pattern] of PUBLIC_AGGREGATOR_PATTERNS) {
        const match = line.match(pattern);
        if (!match || scores[source]) continue;
        const meta = RATING_SOURCE_META[source];
        let value = Number(match[1].replace(',', '.'));
        const denominator = match[3] ? 100 : match[2] ? Number(match[2]) : null;
        if (denominator && denominator !== meta.scale) value = value / denominator * meta.scale;
        // Algunas tarjetas publican TMDb en 0–100 y otras en 0–10 sin sufijo.
        if (!denominator && source === 'tmdb' && value > 10 && value <= 100) value /= 10;
        if (!Number.isFinite(value) || value <= 0 || value > meta.scale) break;
        const rounded = meta.percent || source === 'metacritic'
          ? Math.round(value)
          : Number(value.toFixed(source === 'letterboxd' ? 2 : 1));
        if (rounded <= 0 || rounded > meta.scale) break;
        scores[source] = {
          source,
          value: rounded,
          scale: meta.scale,
          votes: null,
          // La tarjeta pública no incluye URLs por fuente; no se finge una URL profunda.
          url: `https://www.imdb.com/title/${normalizedImdbId}/`
        };
        break;
      }
    }
  }
  return Object.keys(scores).length ? { scores } : null;
}

async function fetchJsonSafe(url, fetcher, timeoutMs = 2500, headers = {}) {
  const response = await fetchUpstream(fetcher, url, {
    headers: { Accept: 'application/json', 'User-Agent': PUBLIC_UA, ...headers },
    signal: AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs)))
  });
  if (!response.ok) return null;
  try { return await response.json(); } catch { return null; }
}

async function fetchTextSafe(url, fetcher, timeoutMs = 2200, headers = {}) {
  const response = await fetchUpstream(fetcher, url, {
    headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': PUBLIC_UA, ...headers },
    signal: AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs)))
  });
  if (!response.ok) return null;
  try { return await response.text(); } catch { return null; }
}

async function fetchCinemeta(type, imdbId, fetcher) {
  // El suscriptor de ratings conserva su plazo corto; el gate compartido deja que
  // streams siga esperando la misma descarga si todavía la necesita.
  const metadata = await withDeadline(() => getCinemetaMetadata(type, imdbId, fetcher), 2200);
  return parseCinemetaMeta({ meta: metadata[0] });
}

async function fetchMdblistRatings(type, imdbId, apiKey, fetcher, live) {
  if (!isValidMdblistKey(apiKey)) return null;
  return cachedLookup(`mdblist:${type}:${imdbId}`, MDBLIST_CACHE_TTL_MS, live, async () => {
    const kind = type === 'series' ? 'show' : 'movie';
    const url = `${MDBLIST_ORIGIN}/imdb/${kind}/${encodeURIComponent(imdbId)}?apikey=${encodeURIComponent(apiKey.trim())}`;
    const data = await fetchJsonSafe(url, fetcher, 2800);
    return parseMdblistPayload(data, type, imdbId);
  });
}

async function fetchPublicAggregatorRatings(type, imdbId, fetcher, live) {
  if (!['movie', 'series'].includes(type) || !/^tt\d{5,12}$/i.test(imdbId || '')) return null;
  const normalizedImdbId = imdbId.toLowerCase();
  return cachedLookup(`public-aggregator:${type}:${normalizedImdbId}`, PUBLIC_AGGREGATOR_CACHE_TTL_MS, live, async () => {
    const url = `${PUBLIC_AGGREGATOR_ORIGIN}/stream/${type}/${encodeURIComponent(normalizedImdbId)}.json`;
    const response = await fetchUpstream(fetcher, url, {
      headers: { Accept: 'application/json', 'User-Agent': PUBLIC_UA },
      signal: AbortSignal.timeout(Math.max(1, budgetMs(PUBLIC_AGGREGATOR_TIMEOUT_MS))),
      maxBytes: MAX_PUBLIC_AGGREGATOR_BYTES
    });
    if (!response.ok || response.status === 202) return null;
    let data;
    try { data = await response.json(); } catch { return null; }
    return parsePublicAggregatorPayload(data, normalizedImdbId);
  });
}

async function fetchStaticIndex(indexBaseUrl, type, imdbId, season, episode, fetcher, live) {
  const base = isValidRatingsIndexUrl(indexBaseUrl);
  if (!base || !imdbId) return null;
  const titlePromise = cachedLookup(`static:${base}:${imdbId}`, STATIC_CACHE_TTL_MS, live, async () => {
    const data = await fetchJsonSafe(`${base}/by-imdb/${encodeURIComponent(imdbId)}.json`, fetcher, 2000);
    return parseStaticIndexPayload(data, imdbId);
  });
  const episodePromise = type === 'series' && season != null
    ? cachedLookup(`static-ep:${base}:${imdbId}:s${season}`, STATIC_CACHE_TTL_MS, live, async () => {
      const data = await fetchJsonSafe(`${base}/episodes/${encodeURIComponent(imdbId)}.json`, fetcher, 2000);
      const seasonList = data?.seasons?.[String(season)];
      if (!Array.isArray(seasonList) || !seasonList.length) return null;
      const episodes = seasonList
        .map(row => ({
          episode: Number(row?.e ?? row?.episode),
          value: finitePositive(row?.r ?? row?.rating, 10),
          votes: Number.isFinite(Number(row?.v ?? row?.votes)) ? Math.round(Number(row?.v ?? row?.votes)) : null,
          source: 'imdb'
        }))
        .filter(item => Number.isInteger(item.episode) && item.episode >= 1 && item.value != null)
        .map(item => ({ ...item, value: Number(item.value.toFixed(1)) }));
      if (!episodes.length) return null;
      const current = episode != null ? episodes.find(item => item.episode === episode) || null : null;
      return { current, episodes };
    })
    : Promise.resolve(null);
  const [title, epData] = await Promise.allSettled([titlePromise, episodePromise]);
  return {
    title: title.status === 'fulfilled' ? title.value : null,
    episodeData: epData.status === 'fulfilled' ? epData.value : null
  };
}

async function fetchPublicKeylessRatings(type, imdbId, selectedSources, fetcher, live, stageTimeoutMs = 2200) {
  if (!imdbId) return null;
  const lookupSources = [...new Set(selectedSources)].filter(source => PUBLIC_LOOKUP_SOURCES.includes(source));
  // IMDb/TMDb/Trakt/etc. no se resuelven con Wikidata + estas páginas: no hacer una consulta inútil.
  if (!lookupSources.length) return null;
  const cacheSources = lookupSources.sort().join(',');
  return cachedLookup(`public:${type}:${imdbId}:${cacheSources}`, PUBLIC_CACHE_TTL_MS, live, async () => {
    const wantRt = lookupSources.includes('tomatoes') || lookupSources.includes('popcorn');
    const wantMc = lookupSources.includes('metacritic');
    const wantLb = lookupSources.includes('letterboxd');
    const wantFa = lookupSources.includes('filmaffinity');
    if (!wantRt && !wantMc && !wantLb && !wantFa) return null;

    const sparql = `SELECT ?rt ?mc ?lb ?fa WHERE { ?item wdt:P345 "${imdbId}". OPTIONAL { ?item wdt:P1258 ?rt. } OPTIONAL { ?item wdt:P1712 ?mc. } OPTIONAL { ?item wdt:P6127 ?lb. } OPTIONAL { ?item wdt:P480 ?fa. } } LIMIT 1`;
    const wdUrl = `${WIKIDATA_ENDPOINT}?format=json&query=${encodeURIComponent(sparql)}`;
    const wdData = await fetchJsonSafe(wdUrl, fetcher, stageTimeoutMs, { Accept: 'application/sparql-results+json' });
    const ids = parseWikidataIds(wdData);
    const scores = {};
    const tasks = [];

    if (wantRt && ids.rt) {
      const rtUrl = `${RT_ORIGIN}/${ids.rt.replace(/^\/+/, '')}`;
      tasks.push(fetchTextSafe(rtUrl, fetcher, stageTimeoutMs).then(html => {
        const parsed = parseRottenTomatoesScoresHtml(html);
        if (!parsed) return;
        const safeUrl = safeHttpsUrl(rtUrl);
        if (parsed.tomatoes != null) scores.tomatoes = { source: 'tomatoes', value: parsed.tomatoes, scale: 100, votes: null, url: safeUrl };
        if (parsed.popcorn != null) scores.popcorn = { source: 'popcorn', value: parsed.popcorn, scale: 100, votes: null, url: safeUrl };
      }).catch(() => {}));
    }
    if (wantMc && ids.mc) {
      const mcPath = ids.mc.startsWith('movie/') || ids.mc.startsWith('tv/') ? ids.mc : `${type === 'series' ? 'tv' : 'movie'}/${ids.mc}`;
      const mcUrl = `${MC_ORIGIN}/${mcPath}`;
      tasks.push(fetchTextSafe(mcUrl, fetcher, stageTimeoutMs).then(html => {
        const score = parseMetacriticScoreHtml(html);
        if (score != null) scores.metacritic = { source: 'metacritic', value: score, scale: 100, votes: null, url: safeHttpsUrl(mcUrl) };
      }).catch(() => {}));
    }
    if (wantLb && ids.lb) {
      const lbUrl = `${LB_ORIGIN}/film/${ids.lb}/`;
      tasks.push(fetchTextSafe(lbUrl, fetcher, stageTimeoutMs).then(html => {
        const score = parseLetterboxdScoreHtml(html);
        if (score != null) scores.letterboxd = { source: 'letterboxd', value: score, scale: 5, votes: null, url: safeHttpsUrl(lbUrl) };
      }).catch(() => {}));
    }
    if (wantFa && ids.fa) {
      const faUrl = `${FA_ORIGIN}/es/film${ids.fa}.html`;
      tasks.push(fetchTextSafe(faUrl, fetcher, stageTimeoutMs).then(html => {
        const score = parseFilmAffinityScoreHtml(html);
        if (score != null) scores.filmaffinity = { source: 'filmaffinity', value: score, scale: 10, votes: null, url: safeHttpsUrl(faUrl) };
      }).catch(() => {}));
    }
    await Promise.allSettled(tasks);
    return Object.keys(scores).length ? { scores } : null;
  });
}

async function fetchTmdbRatings({ type, imdbId, tmdbId, season, episode, wantEpisodes, tmdbEnv, fetcher, live }) {
  if (!hasTmdbCredentials(tmdbEnv)) return null;
  const cacheKey = `tmdb:${type}:${imdbId || tmdbId}:s${season ?? '-'}`;
  const kind = type === 'series' ? 'tv' : 'movie';
  return cachedLookup(cacheKey, EPISODE_CACHE_TTL_MS, live, async () => {
    let resolvedId = tmdbId;
    let voteAverage = null;
    let voteCount = null;
    if (!resolvedId && imdbId) {
      const found = await requestTmdb(`/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`, fetcher, tmdbEnv);
      const bucket = type === 'series' ? found?.tv_results : found?.movie_results;
      const hit = Array.isArray(bucket) ? bucket[0] : null;
      if (hit && Number.isInteger(hit.id)) {
        resolvedId = hit.id;
        voteAverage = finitePositive(hit.vote_average, 10);
        voteCount = Number.isFinite(Number(hit.vote_count)) ? Math.round(Number(hit.vote_count)) : null;
      }
    } else if (resolvedId) {
      const detail = await requestTmdb(`/${kind}/${resolvedId}`, fetcher, tmdbEnv);
      voteAverage = finitePositive(detail?.vote_average, 10);
      voteCount = Number.isFinite(Number(detail?.vote_count)) ? Math.round(Number(detail.vote_count)) : null;
    }
    if (!resolvedId) return null;
    const scores = {};
    if (voteAverage != null) {
      scores.tmdb = {
        source: 'tmdb',
        value: Number(voteAverage.toFixed(1)),
        scale: 10,
        votes: voteCount,
        url: safeHttpsUrl(`https://www.themoviedb.org/${kind}/${resolvedId}`)
      };
    }
    let episodeData = null;
    if (wantEpisodes && type === 'series' && season != null) {
      try {
        const seasonPayload = await requestTmdb(`/tv/${resolvedId}/season/${season}`, fetcher, tmdbEnv);
        episodeData = parseTmdbEpisodeRatings(seasonPayload, episode);
      } catch { /* episodio opcional */ }
    }
    return Object.keys(scores).length || episodeData ? { scores, episodeData, tmdbId: resolvedId } : null;
  });
}

async function loadLocalFileRatings(env) {
  const configuredPath = env?.RATINGS_LOCAL_FILE;
  if (typeof configuredPath !== 'string' || !configuredPath.trim()) return [];
  // `node:fs` y `node:path` no existen en Cloudflare Workers: solo se cargan
  // cuando el operador configura un archivo local de ratings (modo Node).
  const [{ readFile, stat }, path] = await Promise.all([import('node:fs/promises'), import('node:path')]);
  const filePath = path.resolve(configuredPath.trim());
  try {
    const stats = await stat(filePath);
    if (!stats.isFile() || stats.size > MAX_LOCAL_FILE_BYTES) return [];
    if (localFileCache?.filePath === filePath
      && localFileCache.mtimeMs === stats.mtimeMs
      && localFileCache.size === stats.size) return localFileCache.entries;
    const cacheBase = { filePath, mtimeMs: stats.mtimeMs, size: stats.size };
    const text = await readFile(filePath, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_LOCAL_FILE_BYTES) {
      localFileCache = { ...cacheBase, entries: [] };
      return [];
    }
    let payload;
    try { payload = JSON.parse(text); } catch {
      localFileCache = { ...cacheBase, entries: [] };
      return [];
    }
    const rawEntries = Array.isArray(payload) ? payload : payload?.titles;
    const entries = normalizeLocalRatings(rawEntries, MAX_LOCAL_FILE_RATINGS, MAX_LOCAL_FILE_BYTES) || [];
    localFileCache = { ...cacheBase, entries };
    return entries;
  } catch {
    return [];
  }
}

function findLocalRatingEntry(entries, type, ref) {
  return entries.find(entry => {
    if (entry.type && entry.type !== type) return false;
    if (ref.imdbId) return entry.id === ref.imdbId;
    return ref.tmdbId != null && entry.id === `tmdb:${ref.tmdbId}`;
  }) || null;
}

function localScoreUrl(entry, source, imdbId, tmdbId, type) {
  const explicit = safeHttpsUrl(entry.urls?.[source]);
  if (explicit) return explicit;
  if (source === 'tmdb' && tmdbId != null) {
    return safeHttpsUrl(`https://www.themoviedb.org/${type === 'series' ? 'tv' : 'movie'}/${tmdbId}`);
  }
  // Al igual que el índice estático, los enlaces secundarios pueden caer en IMDb.
  return imdbId ? `https://www.imdb.com/title/${imdbId}/` : null;
}

async function getLocalTitleRatings({ type, ref, config, env }) {
  const ratingsCfg = config?.ratings;
  const embedded = normalizeLocalRatings(
    ratingsCfg?.local || [],
    MAX_EMBEDDED_LOCAL_RATINGS,
    MAX_EMBEDDED_LOCAL_RATINGS_BYTES
  );
  // Un JSON incrustado inválido no debe caer silenciosamente en otra fuente.
  if (embedded === null) return null;
  let entry = findLocalRatingEntry(embedded, type, ref);
  // Los datos del enlace tienen prioridad; el archivo del servidor es el respaldo.
  if (!entry) entry = findLocalRatingEntry(await loadLocalFileRatings(env), type, ref);
  if (!entry) return null;

  const imdbId = ref.imdbId || (entry.id.startsWith('tt') ? entry.id : null);
  const tmdbId = ref.tmdbId ?? (entry.id.startsWith('tmdb:') ? Number(entry.id.slice(5)) : null);
  const scores = {};
  for (const source of RATING_SOURCE_IDS) {
    if (entry[source] == null) continue;
    const meta = RATING_SOURCE_META[source];
    scores[source] = {
      source,
      value: roundedLocalScore(source, entry[source]),
      scale: meta.scale,
      votes: null,
      url: localScoreUrl(entry, source, imdbId, tmdbId, type)
    };
  }

  let episodeData = null;
  if (ratingsCfg?.episodes === true && type === 'series' && ref.season != null) {
    const rows = entry.seasons?.[String(ref.season)];
    if (Array.isArray(rows) && rows.length) {
      const episodes = rows.map(row => ({
        episode: row.e,
        value: row.r,
        votes: row.v ?? null,
        source: row.source === 'tmdb' ? 'tmdb' : 'imdb'
      }));
      episodeData = {
        current: ref.episode != null ? episodes.find(item => item.episode === ref.episode) || null : null,
        episodes
      };
    }
  }

  const localMeta = entry.name ? {
    id: entry.id,
    type: entry.type || type,
    name: entry.name,
    ...(entry.description ? { description: entry.description } : {})
  } : null;
  const certification = entry.certification || null;
  if (!Object.keys(scores).length && !episodeData && !localMeta && !certification) return null;
  return {
    imdbId,
    tmdbId,
    season: ref.season,
    episode: ref.episode,
    scores,
    certification,
    episodeData,
    cinemetaMeta: null,
    localMeta,
    local: true
  };
}

export async function getTitleRatings({ type, id, config, fetcher = runtimeFetch, env = process.env }) {
  const ref = parseEpisodeRef(type, id);
  if (!ref.imdbId && !ref.tmdbId) return null;
  const ratingsCfg = config?.ratings;
  // Modo sin APIs: retornar aquí impide crear cualquier consulta externa,
  // aunque el token heredado también contenga claves, publicLookup o publicAggregator activos.
  if (ratingsCfg?.offline === true) {
    return getLocalTitleRatings({ type, ref, config, env });
  }
  const selectedSources = Array.isArray(ratingsCfg?.sources) && ratingsCfg.sources.length
    ? ratingsCfg.sources
    : [...DEFAULT_RATING_SOURCES];
  // En modo póster sólo necesitamos la metadata base; la información JSON está apagada.
  const posterOnly = config?.displayMode === 'poster';
  const wantEpisodes = !posterOnly && ratingsCfg?.episodes === true;
  const wantAggregator = !posterOnly && ratingsCfg?.publicAggregator === true;
  const wantPublic = !posterOnly && (ratingsCfg?.publicLookup === true || wantAggregator);
  const live = isLiveFetcher(fetcher);
  const tmdbEnv = effectiveTmdbEnv(config, env);

  const mergedScores = {};
  let certification = null;
  let episodeData = null;
  let cinemetaMeta = null;
  let aggregatorRatings = null;
  let automaticPublicRatings = null;

  const tasks = [];

  if (ref.imdbId) {
    tasks.push(fetchCinemeta(type, ref.imdbId, fetcher).then(res => {
      if (!res) return;
      cinemetaMeta = res.meta;
      if (res.certification && !certification) certification = res.certification;
      if (res.imdb != null && !mergedScores.imdb) {
        mergedScores.imdb = {
          source: 'imdb',
          value: res.imdb,
          scale: 10,
          votes: null,
          url: `https://www.imdb.com/title/${ref.imdbId}/`
        };
      }
    }).catch(() => {}));
  }

  if (wantAggregator && ref.imdbId) {
    // Se consulta en paralelo con las fuentes primarias para caber en el plazo de streams.
    tasks.push(fetchPublicAggregatorRatings(type, ref.imdbId, fetcher, live).then(res => {
      aggregatorRatings = res;
    }).catch(() => {}));
    // Respaldo público para Metacritic/LB/FA y para cualquier nota que falte en el agregador.
    tasks.push(fetchPublicKeylessRatings(
      type, ref.imdbId, selectedSources, fetcher, live, AUTOMATIC_PUBLIC_STAGE_TIMEOUT_MS
    ).then(res => {
      automaticPublicRatings = res;
    }).catch(() => {}));
  }

  if (!posterOnly && ref.imdbId && env?.RATINGS_INDEX_URL) {
    tasks.push(fetchStaticIndex(env.RATINGS_INDEX_URL, type, ref.imdbId, ref.season, ref.episode, fetcher, live).then(res => {
      if (!res) return;
      if (res.title?.scores) {
        for (const [k, v] of Object.entries(res.title.scores)) {
          mergedScores[k] = v;
        }
      }
      if (res.episodeData) episodeData = res.episodeData;
    }).catch(() => {}));
  }

  if (!posterOnly && hasTmdbCredentials(tmdbEnv)) {
    tasks.push(fetchTmdbRatings({
      type, imdbId: ref.imdbId, tmdbId: ref.tmdbId,
      season: ref.season, episode: ref.episode,
      wantEpisodes, tmdbEnv, fetcher, live
    }).then(res => {
      if (!res) return;
      if (res.scores?.tmdb) mergedScores.tmdb = res.scores.tmdb;
      if (res.episodeData && !episodeData) episodeData = res.episodeData;
    }).catch(() => {}));
  }

  if (!posterOnly && ref.imdbId && config?.mdblistKey) {
    tasks.push(fetchMdblistRatings(type, ref.imdbId, config.mdblistKey, fetcher, live).then(res => {
      if (!res) return;
      if (res.certification) certification = res.certification;
      for (const [k, v] of Object.entries(res.scores || {})) {
        // MDBList ofrece mayor frescura y votos; sobrescribe salvo que prefiramos conservar TMDb API /10 ya normalizado.
        if (k === 'tmdb' && mergedScores.tmdb?.url?.includes('themoviedb.org')) continue;
        mergedScores[k] = v;
      }
    }).catch(() => {}));
  }

  await Promise.allSettled(tasks);

  // Las fuentes primarias tienen prioridad; el agregador sólo rellena huecos.
  if (aggregatorRatings?.scores) {
    for (const [source, entry] of Object.entries(aggregatorRatings.scores)) {
      if (selectedSources.includes(source) && !mergedScores[source]) mergedScores[source] = entry;
    }
  }

  if (wantPublic && ref.imdbId) {
    let publicRatings = automaticPublicRatings;
    if (!wantAggregator) {
      // Compatibilidad con publicLookup: sin el nuevo modo, consulta sólo si faltan fuentes.
      const missing = selectedSources.filter(src => !mergedScores[src] && PUBLIC_LOOKUP_SOURCES.includes(src));
      if (missing.length) {
        publicRatings = await fetchPublicKeylessRatings(type, ref.imdbId, missing, fetcher, live).catch(() => null);
      }
    }
    if (publicRatings?.scores) {
      for (const [source, entry] of Object.entries(publicRatings.scores)) {
        if (selectedSources.includes(source) && !mergedScores[source]) mergedScores[source] = entry;
      }
    }
  }

  if (!Object.keys(mergedScores).length && !episodeData && !cinemetaMeta) return null;
  return {
    imdbId: ref.imdbId,
    tmdbId: ref.tmdbId,
    season: ref.season,
    episode: ref.episode,
    scores: mergedScores,
    certification,
    episodeData,
    cinemetaMeta
  };
}

export function formatScoreToken(entry) {
  if (!entry || !Number.isFinite(entry.value)) return '';
  const meta = RATING_SOURCE_META[entry.source];
  if (!meta) return '';
  if (entry.source === 'tomatoes') return `RT ${Math.round(entry.value)}%`;
  if (entry.source === 'popcorn') return `Popcorn ${Math.round(entry.value)}%`;
  if (entry.source === 'metacritic') return `MC ${Math.round(entry.value)}`;
  if (entry.source === 'metacriticuser') return `MC User ${entry.value.toFixed(1)}`;
  if (entry.source === 'letterboxd') return `LB ${entry.value.toFixed(1)}/5`;
  if (entry.source === 'rogerebert') return `Ebert ${entry.value.toFixed(1)}/4`;
  if (entry.source === 'trakt') return `Trakt ${Math.round(entry.value)}%`;
  if (entry.source === 'mdblist') return `MDB ${Math.round(entry.value)}%`;
  if (entry.source === 'imdb') return `IMDb ${entry.value.toFixed(1)}`;
  if (entry.source === 'tmdb') return `TMDb ${entry.value.toFixed(1)}`;
  if (entry.source === 'filmaffinity') return `FA ${entry.value.toFixed(1)}`;
  if (entry.source === 'mal') return `MAL ${entry.value.toFixed(1)}`;
  return `${meta.short} ${entry.value}`;
}

export function formatRatingsLine(ratings, selectedSources = DEFAULT_RATING_SOURCES) {
  if (!ratings?.scores) return '';
  const parts = [];
  for (const src of selectedSources) {
    const token = formatScoreToken(ratings.scores[src]);
    if (token) parts.push(token);
  }
  return parts.join('  ·  ');
}

export function formatSeasonRatingsMap(episodeData, currentEpisode = null) {
  if (!episodeData?.episodes?.length) return '';
  const list = episodeData.episodes;
  let windowList = list;
  if (list.length > MAX_SEASON_MAP_EPISODES) {
    const anchor = currentEpisode != null
      ? Math.max(0, list.findIndex(e => e.episode === currentEpisode))
      : 0;
    const start = Math.max(0, Math.min(list.length - MAX_SEASON_MAP_EPISODES, anchor - 6));
    windowList = list.slice(start, start + MAX_SEASON_MAP_EPISODES);
  }
  return windowList
    .slice(0, 12)
    .map(ep => {
      const label = `E${ep.episode} ${ep.value.toFixed(1)}`;
      return currentEpisode != null && ep.episode === currentEpisode ? `[${label}]` : label;
    })
    .join(' · ');
}

export function buildRatingsStreamCard({ ratings, type, imdbId, season, episode, selectedSources = DEFAULT_RATING_SOURCES, showEpisodes = false }) {
  if (!ratings) return null;
  const line = formatRatingsLine(ratings, selectedSources);
  const lines = [];
  if (line) lines.push(line);
  if (ratings.certification) lines.push(`Clasificación: ${ratings.certification}`);
  if (showEpisodes && type === 'series' && ratings.episodeData) {
    const ep = ratings.episodeData.current;
    const srcLabel = (ep?.source || ratings.episodeData.episodes[0]?.source) === 'tmdb' ? 'TMDb' : 'IMDb';
    if (ep && season != null && episode != null) {
      lines.push(`Episodio S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}: ${ep.value.toFixed(1)}/10 (${srcLabel})`);
    }
    const seasonMap = formatSeasonRatingsMap(ratings.episodeData, episode);
    if (seasonMap) lines.push(`Mapa T${season ?? 1}: ${seasonMap}`);
  }
  if (!lines.length) return null;
  const externalUrl = imdbId
    ? `https://www.imdb.com/title/${imdbId}/`
    : ratings.tmdbId
      ? `https://www.themoviedb.org/${type === 'series' ? 'tv' : 'movie'}/${ratings.tmdbId}`
      : 'https://www.imdb.com/';
  return {
    name: 'Puntuaciones',
    title: lines.join('\n'),
    externalUrl,
    behaviorHints: { notWebReady: true }
  };
}

export function buildRatingsMetaLinks(ratings, selectedSources = DEFAULT_RATING_SOURCES, imdbId = null) {
  if (!ratings?.scores) return [];
  const links = [];
  for (const src of selectedSources) {
    const entry = ratings.scores[src];
    if (!entry) continue;
    const label = formatScoreToken(entry);
    const url = safeHttpsUrl(entry.url) || (imdbId ? `https://www.imdb.com/title/${imdbId}/` : null);
    if (!label || !url) continue;
    links.push({ name: label, category: 'Ratings', url });
  }
  return links;
}

// Los catálogos también son Meta Preview: conservan la nota en info/both, pero
// el modo sólo póster y el modo local deben seguir sin información textual externa.
// El proveedor de imagen se aplica después de normalizar la fuente, igual que en la ficha.
export function applyCatalogPresentation(metas, config) {
  const presented = applyPosterProvider(metas, config);
  const hideExternalInformation = config?.displayMode === 'poster' || config?.ratings?.offline === true;
  if (!hideExternalInformation || !Array.isArray(presented)) return presented;
  return presented.map(meta => {
    if (!meta || typeof meta !== 'object') return meta;
    const out = { ...meta };
    delete out.imdbRating;
    if (Array.isArray(out.links)) {
      const links = out.links.filter(link => link?.category !== 'Ratings');
      if (links.length) out.links = links;
      else delete out.links;
    }
    return out;
  });
}

export function enrichMetaWithRatings(baseMeta, ratings, config) {
  if (!baseMeta || typeof baseMeta !== 'object') return null;
  const selectedSources = config?.ratings?.sources || DEFAULT_RATING_SOURCES;
  const imdbId = ratings?.imdbId || (typeof baseMeta.id === 'string' && /^tt\d{5,12}$/i.test(baseMeta.id) ? baseMeta.id.toLowerCase() : null);
  const out = {
    ...baseMeta,
    ...(ratings?.tmdbId != null && baseMeta.tmdbId == null && baseMeta.moviedb_id == null
      ? { tmdbId: ratings.tmdbId }
      : {})
  };
  const showInformation = config?.displayMode !== 'poster';
  if (!showInformation) {
    delete out.imdbRating;
    if (Array.isArray(out.links)) {
      const links = out.links.filter(link => link?.category !== 'Ratings');
      if (links.length) out.links = links;
      else delete out.links;
    }
  }
  if (showInformation && ratings?.scores?.imdb?.value != null) {
    out.imdbRating = ratings.scores.imdb.value.toFixed(1);
  }
  const ratingLine = showInformation ? formatRatingsLine(ratings, selectedSources) : '';
  if (ratingLine) {
    const baseDesc = typeof out.description === 'string' ? out.description.trim() : '';
    out.description = baseDesc ? `${ratingLine}\n\n${baseDesc}` : ratingLine;
  }
  const chips = showInformation ? buildRatingsMetaLinks(ratings, selectedSources, imdbId) : [];
  if (chips.length) {
    const existing = Array.isArray(out.links) ? out.links : [];
    out.links = [...chips, ...existing];
  }
  // Catálogos y fichas comparten exactamente el mismo proveedor y sus fallbacks.
  return applyPosterProvider([out], config)[0];
}
