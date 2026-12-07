const TMDB_BASE = 'https://api.themoviedb.org/3';
const CACHE_TTL = 15 * 60_000;
const cache = new Map();
const inflight = new Map();
const PAGE_SIZE = 20;
const MAX_TMDB_CONCURRENCY = 8;
let activeTmdbRequests = 0;
const tmdbQueue = [];

export const DEFAULT_REGION = 'NI';
export const isValidRegion = (region) => typeof region === 'string' && /^[A-Z]{2}$/.test(region);

function credentials(env = process.env) {
  return {
    apiKey: String(env.TMDB_API_KEY || '').trim(),
    readToken: String(env.TMDB_READ_ACCESS_TOKEN || env.TMDB_ACCESS_TOKEN || '').trim()
  };
}

async function tmdb(path, fetcher = fetch, env = process.env) {
  const { apiKey, readToken } = credentials(env);
  if (!apiKey && !readToken) throw new Error('Falta la credencial de TMDb en el servidor');
  const url = new URL(`${TMDB_BASE}${path}`);
  if (apiKey) url.searchParams.set('api_key', apiKey);
  if (activeTmdbRequests >= MAX_TMDB_CONCURRENCY) await new Promise(resolve => tmdbQueue.push(resolve));
  activeTmdbRequests++;
  try {
    const response = await fetcher(url, {
      headers: { Accept: 'application/json', ...(readToken ? { Authorization: `Bearer ${readToken}` } : {}) },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`TMDb HTTP ${response.status}`);
    return response.json();
  } finally {
    activeTmdbRequests--;
    tmdbQueue.shift()?.();
  }
}

async function cached(key, task) {
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return entry.value;
  if (inflight.has(key)) return inflight.get(key);
  const pending = task().then(value => {
    cache.set(key, { value, expires: Date.now() + CACHE_TTL });
    return value;
  }).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

export async function getWatchProviders(type, region = DEFAULT_REGION, fetcher = fetch, env = process.env) {
  if (!['movie', 'series'].includes(type) || !isValidRegion(region)) return [];
  const tmdbType = type === 'series' ? 'tv' : 'movie';
  return cached(`providers:${tmdbType}:${region}`, async () => {
    try {
      const data = await tmdb(`/watch/providers/${tmdbType}?watch_region=${region}&language=es`, fetcher, env);
      return (Array.isArray(data.results) ? data.results : [])
        .filter(item => Number.isInteger(Number(item.provider_id)) && Number(item.provider_id) > 0 && typeof item.provider_name === 'string')
        .map(item => ({ id: Number(item.provider_id), name: item.provider_name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    } catch {
      return [];
    }
  });
}

function safeImage(path) {
  return typeof path === 'string' && /^\/[\w./-]+$/.test(path)
    ? `https://image.tmdb.org/t/p/w92${path}`
    : undefined;
}

export async function platformCatalogs(region = DEFAULT_REGION, fetcher = fetch, env = process.env) {
  if (!isValidRegion(region)) return [];
  const [movies, series] = await Promise.all([
    getWatchProviders('movie', region, fetcher, env),
    getWatchProviders('series', region, fetcher, env)
  ]);
  const catalogs = [];
  for (const [type, providers] of [['movie', movies], ['series', series]]) {
    for (const provider of providers) {
      catalogs.push({
        type,
        id: `watch_${type}_${provider.id}`,
        name: `${provider.name} · ${type === 'movie' ? 'Películas' : 'Series'}`,
        extra: [{ name: 'skip', isRequired: false }]
      });
    }
  }
  return catalogs;
}

export async function getPlatformCatalog(type, providerId, region, skip = 0, fetcher = fetch, env = process.env) {
  const tmdbType = type === 'series' ? 'tv' : type === 'movie' ? 'movie' : '';
  const provider = Number(providerId);
  const offset = Number(skip);
  if (!tmdbType || !Number.isInteger(provider) || provider < 1 || !isValidRegion(region) || !Number.isInteger(offset) || offset < 0) return [];
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  if (page > 500) return [];
  const cacheKey = `catalog:${tmdbType}:${provider}:${region}:${page}`;
  return cached(cacheKey, async () => {
    const query = new URLSearchParams({
      watch_region: region,
      region,
      with_watch_providers: String(provider),
      with_watch_monetization_types: 'flatrate|free|ads|rent|buy',
      sort_by: 'popularity.desc',
      page: String(page),
      language: 'es'
    });
    try {
      const results = await tmdb(`/discover/${tmdbType}?${query}`, fetcher, env);
      const items = Array.isArray(results.results) ? results.results.slice(0, PAGE_SIZE) : [];
      const metas = await Promise.all(items.map(async item => {
        const id = Number(item.id);
        if (!Number.isSafeInteger(id) || id < 1) return null;
        try {
          const external = await tmdb(`/${tmdbType}/${id}/external_ids`, fetcher, env);
          if (!/^tt\d+$/.test(external.imdb_id || '')) return null;
          const title = item.title || item.name;
          const date = item.release_date || item.first_air_date || '';
          return {
            id: external.imdb_id,
            type,
            name: String(title || '').slice(0, 300),
            ...(safeImage(item.poster_path) ? { poster: `https://image.tmdb.org/t/p/w500${item.poster_path}` } : {}),
            ...(safeImage(item.backdrop_path) ? { background: `https://image.tmdb.org/t/p/w780${item.backdrop_path}` } : {}),
            ...(date ? { releaseInfo: String(date).slice(0, 4) } : {}),
            ...(typeof item.overview === 'string' && item.overview ? { description: item.overview.slice(0, 2500) } : {})
          };
        } catch { return null; }
      }));
      return metas.filter(Boolean);
    } catch { return []; }
  });
}

export function clearPlatformCache() {
  cache.clear();
  inflight.clear();
}
