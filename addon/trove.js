import { checkCancellation, requireSearchPage } from './provider-support.js';
// Trove Search: agregador público de magnets. La búsqueda es HTML de Next.js, pero el servidor
// incrusta el estado de React (`self.__next_f.push`) con cada recurso ya resuelto: título, tamaño
// total, seeders y el magnet completo en `resource_url`. No se abre ninguna ficha ni se descarga
// un `.torrent`: una sola petición por consulta.
import { PUBLIC_TRACKERS, hashOf, magnetUri, matches, safeBytes, safeSeeders, sanitizeTrackers, text } from './common.js';

export const TROVE_BASE = 'https://trovesearch.org';
const USER_AGENT = 'Magnetar/1.0 (Magnetar public Stremio addon)';
const MAX_ITEMS = 100;
// La página real ronda 400 KB con 20 fichas; el tope cubre búsquedas con «Load more».
const MAX_PAGE_BYTES = 2_500_000;
const MAX_NAME = 512;
const EMPTY_MARKER = /results-no-results|no matching (?:results|resources)|search results for/i;
// El índice mezcla películas y series con material para adultos (códigos JAV, «OnlyFans», etc.).
// Se descarta antes de comparar el título: el addon no sirve contenido adulto y un título corto
// («It», «123») podría coincidir por casualidad con una ficha de ese tipo.
const ADULT_TITLE = /\b(?:jav|hentai|r-?18|xxx|porn|onlyfans|adult)\b|成人|無碼|无码|有码|有碼|里番|裏番/i;

function pushBlocks(html) {
  // Cada fragmento RSC llega como self.__next_f.push([1, "<cadena JS>"]) y dentro los objetos
  // aparecen con las comillas escapadas: \"resource_url\":\"magnet:...\".
  return [...String(html || '').matchAll(/self\.__next_f\.push\(\[1,([\s\S]*?)\]\)/g)].map(match => match[1]);
}

// La cadena RSC escapa comillas («\"»), barras y Unicode («\\u0421»); se aplana el nivel de
// escape de Next.js para poder leer los campos con expresiones regulares simples.
function flatten(rsc) {
  return String(rsc || '')
    .replace(/\\+u([\da-f]{4})/gi, (token, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\+"/g, '"')
    .replace(/\\{2,}/g, '\\');
}

function field(chunk, name) {
  return chunk.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`))?.[1];
}

function numberField(chunk, name) {
  return chunk.match(new RegExp(`"${name}"\\s*:\\s*(\\d{1,16})`))?.[1];
}

/** Lee los recursos incrustados por la web (magnet, título, tamaño y seeders) sin abrir fichas. */
export function parseTroveSearchHtml(html) {
  const source = String(html || '');
  const blocks = pushBlocks(source);
  if (!blocks.length) {
    if (/just a moment|checking your browser|cf-chl|ddos-guard|verify you are human/i.test(source.slice(0, 6000))) {
      throw new SyntaxError('Página de Trove Search bloqueada');
    }
    throw new SyntaxError('Página de Trove Search no reconocida');
  }
  const flat = flatten(blocks.join('\n')).slice(0, MAX_PAGE_BYTES);
  const items = [];
  const seen = new Set();
  // `resource_id` abre cada recurso serializado; el trozo termina en el siguiente recurso.
  for (const chunk of flat.split(/"resource_id"\s*:\s*"/).slice(1)) {
    if (!/"resource_kind"\s*:\s*"magnet"/.test(chunk)) continue;
    const rawMagnet = field(chunk, 'resource_url');
    if (!rawMagnet || !/^magnet:\?/i.test(rawMagnet)) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    const title = (field(chunk, 'title') || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length > MAX_NAME) continue;
    // `seed` es el recuento que publica la web para el magnet; si falta no se inventa.
    const seeders = safeSeeders(numberField(chunk, 'seed') ?? numberField(chunk, 'seeders'));
    const size = safeBytes(numberField(chunk, 'total_size_bytes'));
    seen.add(hash);
    let trackers = [];
    try { trackers = sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')); } catch { /* magnet sin trackers */ }
    items.push({ hash, magnet, title, trackers, ...(size ? { size } : {}), ...(seeders !== undefined ? { seeders } : {}) });
    if (items.length >= MAX_ITEMS) break;
  }
  // Un HTML con el estado RSC pero sin recursos sigue siendo una búsqueda válida solo si el
  // servidor marcó el vacío; si no, el esquema cambió y no debe fingir «sin resultados».
  requireSearchPage(source, items.length > 0 || EMPTY_MARKER.test(source), EMPTY_MARKER);
  return items;
}

export async function queryTrove(fetcher, type, meta, season, episode, query) {
  const search = String(query || '').trim().slice(0, 120);
  if (!search) return [];
  const url = `${TROVE_BASE}/search?q=${encodeURIComponent(search)}&type=magnet`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', 9000, { 'User-Agent': USER_AGENT }, MAX_PAGE_BYTES);
  const items = parseTroveSearchHtml(html);
  checkCancellation();
  return items
    .filter(item => !ADULT_TITLE.test(item.title))
    .filter(item => matches(meta.name, item.title, type, season, episode, meta.year))
    .map(item => ({
      source: 'Trove Search',
      name: item.title,
      hash: item.hash,
      magnet: magnetUri(item.hash, item.title, sanitizeTrackers([...item.trackers, ...PUBLIC_TRACKERS])),
      ...(item.size ? { size: item.size } : {}),
      ...(item.seeders !== undefined ? { seeders: item.seeders } : {})
    }));
}
