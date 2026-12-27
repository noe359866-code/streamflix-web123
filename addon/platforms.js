import { runtimeFetch } from './compat.js';
import { fetchUpstream } from './request.js';
import { budgetMs } from './errors.js';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const CACHE_TTL = 15 * 60_000;
const cache = new Map();
const inflight = new Map();
const TMDB_PAGE_SIZE = 20;
const STREMIO_PAGE_SIZE = 100;
const catalogStates = new Map();
const MAX_CACHE_ENTRIES = 200;
const MAX_CATALOG_STATES = 40;
const MAX_TMDB_CONCURRENCY = 8;
const MAX_LOOKAHEAD_PAGES = 5;
let activeTmdbRequests = 0;
const tmdbQueue = [];

export const DEFAULT_REGION = 'NI';
export const isValidRegion = (region) => typeof region === 'string' && /^[A-Z]{2}$/.test(region);

// Pegados habituales al configurar el secreto: comillas envolventes, el
// prefijo `Bearer ` del token v4 o la línea completa `NOMBRE=valor`. Ninguna
// credencial TMDB lleva espacios, así que se retiran todos.
function normalizeTmdbCredential(value) {
  let text = String(value || '').trim();
  text = text.replace(/^(?:TMDB_API_KEY|TMDB_READ_ACCESS_TOKEN|TMDB_ACCESS_TOKEN)\s*=\s*/i, '');
  const stripQuotes = () => {
    if (text.length >= 2
      && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
      text = text.slice(1, -1).trim();
    }
  };
  stripQuotes();
  text = text.replace(/^Bearer\s+/i, '');
  text = text.replace(/\s+/g, '');
  stripQuotes();
  return text;
}

const TMDB_V3_KEY_RE = /^[0-9a-f]{32}$/i;
const TMDB_JWT_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

