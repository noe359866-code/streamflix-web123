import { checkCancellation, requireSearchPage } from './provider-support.js';
// Torrent Kitty: índice público de la DHT. La búsqueda `GET /search/<texto>/` ya trae el magnet
// completo (con `dn` y trackers) en cada fila de la tabla `#archiveResult`, así que basta una
// petición por consulta. Ojo: el «size» de la tabla es el del fichero `.torrent` (unos KB), no el
// del contenido; por eso no se publica tamaño. El tamaño real solo está en la ficha
// `/information/<hash>`, que no se abre. Tampoco se sigue el botón «Download» (dominio externo).
import { ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, sanitizeTrackers, text } from './common.js';

export const TORRENTKITTY_BASES = [
  'https://www.torrentkitty.cam',
  'https://www.torrentkitty.tv',
  'https://www.torrentkitty.ink',
  'https://torkitty.com'
];
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ITEMS = 75;
// La tabla de resultados viene después de una barra lateral con búsquedas de adultos recientes:
// se recorta al cuerpo de la tabla antes de leer filas para no colar esos títulos.

export function parseTorrentkittyHtml(html) {
  const source = String(html || '');
  const tableStart = source.search(/<table\b[^>]*id=["']archiveResult["']/i);
  const body = tableStart >= 0 ? source.slice(tableStart) : source;
  const tableEnd = body.indexOf('</table>');
  const scoped = tableEnd >= 0 ? body.slice(0, tableEnd) : body;
  const items = [];
  const seen = new Set();
  for (const [, row] of scoped.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const rawMagnet = row.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1];
    if (!rawMagnet) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    // El nombre va en la celda `td.name`; suele ser también el `dn` del magnet.
    const nameCell = row.match(/<td\b[^>]*class=["'][^"']*\bname\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1];
    let name = htmlText(nameCell || '').slice(0, 250);
    if (!name) {
      try { name = (new URL(magnet).searchParams.get('dn') || '').slice(0, 250); } catch { name = ''; }
    }
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;
    let trackers = [];
    try { trackers = sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')); } catch { /* magnet sin trackers */ }
    seen.add(hash);
    items.push({
      source: 'Torrent Kitty',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS]))
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryTorrentkitty(fetcher, query) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const headers = { 'User-Agent': USER_AGENT };
  let lastError = null;
  for (const base of TORRENTKITTY_BASES) {
    try {
      const html = await text(fetcher, `${base}/search/${encodeURIComponent(search)}/`, 'text/html, */*;q=0.8', 9000, headers, 2_000_000);
      const items = parseTorrentkittyHtml(html);
      requireSearchPage(html, items.length > 0, /Search result for|No results|没有找到/i);
      checkCancellation();
      return items;
    } catch (error) {
      checkCancellation();
      lastError = error;
    }
  }
  throw lastError || new SyntaxError('Torrent Kitty sin espejos');
}
