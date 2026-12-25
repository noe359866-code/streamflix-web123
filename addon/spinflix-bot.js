import { isLiveFetcher, runtimeFetch } from './compat.js';
import { AddonError, budgetMs, getRequestSignal } from './errors.js';
import { fetchUpstream } from './request.js';

const DEFAULT_BOT_BASE = 'https://lamoviebot.tvymas.workers.dev';
const DEFAULT_LAMOVIE_BASE = 'https://lamovie.org';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const YEAR_SUFFIX = /\s+\(((?:19|20)\d{2})\)\s*$/;
const MAX_CANDIDATES = 3;
const MAX_EMBEDS = 6;
const MAX_STREAMURL_PROBES = 3;

const CATALOG_CACHE = new Map();
const DETAIL_CACHE = new Map();
const RESOLVE_CACHE = new Map();

function readCache(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  map.delete(key);
  map.set(key, entry);
  return entry.value;
}

function writeCache(map, key, value, ttlMs, maxEntries = 200) {
  if (!ttlMs || ttlMs <= 0) return;
  while (map.size >= maxEntries) map.delete(map.keys().next().value);
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function clearSpinflixBotCache() {
  CATALOG_CACHE.clear();
  DETAIL_CACHE.clear();
  RESOLVE_CACHE.clear();
}

export function botBaseUrl(env = process.env) {
  const raw = String(env?.SPINFLIX_BOT_URL || DEFAULT_BOT_BASE).trim().replace(/\/+$/, '');
  return /^https:\/\//i.test(raw) ? raw : DEFAULT_BOT_BASE;
}

function lamovieBaseUrl(env = process.env) {
  const raw = String(env?.LAMOVIE_BASE_URL || DEFAULT_LAMOVIE_BASE).trim().replace(/\/+$/, '');
  return /^https:\/\//i.test(raw) ? raw : DEFAULT_LAMOVIE_BASE;
}

export function spinoffWebUrl(kind, slug) {
  if (!['pelicula', 'serie', 'anime'].includes(kind) || !/^[a-z0-9_-]+$/i.test(slug || '')) return '';
  return `https://spinoff.link/pelis/#/ver/${kind}/${encodeURIComponent(slug)}`;
}

export function safeHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || !host.includes('.')
      || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)
      || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return '';
    return url.href;
  } catch {
    return '';
  }
}

export function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const stripArticle = title => title.replace(/^(?:the|el|la|los|las|le|les)\s+/i, '').trim();
const withoutYear = title => String(title || '').trim().replace(YEAR_SUFFIX, '');
const squash = value => normalizeText(value).replace(/ /g, '');

export function yearOf(value) {
  const match = /^((?:19|20)\d{2})(?:\b|$)/.exec(String(value || '').trim());
  return match ? Number(match[1]) : null;
}

export function catalogYear(item) {
  return yearOf(item?.year)
    ?? yearOf(item?.release_date)
    ?? yearOf(item?.first_air_date)
    ?? yearOf(YEAR_SUFFIX.exec(item?.title || '')?.[1]);
}

export function titleScore(names, expected) {
  const actual = names.map(withoutYear).map(normalizeText).filter(Boolean);
  const wanted = expected.map(withoutYear).map(normalizeText).filter(Boolean);
  if (actual.some(name => wanted.includes(name))) return 2;
  if (actual.some(name => wanted.some(other => other && squash(other) === squash(name)))) return 2;
  const aliases = wanted.map(stripArticle).filter(Boolean);
  if (actual.some(name => aliases.includes(stripArticle(name)))) return 1;
  return actual.some(name => aliases.some(other => other && squash(other) === squash(stripArticle(name)))) ? 1 : 0;
}

