// Catálogo del addon. Los catálogos «de plataforma» dependen de TMDb (TMDB_API_KEY), pero el
// addon nunca debe quedarse sin catálogo: CinemaMeta publica listas públicas sin clave con las
// mismas fichas IMDb que ya consumimos para los streams, y se usan como base siempre disponible.
const CINEMETA_BASE = 'https://cinemeta-catalogs.strem.io';
const CACHE_TTL = 10 * 60_000;
const cache = new Map();
const inflight = new Map();
const PAGE_SIZE = 20;

// Listas propias: id local -> ruta de CinemaMeta + nombre visible en Stremio.
// Solo se exponen listas que traen póster, año y sinopsis: sin eso la tarjeta queda vacía.
export const CINEMETA_CATALOGS = [
  { type: 'movie', id: 'cm_top', name: 'Películas populares', path: '/top/catalog/movie/top.json', extra: [{ name: 'skip', isRequired: false }] },
  { type: 'series', id: 'cm_top', name: 'Series populares', path: '/top/catalog/series/top.json', extra: [{ name: 'skip', isRequired: false }] },
  { type: 'movie', id: 'cm_featured', name: 'Películas destacadas', path: '/top/catalog/movie/imdbRating.json', extra: [{ name: 'skip', isRequired: false }] },
  { type: 'series', id: 'cm_featured', name: 'Series destacadas', path: '/top/catalog/series/imdbRating.json', extra: [{ name: 'skip', isRequired: false }] }
];

// El id de catálogo se repite entre películas y series («cm_top»), así que el índice es por tipo.
const CINEMETA_IDS = new Map(CINEMETA_CATALOGS.map(catalog => [`${catalog.type}:${catalog.id}`, catalog]));

function safeMeta(raw, type) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.imdb_id || '');
  if (!/^tt\d+$/.test(id)) return null;
  const name = String(raw.name || '').trim();
  if (!name) return null;
  const year = String(raw.releaseInfo || raw.year || '').match(/\d{4}/)?.[0];
  // MetaHub sirve el póster grande de cualquier ficha IMDb; CinemaMeta ya trae su miniatura,
  // así que se usa como respaldo cuando el id no tiene imagen propia.
  const poster = typeof raw.poster === 'string' && /^https:\/\/[\w.-]+\/[\w./-]+$/.test(raw.poster) ? raw.poster : undefined;
  const background = typeof raw.background === 'string' && /^https:\/\/[\w.-]+\/[\w./-]+$/.test(raw.background) ? raw.background : undefined;
  const posterLarge = poster || `https://images.metahub.space/poster/medium/${id}/img`;
  const backgroundLarge = background || `https://images.metahub.space/background/medium/${id}/img`;
  const description = typeof raw.description === 'string' ? raw.description.slice(0, 2500) : undefined;
  const genres = Array.isArray(raw.genres) ? raw.genres.filter(value => typeof value === 'string').slice(0, 6) : undefined;
  return {
    id,
    type,
    name: name.slice(0, 300),
    poster: posterLarge,
    background: backgroundLarge,
    ...(year ? { releaseInfo: year } : {}),
    ...(description ? { description } : {}),
    ...(genres?.length ? { genres } : {})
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
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return entry.value;
  if (inflight.has(key)) return inflight.get(key);
  const pending = task().then(value => {
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, { value, expires: Date.now() + CACHE_TTL });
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

export async function getCinemetaCatalog(type, catalogId, skip = 0, fetcher = fetch) {
  const catalog = CINEMETA_IDS.get(`${type}:${catalogId}`);
  const offset = Number(skip);
  if (!catalog || !Number.isInteger(offset) || offset < 0 || offset > 1000) return [];
  // `skip` no es múltiplo de 20 en todas las peticiones: se pide la página que lo contiene.
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const from = offset % PAGE_SIZE;
  let items;
  try {
    items = await cached(`cinemeta:${catalog.path}:${page}`, async () => {
      const url = new URL(`${CINEMETA_BASE}${catalog.path}`);
      url.searchParams.set('skip', String((page - 1) * PAGE_SIZE));
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`CinemaMeta HTTP ${response.status}`);
      return parseCinemetaCatalog(await response.json(), type);
    });
  } catch {
    // Un fallo puntual de CinemaMeta no debe romper la app: el catálogo simplemente queda vacío.
    return [];
  }
  return items.slice(from, from + PAGE_SIZE);
}

export function clearCatalogCache() {
  cache.clear();
  inflight.clear();
}
