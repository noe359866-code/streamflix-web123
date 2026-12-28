import { checkCancellation, requireSearchPage } from './provider-support.js';
// Kickass Torrents (clon público): la página de resultados `GET /usearch/<consulta>/` trae el magnet
// dentro de un enlace `a[data-download]` con forma `https://mylink.cloud/?url=<magnet urlencoded>`.
// No se sigue ese intermediario: se decodifica el parámetro en local. Tampoco se abren fichas ni se
// descarga el `.torrent`; tamaño, seeders y leechers ya vienen en las columnas de la tabla.
import { PUBLIC_TRACKERS, decodeXml, hashOf, htmlText, magnetUri, parseCount, parseSize, safeBytes, safeSeeders, sanitizeTrackers, text } from './common.js';

// El clon rota de dominio a menudo y publica varios espejos; se prueban en orden.
export const KICKASS_BASES = [
  'https://kkat.net',
  'https://kickass.ws',
  'https://kickasstorrents.id',
  'https://kickass.bz',
  'https://kick4ss.com',
  'https://kickasst.net',
  'https://thekat.cc',
  'https://kattracker.com'
];
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ITEMS = 100;
// El episodio pedido llega como «Título S01E07»; se usa para priorizar filas antes de abrirlas.
const EPISODE_TAG = /\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i;
// Celda de fecha relativa («6 months ago») o absoluta («2 days ago» no sirve): no se muestra fecha,
// así que solo se usa el tamaño de la fila; las comillas del clon no aportan un campo estable.
const SIZE_CELL = /^\d[\d.,]*\s*(?:[KMGT]i?B|bytes?)$/i;

// El magnet va URL-encoded dentro de `?url=`; algunos espejos lo dejan también en texto plano.
export function kickassMagnetFromHref(href) {
  const raw = String(href || '').trim();
  if (!raw) return null;
  if (/^magnet:\?/i.test(raw)) return raw.replace(/&amp;/g, '&');
  let candidate = raw;
  try {
    const url = new URL(raw);
    candidate = url.searchParams.get('url') || url.searchParams.get('magnet') || '';
  } catch {
    const match = raw.match(/[?&]url=([^&]+)/i);
    candidate = match ? match[1] : '';
  }
  if (!candidate) return null;
  try { candidate = decodeURIComponent(candidate); } catch { /* ya venía decodificado */ }
  return /^magnet:\?/i.test(candidate) ? candidate.replace(/&amp;/g, '&') : null;
}

function cellText(html) {
  return htmlText(html).replace(/\s+/g, ' ').trim();
}

export function parseKickassSearchHtml(html, direct = false) {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    // `a.cellMainLink` abre la ficha y lleva el título completo; el enlace del magnet es `a[data-download]`.
    const link = row.match(/<a\b[^>]*class=["'][^"']*cellMainLink[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const hrefAttr = link[0].match(/\btitle=["']([^"']+)["']/i)?.[1];
    const name = (hrefAttr ? decodeXml(hrefAttr) : cellText(link[1])).slice(0, 250);
    const downloadHref = direct ? row.match(/<a\b[^>]*\shref=["'](magnet:\?xt=[^"']+)["']/i)?.[1] : row.match(/<a\b[^>]*\bdata-download\b[^>]*?\bhref=["']([^"']+)["']/i)?.[1]
      || row.match(/<a\b[^>]*?\bhref=["']([^"']+)["'][^>]*\bdata-download\b/i)?.[1]
      || row.match(/\bhref=["'](https?:\/\/[^"']*mylink\.cloud\/\?url=[^"']+)["']/i)?.[1];
    const rawMagnet = kickassMagnetFromHref(downloadHref);
    if (!name || !rawMagnet) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => cellText(match[1]));
    // Columnas: nombre | tamaño | edad | seed | leech. Se localiza el tamaño por su forma y el seed por posición.
    const sizeIndex = cells.findIndex(cell => SIZE_CELL.test(cell));
    const size = sizeIndex >= 0 ? safeBytes(parseSize(cells[sizeIndex])) : 0;
    const count = index => (index >= 0 && index < cells.length ? safeSeeders(parseCount(cells[index])) : undefined);
    const seedIndex = sizeIndex >= 0 ? sizeIndex + (direct ? 3 : 2) : -1;
    const seeders = count(seedIndex);
    // Tras el seed viene el leech de la misma fila; la edad («6 months ago»)
    // va entre el tamaño y el seed y se conserva tal cual la publica la fuente.
    const leechers = count(seedIndex >= 0 ? seedIndex + 1 : -1);
    const ageCell = sizeIndex >= 0 ? String(cells[sizeIndex + (direct ? 2 : 1)] || '').trim() : '';
    const ageText = /\b(?:minute|hour|day|week|month|year)s?\s+ago\b/i.test(ageCell) ? ageCell.slice(0, 40) : '';
    let trackers = [];
    try { trackers = sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')); } catch { /* magnet sin trackers */ }
    seen.add(hash);
    items.push({
      source: direct ? 'Kickass.to' : 'Kickass',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(leechers !== undefined ? { leechers } : {}),
      ...(ageText ? { ageText } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

// Solo se descartan filas cuyo título ya no puede pasar `matches`; el filtro final lo hace `selectStreams`.
function likelyUseful(name, query) {
  const tag = String(query || '').match(EPISODE_TAG);
  if (!tag) return true;
  const episode = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  if (episode.test(name)) return true;
  // Sin episodio explícito puede ser un pack: se conserva para que la selección decida.
  return !/\bS\d{1,2}[\s._-]*E\d{1,3}(?!\d)|\b\d{1,3}x\d{1,3}(?!\d)/i.test(name);
}

export async function queryKickass(fetcher, type, query) {
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const headers = { 'User-Agent': USER_AGENT };
  const path = `usearch/${encodeURIComponent(search)}/?field=seeders&sorder=desc`;
  let lastError = null;
  let validEmpty = false;
  // El clon .to usa otra ruta y una columna adicional antes de los seeders.
  const alternate = 'https://kickass.torrentbay.st';
  for (const base of [...KICKASS_BASES.slice(0, 2), alternate, ...KICKASS_BASES.slice(2)]) {
    const direct = base === alternate;
    if (validEmpty && !direct) continue;
    try {
      const route = direct ? `search/?q=${encodeURIComponent(search)}` : path;
      const html = await text(fetcher, `${base}/${route}`, 'text/html, */*;q=0.8', 9000, headers, 2_200_000);
      if (/just a moment|checking your browser|cf-chl|ddos-guard/i.test(html.slice(0, 4000))) throw new SyntaxError('Página de Kickass bloqueada');
      const rows = parseKickassSearchHtml(html, direct);
      // Una página con «results page 1 from …» y sin filas es un vacío válido; cualquier otra cosa es fallo de esquema.
      requireSearchPage(html, rows.length > 0, /results page|No results|Nothing found/i);
      checkCancellation();
      const useful = rows.filter(row => likelyUseful(row.name, search));
      if (useful.length) return useful;
      validEmpty = true;
    } catch (error) {
      checkCancellation();
      lastError = error;
    }
  }
  if (validEmpty) return [];
  throw lastError || new SyntaxError('Kickass sin espejos');
}