export function titleQueries(titles) {
  const full = titles.map(withoutYear).filter(Boolean);
  const variantsOf = title => [
    title,
    stripArticle(title),
    title.replace(/[-\u2013\u2014]/g, '').replace(/\s+/g, ' ').trim(),
    title.replace(/[-\u2013\u2014:&,'."()]/g, ' ').replace(/\s+/g, ' ').trim()
  ];
  const short = full[0]?.split(':', 1)[0].trim();
  const extra = short && !full.includes(short) ? [short, stripArticle(short)] : [];
  const trailing = [];
  for (const raw of full) {
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length >= 3) {
      trailing.push(words.slice(-2).join(' '));
      if (words.length >= 4) trailing.push(words.slice(-3).join(' '));
    }
  }
  return [...new Set([...full.flatMap(variantsOf), ...extra, ...trailing].filter(Boolean))];
}

export function candidateKind(item) {
  const url = String(item?.url || '');
  if (/\/pelicula\//.test(url) || item?.type === 'movies') return 'pelicula';
  if (/\/anime\//.test(url) || item?.type === 'animes') return 'anime';
  if (/\/serie\//.test(url) || item?.type === 'tvshows') return 'serie';
  return null;
}

export function slugOf(item) {
  const raw = item?.slug
    ? String(item.slug)
    : (String(item?.url || '').match(/\/(?:pelicula|serie|anime)\/([^/?#]+)/)?.[1] || '');
  return /^[a-z0-9_-]+$/i.test(raw) ? raw : null;
}

export function parseSpfxId(raw) {
  const match = /^spfx:(pelicula|serie|anime):([a-z0-9_-]+)(?::(\d+):(\d+))?$/i.exec(String(raw || '').trim());
  if (!match) return null;
  return {
    kind: match[1].toLowerCase(),
    slug: match[2],
    season: match[3] ? Number(match[3]) : null,
    episode: match[4] ? Number(match[4]) : null
  };
}

export function parseSpinoffInput(raw) {
  const text = String(raw || '').trim();
  const spfx = parseSpfxId(text);
  if (spfx) return spfx;
  const urlMatch = /(?:https?:\/\/spinoff\.link\/pelis\/?#?)?(?:\/ver)?\/(pelicula|serie|anime)\/([a-z0-9_-]+)(?:\/(\d+)\/(\d+))?/i.exec(text);
  if (!urlMatch) return null;
  // Solo aceptar rutas URL cuando parecen URL o ruta explícita de SpinFlix
  if (!/(?:spinoff\.link|\/ver\/|^\/(?:pelicula|serie|anime)\/)/i.test(text)) return null;
  return {
    kind: urlMatch[1].toLowerCase(),
    slug: urlMatch[2],
    season: urlMatch[3] ? Number(urlMatch[3]) : null,
    episode: urlMatch[4] ? Number(urlMatch[4]) : null
  };
}

function validImdb(value) {
  return typeof value === 'string' && /^tt\d{6,10}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function validTmdb(value) {
  const num = /^[1-9]\d*$/.test(String(value ?? '').trim()) ? Number(value) : null;
  return Number.isSafeInteger(num) ? num : null;
}

const AUDIO_LABELS = [
  [/\b(?:latino|latina|latam|latinoamerica\w*|latinoamericano\w*|neutro|lat|la|mx|spl|snl|dual[\s._-]*(?:lat(?:ino|am|in)?|la|mx|419|neutro)|es[\s._-]+(?:419|la|mx|lat))\b/, 'Latino'],
  [/\b(?:castellano|castilian\w*|castiliano|castizo|iberic\w*|peninsular|cast|cas|sca|dual[\s._-]*(?:cast(?:ellano|ilian|izo)?|cas)|es[\s._-]+(?:es|cas|cast))\b|espanol\s+(?:de\s+)?espana/, 'Castellano'],
  [/\b(?:ingles|english|eng)\b/, 'Inglés'],
  [/\bportugues\b/, 'Portugués'],
  [/\bfrances\b/, 'Francés'],
  [/\bitaliano\b/, 'Italiano'],
  [/\baleman\b/, 'Alemán'],
  [/\bjapones\b/, 'Japonés'],
  [/\bcoreano\b/, 'Coreano'],
  [/\bruso\b/, 'Ruso'],
  [/\bchino\b/, 'Chino']
];

export function splitSubClause(rawLang) {
  const norm = normalizeText(rawLang);
  if (!norm) return { audioPart: '', hasSub: false };
  const hasSub = /\b(?:subtitul\w*|subs?|subbed|vose)\b/.test(norm);
  const audioPart = norm
    .replace(/\b(?:con\s+)?(?:subtitul\w*|subs?|subbed|vose)(?:\s+(?:en\s+)?(?:espanol(?:\s+(?:latino|castellano|espana))?|latino|latam|lat|castellano|castizo|cast|cas|es|espa|spa))?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { audioPart, hasSub };
}

export function audioLabel(language) {
  const { audioPart, hasSub } = splitSubClause(language);
  if (!audioPart && !hasSub) return 'Español';
  const safeAudio = audioPart
    .replace(/\b(?:full|all star|original|voice|main|the|no|sin)\s+(?:latino?|castellano?|cast|cas)\b/g, ' ')
    .replace(/\bcast\s+(?:away|commentary|commentaries|crew|interview|interviews|reunion|intro)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const out = [];
  for (const [pattern, label] of AUDIO_LABELS) {
    if (pattern.test(safeAudio) && !out.includes(label)) out.push(label);
  }
  if (!out.length && /\bespanol\b|\bespañol\b|\bspanish\b/.test(safeAudio)) out.push('Español');
  if (hasSub) out.push('Subtitulado');
  if (!out.length && /\bdual\b|\bmulti/.test(safeAudio)) out.push('Dual');
  return out.length ? out.join(' + ') : String(language || 'Español').trim();
}

export function pickCandidates(items, resolved, titles, attempted = new Set()) {
  const wantKinds = resolved.mediaType === 'movie' ? ['pelicula'] : ['serie', 'anime'];
  const year = yearOf(resolved.year);
  const found = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const kind = candidateKind(item);
    if (!kind || !wantKinds.includes(kind)) continue;
    const slug = slugOf(item);
    if (!slug) continue;
    const key = `/${kind}/${slug}`;
    if (attempted.has(key)) continue;
    const title = titleScore([item.title, item.original_title, item.tmdb_title], titles);
    const candImdb = validImdb(item.imdb_id);
    const candTmdb = validTmdb(item.tmdb_id);
    const sameImdb = Boolean(candImdb && resolved.imdbId && candImdb === resolved.imdbId);
    const sameTmdb = Boolean(candTmdb && resolved.tmdbId && candTmdb === validTmdb(resolved.tmdbId));
    if (!title && !sameImdb && !sameTmdb) continue;
    const seenYear = catalogYear(item);
    const dateScore = year && seenYear ? (seenYear === year ? 3 : -3) : 0;
    const score = (sameImdb ? 16 : 0) + (sameTmdb ? 2 : 0) + title * 4 + dateScore;
    if (!found.has(key) || found.get(key).score < score) {
      found.set(key, { item, kind, slug, key, score });
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
}

export function verifyDetail(detail, kind, resolved, titles) {
  if (!detail || typeof detail !== 'object') return false;
  const seenKind = candidateKind(detail);
  if (seenKind && (kind === 'pelicula') !== (seenKind === 'pelicula')) return false;
  const imdb = validImdb(detail.imdb_id);
  if (resolved.imdbId && imdb) return imdb === resolved.imdbId;
  const tmdb = validTmdb(detail.tmdb_id);
  const wantedTmdb = validTmdb(resolved.tmdbId);
  if (wantedTmdb && tmdb) return tmdb === wantedTmdb;
  const year = yearOf(resolved.year);
  const seenYear = catalogYear(detail);
  return titleScore([detail.title, detail.original_title, detail.tmdb_title], titles) > 0
    && (!year || !seenYear || year === seenYear);
}

export function normalizeBotItem(item, forcedKind = null) {
  if (!item || typeof item !== 'object') return null;
  const kind = forcedKind || candidateKind(item);
  const slug = slugOf(item);
  if (!kind || !slug) return null;
  const name = String(item.title || item.tmdb_title || item.original_title || '').trim();
  if (!name) return null;
  const imdbId = validImdb(item.imdb_id);
  const spfxId = `spfx:${kind}:${slug}`;
  const yr = catalogYear(item);
  const genres = Array.isArray(item.genres) && item.genres.length
    ? item.genres
    : (Array.isArray(item.genres_tmdb) ? item.genres_tmdb : []);
  const rating = Number(item.rating || 0);
  return {
    id: imdbId || spfxId,
    spfxId,
    spfxKind: kind,
    spfxSlug: slug,
    type: kind === 'pelicula' ? 'movie' : 'series',
    name,
    poster: safeHttpsUrl(item.poster_tmdb || item.image || ''),
    background: safeHttpsUrl(item.backdrop || item.poster_tmdb || item.image || ''),
    description: String(item.description || item.overview_tmdb || item.overview || '').trim(),
    releaseInfo: yr ? String(yr) : '',
    year: yr ? String(yr) : '',
    rating: Number.isFinite(rating) && rating > 0 && rating <= 10 ? rating : 0,
    tmdbId: validTmdb(item.tmdb_id),
    genres: genres.map(g => String(g || '').trim()).filter(Boolean),
    spinoffUrl: spinoffWebUrl(kind, slug)
  };
}

function buildVideosFromDetail(detail, kind, slug) {
  const seasons = Array.isArray(detail?.temporadas) ? detail.temporadas : [];
  const videos = [];
  const idBase = validImdb(detail?.imdb_id) || `spfx:${kind}:${slug}`;

  for (const seasonObj of seasons) {
    const seasonNum = Number(seasonObj?.season_number ?? seasonObj?.season ?? 1);
    if (!Number.isInteger(seasonNum) || seasonNum < 1 || seasonNum > 999) continue;
    const episodes = Array.isArray(seasonObj?.episodios)
      ? seasonObj.episodios
      : (Array.isArray(seasonObj?.episodes) ? seasonObj.episodes : []);
    for (const ep of episodes) {
      const epNum = Number(ep?.episode_number ?? ep?.episode);
      if (!Number.isInteger(epNum) || epNum < 1 || epNum > 999) continue;
      videos.push({
        id: `${idBase}:${seasonNum}:${epNum}`,
        season: seasonNum,
        episode: epNum,
        name: String(ep?.name || ep?.title || `Episodio ${epNum}`).trim(),
        overview: String(ep?.overview || '').trim(),
        thumbnail: safeHttpsUrl(ep?.still || '')
      });
    }
  }
  videos.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));

  if (!videos.length && Array.isArray(detail?.embeds?.video) && detail.embeds.video.length > 0) {
    videos.push({
      id: `${idBase}:1:1`,
      season: 1,
      episode: 1,
      name: String(detail?.title || 'Episodio 1').trim(),
      overview: String(detail?.description || '').trim(),
      thumbnail: safeHttpsUrl(detail?.backdrop || detail?.poster_tmdb || detail?.image || '')
    });
  }
  return videos;
}

async function fetchJsonUpstream(fetcher, url, headers = { Accept: 'application/json' }, timeoutMs = 7000) {
  const signal = AbortSignal.any([getRequestSignal(), AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs)))].filter(Boolean));
  const response = await fetchUpstream(fetcher, url, { headers, signal });
  if (!response?.ok) {
    const err = new AddonError(response?.status === 404 ? 'NOT_FOUND' : 'UPSTREAM_ERROR', `HTTP ${response?.status || 502}`, response?.status || 502);
    err.status = response?.status || 502;
    throw err;
  }
  const parsed = await response.json();
  if (!parsed || typeof parsed !== 'object') {
    throw new AddonError('INVALID_RESPONSE', 'Respuesta inválida del bot', 502);
  }
  return parsed;
}

async function fetchBotJson(path, fetcher, env, timeoutMs = 7000) {
  return fetchJsonUpstream(fetcher, `${botBaseUrl(env)}${path}`, { Accept: 'application/json' }, timeoutMs);
}

export async function getBotCatalog(kind, page = 1, fetcher = runtimeFetch, env = process.env) {
  const endpointMap = {
    peliculas: { listKey: 'movies', itemKind: 'pelicula' },
    series: { listKey: 'series', itemKind: 'serie' },
    animes: { listKey: 'animes', itemKind: 'anime' }
  };
  const cfg = endpointMap[kind];
  if (!cfg) throw new AddonError('INVALID_INPUT', 'Catálogo de bot inválido', 400);
  const safePage = Math.max(1, Math.min(100, Math.floor(Number(page) || 1)));
  const cacheKey = `${botBaseUrl(env)}/${kind}?page=${safePage}`;
  if (isLiveFetcher(fetcher)) {
    const cached = readCache(CATALOG_CACHE, cacheKey);
    if (cached) return cached;
  }

  const data = await fetchBotJson(`/${kind}?page=${safePage}`, fetcher, env);
  const raw = Array.isArray(data?.[cfg.listKey])
    ? data[cfg.listKey]
    : (Array.isArray(data?.results) ? data.results : (Array.isArray(data?.items) ? data.items : []));
  const items = raw.map(entry => normalizeBotItem(entry, cfg.itemKind)).filter(Boolean);
  const result = {
    kind,
    page: safePage,
    hasMore: items.length >= 20,
    items
  };
  if (isLiveFetcher(fetcher) && items.length) writeCache(CATALOG_CACHE, cacheKey, result, 15 * 60_000);
  return result;
}

export async function searchBot(query, page = 1, fetcher = runtimeFetch, env = process.env) {
  const q = String(query || '').trim();
  if (!q) return { page: 1, hasMore: false, items: [] };
  const safePage = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));

  const direct = parseSpinoffInput(q);
  if (direct) {
    try {
      const detail = await fetchBotJson(`/${direct.kind}/${direct.slug}`, fetcher, env);
      const item = normalizeBotItem({ ...detail, slug: direct.slug }, direct.kind);
      return { page: 1, hasMore: false, items: item ? [item] : [] };
    } catch {
      return { page: 1, hasMore: false, items: [] };
    }
  }

  const cacheKey = `${botBaseUrl(env)}/search:${q.toLowerCase()}:${safePage}`;
  if (isLiveFetcher(fetcher)) {
    const cached = readCache(CATALOG_CACHE, cacheKey);
    if (cached) return cached;
  }

  const data = await fetchBotJson(`/search?q=${encodeURIComponent(q)}&page=${safePage}`, fetcher, env);
  const raw = Array.isArray(data?.results) ? data.results : (Array.isArray(data?.items) ? data.items : []);
  const items = raw.map(entry => normalizeBotItem(entry)).filter(Boolean);
  const result = { page: safePage, hasMore: items.length >= 20, items };
  if (isLiveFetcher(fetcher)) writeCache(CATALOG_CACHE, cacheKey, result, 10 * 60_000);
  return result;
}

export async function getBotDetail(kind, slug, fetcher = runtimeFetch, env = process.env) {
  if (!['pelicula', 'serie', 'anime'].includes(kind) || !/^[a-z0-9_-]+$/i.test(slug || '')) {
    throw new AddonError('INVALID_INPUT', 'Identificador inválido', 400);
  }
  const cacheKey = `${botBaseUrl(env)}/${kind}/${slug}`;
  if (isLiveFetcher(fetcher)) {
    const cached = readCache(DETAIL_CACHE, cacheKey);
    if (cached) return cached;
  }

  const detail = await fetchBotJson(`/${kind}/${slug}`, fetcher, env);
  const base = normalizeBotItem({ ...detail, slug }, kind);
  if (!base) throw new AddonError('NOT_FOUND', 'Título no encontrado en SpinFlix Bot', 404);
  const runtimeMin = Number(detail?.runtime);
  const result = {
    ...base,
    id: `spfx:${kind}:${slug}`,
    imdbId: validImdb(detail?.imdb_id),
    runtime: Number.isFinite(runtimeMin) && runtimeMin > 0 ? `${runtimeMin} min` : '',
    cast: Array.isArray(detail?.cast) ? detail.cast.slice(0, 8).map(c => String(c || '').trim()).filter(Boolean) : [],
    videos: kind === 'pelicula' ? [] : buildVideosFromDetail(detail, kind, slug)
  };
  if (isLiveFetcher(fetcher)) writeCache(DETAIL_CACHE, cacheKey, result, 15 * 60_000);
  return result;
}

function isHlsUrl(raw) {
  const url = safeHttpsUrl(raw);
  if (!url) return false;
  try { return /\.m3u8$/i.test(new URL(url).pathname); } catch { return false; }
}

function isMp4Url(raw) {
  const url = safeHttpsUrl(raw);
  if (!url) return false;
  try { return /\.mp4$/i.test(new URL(url).pathname); } catch { return false; }
}

function extractEmbedEntries(target) {
  const list = Array.isArray(target?.embeds?.video) ? target.embeds.video : [];
  const dedup = new Map();
  for (const entry of list) {
    const embedUrl = safeHttpsUrl(entry?.link);
    const streamUrl = isHlsUrl(entry?.stream_url) ? safeHttpsUrl(entry.stream_url) : '';
    const key = embedUrl || streamUrl;
    if (!key || dedup.has(key)) continue;
    dedup.set(key, {
      rawLanguage: String(entry?.language || '').trim(),
      language: audioLabel(entry?.language),
      quality: String(entry?.quality || '').trim() || 'HD',
      embedUrl,
      streamUrl
    });
    if (dedup.size >= MAX_EMBEDS) break;
  }
  return [...dedup.values()];
}

async function probeStreamUrl(embedUrl, fetcher, env) {
  if (!embedUrl) return null;
  try {
    const data = await fetchBotJson(`/streamurl?url=${encodeURIComponent(embedUrl)}`, fetcher, env, 4500);
    const failed = new Set(
      (Array.isArray(data?.videos?.hls_status) ? data.videos.hls_status : [])
        .filter(entry => /bloquead|forbidden|error|expir|\b[45]\d{2}\b/i.test(entry?.status || ''))
        .map(entry => entry.url)
    );
    const hls = Array.isArray(data?.videos?.hls) ? data.videos.hls : [];
    const qualities = Array.isArray(data?.qualities) ? data.qualities : [];
    const all = [...hls, ...qualities.map(q => q?.url)].filter(isHlsUrl);
    // No presentar como alternativa una URL que el propio extractor marca fallida.
    return [...new Set(all)].find(url => !failed.has(url)) || null;
  } catch {
    return null;
  }
}

async function fetchLaMovieExtras(postId, fetcher, env) {
  const id = Number(postId);
  if (!Number.isSafeInteger(id) || id <= 0 || env?.SPINFLIX_SKIP_LAMOVIE === '1') return { mp4s: [], extraEmbeds: [] };
  try {
    const base = lamovieBaseUrl(env);
    const payload = await fetchJsonUpstream(
      fetcher,
      `${base}/wp-api/v1/player?postId=${id}&demo=0`,
      { Accept: 'application/json', Referer: `${base}/` },
      3500
    );
    const data = payload?.data || payload;
    if (!data || typeof data !== 'object') return { mp4s: [], extraEmbeds: [] };
    const mp4s = [];
    const downloads = Array.isArray(data.downloads) ? data.downloads : [];
    for (const item of downloads) {
      const url = safeHttpsUrl(item?.url || item?.link || '');
      if (!isMp4Url(url)) continue;
      mp4s.push({
        url,
        language: audioLabel(item?.lang || item?.language || 'Latino'),
        quality: String(item?.quality || item?.resolution || 'HD').trim()
      });
    }
    const extraEmbeds = [];
    const embeds = Array.isArray(data.embeds) ? data.embeds : [];
    for (const item of embeds) {
      const url = safeHttpsUrl(item?.url || item?.link || '');
      if (!url) continue;
      extraEmbeds.push({
        url,
        language: audioLabel(item?.lang || item?.language || 'Español'),
        quality: String(item?.quality || 'HD').trim()
      });
    }
    return { mp4s, extraEmbeds };
  } catch {
    return { mp4s: [], extraEmbeds: [] };
  }
}

async function lookupCinemetaMeta(type, imdbId, fetcher) {
  try {
    const data = await fetchJsonUpstream(fetcher, `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`, { Accept: 'application/json' }, 4500);
    return data?.meta || null;
  } catch {
    return null;
  }
}

async function resolveEpisodeTarget(detail, kind, slug, season, episode, fetcher, env) {
  if (kind === 'pelicula') return detail;
  const hasRootEmbeds = Array.isArray(detail?.embeds?.video) && detail.embeds.video.length > 0;
  const hasSeasons = Array.isArray(detail?.temporadas) && detail.temporadas.length > 0;
  if (!hasSeasons && hasRootEmbeds && season === 1 && episode === 1) return detail;
  try {
    const epTarget = await fetchBotJson(`/${kind}/${slug}/${season}/${episode}`, fetcher, env);
    const expected = [season, episode];
    const numbers = [epTarget?.season_number ?? epTarget?.season, epTarget?.episode_number ?? epTarget?.episode];
    if (numbers.some((val, idx) => /^\d+$/.test(String(val ?? '')) && Number(val) !== expected[idx])) {
      return null;
    }
    return epTarget;
  } catch (err) {
    if (err?.status === 404 && hasRootEmbeds && season === 1 && episode === 1) return detail;
    throw err;
  }
}

export async function resolveBotStreams(params = {}, fetcher = runtimeFetch, env = process.env) {
  const type = params.type === 'series' ? 'series' : 'movie';
  const rawId = String(params.id || '').trim();
  const season = Math.max(1, Math.min(999, Math.floor(Number(params.season) || 1)));
  const episode = Math.max(1, Math.min(999, Math.floor(Number(params.episode) || 1)));
  const spfx = parseSpfxId(rawId) || (['pelicula', 'serie', 'anime'].includes(params.kind) && /^[a-z0-9_-]+$/i.test(params.slug || '')
    ? { kind: params.kind, slug: params.slug }
    : null);
  const imdbId = validImdb(rawId);

  if (!spfx && !imdbId && !String(params.title || '').trim()) {
    throw new AddonError('INVALID_INPUT', 'Falta identificador o título para consultar el bot', 400);
  }

  const cacheKey = JSON.stringify({
    base: botBaseUrl(env),
    type,
    id: spfx ? `spfx:${spfx.kind}:${spfx.slug}` : (imdbId || params.title || ''),
    season: type === 'series' ? season : 0,
    episode: type === 'series' ? episode : 0
  });
  if (isLiveFetcher(fetcher)) {
    const cached = readCache(RESOLVE_CACHE, cacheKey);
    if (cached) return cached;
  }

  let matchedKind = null;
  let matchedSlug = null;
  let detail = null;
  let target = null;

  if (spfx) {
    matchedKind = spfx.kind;
    matchedSlug = spfx.slug;
    if (matchedKind !== 'pelicula') {
      try {
        target = await fetchBotJson(`/${matchedKind}/${matchedSlug}/${season}/${episode}`, fetcher, env);
      } catch (err) {
        if (err?.status !== 404) throw err;
      }
    }
    if (!target) {
      detail = await fetchBotJson(`/${matchedKind}/${matchedSlug}`, fetcher, env);
      target = await resolveEpisodeTarget(detail, matchedKind, matchedSlug, season, episode, fetcher, env);
    }
  } else {
    let title = String(params.title || '').trim();
    let altTitle = String(params.altTitle || '').trim();
    let year = yearOf(params.year);
    let tmdbId = validTmdb(params.tmdbId);
    let aliases = [];

    if (imdbId && (!title || !year || !tmdbId)) {
      const meta = await lookupCinemetaMeta(type, imdbId, fetcher);
      if (meta) {
        title ||= String(meta.name || '').trim();
        year ||= yearOf(meta.year) || yearOf(meta.releaseInfo);
        tmdbId ||= validTmdb(meta.moviedb_id);
        if (Array.isArray(meta.aliases)) aliases = meta.aliases.map(a => String(a || '').trim()).filter(Boolean);
      }
    }

    const titles = [...new Set([title, altTitle, ...aliases].filter(Boolean))];
    if (!titles.length) return { found: false, match: null, options: [] };

    const resolvedMeta = { mediaType: type, imdbId, tmdbId, year };
    const queries = titleQueries(titles);
    const attempted = new Set();

    for (const q of queries.slice(0, 6)) {
      let data;
      try {
        data = await fetchBotJson(`/search?q=${encodeURIComponent(q)}&page=1`, fetcher, env);
      } catch {
        continue;
      }
      const items = Array.isArray(data?.results) ? data.results : (Array.isArray(data?.items) ? data.items : []);
      for (const candidate of pickCandidates(items, resolvedMeta, titles, attempted)) {
        attempted.add(candidate.key);
        try {
          const candDetail = await fetchBotJson(candidate.key, fetcher, env);
          if (!verifyDetail(candDetail, candidate.kind, resolvedMeta, titles)) continue;
          const candTarget = await resolveEpisodeTarget(candDetail, candidate.kind, candidate.slug, season, episode, fetcher, env);
          if (!candTarget || !extractEmbedEntries(candTarget).length) continue;
          matchedKind = candidate.kind;
          matchedSlug = candidate.slug;
          detail = candDetail;
          target = candTarget;
          break;
        } catch {
          continue;
        }
      }
      if (target) break;
    }
  }

  if (!target || !matchedKind || !matchedSlug) {
    const empty = { found: false, match: null, options: [] };
    if (isLiveFetcher(fetcher)) writeCache(RESOLVE_CACHE, cacheKey, empty, 2 * 60_000);
    return empty;
  }

  const embeds = extractEmbedEntries(target);
  const postId = Number(target?.post_id || detail?.post_id || 0) || null;
  const [hlsResults, extras] = await Promise.all([
    Promise.all(embeds.slice(0, MAX_STREAMURL_PROBES).map(e => probeStreamUrl(e.embedUrl, fetcher, env))),
    postId ? fetchLaMovieExtras(postId, fetcher, env) : Promise.resolve({ mp4s: [], extraEmbeds: [] })
  ]);

  const options = [];
  const seenUrls = new Set();

  // Primero MP4 directos (reproducción nativa en <video> sin iframe de terceros)
  extras.mp4s.forEach((mp4, idx) => {
    if (seenUrls.has(mp4.url)) return;
    seenUrls.add(mp4.url);
    options.push({
      id: `bot-mp4-${idx}`,
      name: `SpinFlix Bot · MP4 (${mp4.language})`,
      provider: 'SpinFlix Bot',
      language: mp4.language,
      rawLanguage: mp4.language,
      quality: mp4.quality,
      mode: 'mp4',
      mp4Url: mp4.url,
      embedUrl: '',
      hlsUrl: ''
    });
  });

  // Luego los embeds resueltos por LaMovieBot (Vimeos / visor directo)
  embeds.forEach((entry, idx) => {
    const embedUrl = entry.embedUrl;
    const hlsUrl = hlsResults[idx] || entry.streamUrl || '';
    const key = embedUrl || hlsUrl;
    if (!key || seenUrls.has(key)) return;
    seenUrls.add(key);
    options.push({
      id: `bot-${idx}`,
      name: `SpinFlix Bot · ${entry.language}`,
      provider: 'SpinFlix Bot',
      language: entry.language,
      rawLanguage: entry.rawLanguage,
      quality: entry.quality,
      mode: embedUrl ? 'embed' : 'hls',
      mp4Url: '',
      embedUrl,
      hlsUrl
    });
  });

  // Espejos adicionales de lamovie.org que no sean duplicados
  extras.extraEmbeds.forEach((extra, idx) => {
    if (!extra.url || seenUrls.has(extra.url) || /videoapp\.zip/i.test(extra.url)) return;
    seenUrls.add(extra.url);
    options.push({
      id: `bot-extra-${idx}`,
      name: `SpinFlix Espejo · ${extra.language}`,
      provider: 'SpinFlix Bot',
      language: extra.language,
      rawLanguage: extra.language,
      quality: extra.quality,
      mode: 'embed',
      mp4Url: '',
      embedUrl: extra.url,
      hlsUrl: ''
    });
  });

  const infoSource = detail || target;
  const result = {
    found: options.length > 0,
    match: {
      kind: matchedKind,
      slug: matchedSlug,
      spfxId: `spfx:${matchedKind}:${matchedSlug}`,
      title: String(infoSource?.title || infoSource?.tmdb_title || matchedSlug).trim(),
      year: catalogYear(infoSource),
      imdbId: validImdb(infoSource?.imdb_id) || imdbId,
      tmdbId: validTmdb(infoSource?.tmdb_id),
      postId,
      spinoffUrl: spinoffWebUrl(matchedKind, matchedSlug)
    },
    options
  };

  if (isLiveFetcher(fetcher) && result.found) writeCache(RESOLVE_CACHE, cacheKey, result, 10 * 60_000);
  return result;
}
