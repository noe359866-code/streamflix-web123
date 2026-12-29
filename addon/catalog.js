import { runtimeFetch } from './compat.js';
import { fetchUpstream } from './request.js';
// Catálogos base de Cinemeta: son públicos y no requieren clave. Los catálogos
// externos de Nuvio se descubren y se reenvían desde nuvio-catalogs.js.
//
// Ojo con el host: desde diciembre de 2026 las listas `/top/…` y `/year/…` ya
// no viven en `v3-cinemeta.strem.io` (504/404); las sirve `cinemeta-catalogs`
// y `v3-cinemeta` solo redirige las rutas de `/catalog/…`. Se pide primero el
// host de catálogos y se conserva el clásico como respaldo por si cambia.
const CINEMETA_CATALOG_BASE = 'https://cinemeta-catalogs.strem.io';
const CINEMETA_CATALOG_FALLBACK = 'https://v3-cinemeta.strem.io';
const CACHE_TTL = 10 * 60_000;
const cache = new Map();
const inflight = new Map();
const PAGE_SIZE = 100;
const FALLBACK_HEDGE_DELAY_MS = 300;

const MOVIE_GENRES = ['Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western'];
const SERIES_GENRES = ['Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western', 'Reality-TV', 'Talk-Show', 'Game-Show'];
// El catálogo «year» de CinemaMeta exige `genre` y ese valor es el año, no un género.
const LAST_YEAR = new Date().getFullYear();
const CATALOG_YEARS = Array.from({ length: 30 }, (_, index) => String(LAST_YEAR - index));

// Listas propias: id local -> ruta de CinemaMeta + nombre visible en Stremio.
// Solo se exponen listas que traen póster, año y sinopsis: sin eso la tarjeta queda vacía.
export const CINEMETA_CATALOGS = [
  {
    type: 'movie', id: 'cm_top', name: 'Películas populares', path: '/top/catalog/movie/top.json',
    extra: [{ name: 'genre', options: MOVIE_GENRES, isRequired: false }, { name: 'skip', isRequired: false }]
  },
  {
    type: 'series', id: 'cm_top', name: 'Series populares', path: '/top/catalog/series/top.json',
    extra: [{ name: 'genre', options: SERIES_GENRES, isRequired: false }, { name: 'skip', isRequired: false }]
  },
  {
    type: 'movie', id: 'cm_year', name: 'Películas recientes', path: '/year/catalog/movie/year.json', genreParam: 'year',
    extra: [{ name: 'genre', options: CATALOG_YEARS, isRequired: true }, { name: 'skip', isRequired: false }]
  },
  {
    type: 'series', id: 'cm_year', name: 'Series recientes', path: '/year/catalog/series/year.json', genreParam: 'year',
    extra: [{ name: 'genre', options: CATALOG_YEARS, isRequired: true }, { name: 'skip', isRequired: false }]
  },
  {
    type: 'movie', id: 'cm_featured', name: 'Películas destacadas', path: '/top/catalog/movie/imdbRating.json',
    extra: [{ name: 'genre', options: MOVIE_GENRES, isRequired: false }, { name: 'skip', isRequired: false }]
  },
  {
    type: 'series', id: 'cm_featured', name: 'Series destacadas', path: '/top/catalog/series/imdbRating.json',
    extra: [{ name: 'genre', options: SERIES_GENRES, isRequired: false }, { name: 'skip', isRequired: false }]
  }
];

// El id de catálogo se repite entre películas y series («cm_top»), así que el índice es por tipo.
const CINEMETA_IDS = new Map(CINEMETA_CATALOGS.map(catalog => [`${catalog.type}:${catalog.id}`, catalog]));

// CinemaMeta sirve miniaturas de MetaHub; se pide la talla media para que el póster no se vea borroso.
function sharpImage(url, id, size) {
  if (typeof url === 'string' && /^https:\/\/[\w.-]+\/[\w./-]+$/.test(url)) {
    return url.replace(/\/poster\/small\//, '/poster/medium/');
  }
  return `https://images.metahub.space/${size}/medium/${id}/img`;
}

function normalizeImdbRating(raw) {
  if (!['number', 'string'].includes(typeof raw)) return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 10) return null;
  const rounded = Number(value.toFixed(1));
  return rounded > 0 ? rounded.toFixed(1) : null;
}

