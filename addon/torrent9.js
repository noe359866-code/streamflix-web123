import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from './provider-support.js';
// torrent9: tracker público francés. La búsqueda es `GET /search_torrent/<clave>.html` y la tabla
// de resultados ya trae tamaño y pares reales, pero el magnet vive en la ficha de cada torrent
// (la lista solo tiene el enlace `/torrent/<id>/<slug>`). Solo se leen esas fichas HTML: nunca se
// descarga el `.torrent` ni se usa la cuenta de la que habla el aviso de registro de la ficha.
import { PUBLIC_TRACKERS, asciiSlug, decodeXml, hashOf, htmlText, magnetUri, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';
import { httpsMirrorUrls, withMirrorFailover } from './providers/support.js';

// El episodio pedido llega como «Título S01E07»; se usa para priorizar fichas antes de abrirlas.
function matchesEpisodeTag(name, query) {
  const tag = String(query || '').match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (!tag) return true;
  const pattern = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  return pattern.test(String(name || ''));
}

export const TORRENT9_BASE = 'https://www7.torrent9.to';
export const TORRENT9_MIRRORS = [TORRENT9_BASE, 'https://torrent9.app'];
const torrent9Cooldowns = new Map();
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ITEMS = 60;
// Cada resultado exige una petición a su ficha. 12 cubre las 8 filas de una temporada de 8
// episodios: con 6, el S01E07 nunca llegaba a abrirse y la serie parecía no tener fuentes.
const MAX_DETAILS = 12;

function languageTag(name) {
  // Etiquetas del propio tracker: TRUEFRENCH/MULTi son doblaje francés; VOSTFR solo subtitula
  // ([Sub French] queda como información y `languagesOf` no lo cuenta como audio).
  const audio = /\b(?:truefrench|french|vff|multi)\b/i.test(name) && !/\bvostfr\b/i.test(name) ? '[French]' : '';
  const sub = /\bvostfr\b/i.test(name) ? '[Sub French]' : '';
  return mergeLanguageTags(audio, sub, bracketLanguageTags(name));
}

// El sitio publica «18.9Go» / «1.1Go» (octetos en francés) además de los sufijos habituales.
function frenchSizeToBytes(cell) {
  const match = String(cell || '').match(/([\d.,]+)\s*(Go|Mo|Ko|To|GB|MB|KB|TB|GiB|MiB)/i);
  if (!match) return 0;
  // El sitio mezcla «18.9Go» (punto decimal) con «1 234,5Mo» (coma decimal y punto de miles).
  const raw = match[1].replace(/\s/g, '');
  const amount = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = match[2].toLowerCase();
  const power = unit.startsWith('k') ? 1 : unit.startsWith('m') ? 2 : unit.startsWith('g') ? 3 : unit.startsWith('t') ? 4 : 0;
  const bytes = Math.round(amount * 1024 ** power);
  return Number.isSafeInteger(bytes) ? bytes : 0;
}

export function parseTorrent9SearchHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const link = row.match(/<a\b[^>]*href=["'](?:https:\/\/[^"']*)?(\/torrent\/\d+\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    // La lista abrevia el texto del enlace («Clayface.2026.MULTi.TRUE…»): el título completo va en `title`.
    const attrTitle = link[0].match(/\btitle=["']([^"']+)["']/i)?.[1];
    const name = htmlText(decodeXml(attrTitle || '')).replace(/\s+/g, ' ').trim() || htmlText(link[2]).replace(/\s+/g, ' ').trim();
    if (!name || name.length > 190 || seen.has(link[1])) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => htmlText(match[1]));
    const size = frenchSizeToBytes(cells.find(cell => /^[\d.,]+\s*(?:Go|Mo|Ko|To|[KMGT]i?B)\b/i.test(cell)) || '');
    // Columnas: nombre | fecha (dd/mm/aaaa) | tamaño | seed | leech. El seed va justo después del tamaño
    // y el leech detrás; ya no queda ninguna celda de fecha por delante que desplace el índice.
    const sizeIndex = cells.findIndex(cell => /^[\d.,]+\s*(?:Go|Mo|Ko|To|[KMGT]i?B)\b/i.test(cell));
    const countCell = index => (index >= 0 ? cells[index] : '').trim().match(/^\d+(?:[\s.,]\d{3})*$/)?.[0];
    const seeders = Number.parseInt(String(countCell(sizeIndex + 1) || '').replace(/\D/g, ''), 10);
    const leechers = Number.parseInt(String(countCell(sizeIndex + 2) || '').replace(/\D/g, ''), 10);
    // La celda anterior al tamaño es la fecha «dd/mm/aaaa» de la tabla real.
    const dateMatch = String(sizeIndex > 0 ? cells[sizeIndex - 1] : '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const publishedAt = dateMatch && Number(dateMatch[2]) >= 1 && Number(dateMatch[2]) <= 12 && Number(dateMatch[1]) >= 1 && Number(dateMatch[1]) <= 31
      ? `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`
      : '';
    seen.add(link[1]);
    items.push({
      path: link[1],
      name,
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) ? { seeders } : {}),
      ...(Number.isFinite(leechers) ? { leechers } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(languageTag(name) ? { languages: languageTag(name) } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export function parseTorrent9DetailMagnet(html) {
  const value = String(html);
  const direct = value.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1];
  // Algunas fichas guardan el magnet en un script inline con comillas simples.
  const inline = value.match(/['"](magnet:\?[^'"]{20,})['"]/i)?.[1];
  const raw = (direct || inline || '').replace(/&amp;/g, '&');
  const hash = hashOf(raw);
  if (!hash) return null;
  let trackers = [];
  try { trackers = new URL(raw).searchParams.getAll('tr'); } catch { /* magnet sin trackers */ }
  return { hash, trackers };
}

export async function queryTorrent9(fetcher, query, context = {}, trackHealth = false, env = process.env) {
  const type = context.type || 'movie';
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const slug = asciiSlug(search, { lower: false, maxLength: 120 });
  if (!slug) return [];
  const bases = httpsMirrorUrls(env.TORRENT9_BASE_URL?.trim(), TORRENT9_MIRRORS);
  const headers = { 'User-Agent': USER_AGENT };

  return withMirrorFailover(bases, torrent9Cooldowns, trackHealth, async base => {
    const listUrl = `${base}/search_torrent/${encodeURIComponent(slug)}.html`;
    const listHtml = await text(fetcher, listUrl, 'text/html, */*;q=0.8', 8000, headers);
    const rows = parseTorrent9SearchHtml(listHtml);
    requireSearchPage(listHtml, rows.length > 0);
    checkCancellation();
    // Solo se abren filas que aún pueden superar `matches` con su propio título: abrir
    // episodios vecinos u otra película gastaba peticiones para descartarlas al final.
    const wanted = selectDetailRows(rows, { type, query, meta: context.meta, season: context.season, episode: context.episode, maxDetails: MAX_DETAILS, matchesEpisodeTag });
    if (!wanted.length) return [];
    return collectResults(wanted.map(async row => {
      const body = await text(fetcher, `${base}${row.path}`, 'text/html, */*;q=0.8', 8000, headers);
      const found = parseTorrent9DetailMagnet(body);
      if (!found) return [];
      return [{
        source: 'torrent9',
        name: row.name,
        hash: found.hash,
        magnet: magnetUri(found.hash, row.name, sanitizeTrackers([...found.trackers, ...PUBLIC_TRACKERS])),
        ...(row.size ? { size: row.size } : {}),
        ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
        ...(row.leechers !== undefined ? { leechers: row.leechers } : {}),
        ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
        ...(row.languages ? { languages: row.languages } : {})
      }];
    }));
  });
}