// Intentos ordenados de credencial. Se manda el token de lectura (Bearer)
// primero, pero la clasificación manda la FORMA real del valor, no la
// variable donde cayó: la clave v3 es hexadecimal de 32 y el token v4 un JWT
// `eyJ…`, así que una clave puesta en la variable del token (o al revés) se
// usa igual y no se pierde el catálogo con un 401. Lo ambiguo conserva el
// significado histórico de su variable.
function tmdbCredentialAttempts(env = process.env) {
  const bearer = [];
  const apiKeys = [];
  for (const raw of [env?.TMDB_READ_ACCESS_TOKEN, env?.TMDB_ACCESS_TOKEN]) {
    const value = normalizeTmdbCredential(raw);
    if (!value) continue;
    if (TMDB_V3_KEY_RE.test(value)) apiKeys.push(value);
    else bearer.push(value);
  }
  const apiValue = normalizeTmdbCredential(env?.TMDB_API_KEY);
  if (apiValue) {
    if (TMDB_JWT_RE.test(apiValue)) bearer.push(apiValue);
    else apiKeys.push(apiValue);
  }
  const attempts = [];
  const seen = new Set();
  for (const [mode, values] of [['bearer', bearer], ['apiKey', apiKeys]]) {
    for (const value of values) {
      const key = `${mode}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      attempts.push({ mode, value });
    }
  }
  return attempts;
}

export function hasTmdbCredentials(env = process.env) {
  return tmdbCredentialAttempts(env).length > 0;
}

// Comparte cola de concurrencia y prioridad Bearer > api_key con los catálogos por plataforma;
// las credenciales jamás salen en la respuesta HTTP.
export async function requestTmdb(path, fetcher = runtimeFetch, env = process.env) {
  return tmdb(path, fetcher, env);
}

async function tmdb(path, fetcher = runtimeFetch, env = process.env) {
  const attempts = tmdbCredentialAttempts(env);
  if (!attempts.length) throw new Error('Falta la credencial de TMDb en el servidor');
  if (activeTmdbRequests >= MAX_TMDB_CONCURRENCY) await new Promise(resolve => tmdbQueue.push(resolve));
  else activeTmdbRequests++;
  try {
    // El token de lectura tiene prioridad y no se mezcla con la clave v3 en
    // la misma petición, pero un 401/403 de la primera credencial (copiada
    // mal, caducada o intercambiada) ya no tumba el catálogo si la otra
    // credencial configurada sí es válida: se reintenta con ella.
    for (let index = 0; index < attempts.length; index++) {
      const attempt = attempts[index];
      const url = new URL(`${TMDB_BASE}${path}`);
      if (attempt.mode === 'apiKey') url.searchParams.set('api_key', attempt.value);
      const response = await fetchUpstream(fetcher, url, {
        headers: {
          Accept: 'application/json',
          ...(attempt.mode === 'bearer' ? { Authorization: `Bearer ${attempt.value}` } : {})
        },
        signal: AbortSignal.timeout(Math.max(1, budgetMs(8000)))
      });
      if (!response.ok) {
        const error = new Error(`TMDb HTTP ${response.status}`);
        error.status = response.status;
        if ([401, 403].includes(response.status) && index < attempts.length - 1) continue;
        throw error;
      }
      let data;
      try {
        data = await response.json();
      } catch {
        const error = new SyntaxError('TMDb JSON inválido');
        error.status = 502;
        throw error;
      }
      if (!data || typeof data !== 'object') {
        const error = new SyntaxError('TMDb JSON inválido');
        error.status = 502;
        throw error;
      }
      return data;
    }
    // Inalcanzable: con intentos no vacíos siempre hay return o throw arriba.
    throw new Error('Falta la credencial de TMDb en el servidor');
  } finally {
    const next = tmdbQueue.shift();
    if (next) next(); // La plaza se entrega directamente al siguiente solicitante.
    else activeTmdbRequests--;
  }
}

function pruneMap(map, max) {
  const now = Date.now();
  for (const [key, entry] of map) {
    if (entry?.expires && entry.expires <= now) map.delete(key);
  }
  while (map.size >= max) map.delete(map.keys().next().value);
}

async function cached(key, task) {
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return entry.value;
  if (inflight.has(key)) return inflight.get(key);
  const pending = task().then(value => {
    pruneMap(cache, MAX_CACHE_ENTRIES);
    cache.set(key, { value, expires: Date.now() + CACHE_TTL });
    return value;
  }).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

export async function getWatchProviders(type, region = DEFAULT_REGION, fetcher = runtimeFetch, env = process.env) {
  if (!['movie', 'series'].includes(type) || !isValidRegion(region)) return [];
  if (!hasTmdbCredentials(env)) throw new Error('Falta la credencial de TMDb en el servidor');
  const tmdbType = type === 'series' ? 'tv' : 'movie';
  return cached(`providers:${tmdbType}:${region}`, async () => {
    const data = await tmdb(`/watch/providers/${tmdbType}?watch_region=${region}&language=es`, fetcher, env);
    const seen = new Set();
    return (Array.isArray(data.results) ? data.results : [])
      .filter(item => {
        const id = Number(item?.provider_id);
        if (!Number.isSafeInteger(id) || id < 1 || typeof item?.provider_name !== 'string' || !item.provider_name.trim() || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map(item => ({
        id: Number(item.provider_id),
        name: item.provider_name.trim().slice(0, 150),
        // La prioridad regional de TMDb es un orden de presentación, no un ranking de audiencia.
        priority: Number.isFinite(item.display_priorities?.[region]) && item.display_priorities[region] >= 0
          ? item.display_priorities[region]
          : Number.isFinite(item.display_priority) && item.display_priority >= 0 ? item.display_priority : Infinity
      }))
      .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'es') || a.id - b.id)
      .map(({ id, name }) => ({ id, name }));
  });
}

function safeImage(path) {
  return typeof path === 'string' && /^\/[\w./-]+$/.test(path)
    ? `https://image.tmdb.org/t/p/w92${path}`
    : undefined;
}

export async function platformCatalogs(region = DEFAULT_REGION, fetcher = runtimeFetch, env = process.env) {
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
  let external;
  try { external = await tmdb(`/${tmdbType}/${tmdbId}/external_ids`, fetcher, env); }
  catch (error) { if (error.status === 404) return null; throw error; }
  if (!/^tt\d+$/.test(external.imdb_id || '')) return null;
  const title = item.title || item.name;
  if (!title) return null;
  const date = item.release_date || item.first_air_date || '';
  // Muchas fichas de TMDb llegan sin `poster_path`; sin póster la tarjeta de Stremio queda vacía,
  // así que se intenta usar el de MetaHub para ese mismo id IMDb.
  const poster = safeImage(item.poster_path)
    ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
    : `https://images.metahub.space/poster/medium/${external.imdb_id}/img`;
  const background = safeImage(item.backdrop_path)
    ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}`
    : `https://images.metahub.space/background/medium/${external.imdb_id}/img`;
  return {
    id: external.imdb_id,
    // Conserva el identificador numérico para backdrops TMDb sin cambiar el
    // ID IMDb que Stremio utiliza para abrir la ficha y localizar streams.
    tmdbId,
    type,
    name: String(title).slice(0, 300),
    poster,
    background,
    ...(date ? { releaseInfo: String(date).slice(0, 4) } : {}),
    ...(typeof item.overview === 'string' && item.overview ? { description: item.overview.slice(0, 2500) } : {})
  };
}

async function ensureCatalogItems(state, type, tmdbType, provider, region, target, fetcher, env) {
  const deadline = Date.now() + budgetMs(40_000);
  const lastAllowedPage = state.sequential
    ? 500
    : state.startPage + Math.max(1, Math.ceil(target / TMDB_PAGE_SIZE)) + MAX_LOOKAHEAD_PAGES - 1;
  while (state.metas.length < target && !state.done && state.nextPage <= Math.min(500, lastAllowedPage)) {
    if (Date.now() > deadline) throw new Error('La consulta de TMDb tardó demasiado');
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
      const response = await tmdb(`/discover/${tmdbType}?${query}`, fetcher, env);
      const items = Array.isArray(response.results) ? response.results.slice(0, TMDB_PAGE_SIZE) : [];
      // El semáforo global limita el número de consultas en vuelo. Promise.all conserva el orden de TMDb.
      const metas = await Promise.all(items.map(item => mapCatalogItem(item, type, tmdbType, fetcher, env)));
      // Solo se confirma la página una vez resueltos sus IDs; un fallo permite reintentar.
      state.nextPage++;
      if (!items.length || (Number.isInteger(response.total_pages) && page >= response.total_pages) || page >= lastAllowedPage) state.done = true;
      for (const meta of metas) {
        if (meta && !state.seenIds.has(meta.id)) {
          state.seenIds.add(meta.id);
          state.metas.push(meta);
        }
      }
    })().finally(() => { state.pending = null; });
    await state.pending;
  }
}