function safeMeta(raw, type) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.imdb_id || '');
  if (!/^tt\d+$/.test(id)) return null;
  const name = String(raw.name || '').trim();
  if (!name) return null;
  const year = String(raw.releaseInfo || raw.year || '').match(/\d{4}/)?.[0];
  const description = typeof raw.description === 'string' ? raw.description.slice(0, 2500) : undefined;
  const genres = Array.isArray(raw.genres)
    ? raw.genres.filter(value => typeof value === 'string').slice(0, 6)
    : Array.isArray(raw.genre) ? raw.genre.filter(value => typeof value === 'string').slice(0, 6) : [];
  const rawTmdbId = Number(raw.moviedb_id ?? raw.tmdb_id ?? raw.tmdbId);
  const tmdbId = Number.isSafeInteger(rawTmdbId) && rawTmdbId > 0 ? rawTmdbId : null;
  // Meta Preview admite imdbRating. Conservar la nota que ya entrega Cinemeta;
  // no confundirla con vote_average de TMDb ni inventar una cuando falta.
  const imdbRating = normalizeImdbRating(raw.imdbRating);
  return {
    id,
    ...(tmdbId ? { tmdbId } : {}),
    type,
    name: name.slice(0, 300),
    poster: sharpImage(raw.poster, id, 'poster'),
    background: sharpImage(raw.background, id, 'background'),
    ...(year ? { releaseInfo: year } : {}),
    ...(imdbRating ? { imdbRating } : {}),
    ...(description ? { description } : {}),
    ...(genres.length ? { genres } : {})
  };
}

export function parseCinemetaCatalog(data, type) {
  const metas = Array.isArray(data?.metas) ? data.metas : [];
  const seen = new Set();
  const items = [];
  for (const raw of metas) {
    const meta = safeMeta(raw, type);
    if (!meta || seen.has(meta.id)) continue;
    seen.add(meta.id);
    items.push(meta);
    if (items.length >= PAGE_SIZE) break;
  }
  return items;
}

