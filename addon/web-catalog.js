import { runtimeFetch } from './compat.js';
import { sendJsonPayload } from './http-payload.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';
import { getCinemetaMetadata } from './cinemeta-meta.js';
import { openPosterDbWorkImages, safePosterUrl } from './web-torrents.js';

/*
 * Catálogo de portada en directo desde TMDB.
 *
 * La credencial vive solo en el servidor (TMDB_API_KEY o
 * TMDB_READ_ACCESS_TOKEN, como secreto del Worker): el navegador pide
 * `/api/catalog` y recibe las listas ya normalizadas — tendencias,
 * películas populares, series mejor valoradas, próximos estrenos y las listas
 * de series y anime que alimentan /tv y /anime — con carátulas, notas, fechas
 * y sinopsis. Con `type` e `id` devuelve una ficha individual para las rutas
 * limpias. Nada de datos de ejemplo.
 */

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache = { expiresAt: 0, promise: null, value: null };

const SECTION_DEFS = [
  { key: 'trending', path: '/trending/all/day?language=es-ES&page=1', forcedType: null },
  { key: 'popularMovies', path: '/movie/popular?language=es-ES&page=1', forcedType: 'movie' },
  { key: 'topRatedTv', path: '/tv/top_rated?language=es-ES&page=1', forcedType: 'tv' },
  { key: 'upcoming', path: '/movie/upcoming?language=es-ES&page=1', forcedType: 'movie' },
  // Series y anime: las páginas /tv y /anime se construyen con las mismas
  // listas de TMDb, sin datos de demostración.
  { key: 'popularTv', path: '/tv/popular?language=es-ES&page=1', forcedType: 'tv' },
  { key: 'trendingTv', path: '/trending/tv/day?language=es-ES&page=1', forcedType: 'tv' },
  { key: 'airingNow', path: '/tv/airing_today?language=es-ES&page=1', forcedType: 'tv' },
  { key: 'popularAnime', path: '/discover/tv?language=es-ES&with_genres=16&with_original_language=ja&sort_by=popularity.desc&page=1', forcedType: 'tv' },
  // Cartelera: lo que está en cines ahora y lo mejor valorado del catálogo.
  { key: 'nowPlaying', path: '/movie/now_playing?language=es-ES&page=1', forcedType: 'movie' },
  { key: 'topRatedMovies', path: '/movie/top_rated?language=es-ES&page=1', forcedType: 'movie' }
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
  // construida solo con el ID de TMDB; `posterPath` queda como respaldo TMDB
  // en el cliente si OpenPosterDB no responde (títulos sin cobertura en
  // OPDB). El fondo de las listas NO es de OpenPosterDB: sin IMDb aquí (las
  // listas de TMDB no traen `external_ids`) no hay Cinemeta por título, así
  // que el fondo es el oficial de TMDB vía `backdropPath` y el cliente pide
  // el tamaño que necesita; la ficha sí lo pide a Cinemeta por IMDb.
  const opdb = openPosterDbWorkImages({ type, imdbId: null, tmdbId: raw.id });
  const backdropPath = safeImagePath(raw.backdrop_path);
  return {
    id: raw.id,
    title,
    type,
    rating: Number.isFinite(raw.vote_average) ? Math.round(raw.vote_average * 10) / 10 : 0,
    year: date ? Number(date.slice(0, 4)) : null,
    date,
    posterUrl: opdb?.poster || null,
    backdropUrl: null,
    backdropSource: backdropPath ? 'tmdb' : null,
    posterPath: safeImagePath(raw.poster_path),
    backdropPath,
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
 * Logo del título sobre el backdrop cuando TMDb lo publica: se elige en
 * español, luego inglés y luego sin idioma. Llega como ruta TMDB; el cliente
 * lo pide en w500.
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
          .map(genre => genreNameEs(genre?.id, genre?.name))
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

/* Últimos episodios emitidos de una lista de series: TMDb no los incluye en
   las listas, así que se piden las fichas y se lee `last_episode_to_air`.
   Un fallo por serie deja esa tarjeta sin episodio, nunca rompe la portada. */
async function fetchLatestEpisodes(items, { fetcher, env }) {
  await Promise.all(items.map(async item => {
    item.lastEpisode = null;
    if (!item || item.type !== 'tv' || !item.id) return;
    try {
      const detail = await requestTmdb(`/tv/${item.id}?language=es-ES`, fetcher, env);
      const last = detail?.last_episode_to_air;
      const season = Number(last?.season_number);
      const episode = Number(last?.episode_number);
      if (!Number.isSafeInteger(season) || season < 0 || !Number.isSafeInteger(episode) || episode < 1) return;
      const airDate = /^\d{4}-\d{2}-\d{2}$/.test(String(last?.air_date || '')) ? String(last.air_date) : null;
      item.lastEpisode = { season, episode, airDate };
    } catch {
      item.lastEpisode = null;
    }
  }));
}

function normalizeCast(detail) {
  const cast = Array.isArray(detail?.credits?.cast) ? detail.credits.cast : [];
  const people = [];
  const seen = new Set();
  for (const person of cast) {
    const personId = Number(person?.id);
    const name = String(person?.name || '').trim().slice(0, 100);
    if (!Number.isSafeInteger(personId) || personId <= 0 || !name || seen.has(personId)) continue;
    const profilePath = safeImagePath(person?.profile_path);
    seen.add(personId);
    people.push({
      personId,
      name,
      character: String(person?.character || '').trim().slice(0, 100) || null,
      photo: profilePath ? `https://image.tmdb.org/t/p/w185${profilePath}` : null
    });
    if (people.length >= 12) break;
  }
  return people;
}

/* TMDb devuelve los géneros exclusivos de TV sin traducir («Sci-Fi & Fantasy»)
   y los idiomas siempre en inglés («English»). Se traducen por id y por ISO,
   manteniendo el nombre de TMDb si el código no está en la tabla. */
const GENRES_ES = {
  28: 'Acción', 12: 'Aventura', 16: 'Animación', 35: 'Comedia', 80: 'Crimen',
  99: 'Documental', 18: 'Drama', 10751: 'Familia', 14: 'Fantasía', 36: 'Historia',
  27: 'Terror', 10402: 'Música', 9648: 'Misterio', 10749: 'Romance',
  878: 'Ciencia ficción', 10770: 'Película de TV', 53: 'Suspense', 10752: 'Guerra',
  37: 'Western', 10759: 'Acción y aventura', 10762: 'Infantil', 10763: 'Noticias',
  10764: 'Telerrealidad', 10765: 'Ciencia ficción y fantasía', 10766: 'Telenovela',
  10767: 'Programa de entrevistas', 10768: 'Guerra y política'
};

const LANGUAGES_ES = {
  es: 'Español', en: 'Inglés', fr: 'Francés', de: 'Alemán', it: 'Italiano',
  pt: 'Portugués', ja: 'Japonés', ko: 'Coreano', zh: 'Chino', ru: 'Ruso',
  hi: 'Hindi', ar: 'Árabe', tr: 'Turco', pl: 'Polaco', nl: 'Neerlandés',
  sv: 'Sueco', da: 'Danés', no: 'Noruego', fi: 'Finés', he: 'Hebreo',
  th: 'Tailandés', id: 'Indonesio', cs: 'Checo', hu: 'Húngaro', uk: 'Ucraniano',
  el: 'Griego', ro: 'Rumano', fa: 'Persa', vi: 'Vietnamita', ca: 'Catalán',
  eu: 'Euskera', gl: 'Gallego', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam',
  tl: 'Tagalo', ms: 'Malayo'
};

function genreNameEs(id, fallback) {
  const key = Number(id);
  const translated = Number.isSafeInteger(key) ? GENRES_ES[key] : '';
  const name = translated || String(fallback || '').trim();
  return name.slice(0, 40);
}

function languageNameEs(iso, fallback) {
  const key = String(iso || '').trim().toLowerCase().slice(0, 5);
  const translated = LANGUAGES_ES[key] || LANGUAGES_ES[key.split('-')[0]] || '';
  const name = translated || String(fallback || '').trim();
  return name.slice(0, 60);
}

function normalizeLanguages(detail) {
  const languages = Array.isArray(detail?.spoken_languages) ? detail.spoken_languages : [];
  const seen = new Set();
  const names = [];
  for (const language of languages) {
    const name = languageNameEs(language?.iso_639_1, language?.name || language?.english_name);
    const key = name.toLocaleLowerCase('es');
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= 3) break;
  }
  return names;
}

/*
 * Dirección de la ficha, con el mismo criterio que la referencia: en
 * películas el director (créditos), en series sus creadores. Máximo dos
 * nombres; sin datos, null (nunca se inventa).
 */
function normalizeDirector(detail, type) {
  const names = [];
  const seen = new Set();
  const push = value => {
    const name = String(value || '').trim().slice(0, 100);
    const key = name.toLocaleLowerCase('es');
    if (!name || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  if (type === 'tv' && Array.isArray(detail?.created_by)) {
    for (const creator of detail.created_by) push(creator?.name);
  }
  const crew = Array.isArray(detail?.credits?.crew) ? detail.credits.crew : [];
  const wantedJob = type === 'tv' ? 'Creator' : 'Director';
  for (const person of crew) {
    if (person?.job === wantedJob) push(person?.name);
  }
  return names.length ? names.slice(0, 2).join(', ') : null;
}

/*
 * Clasificación por edades (el recuadro «R» de la ficha de referencia):
 * películas desde release_dates (prefiere estreno en sala) y series desde
 * content_ratings, con preferencia ES → MX → US. Token corto validado.
 */
function normalizeCertification(detail, type) {
  const valid = value => {
    const text = String(value || '').trim().slice(0, 12);
    return /^[A-Za-z0-9 .+-]+$/.test(text) ? text : '';
  };
  if (type === 'tv') {
    const entries = Array.isArray(detail?.content_ratings?.results) ? detail.content_ratings.results : [];
    for (const region of ['ES', 'MX', 'US']) {
      const found = entries.find(entry => entry?.iso_3166_1 === region);
      const rating = valid(found?.rating);
      if (rating) return rating;
    }
    const any = entries.find(entry => valid(entry?.rating));
    return valid(any?.rating) || null;
  }
  const regions = Array.isArray(detail?.release_dates?.results) ? detail.release_dates.results : [];
  for (const region of ['ES', 'MX', 'US']) {
    const match = regions.find(entry => entry?.iso_3166_1 === region);
    const releases = Array.isArray(match?.release_dates) ? match.release_dates : [];
    const theatrical = releases.find(release => Number(release?.type) === 3 && valid(release?.certification));
    const found = theatrical || releases.find(release => valid(release?.certification));
    const certification = valid(found?.certification);
    if (certification) return certification;
  }
  return null;
}

/* Logos de las productoras, como la fila de logos de la referencia. Solo
 * compañías con logo publicado; sin logo no se pinta nada. */
function normalizeCompanies(detail) {
  const raw = Array.isArray(detail?.production_companies) ? detail.production_companies : [];
  const companies = [];
  for (const company of raw) {
    const name = String(company?.name || '').trim().slice(0, 80);
    const logoPath = safeImagePath(company?.logo_path);
    if (!name || !logoPath) continue;
    companies.push({ name, logoPath });
    if (companies.length >= 5) break;
  }
  return companies;
}

/* Saga a la que pertenece la obra (`belongs_to_collection`): sólo la
 * referencia (id, nombre y arte). Las películas de la saga se piden en su
 * propia página /collection/:id, así la ficha no añade otra llamada a TMDb. */
function normalizeCollectionRef(raw) {
  const id = Number(raw?.id);
  const name = String(raw?.name || '').trim().slice(0, 120);
  if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647 || !name) return null;
  return {
    id,
    name,
    posterPath: safeImagePath(raw?.poster_path),
    backdropPath: safeImagePath(raw?.backdrop_path)
  };
}

function normalizeRecommendations(detail, type, currentId) {
  const results = Array.isArray(detail?.recommendations?.results) ? detail.recommendations.results : [];
  const seen = new Set();
  const recommendations = [];
  for (const raw of results) {
    const item = normalizeItem(raw, type);
    if (!item || item.id === currentId || seen.has(item.id)) continue;
    seen.add(item.id);
    recommendations.push({
      id: item.id,
      title: item.title,
      type: item.type,
      rating: item.rating,
      year: item.year,
      date: item.date,
      posterPath: item.posterPath,
      posterUrl: item.posterUrl,
      // Fondo ancho para las tarjetas «Más como esta» de la ficha.
      backdropPath: item.backdropPath,
      backdropUrl: item.backdropUrl,
      backdropSource: item.backdropSource
    });
    if (recommendations.length >= 12) break;
  }
  return recommendations;
}

function normalizeDetail(raw, type) {
  const base = normalizeItem(raw, type);
  if (!base) return null;
  // Géneros con su ID de TMDb (nombre e id alineados): el cliente enlaza cada
  // género a su página de categoría filtrada. Sin nombre o sin id no se lista.
  const genrePairs = (Array.isArray(raw?.genres) ? raw.genres : [])
    .map(genre => {
      const id = Number(genre?.id);
      return {
        id: Number.isSafeInteger(id) && id > 0 ? id : null,
        name: genreNameEs(id, genre?.name)
      };
    })
    .filter(genre => genre.name)
    .slice(0, 8);
  const external = raw?.external_ids && typeof raw.external_ids === 'object' ? raw.external_ids : {};
  const imdbId = /^tt\d{1,14}$/i.test(String(external.imdb_id || '')) ? String(external.imdb_id).toLowerCase() : null;
  const runtime = Number(raw?.runtime || raw?.episode_run_time?.[0]);
  return {
    ...base,
    tmdbId: raw.id,
    imdbId,
    runtimeMinutes: Number.isSafeInteger(runtime) && runtime > 0 && runtime <= 1440 ? runtime : null,
    genres: genrePairs.map(genre => genre.name),
    genreIds: genrePairs.map(genre => genre.id),
    tagline: String(raw?.tagline || '').trim().replace(/\s+/g, ' ').slice(0, 200) || null,
    // Estado y temporadas que publica TMDb (la meta de la referencia los muestra).
    status: String(raw?.status || '').trim().slice(0, 40) || null,
    seasonsCount: Number.isSafeInteger(raw?.number_of_seasons) && raw.number_of_seasons > 0 && raw.number_of_seasons <= 999
      ? raw.number_of_seasons
      : null,
    providers: normalizeProviders(raw),
    logoPath: normalizeLogo(raw),
    // Datos de la ficha estilo referencia: dirección, clasificación,
    // votos, presupuesto/ingresos y logos de producción. Todo null/vacío
    // cuando TMDb no lo publica; nunca estimado.
    director: normalizeDirector(raw, type),
    certification: normalizeCertification(raw, type),
    voteCount: Number.isSafeInteger(raw?.vote_count) && raw.vote_count > 0 ? raw.vote_count : null,
    budget: Number.isSafeInteger(raw?.budget) && raw.budget > 0 ? raw.budget : null,
    revenue: Number.isSafeInteger(raw?.revenue) && raw.revenue > 0 ? raw.revenue : null,
    companies: normalizeCompanies(raw),
    cast: normalizeCast(raw),
    languages: normalizeLanguages(raw),
    collection: normalizeCollectionRef(raw?.belongs_to_collection),
    recommendations: normalizeRecommendations(raw, type, raw.id)
  };
}

/* Episodios de una temporada real de TMDb (still, título, sinopsis, fecha
   y duración tal como los publica). Sin datos inventados: lo que TMDb no
   publica queda vacío o null y la interfaz lo omite. */
function normalizeEpisodes(raw) {
  const rows = Array.isArray(raw?.episodes) ? raw.episodes : [];
  const episodes = [];
  for (const episode of rows) {
    const number = Number(episode?.episode_number);
    if (!Number.isSafeInteger(number) || number <= 0) continue;
    const runtime = Number(episode?.runtime);
    episodes.push({
      number,
      title: String(episode?.name || '').trim().slice(0, 200) || `Episodio ${number}`,
      overview: String(episode?.overview || '').trim().replace(/\s+/g, ' ').slice(0, 600),
      stillPath: typeof episode?.still_path === 'string' && episode.still_path.startsWith('/')
        ? episode.still_path.slice(0, 200)
        : null,
      airDate: /^\d{4}-\d{2}-\d{2}$/.test(episode?.air_date || '') ? episode.air_date : null,
      runtimeMinutes: Number.isSafeInteger(runtime) && runtime > 0 && runtime <= 1440 ? runtime : null,
      voteAverage: Number.isFinite(episode?.vote_average) && episode.vote_average > 0
        ? Math.round(episode.vote_average * 10) / 10
        : null
    });
    if (episodes.length >= 100) break;
  }
  return episodes.sort((a, b) => a.number - b.number);
}

/* Ficha individual para la ruta limpia /torrent/:tipo/:id. Se obtiene de
   TMDb con la misma credencial de servidor que el catálogo; no hay una
   lista o una ficha fabricada en el navegador. */
export async function getCatalogItem({ type, id, season, fetcher = runtimeFetch, env = process.env } = {}) {
  const tmdbType = type === 'tv' || type === 'series' ? 'tv' : type === 'movie' ? 'movie' : null;
  const numericId = Number(id);
  if (!tmdbType || !Number.isSafeInteger(numericId) || numericId <= 0 || numericId > 2_147_483_647) {
    const error = new Error('Tipo o identificador de TMDb no válido');
    error.code = 'INVALID_CATALOG_ITEM';
    error.status = 400;
    throw error;
  }
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  let raw;
  try {
    const ageRatings = tmdbType === 'tv' ? 'content_ratings' : 'release_dates';
    raw = await requestTmdb(`/${tmdbType}/${numericId}?append_to_response=credits,watch_providers,images,external_ids,recommendations,${ageRatings}&include_image_language=es,en,null&language=es-ES`, fetcher, env);
  } catch (error) {
    if (error?.status === 404 && !error.code) error.code = 'CATALOG_ITEM_NOT_FOUND';
    throw error;
  }
  const item = normalizeDetail(raw, tmdbType);
  if (!item || item.id !== numericId) {
    const error = new Error('La ficha de TMDb no está disponible');
    error.code = 'CATALOG_ITEM_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  // Fondo de la ficha: Cinemeta por IMDb (MetaHub) cuando la obra lo trae,
  // con el backdrop oficial de TMDB (w1280) como respaldo; si Cinemeta falla
  // o no trae fondo, manda TMDB. Nunca OpenPosterDB para el fondo ni un fondo
  // inventado: sin ambas fuentes, `backdropUrl` queda null.
  const tmdbBackdrop = item.backdropPath ? `https://image.tmdb.org/t/p/w1280${item.backdropPath}` : null;
  let cinemetaBackdrop = null;
  if (item.imdbId) {
    try {
      const [meta] = await getCinemetaMetadata(tmdbType === 'tv' ? 'series' : 'movie', item.imdbId, fetcher);
      const echoed = String(meta?.imdb_id || meta?.id || '').toLowerCase();
      if (echoed === item.imdbId) cinemetaBackdrop = safePosterUrl(meta.background || meta.backdrop);
    } catch { /* degradado al fondo de TMDB */ }
  }
  item.backdropUrl = cinemetaBackdrop || tmdbBackdrop;
  item.backdropSource = cinemetaBackdrop ? 'cinemeta' : tmdbBackdrop ? 'tmdb' : null;
  item.backdropFallbackUrl = cinemetaBackdrop && tmdbBackdrop && tmdbBackdrop !== cinemetaBackdrop ? tmdbBackdrop : null;
  // Episodios de la temporada pedida (solo series): si TMDb no publica esa
  // temporada, la ficha sigue valiendo con la lista vacía; no se inventa.
  const seasonNumber = Number(season);
  if (tmdbType === 'tv' && Number.isSafeInteger(seasonNumber) && seasonNumber >= 0 && seasonNumber <= 999) {
    item.seasonNumber = seasonNumber;
    item.episodes = [];
    try {
      const seasonRaw = await requestTmdb(`/tv/${numericId}/season/${seasonNumber}?language=es-ES`, fetcher, env);
      item.episodes = normalizeEpisodes(seasonRaw);
    } catch { /* la ficha se sirve igual, sin sección de episodios */ }
  }
  return item;
}

/* Saga de TMDb (`/collection/:id`): nombre, sinopsis y películas reales en el
   orden de estreno. Se pide sólo al abrir /collection/:id, nunca desde la
   ficha de una obra. */
export async function getCatalogCollection({ id, fetcher = runtimeFetch, env = process.env } = {}) {
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0 || numericId > 2_147_483_647) {
    const error = new Error('Identificador de saga no válido');
    error.code = 'INVALID_CATALOG_ITEM';
    error.status = 400;
    throw error;
  }
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  let raw;
  try {
    raw = await requestTmdb(`/collection/${numericId}?language=es-ES`, fetcher, env);
  } catch (error) {
    if (error?.status === 404 && !error.code) error.code = 'CATALOG_ITEM_NOT_FOUND';
    throw error;
  }
  const name = String(raw?.name || '').trim().slice(0, 160);
  if (!name) {
    const error = new Error('La saga de TMDb no está disponible');
    error.code = 'CATALOG_ITEM_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  const seen = new Set();
  const parts = (Array.isArray(raw?.parts) ? raw.parts : [])
    .map(part => {
      const item = normalizeItem(part, 'movie');
      if (!item || item.id === numericId || seen.has(item.id)) return null;
      seen.add(item.id);
      return {
        id: item.id,
        title: item.title,
        year: item.year,
        date: item.date,
        rating: item.rating,
        overview: item.overview,
        posterPath: item.posterPath,
        posterUrl: item.posterUrl,
        backdropPath: item.backdropPath
      };
    })
    .filter(Boolean)
    // Orden de la saga: por fecha de estreno; las sin fecha, al final.
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
    .slice(0, 60);
  return {
    id: numericId,
    name,
    overview: String(raw?.overview || '').trim().replace(/\s+/g, ' ').slice(0, 1200),
    posterPath: safeImagePath(raw?.poster_path),
    backdropPath: safeImagePath(raw?.backdrop_path),
    parts
  };
}

/* Catálogo de una plataforma de streaming en TMDb (`with_watch_providers`):
   los títulos que esa plataforma publica en la región, ordenados por
   popularidad. Se prueba ES y, si no devuelve nada, US. Sin credencial se
   responde el mismo error real que el resto del catálogo. */
export async function getCatalogByProvider({ type, providerId, fetcher = runtimeFetch, env = process.env } = {}) {
  const tmdbType = type === 'tv' ? 'tv' : type === 'movie' ? 'movie' : null;
  if (!tmdbType || !Number.isSafeInteger(providerId) || providerId <= 0 || providerId > 99999) {
    const error = new Error('Plataforma o tipo no válido');
    error.code = 'INVALID_CATALOG_ITEM';
    error.status = 400;
    throw error;
  }
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  const discover = region => requestTmdb(
    `/discover/${tmdbType}?with_watch_providers=${providerId}&watch_region=${region}&language=es-ES&sort_by=popularity.desc&page=1`,
    fetcher,
    env
  );
  let raw = await discover('ES');
  let rows = Array.isArray(raw?.results) ? raw.results : [];
  if (!rows.length) {
    raw = await discover('US');
    rows = Array.isArray(raw?.results) ? raw.results : [];
  }
  const items = rows
    .map(row => normalizeItem(row, tmdbType))
    .filter(Boolean)
    .slice(0, 20);
  return { type: tmdbType, provider: providerId, items };
}

/* Catálogo de un género en TMDb (`with_genres`), por popularidad: es el
   destino de los enlaces de género de la ficha y de las pastillas de las
   páginas de categoría. */
export async function getCatalogByGenre({ type, genreId, fetcher = runtimeFetch, env = process.env } = {}) {
  const tmdbType = type === 'tv' ? 'tv' : type === 'movie' ? 'movie' : null;
  if (!tmdbType || !Number.isSafeInteger(genreId) || genreId <= 0 || genreId > 99999) {
    const error = new Error('Género o tipo no válido');
    error.code = 'INVALID_CATALOG_ITEM';
    error.status = 400;
    throw error;
  }
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  const raw = await requestTmdb(
    `/discover/${tmdbType}?with_genres=${genreId}&language=es-ES&sort_by=popularity.desc&page=1`,
    fetcher,
    env
  );
  const rows = Array.isArray(raw?.results) ? raw.results : [];
  const items = rows
    .map(row => normalizeItem(row, tmdbType))
    .filter(Boolean)
    .slice(0, 20);
  return { type: tmdbType, genre: genreId, items };
}

/* Persona (reparto) de TMDb: ficha con biografía y créditos de actuación
   publicados. Es el destino interno de los nombres del reparto. */
function normalizePerson(raw) {
  const id = Number(raw?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const name = String(raw?.name || '').trim().slice(0, 120);
  if (!name) return null;
  const yearOf = date => (/^\d{4}-\d{2}-\d{2}$/.test(date || '') ? Number(date.slice(0, 4)) : null);
  const credits = [];
  const seen = new Set();
  const cast = Array.isArray(raw?.combined_credits?.cast) ? raw.combined_credits.cast : [];
  const sorted = cast
    .filter(credit => credit && Number.isSafeInteger(Number(credit.id)) && Number(credit.id) > 0)
    .sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
  for (const credit of sorted) {
    const type = credit.media_type === 'tv' ? 'tv' : credit.media_type === 'movie' ? 'movie' : null;
    if (!type) continue;
    const key = `${type}:${Number(credit.id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = String(credit.title || credit.name || '').trim().slice(0, 200);
    if (!title) continue;
    const date = String(credit.release_date || credit.first_air_date || '');
    credits.push({
      id: Number(credit.id),
      type,
      title,
      year: yearOf(date),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      posterPath: safeImagePath(credit.poster_path),
      character: String(credit.character || '').trim().slice(0, 100) || null
    });
    if (credits.length >= 30) break;
  }
  return {
    id,
    name,
    profilePath: safeImagePath(raw.profile_path),
    biography: String(raw.biography || '').trim().replace(/\s+/g, ' ').slice(0, 2000) || null,
    birthday: /^\d{4}-\d{2}-\d{2}$/.test(raw?.birthday || '') ? raw.birthday : null,
    deathday: /^\d{4}-\d{2}-\d{2}$/.test(raw?.deathday || '') ? raw.deathday : null,
    placeOfBirth: String(raw?.place_of_birth || '').trim().slice(0, 120) || null,
    knownForDepartment: String(raw?.known_for_department || '').trim().slice(0, 60) || null,
    credits
  };
}

export async function getCatalogPerson({ id, fetcher = runtimeFetch, env = process.env } = {}) {
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0 || numericId > 2_147_483_647) {
    const error = new Error('Identificador de persona no válido');
    error.code = 'INVALID_CATALOG_ITEM';
    error.status = 400;
    throw error;
  }
  if (!hasTmdbCredentials(env)) {
    const error = new Error('Falta la credencial de TMDb en el servidor');
    error.code = 'TMDB_NOT_CONFIGURED';
    error.status = 503;
    throw error;
  }
  let raw;
  try {
    raw = await requestTmdb(`/person/${numericId}?append_to_response=combined_credits&language=es-ES`, fetcher, env);
  } catch (error) {
    if (error?.status === 404 && !error.code) error.code = 'CATALOG_ITEM_NOT_FOUND';
    throw error;
  }
  const person = normalizePerson(raw);
  if (!person || person.id !== numericId) {
    const error = new Error('La persona no está disponible en TMDb');
    error.code = 'CATALOG_ITEM_NOT_FOUND';
    error.status = 404;
    throw error;
  }
  return person;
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
    // Filas por plataforma («Popular en Netflix/Disney+»): si su discover
    // falla, la portada sigue sirviéndose con el resto de secciones.
    sections.popularNetflix = [];
    sections.popularDisney = [];
    try {
      const [netflix, disney] = await Promise.all([
        getCatalogByProvider({ type: 'movie', providerId: 8, fetcher, env }),
        getCatalogByProvider({ type: 'movie', providerId: 337, fetcher, env })
      ]);
      sections.popularNetflix = netflix.items;
      sections.popularDisney = disney.items;
    } catch { /* degradado a sin filas de plataforma */ }
    const hero = (sections.trending || []).slice(0, 5);
    await fetchHeroDetails(hero, { fetcher, env });
    // «Series al día»: la fila lleva el último episodio emitido (T2 E3 · fecha).
    await fetchLatestEpisodes(sections.airingNow || [], { fetcher, env });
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
  const hasDetailQuery = url.searchParams.has('type') || url.searchParams.has('id');
  try {
    if (url.searchParams.has('provider')) {
      const rawProvider = url.searchParams.get('provider') || '';
      const providerType = url.searchParams.get('type') || 'movie';
      if (!/^\d{1,5}$/.test(rawProvider) || (providerType !== 'movie' && providerType !== 'tv')) {
        throw Object.assign(new Error('Plataforma o tipo no válido'), { code: 'INVALID_CATALOG_ITEM', status: 400 });
      }
      const data = await getCatalogByProvider({ type: providerType, providerId: Number(rawProvider), fetcher, env });
      await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', ...data }), method);
      return true;
    }
    if (url.searchParams.has('genre')) {
      const rawGenre = url.searchParams.get('genre') || '';
      const genreType = url.searchParams.get('type') || 'movie';
      if (!/^\d{1,5}$/.test(rawGenre) || (genreType !== 'movie' && genreType !== 'tv')) {
        throw Object.assign(new Error('Género o tipo no válido'), { code: 'INVALID_CATALOG_ITEM', status: 400 });
      }
      const data = await getCatalogByGenre({ type: genreType, genreId: Number(rawGenre), fetcher, env });
      await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', ...data }), method);
      return true;
    }
    if (url.searchParams.has('collection')) {
      const rawCollection = url.searchParams.get('collection') || '';
      if (!/^\d{1,10}$/.test(rawCollection)) {
        throw Object.assign(new Error('Identificador de saga no válido'), { code: 'INVALID_CATALOG_ITEM', status: 400 });
      }
      const collection = await getCatalogCollection({ id: rawCollection, fetcher, env });
      await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', collection }), method);
      return true;
    }
    if (url.searchParams.has('person')) {
      const rawPerson = url.searchParams.get('person') || '';
      if (!/^\d{1,10}$/.test(rawPerson)) {
        throw Object.assign(new Error('Identificador de persona no válido'), { code: 'INVALID_CATALOG_ITEM', status: 400 });
      }
      const person = await getCatalogPerson({ id: rawPerson, fetcher, env });
      await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', person }), method);
      return true;
    }
    if (hasDetailQuery) {
      const types = url.searchParams.getAll('type');
      const ids = url.searchParams.getAll('id');
      if (types.length !== 1 || ids.length !== 1 || !types[0] || !ids[0]) {
        throw Object.assign(new Error('Falta el tipo o identificador de la ficha'), { code: 'INVALID_CATALOG_ITEM', status: 400 });
      }
      const seasonParam = url.searchParams.get('season');
      const season = seasonParam && /^\d{1,3}$/.test(seasonParam) ? Number(seasonParam) : undefined;
      const item = await getCatalogItem({ type: types[0], id: ids[0], season, fetcher, env });
      await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', item }), method);
      return true;
    }
    const data = await getHomeCatalog({ fetcher, env });
    await sendJsonPayload(req, res, 200, { ...base, 'Cache-Control': 'public, max-age=300' }, JSON.stringify({ ok: true, source: 'tmdb', ...data }), method);
  } catch (error) {
    const publicCodes = new Set(['INVALID_CATALOG_ITEM', 'CATALOG_ITEM_NOT_FOUND', 'TMDB_NOT_CONFIGURED', 'TMDB_UPSTREAM_ERROR']);
    const code = publicCodes.has(error?.code) ? error.code : 'TMDB_UPSTREAM_ERROR';
    const status = code === 'INVALID_CATALOG_ITEM' ? 400
      : code === 'CATALOG_ITEM_NOT_FOUND' ? 404
        : code === 'TMDB_NOT_CONFIGURED' ? 503 : 502;
    const messages = {
      INVALID_CATALOG_ITEM: 'Indica un tipo de obra y un ID de TMDb válidos.',
      CATALOG_ITEM_NOT_FOUND: 'No se encontró esa ficha en TMDb.',
      TMDB_NOT_CONFIGURED: 'El catálogo necesita la credencial de TMDb en el servidor (TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN).',
      TMDB_UPSTREAM_ERROR: 'No se pudo obtener el catálogo de TMDb.'
    };
    await sendJsonPayload(req, res, status, { ...base, 'Cache-Control': 'no-store' }, JSON.stringify({
      ok: false,
      error: messages[code] || messages.TMDB_UPSTREAM_ERROR,
      code
    }), method);
  }
  return true;
}
