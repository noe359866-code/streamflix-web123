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
  ['/games', '/games.html'],
  ['/music', '/music.html'],
  ['/audio', '/audio.html'],
  ['/books', '/books.html'],
  ['/faqs', '/faqs.html'],
  ['/legal', '/legal.html'],
  ['/terms', '/terms.html'],
  ['/privacy', '/privacy.html'],
  ['/cookies', '/cookies.html'],
  ['/dmca', '/dmca.html']
]);

/** Devuelve el archivo HTML para una ruta limpia, o null si no existe. */
export function pageAssetForPath(pathname) {
  const raw = String(pathname || '');
  if (raw.length > 500) return null;
  const normalized = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  const exact = PAGE_ROUTES.get(normalized);
  if (exact) return exact;
  // Las fichas propias usan el ID numérico de TMDb. El último segmento es
  // opcional para conservar URLs legibles como /torrent/movie/693134/dune.
  const detail = /^\/torrent\/(?:movie|tv)\/(\d{1,10})(?:\/[^/]+)?$/.exec(normalized);
  if (detail) {
    const id = Number(detail[1]);
    return id > 0 && id <= 2_147_483_647 ? '/index.html' : null;
  }
  return null;
}
