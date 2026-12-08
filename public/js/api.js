/* ============================================================
   StreamFlix — catálogo (Cinemeta, sin API key) + datos demo
   ============================================================ */

import { createCatalogClient } from './catalog-client.js';

const { fetchJSON, cinemeta } = createCatalogClient();
const validList = data => Array.isArray(data) || Array.isArray(data?.metas) || Array.isArray(data?.items);
const SPFX_ID_RE = /^spfx:(pelicula|serie|anime):([a-z0-9_-]+)$/i;

export function parseSpfxId(id) {
  const match = SPFX_ID_RE.exec(String(id || '').trim());
  if (!match) return null;
  return { kind: match[1].toLowerCase(), slug: match[2] };
}

function listFrom(data) {
  const list = Array.isArray(data) ? data : Array.isArray(data?.metas) ? data.metas : Array.isArray(data?.items) ? data.items : [];
  return list.filter(item => item && typeof item === 'object');
}

function metaFrom(data) {
  if (data?.meta && typeof data.meta === 'object') return data.meta;
  if (data?.item && typeof data.item === 'object') return data.item;
  return data;
}

function normalize(item = {}, fallbackType = 'movie') {
  if (!item || typeof item !== 'object') return null;
  const releaseInfo = String(item.releaseInfo || item.year || '');
  return {
    id: item.id || item.imdb_id || item.spfxId || '',
    imdbId: /^tt\d{6,10}$/i.test(item.imdbId || item.imdb_id || '') ? (item.imdbId || item.imdb_id).toLowerCase() : '',
    spfxId: item.spfxId || '',
    spfxKind: item.spfxKind || '',
    spfxSlug: item.spfxSlug || '',
    spinoffUrl: item.spinoffUrl || '',
    type: item.type || fallbackType,
    name: item.name || item.title || 'Sin título',
    poster: item.poster || '',
    background: item.background || '',
    description: item.description || item.overview || '',
    releaseInfo,
    year: releaseInfo.split('–')[0].split('-')[0],
    rating: Number(item.imdbRating || item.rating || 0),
    tmdbId: Number(item.moviedb_id || item.tmdb_id || item.tmdbId || 0) || null,
    genres: Array.isArray(item.genres) ? item.genres : [],
    runtime: item.runtime || '',
    cast: Array.isArray(item.cast) ? item.cast.slice(0, 8) : [],
    country: item.country || '',
    videos: Array.isArray(item.videos) ? item.videos : [],
    trailers: Array.isArray(item.trailers) ? item.trailers : [],
    trailerStreams: Array.isArray(item.trailerStreams) ? item.trailerStreams : []
  };
}

/* ---------------- Catálogos ---------------- */

// Las claves TMDb solo viven en el servidor; estas rutas son del mismo origen.
export async function getPlatformLists(region, { signal } = {}) {
  const data = await fetchJSON(`/api/platforms?region=${encodeURIComponent(region)}`, { signal, timeout: 58000 });
  return Array.isArray(data.catalogs) ? data.catalogs : [];
}

export async function getPlatformTitles(type, providerId, region, skip = 0, { signal } = {}) {
  const query = new URLSearchParams({ region, skip: String(skip) });
  const data = await fetchJSON(`/api/platforms/${encodeURIComponent(type)}/${encodeURIComponent(providerId)}?${query}`, { signal, timeout: 58000 });
  return listFrom(data).map(item => normalize(item, type)).filter(item => item?.id);
}

export async function getCatalog(type, { signal } = {}) {
  const list = listFrom(await cinemeta(`/catalog/${type}/top.json`, { signal, validate: validList }));
  return list.map((item) => normalize(item, type)).filter(item => item?.id);
}

export async function searchAll(query, { signal } = {}) {
  const q = encodeURIComponent(query);
  // CinemaMeta recibe la búsqueda como extra de catálogo del protocolo Stremio.
  const results = await Promise.allSettled([
    cinemeta(`/catalog/movie/top/search=${q}.json`, { signal, validate: validList }),
    cinemeta(`/catalog/series/top/search=${q}.json`, { signal, validate: validList })
  ]);
  signal?.throwIfAborted();
  const successes = results.filter(result => result.status === 'fulfilled');
  if (!successes.length) throw new Error('No se pudo consultar el buscador');
  const items = results.flatMap((result, index) => result.status === 'fulfilled'
    ? listFrom(result.value).map(item => normalize(item, index === 0 ? 'movie' : 'series')).filter(item => item?.id)
    : []);
  // Un resultado vacío válido no es un fallo de red, ni se reemplaza por datos de ejemplo.
  return { items, partial: successes.length !== results.length };
}

