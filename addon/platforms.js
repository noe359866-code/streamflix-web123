const TMDB_BASE = 'https://api.themoviedb.org/3';
const CACHE_TTL = 15 * 60_000;
const cache = new Map();
const inflight = new Map();
const PAGE_SIZE = 20;
const MAIN_PROVIDER_ORDER = [8, 9, 337, 1899, 384, 350, 531, 283, 15, 386, 167, 457, 307, 119, 37, 11, 73, 300];
const MAIN_PROVIDER_RANK = new Map(MAIN_PROVIDER_ORDER.map((id, rank) => [id, rank]));
const catalogStates = new Map();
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
        .filter(item => Number.isInteger(Number(item.provider_id)) && MAIN_PROVIDER_RANK.has(Number(item.provider_id)) && typeof item.provider_name === 'string')
        .map(item => ({ id: Number(item.provider_id), name: item.provider_name }))
        .sort((a, b) => MAIN_PROVIDER_RANK.get(a.id) - MAIN_PROVIDER_RANK.get(b.id) || a.name.localeCompare(b.name, 'es'));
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

async function mapCatalogItem(item, type, tmdbType, fetcher, env) {
  const tmdbId = Number(item.id);
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1) return null;
  try {
    const external = await tmdb(`/${tmdbType}/${tmdbId}/external_ids`, fetcher, env);
    if (!/^tt\d+$/.test(external.imdb_id || '')) return null;
    const title = item.title || item.name;
    if (!title) return null;
    const date = item.release_date || item.first_air_date || '';
    // Muchas fichas de TMDb llegan sin `poster_path`; sin póster la tarjeta de Stremio queda vacía,
    // así que se usa el de MetaHub para ese mismo id IMDb, que siempre existe.
    const poster = safeImage(item.poster_path)
      ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
      : `https://images.metahub.space/poster/medium/${external.imdb_id}/img`;
    const background = safeImage(item.backdrop_path)
      ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}`
      : `https://images.metahub.space/background/medium/${external.imdb_id}/img`;
    return {
      id: external.imdb_id,
      type,
      name: String(title).slice(0, 300),
      poster,
      background,
      ...(date ? { releaseInfo: String(date).slice(0, 4) } : {}),
      ...(typeof item.overview === 'string' && item.overview ? { description: item.overview.slice(0, 2500) } : {})
    };
  } catch { return null; }
}

async function ensureCatalogItems(state, type, tmdbType, provider, region, target, fetcher, env) {
  const maxRawPage = Math.min(500, Math.ceil(target / PAGE_SIZE) + 6);
  while (state.metas.length < target && !state.done && state.nextPage <= maxRawPage) {
    if (state.pending) {
      await state.pending;
      continue;
    }
    state.pending = (async () => {
      const page = state.nextPage;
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
        const response = await tmdb(`/discover/${tmdbType}?${query}`, fetcher, env);
        state.nextPage++;
        const items = Array.isArray(response.results) ? response.results.slice(0, PAGE_SIZE) : [];
        if (!items.length || (Number.isInteger(response.total_pages) && page >= response.total_pages)) state.done = true;
        const metas = [];
        // Se resuelven de a tandas para no abrir 20 peticiones de external_ids por página.
        for (let index = 0; index < items.length; index += 4) {
          metas.push(...await Promise.all(items.slice(index, index + 4).map(item => mapCatalogItem(item, type, tmdbType, fetcher, env))));
        }
        for (const meta of metas) {
          if (meta && !state.seenIds.has(meta.id)) {
            state.seenIds.add(meta.id);
            state.metas.push(meta);
          }
        }
      } catch {
        state.done = true;
      }
    })().finally(() => { state.pending = null; });
    await state.pending;
  }
}

export async function getPlatformCatalog(type, providerId, region, skip = 0, fetcher = fetch, env = process.env) {
  const tmdbType = type === 'series' ? 'tv' : type === 'movie' ? 'movie' : '';
  const provider = Number(providerId);
  const offset = Number(skip);
  if (!tmdbType || !Number.isInteger(provider) || !MAIN_PROVIDER_RANK.has(provider) || !isValidRegion(region) || !Number.isInteger(offset) || offset < 0) return [];
  const target = offset + PAGE_SIZE;
  if (target > 10_000) return [];
  const cacheKey = `catalog:${tmdbType}:${provider}:${region}:${offset}`;
  return cached(cacheKey, async () => {
    const stateKey = `catalog-data:${tmdbType}:${provider}:${region}`;
    let state = catalogStates.get(stateKey);
    if (!state || state.expires <= Date.now()) {
      state = { metas: [], seenIds: new Set(), nextPage: 1, done: false, pending: null, expires: Date.now() + CACHE_TTL };
      catalogStates.set(stateKey, state);
    }
    await ensureCatalogItems(state, type, tmdbType, provider, region, target, fetcher, env);
    return state.metas.slice(offset, target);
  });
}

export function clearPlatformCache() {
  cache.clear();
  inflight.clear();
  catalogStates.clear();
}
