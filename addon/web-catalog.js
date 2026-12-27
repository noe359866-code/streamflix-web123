import { runtimeFetch } from './compat.js';
import { sendJsonPayload } from './http-payload.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';
import { openPosterDbWorkImages } from './web-torrents.js';

/*
 * Catálogo de portada en directo desde TMDB.
 *
 * La credencial vive solo en el servidor (TMDB_API_KEY o
 * TMDB_READ_ACCESS_TOKEN, como secreto del Worker): el navegador pide
 * `/api/catalog` y recibe las listas ya normalizadas — tendencias,
 * películas populares, series mejor valoradas y próximos estrenos —
 * con carátulas, notas, fechas y sinopsis. Nada de datos de ejemplo.
 */

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache = { expiresAt: 0, promise: null, value: null };

const SECTION_DEFS = [
  { key: 'trending', path: '/trending/all/day?language=es-ES&page=1', forcedType: null },
  { key: 'popularMovies', path: '/movie/popular?language=es-ES&page=1', forcedType: 'movie' },
  { key: 'topRatedTv', path: '/tv/top_rated?language=es-ES&page=1', forcedType: 'tv' },
  { key: 'upcoming', path: '/movie/upcoming?language=es-ES&page=1', forcedType: 'movie' }
];
const SECTION_LIMIT = 20;

function safeImagePath(value) {
  return typeof value === 'string' && value.startsWith('/') && value.length <= 200 && !value.includes('..')
    ? value
    : null;
}

function normalizeItem(raw, forcedType) {
  if (!raw || !Number.isSafeInteger(raw.id) || raw.id <= 0) return null;
  const type = forcedType || raw.media_type;
  if (type !== 'movie' && type !== 'tv') return null;
  const title = String(raw.title || raw.name || '').trim().slice(0, 200);
  if (!title) return null;
  const dateText = String(raw.release_date || raw.first_air_date || '').slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? dateText : null;
  // Carátula principal: OpenPosterDB (clave pública, diseño con insignias)
  // construida solo con el ID de TMDB; `posterPath`/`backdropPath` quedan
  // como respaldo TMDB en el cliente si OpenPosterDB no responde.
  const opdb = openPosterDbWorkImages({ type, imdbId: null, tmdbId: raw.id });
  return {
    id: raw.id,
    title,
    type,
    rating: Number.isFinite(raw.vote_average) ? Math.round(raw.vote_average * 10) / 10 : 0,
    year: date ? Number(date.slice(0, 4)) : null,
    date,
    posterUrl: opdb?.poster || null,
    backdropUrl: opdb?.backdrop || null,
    posterPath: safeImagePath(raw.poster_path),
    backdropPath: safeImagePath(raw.backdrop_path),
    overview: String(raw.overview || '').trim().slice(0, 600)
  };
}

/*
 * Proveedores de streaming de cada destacado (hero), leídos de
 * `watch_providers` de TMDB (región ES → MX → US). Solo son 5 fichas
 * y cada fallo se degrada a «sin proveedores»: nunca tumba el catálogo.
 * Los logos llegan como ruta TMDB; el cliente los pide en w154.
 */
function normalizeProviders(detail) {
  const results = detail?.watch_providers?.results;
  if (!results || typeof results !== 'object') return [];
  const bucket = results.ES || results.MX || results.US || Object.values(results)[0];
  const flatrate = Array.isArray(bucket?.flatrate) ? bucket.flatrate : [];
  const seen = new Set();
  const providers = [];
  for (const raw of flatrate) {
    if (!raw || !Number.isSafeInteger(raw.provider_id) || seen.has(raw.provider_id)) continue;
    const logoPath = safeImagePath(raw.logo_path);
    const name = String(raw.provider_name || '').trim().slice(0, 80);
    if (!logoPath || !name) continue;
    seen.add(raw.provider_id);
    providers.push({ id: raw.provider_id, name, logoPath });
    if (providers.length >= 4) break;
  }
  return providers;
}

