import { checkCancellation, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, comparableTitle, consistentHash,
  htmlHref, htmlText, magnetUri, parseCount, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, magnetTrackerList } from './support.js';

// TPB.run publica la tabla de resultados en /search?q=…&cat=200. No seguimos
// fichas ni descargamos .torrent: el magnet de la propia fila es la fuente del BTIH.
export const TPBRUN_BASE = 'https://tpb.run';
const MAX_ITEMS = 100;
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const EMPTY_MARKER = /No results found|No results|Search results:\s*0|Displaying hits from 0 to 0/i;
const RESULT_MARKER = /Results for:|Search results:|Top 100:/i;
// Categorías TPB de vídeo, incluidas las variantes HD/UHD y «Other» dentro de Video.
const VIDEO_CATEGORY_IDS = new Set([200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212, 299]);
const BLOCKED_CATEGORY = /\b(?:audio|music|games?|applications?|software|porn|adult|xxx|hentai|e-?books?|comics?|pictures?)\b/i;
const SIZE_RE = /(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i;
const SIZE_EXACT_RE = new RegExp(`^${SIZE_RE.source}$`, 'i');
const WHITESPACE_RE = /\s+/g;
const ANCHOR_RE = /<a\b([^>]*)>/gi;
const DETAIL_ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const CATEGORY_ID_RE = /(?:category|top100):(\d{1,3})|\/browse\/(\d{1,3})|browse\.php\?c=(\d{1,3})/gi;
const DECLARED_HASH_RE = /(?:info[_-]?hash|btih)\s*["']?\s*[:=]\s*["']?([a-f\d]{40}|[a-z2-7]{32})/gi;
const TABLE_RE = /<table\b[^>]*>[\s\S]*?<\/table\s*>/gi;
const ROW_RE = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi;
const CELL_RE = /<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi;

function cleanVisibleName(value) {
  return htmlText(value).replace(WHITESPACE_RE, ' ').trim().slice(0, 250);
}

function cleanMagnetName(value) {
  // URLSearchParams ya decodifica %XX y ‘+’. Un ‘+’ obtenido de %2B es literal
  // y no debe convertirse otra vez en espacio.
  return String(value || '').replace(WHITESPACE_RE, ' ').trim().slice(0, 250);
}

function decodeMagnetName(value) {
  // Fallback para un magnet malformado que no puedo pasar por URL: en una query
  // raw, ‘+’ representa espacio; %2B se decodifica después como ‘+’ literal.
  const raw = String(value || '').replace(/\+/g, ' ');
  try { return cleanMagnetName(decodeURIComponent(raw)); }
  catch { return cleanMagnetName(raw); }
}

function rawMagnet(row) {
  for (const [, attrs] of row.matchAll(ANCHOR_RE)) {
    const href = htmlHref(attrs);
    if (/^magnet:\?/i.test(href)) return href;
  }
  return '';
}

function magnetDisplayName(magnet) {
  try {
    return cleanMagnetName(new URL(magnet).searchParams.get('dn') || '');
  } catch {
    const match = String(magnet || '').match(/[?&]dn=([^&]*)/i);
    if (!match) return '';
    return decodeMagnetName(match[1]);
  }
}

function visibleName(row, rawCells) {
  for (const [, attrs, body] of row.matchAll(DETAIL_ANCHOR_RE)) {
    const href = htmlHref(attrs);
    if (/^magnet:\?/i.test(href)) continue;
    const className = attrs.match(/\bclass=["']([^"']*)["']/i)?.[1] || '';
    const isDetail = /(?:^|\/)torrent\/\d+/i.test(href)
      || /\b(?:detLink|item-name|name)\b/i.test(className)
      || /\btitle=["'][^"']*Details for/i.test(attrs);
    if (!isDetail) continue;
    const fromBody = cleanVisibleName(body);
    if (fromBody && !/^(?:magnet|download|details?)$/i.test(fromBody)) return fromBody;
    const fromTitle = cleanVisibleName(attrs.match(/\btitle=["']([^"']*)["']/i)?.[1] || '')
      .replace(/^Details for\s+/i, '');
    if (fromTitle) return fromTitle;
  }
  // Algunas tablas simplificadas no tienen enlace detLink; la segunda celda es
  // entonces el nombre. No usamos el texto completo de la celda clásica porque
  // también contiene Uploaded/Size/ULed by.
  if (rawCells.length > 1) {
    const candidate = cleanVisibleName(rawCells[1]).split(/\bUploaded\b/i)[0].trim();
    if (candidate && !/^\d{4}-\d{2}-\d{2}\b/.test(candidate) && !/^(?:magnet|download)\b/i.test(candidate)) return candidate;
  }
  return '';
}

/** Devuelve null si las dos fuentes declaran titles incompatibles. */
function reconcileNames(visible, fromMagnet) {
  if (!visible) return fromMagnet || null;
  if (!fromMagnet) return visible;
  const a = comparableTitle(visible);
  const b = comparableTitle(fromMagnet);
  if (!a || !b) return null;
  if (a === b) return visible;
  // Una celda puede mostrar sólo el título y el magnet el release completo.
  // Aceptamos ese prefijo, pero conservamos la variante más completa para validar año/episodio.
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.startsWith(`${short} `)) return a.length > b.length ? visible : fromMagnet;
  return null;
}

function categoryIds(row, rawCells) {
  const categoryHtml = rawCells[0] || row;
  const ids = [];
  for (const match of categoryHtml.matchAll(CATEGORY_ID_RE)) {
    ids.push(Number(match[1] || match[2] || match[3]));
  }
  return ids;
}

function categoryIsVideo(row, rawCells, cells) {
  const ids = categoryIds(row, rawCells);
  if (ids.length) return ids.every(id => VIDEO_CATEGORY_IDS.has(id));
  const category = cells[0] || '';
  if (BLOCKED_CATEGORY.test(category)) return false;
  // Sin identificadores no admitimos una categoría desconocida: require una etiqueta
  // positiva de vídeo para no colar audio, juegos o contenido adulto.
  return /\b(?:video|movies?|TV[- ]?shows?|UHD|HD)\b/i.test(category);
}

function declaredHashes(row) {
  const hashes = [];
  for (const match of row.matchAll(DECLARED_HASH_RE)) {
    hashes.push(match[1]);
  }
  return hashes;
}

function countCell(value) {
  // parseCount rechaza decimales y negativos; no inventamos seeders si la celda
  // contiene texto adicional o una fecha.
  return parseCount(htmlText(value).trim());
}

function resultScope(source) {
  const tables = [...source.matchAll(TABLE_RE)].map(match => match[0]);
  const recognized = tables.filter(table => {
    const id = /\bid=["']searchResult["']/i.test(table);
    const headers = /\b(?:Category|Type)\b/i.test(table)
      && /\bName\b/i.test(table) && /\bUploaded\b/i.test(table)
      && /\bSize\b/i.test(table) && /\bSE\b/i.test(table);
    const marked = RESULT_MARKER.test(source)
      && /\b(?:Category|Type)\b/i.test(table) && /\b(?:ULed by|Uploaded)\b/i.test(table);
    return id || headers || marked;
  });
  // Una página puede incluir más de una tabla de resultados (moderna y clásica).
  // Si ninguna es reconocible se conserva el comportamiento de fixtures simples;
  // las filas ajenas se descartan después por categoría y magnet.
  return recognized.length ? recognized.join('\n') : source;
}

function isResultPage(source) {
  const tables = [...source.matchAll(TABLE_RE)].map(match => match[0]);
  return tables.some(table => {
    if (/\bid=["']searchResult["']/i.test(table)) return true;
    const headers = /\b(?:Category|Type)\b/i.test(table)
      && /\bName\b/i.test(table) && /\bUploaded\b/i.test(table)
      && /\bSize\b/i.test(table) && /\bSE\b/i.test(table);
    if (headers) return true;
    const row = /magnet:\?/i.test(table)
      && (RESULT_MARKER.test(source)
        || /(?:category|top100):\d{1,3}|\/browse\/\d{1,3}|\bVideo\b/i.test(table));
    return row;
  });
}

/** Extrae filas TPB.run sin descargar ningún .torrent ni seguir enlaces externos. */
export function parseTpbRunSearchHtml(html) {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  for (const [, row] of resultScope(source).matchAll(ROW_RE)) {
    const magnet = rawMagnet(row);
    if (!magnet) continue;
    const hash = consistentHash(magnet, ...declaredHashes(row));
    if (!hash || seen.has(hash)) continue;
    const rawCells = [...row.matchAll(CELL_RE)].map(match => match[1]);
    if (rawCells.length < 2) continue;
    const cells = rawCells.map(cell => htmlText(cell));
    if (!categoryIsVideo(row, rawCells, cells)) continue;
    const fromMagnet = magnetDisplayName(magnet);
    const name = reconcileNames(visibleName(row, rawCells), fromMagnet);
    if (!name || ADULT_RELEASE_TITLE.test(name) || ADULT_RELEASE_TITLE.test(fromMagnet)) continue;

    // En la tabla moderna Size es una celda propia; en la clásica está dentro de
    // «Uploaded … Size …». Buscamos primero una celda de tamaño exacto y luego la
    // forma clásica, para no confundir un número del título con el tamaño real.
    let sizeIndex = cells.findIndex(cell => SIZE_EXACT_RE.test(cell));
    if (sizeIndex < 0) sizeIndex = cells.findIndex(cell => /\bSize\s*:?/i.test(cell) && SIZE_RE.test(cell));
    if (sizeIndex < 0) sizeIndex = cells.findIndex(cell => SIZE_RE.test(cell));
    const sizeMatch = sizeIndex >= 0 ? cells[sizeIndex].match(SIZE_RE) : null;
    const size = sizeMatch ? parseSize(sizeMatch[1]) : 0;
    const classic = /<td\b[^>]*\bclass=["'][^"']*\bvertTh\b/i.test(row)
      || (rawCells.length === 4 && /\/browse\//i.test(rawCells[0] || ''));
    const seeders = classic && cells.length >= 4
      ? countCell(cells[2])
      : sizeIndex >= 0 && cells[sizeIndex + 1] !== undefined
        ? countCell(cells[sizeIndex + 1])
        : cells.length >= 7 ? countCell(cells.at(-3)) : undefined;

    seen.add(hash);
    items.push({
      source: 'TPB.run',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(magnet), ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryTpbRun(fetcher, _type, query, env = process.env) {
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = httpsMirrorUrls(env.TPBRUN_BASE_URL?.trim(), [endpoints.tpbrun || TPBRUN_BASE]);
  if (!base) return [];
  // cat=200 incluye películas y series; la selección central comprueba después
  // tipo, título, año, temporada y episodio exacto.
  const html = await text(
    fetcher,
    urlWith(`${base}/search`, { q: search, cat: '200' }),
    'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    9000,
    { 'User-Agent': USER_AGENT },
    4_000_000
  );
  requireSearchPage(html, isResultPage(html), EMPTY_MARKER);
  const items = parseTpbRunSearchHtml(html);
  checkCancellation();
  return items;
}