export async function getMeta(type, id, { signal } = {}) {
  const spfx = parseSpfxId(id);
  if (spfx) {
    const expectedType = spfx.kind === 'pelicula' ? 'movie' : 'series';
    if (type !== expectedType) throw new Error('Título inválido');
    const data = await fetchJSON(`/api/bot/detail?kind=${encodeURIComponent(spfx.kind)}&slug=${encodeURIComponent(spfx.slug)}`, { signal, timeout: 12000 });
    const item = metaFrom(data);
    if (!item || typeof item.name !== 'string' || !item.name.trim()) throw new Error('Respuesta de catálogo inválida');
    return normalize(item, expectedType);
  }
  if (!['movie', 'series'].includes(type) || !/^tt\d{6,10}$/.test(id || '')) throw new Error('Título inválido');
  const data = await cinemeta(`/meta/${type}/${id}.json`, {
    signal,
    validate: value => {
      const item = metaFrom(value);
      return item && typeof item.name === 'string' && Boolean(item.name.trim()) && (item.id || item.imdb_id) === id;
    }
  });
  return normalize(metaFrom(data), type);
}

/* ---------------- SpinFlix Bot (LaMovieBot, web principal) ---------------- */

export async function getBotCatalog(kind = 'peliculas', page = 1, { signal } = {}) {
  const data = await fetchJSON(`/api/bot/catalog?kind=${encodeURIComponent(kind)}&page=${Number(page) || 1}`, { signal, timeout: 12000 });
  const fallbackType = kind === 'peliculas' ? 'movie' : 'series';
  const items = Array.isArray(data?.items)
    ? data.items.map(item => normalize(item, fallbackType)).filter(item => item?.id)
    : [];
  return { items, page: Number(data?.page || page), hasMore: Boolean(data?.hasMore) };
}

export async function searchBot(query, page = 1, { signal } = {}) {
  const q = String(query || '').trim();
  if (!q) return { items: [], page: 1, hasMore: false };
  const data = await fetchJSON(`/api/bot/search?q=${encodeURIComponent(q)}&page=${Number(page) || 1}`, { signal, timeout: 12000 });
  const items = Array.isArray(data?.items)
    ? data.items.map(item => normalize(item, item?.type || 'movie')).filter(item => item?.id)
    : [];
  return { items, page: Number(data?.page || page), hasMore: Boolean(data?.hasMore) };
}

export async function resolveBotStreams(params = {}, { signal } = {}) {
  const query = new URLSearchParams();
  for (const key of ['type', 'id', 'kind', 'slug', 'season', 'episode', 'title', 'altTitle', 'year', 'tmdbId']) {
    const val = params[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      query.set(key, String(val).trim());
    }
  }
  const data = await fetchJSON(`/api/bot/resolve?${query.toString()}`, { signal, timeout: 18000 });
  return {
    found: Boolean(data?.found && Array.isArray(data?.options) && data.options.length),
    match: data?.match || null,
    options: Array.isArray(data?.options) ? data.options : []
  };
}

/* ---------------- Datos demo (sin conexión) ---------------- */

const demo = (id, tmdbId, type, name, year, rating, genres, description) => ({
  id,
  type,
  isDemo: true,
  name,
  poster: '',
  background: '',
  description,
  releaseInfo: year,
  year,
  rating,
  tmdbId,
  genres,
  runtime: type === 'movie' ? '2h 0min' : '45min',
  cast: [],
  country: '',
  videos: []
});