async function cached(key, task) {
  const now = Date.now();
  const entry = cache.get(key);
  if (entry && entry.expires > now) {
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }
  if (entry) cache.delete(key);
  if (inflight.has(key)) return inflight.get(key);
  const pending = task().then(value => {
    const completedAt = Date.now();
    cache.delete(key);
    if (cache.size >= 500) {
      for (const [k, item] of cache) {
        if (item.expires <= completedAt) cache.delete(k);
      }
      while (cache.size >= 500) cache.delete(cache.keys().next().value);
    }
    cache.set(key, { value, expires: completedAt + CACHE_TTL });
    return value;
  }).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

export function isCinemetaCatalog(type, catalogId) {
  return CINEMETA_IDS.has(`${type}:${catalogId}`);
}

export function cinemetaCatalogs() {
  return CINEMETA_CATALOGS.map(({ type, id, name, extra }) => ({ type, id, name, extra }));
}

function startCinemetaPageRequest(base, path, type, fetcher) {
  const controller = new AbortController();
  const promise = (async () => {
    const response = await fetchUpstream(fetcher, new URL(`${base}${path}`), {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error(`CinemaMeta HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data?.metas)) throw new Error('Respuesta inválida de CinemaMeta');
    return parseCinemetaCatalog(data, type);
  })();
  const outcome = promise.then(
    value => ({ ok: true, value, base }),
    error => ({ ok: false, error, base })
  );
  return { controller, outcome };
}

async function fetchCinemetaPage(path, type, fetcher) {
  const primary = startCinemetaPageRequest(CINEMETA_CATALOG_BASE, path, type, fetcher);
  let hedgeTimer;
  const hedgeDelay = new Promise(resolve => {
    hedgeTimer = setTimeout(() => resolve(null), FALLBACK_HEDGE_DELAY_MS);
  });
  const first = await Promise.race([primary.outcome, hedgeDelay]);
  if (first) {
    clearTimeout(hedgeTimer);
    if (first.ok) return first.value;
    const fallback = startCinemetaPageRequest(CINEMETA_CATALOG_FALLBACK, path, type, fetcher);
    const result = await fallback.outcome;
    if (result.ok) return result.value;
    throw result.error || first.error;
  }

  // Si el host primario tarda, se prueba el respaldo en paralelo en vez de esperar
  // todo su timeout. Gana la primera respuesta válida; se cancela el otro transporte.
  const fallback = startCinemetaPageRequest(CINEMETA_CATALOG_FALLBACK, path, type, fetcher);
  const firstOutcome = await Promise.race([primary.outcome, fallback.outcome]);
  if (firstOutcome.ok) {
    (firstOutcome.base === CINEMETA_CATALOG_BASE ? fallback : primary).controller.abort();
    return firstOutcome.value;
  }
  const secondOutcome = await (firstOutcome.base === CINEMETA_CATALOG_BASE ? fallback.outcome : primary.outcome);
  if (secondOutcome.ok) {
    (secondOutcome.base === CINEMETA_CATALOG_BASE ? fallback : primary).controller.abort();
    return secondOutcome.value;
  }
  throw secondOutcome.error || firstOutcome.error;
}

export async function warmCinemetaCatalogs(fetcher = runtimeFetch) {
  const currentYear = String(LAST_YEAR);
  return Promise.allSettled(CINEMETA_CATALOGS.map(catalog =>
    getCinemetaCatalog(catalog.type, catalog.id, 0, fetcher, catalog.genreParam === 'year' ? currentYear : null)
  ));
}

/** Una página de catálogo de Cinemeta con su filtro (`genre` o año) y su `skip`. */
async function pedirPaginaDeCatalogo(catalog, filter, offset, type, fetcher) {
  // El tamaño de página no es fijo: según el cliente y el catálogo, Cinemeta
  // puede devolver 20 o hasta 100 fichas. Reenviamos el `skip` exacto que pide
  // Stremio para que la siguiente página empiece donde terminó la anterior.
  return cached(`cinemeta:${catalog.path}:${filter}:${offset}`, async () => {
    const extras = new URLSearchParams();
    if (filter) extras.set('genre', filter);
    if (offset) extras.set('skip', String(offset));
    const extraPath = extras.toString();
    const path = extraPath ? catalog.path.replace(/\.json$/, `/${extraPath}.json`) : catalog.path;
    return fetchCinemetaPage(path, type, fetcher);
  });
}

/**
 * Catálogo por año para **cualquier** año.
 *
 * El manifiesto de Stremio solo puede ofrecer `CATALOG_YEARS` (los últimos 30,
 * porque las opciones de un `extra` son una lista fija), pero Cinemeta publica
 * `/year/catalog/{type}/year/genre=<año>.json` también para 1950. El barrido de
 * años del aportador entra por aquí sin tocar ese contrato.
 */
export async function getCinemetaYearCatalog(type, year, skip = 0, fetcher = runtimeFetch) {
  if (!['movie', 'series'].includes(String(type))) return [];
  const catalog = CINEMETA_IDS.get(`${type}:cm_year`);
  const anio = Number(year);
  const offset = Number(skip);
  if (!catalog) return [];
  if (!Number.isInteger(anio) || anio < 1900 || anio > 2100) return [];
  if (!Number.isInteger(offset) || offset < 0 || offset > 10_000) return [];
  const pagina = await pedirPaginaDeCatalogo(catalog, String(anio), offset, type, fetcher);
  return pagina.slice(0, PAGE_SIZE);
}

export async function getCinemetaCatalog(type, catalogId, skip = 0, fetcher = runtimeFetch, genre = null) {
  const catalog = CINEMETA_IDS.get(`${type}:${catalogId}`);
  const offset = Number(skip);
  if (!catalog || !Number.isInteger(offset) || offset < 0 || offset > 10_000) return [];
  // El catálogo por año necesita un año concreto: si Stremio no envía `genre` se usa el actual.
  const filter = catalog.genreParam === 'year'
    ? (CATALOG_YEARS.includes(String(genre ?? '')) ? String(genre) : String(LAST_YEAR))
    : (typeof genre === 'string' && genre.trim() ? genre.trim().slice(0, 40) : '');
  return (await pedirPaginaDeCatalogo(catalog, filter, offset, type, fetcher)).slice(0, PAGE_SIZE);
}

export function clearCatalogCache() {
  cache.clear();
  inflight.clear();
}