/*
 * Logo del título (la imagen PNG que Cinejoy/CineHax ponen sobre el
 * backdrop en vez del texto): se elige en español, luego inglés, luego
 * sin idioma. Llega como ruta TMDB; el cliente lo pide en w500.
 */
function normalizeLogo(detail) {
  const logos = Array.isArray(detail?.images?.logos) ? detail.images.logos : [];
  if (!logos.length) return null;
  const pick = logos.find(logo => logo?.iso_639_1 === 'es')
    || logos.find(logo => logo?.iso_639_1 === 'en')
    || logos.find(logo => !logo?.iso_639_1)
    || logos[0];
  return safeImagePath(pick?.file_path);
}

async function fetchHeroDetails(heroItems, { fetcher, env }) {
  await Promise.all(heroItems.map(async item => {
    item.providers = [];
    item.logoPath = null;
    item.genres = [];
    try {
      const detail = await requestTmdb(`/${item.type}/${item.id}?append_to_response=watch_providers,images&include_image_language=es,en,null&language=es-ES`, fetcher, env);
      item.providers = normalizeProviders(detail);
      item.logoPath = normalizeLogo(detail);
      item.genres = Array.isArray(detail?.genres)
        ? detail.genres
          .map(genre => String(genre?.name || '').trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 3)
        : [];
    } catch {
      item.providers = [];
      item.logoPath = null;
      item.genres = [];
    }
  }));
}

export async function getHomeCatalog({ fetcher = runtimeFetch, env = process.env } = {}) {
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  if (cache.value && cache.expiresAt > Date.now()) return cache.value;
  if (cache.promise) return cache.promise;

  cache.promise = (async () => {
    const entries = await Promise.all(SECTION_DEFS.map(async section => {
      const data = await requestTmdb(section.path, fetcher, env);
      const results = Array.isArray(data?.results) ? data.results : [];
      const items = results
        .slice(0, SECTION_LIMIT)
        .map(raw => normalizeItem(raw, section.forcedType))
        .filter(Boolean);
      return [section.key, items];
    }));
    const sections = Object.fromEntries(entries);
    const hero = (sections.trending || []).slice(0, 5);
    await fetchHeroDetails(hero, { fetcher, env });
    const value = { hero, sections };
    cache = { expiresAt: Date.now() + CACHE_TTL_MS, promise: null, value };
    return value;
  })();

  try {
    return await cache.promise;
  } catch (error) {
    cache = { expiresAt: 0, promise: null, value: null };
    throw error;
  }
}

/** Maneja `GET /api/catalog`; devuelve false para otras rutas. */
export async function handleWebCatalogRequest(req, res, url, { fetcher = runtimeFetch, env = process.env } = {}) {
  if (url.pathname !== '/api/catalog') return false;
  const method = req.method || 'GET';
  const base = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
  if (method === 'OPTIONS') {
    await sendJsonPayload(req, res, 204, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, '', method);
    return true;
  }
  if (!['GET', 'HEAD'].includes(method)) {
    await sendJsonPayload(req, res, 405, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: 'Método no permitido', code: 'METHOD_NOT_ALLOWED' }), method);
    return true;
  }
  try {
    const data = await getHomeCatalog({ fetcher, env });
    await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', ...data }), method);
  } catch (error) {
    const notConfigured = error?.code === 'TMDB_NOT_CONFIGURED';
    await sendJsonPayload(req, res, notConfigured ? 503 : 502, { ...base, 'Cache-Control': 'no-store' }, JSON.stringify({
      ok: false,
      error: notConfigured
        ? 'El catálogo necesita la credencial de TMDb en el servidor (TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN).'
        : 'No se pudo obtener el catálogo de TMDb.',
      code: notConfigured ? 'TMDB_NOT_CONFIGURED' : 'TMDB_UPSTREAM_ERROR'
    }), method);
  }
  return true;
}
