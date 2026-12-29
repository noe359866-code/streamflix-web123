/*
 * Rutas limpias de la interfaz. El HTML sigue siendo estático: las rutas de
 * búsqueda y ficha reutilizan la portada como plantilla porque comparten el
 * mismo buscador y sus IDs. Ninguna ruta desconocida cae en la portada.
 */
const PAGE_ROUTES = new Map([
  ['/', '/index.html'],
  ['/search', '/index.html'],
  ['/torrents', '/index.html'],
  // Películas y series tienen plantilla propia: título, meta y H1 reales en
  // el HTML, sin depender de JavaScript para distinguir una categoría de otra.
  ['/movies', '/movies.html'],
  ['/tv', '/tv.html'],
  ['/anime', '/anime.html'],
  // Índices de exploración: enlaces estáticos al catálogo filtrado (sin API).
  ['/collections', '/collections.html'],
  ['/providers', '/providers.html'],
  ['/audio', '/audio.html'],
  ['/books', '/books.html'],
  ['/faqs', '/faqs.html'],
  ['/legal', '/legal.html'],
  ['/terms', '/terms.html'],
  ['/privacy', '/privacy.html'],
  ['/cookies', '/cookies.html'],
  ['/dmca', '/dmca.html']
]);

/** Devuelve el archivo HTML para una ruta limpia, o null si no existe.
 *  `search` (la query, p. ej. `?id=19538&season=1&episode=1`) sólo se usa
 *  para las fichas con slug: /torrent/tv/fantstico?id=19538. */
export function pageAssetForPath(pathname, search = '') {
  const raw = String(pathname || '');
  if (raw.length > 500) return null;
  const normalized = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  const exact = PAGE_ROUTES.get(normalized);
  if (exact) return exact;
  // Fichas de persona del reparto: /person/<id de TMDb> con plantilla propia.
  const person = /^\/person\/(\d{1,10})$/.exec(normalized);
  if (person) {
    const personId = Number(person[1]);
    return personId > 0 && personId <= 2_147_483_647 ? '/person.html' : null;
  }
  // Sagas de TMDb: /collection/<id> con plantilla propia (no confundir con
  // /collections, el índice temático estático).
  const collection = /^\/collection\/(\d{1,10})$/.exec(normalized);
  if (collection) {
    const collectionId = Number(collection[1]);
    return collectionId > 0 && collectionId <= 2_147_483_647 ? '/collection.html' : null;
  }
  // Las fichas propias usan el ID numérico de TMDb. El último segmento es
  // opcional para conservar URLs legibles como /torrent/movie/693134/dune.
  // El anime comparte la ficha de serie (TMDb lo clasifica como tv).
  const detail = /^\/torrent\/(?:movie|tv|anime)\/([^/]+)(?:\/[^/]+)?$/.exec(normalized);
  if (!detail) return null;
  const segment = detail[1];
  if (/^\d{1,10}$/.test(segment)) {
    const id = Number(segment);
    return id > 0 && id <= 2_147_483_647 ? '/index.html' : null;
  }
  // Formato con slug y el ID en la consulta, como el de la referencia:
  // /torrent/tv/fantstico?id=19538&season=1&episode=1. Sin un ID válido en
  // la query no hay ficha que abrir y la ruta sigue siendo un 404 real.
  if (!/^[^\s/?#]{1,80}$/.test(segment)) return null;
  let queryId = '';
  try {
    queryId = new URLSearchParams(String(search || '').replace(/^\?/, '')).get('id') || '';
  } catch { queryId = ''; }
  if (!/^\d{1,10}$/.test(queryId)) return null;
  const id = Number(queryId);
  return id > 0 && id <= 2_147_483_647 ? '/index.html' : null;
}