export async function getPlatformCatalog(type, providerId, region, skip = 0, fetcher = runtimeFetch, env = process.env, pageSize = TMDB_PAGE_SIZE) {
  const tmdbType = type === 'series' ? 'tv' : type === 'movie' ? 'movie' : '';
  const provider = Number(providerId);
  const offset = Number(skip);
  if (![TMDB_PAGE_SIZE, STREMIO_PAGE_SIZE].includes(pageSize) || !tmdbType || !Number.isSafeInteger(provider) || provider < 1 || !isValidRegion(region) || !Number.isInteger(offset) || offset < 0) return [];
  const target = offset + pageSize;
  if (target > 10_000) return [];
  // Solo se aceptan proveedores que TMDb indique para este país y tipo de contenido.
  const providers = await getWatchProviders(type, region, fetcher, env);
  if (!providers.some(item => item.id === provider)) return [];
  const cacheKey = `catalog:${tmdbType}:${provider}:${region}:${offset}:${pageSize}`;
  return cached(cacheKey, async () => {
    const sequential = pageSize === STREMIO_PAGE_SIZE;
    const startPage = sequential ? 1 : Math.min(500, Math.floor(offset / TMDB_PAGE_SIZE) + 1);
    const fillTarget = sequential ? offset + pageSize : pageSize;
    const stateKey = sequential
      ? `catalog-data:${tmdbType}:${provider}:${region}:stremio`
      : `catalog-data:${tmdbType}:${provider}:${region}:${startPage}:${pageSize}`;
    let state = catalogStates.get(stateKey);
    if (!state || state.expires <= Date.now()) {
      pruneMap(catalogStates, MAX_CATALOG_STATES);
      state = {
        metas: [],
        seenIds: new Set(),
        nextPage: startPage,
        startPage,
        sequential,
        done: false,
        pending: null,
        expires: Date.now() + CACHE_TTL
      };
      catalogStates.set(stateKey, state);
    }
    await ensureCatalogItems(state, type, tmdbType, provider, region, fillTarget, fetcher, env);
    return sequential ? state.metas.slice(offset, offset + pageSize) : state.metas.slice(0, pageSize);
  });
}

export function clearPlatformCache() {
  cache.clear();
  inflight.clear();
  catalogStates.clear();
}