export const DEMO = {
  movies: [
    demo('tt0111161', 278, 'movie', 'The Shawshank Redemption', '1994', 9.3, ['Drama'], 'Dos hombres encarcelados forjan una amistad duradera mientras buscan consuelo y redención.'),
    demo('tt0068646', 238, 'movie', 'The Godfather', '1972', 9.2, ['Crime', 'Drama'], 'La saga de una familia mafiosa italoamericana, centrada en la transformación de Michael Corleone.'),
    demo('tt0468569', 155, 'movie', 'The Dark Knight', '2008', 9.0, ['Action', 'Crime', 'Drama'], 'Batman enfrenta al Joker, un criminal que sume Gotham en el caos.'),
    demo('tt0137523', 550, 'movie', 'Fight Club', '1999', 8.8, ['Drama'], 'Un oficinista insomne y un vendedor de jabón forman un club de pelea clandestino.'),
    demo('tt1375666', 27205, 'movie', 'Inception', '2010', 8.8, ['Action', 'Sci-Fi'], 'Un ladrón que roba secretos a través de los sueños recibe una misión imposible.'),
    demo('tt0816692', 157336, 'movie', 'Interstellar', '2014', 8.7, ['Adventure', 'Drama', 'Sci-Fi'], 'Un equipo de exploradores viaja a través de un agujero de gusano en busca de un nuevo hogar.'),
    demo('tt0167260', 120, 'movie', 'The Lord of the Rings: The Fellowship of the Ring', '2001', 8.9, ['Adventure', 'Fantasy'], 'Un hobbit emprende un viaje para destruir un anillo de poder.'),
    demo('tt4154756', 299536, 'movie', 'Avengers: Infinity War', '2018', 8.4, ['Action', 'Sci-Fi'], 'Los Vengadores se unen para detener a Thanos, que busca las seis piedras del infinito.'),
    demo('tt2582802', 244786, 'movie', 'Whiplash', '2014', 8.5, ['Drama', 'Music'], 'Un joven baterista inscribe en un conservatorio donde un profesor lo lleva al límite.'),
    demo('tt1825683', 284053, 'movie', 'Black Panther', '2018', 7.3, ['Action', 'Sci-Fi'], 'T\'Challa regresa a Wakanda para asumir el trono y enfrentar un desafío al poder.')
  ],
  series: [
    demo('tt0944947', 1399, 'series', 'Game of Thrones', '2011', 9.2, ['Action', 'Adventure', 'Drama'], 'Noble familias luchan por el control de Westeros mientras un antiguo enemigo regresa.'),
    demo('tt0903747', 1396, 'series', 'Breaking Bad', '2008', 9.5, ['Crime', 'Drama', 'Thriller'], 'Un profesor de química con cáncer empieza a fabricar metanfetamina para asegurar el futuro de su familia.'),
    demo('tt1475582', 19885, 'series', 'Sherlock', '2010', 9.1, ['Crime', 'Drama', 'Mystery'], 'Un detective consultor y su compañero resuelven crímenes en el Londres actual.'),
    demo('tt2861424', 60625, 'series', 'Rick and Morty', '2013', 9.1, ['Animation', 'Adventure', 'Comedy'], 'Un científico loco y su nieto viajan por dimensiones y realidades alternativas.'),
    demo('tt4574334', 66732, 'series', 'Stranger Things', '2016', 8.6, ['Drama', 'Fantasy', 'Horror'], 'La desaparición de un niño desata eventos sobrenaturales en un pequeño pueblo.'),
    demo('tt3032476', 60059, 'series', 'Better Call Saul', '2015', 9.0, ['Crime', 'Drama'], 'Antes de conocer a Walter White, el abogado Jimmy McGill se transforma en Saul Goodman.'),
    demo('tt1520211', 1402, 'series', 'The Walking Dead', '2010', 8.1, ['Drama', 'Horror', 'Thriller'], 'Un grupo de sobrevivientes intenta mantenerse con vida en un mundo invadido por zombis.'),
    demo('tt11192306', 94605, 'series', 'Arcane', '2021', 8.7, ['Animation', 'Action', 'Adventure'], 'Dos hermanas enfrentadas luchan por sus ideales en las ciudades de Piltover y Zaun.')
  ]
};

export async function getTopMovies({ signal } = {}) {
  try {
    const items = await getCatalog('movie', { signal });
    return items;
  } catch {
    signal?.throwIfAborted();
    return DEMO.movies;
  }
}

export async function getTopSeries({ signal } = {}) {
  try {
    const items = await getCatalog('series', { signal });
    return items;
  } catch {
    signal?.throwIfAborted();
    return DEMO.series;
  }
}

export function searchDemo(query) {
  const q = query.toLowerCase();
  return [...DEMO.movies, ...DEMO.series].filter((item) => item.name.toLowerCase().includes(q));
}
