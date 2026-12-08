import { collectResults, requireSearchPage } from './provider-support.js';
import { fetchUpstream } from './request.js';
// torrent9: tracker público francés. La búsqueda es `GET /search_torrent/<clave>.html` y la tabla
// de resultados ya trae tamaño y pares reales, pero el magnet vive en la ficha de cada torrent
// (la lista solo tiene el enlace `/torrent/<id>/<slug>`). Solo se leen esas fichas HTML: nunca se
// descarga el `.torrent` ni se usa la cuenta de la que habla el aviso de registro de la ficha.
import { PUBLIC_TRACKERS, decodeXml, hashOf, htmlText, magnetUri, sanitizeTrackers } from './common.js';

// El episodio pedido llega como «Título S01E07»; se usa para priorizar fichas antes de abrirlas.
function matchesEpisodeTag(name, query) {
  const tag = String(query || '').match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (!tag) return true;
  const pattern = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  return pattern.test(String(name || ''));
}

export const TORRENT9_BASE = 'https://www7.torrent9.to';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 60;
// Cada resultado exige una petición a su ficha. 12 cubre las 8 filas de una temporada de 8
// episodios: con 6, el S01E07 nunca llegaba a abrirse y la serie parecía no tener fuentes.
const MAX_DETAILS = 12;

const AUDIO_LANGUAGE_LABELS = {
  es: 'Spanish', 'es-419': 'Latin Spanish', 'es-la': 'Latin Spanish', 'es-mx': 'Latin Spanish',
  'es-es': 'Castilian Spanish', en: 'English', pt: 'Portuguese', 'pt-br': 'Brazilian Portuguese',
  fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  uk: 'Ukrainian', zh: 'Chinese', tr: 'Turkish', pl: 'Polish', hi: 'Hindi', ta: 'Tamil'
};

function languageTag(name) {
  const tags = [];
  // Etiquetas del propio tracker: TRUEFRENCH/MULTi son doblaje francés; VOSTFR solo subtitula.
  if (/\b(?:truefrench|french|vff|multi)\b/i.test(name) && !/\bvostfr\b/i.test(name)) tags.push('[French]');
  if (/\bvostfr\b/i.test(name)) tags.push('[Sub French]');
  for (const [, code] of String(name).matchAll(/\[(es(?:-[a-z0-9]{2,3})?|en|pt(?:-br)?|fr|de|it|ja|ko|zh|uk|tr|pl|hi|ta)\]/gi)) {
    const label = AUDIO_LANGUAGE_LABELS[String(code).toLowerCase()];
    if (label && !tags.includes(`[${label}]`)) tags.push(`[${label}]`);
  }
  return tags.join(' ');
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
    seen.add(link[1]);
    items.push({
      path: link[1],
      name,
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) ? { seeders } : {}),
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

export async function queryTorrent9(fetcher, query) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const slug = search.replace(/\s+/g, '-');
  const listUrl = `${TORRENT9_BASE}/search_torrent/${encodeURIComponent(slug)}.html`;
  const response = await fetchUpstream(fetcher, listUrl, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
  });
  if (!response.ok) throw new Error(`torrent9 HTTP ${response.status}`);
  const listHtml = await response.text();
  if (typeof listHtml !== 'string' || listHtml.length > 2_000_000) throw new SyntaxError('HTML inválido');
  const rows = parseTorrent9SearchHtml(listHtml);
  requireSearchPage(listHtml, rows.length > 0);
  if (!rows.length) return [];
  // Se abren primero las fichas que ya declaran el episodio pedido en el título; el resto queda
  // como relleno. Así una temporada con muchos episodios no deja fuera el que se está viendo.
  const wanted = rows.filter(row => matchesEpisodeTag(row.name, query))
    .concat(rows.filter(row => !matchesEpisodeTag(row.name, query)));
  const details = await collectResults(wanted.slice(0, MAX_DETAILS).map(async row => {
    const detail = await fetchUpstream(fetcher, `${TORRENT9_BASE}${row.path}`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
    });
    if (!detail.ok) throw new Error(`torrent9 ficha HTTP ${detail.status}`);
    const body = await detail.text();
    if (typeof body !== 'string' || body.length > 2_000_000) throw new SyntaxError('HTML inválido');
    const found = parseTorrent9DetailMagnet(body);
    if (!found) return [];
    return [{
      source: 'torrent9',
      name: row.name,
      hash: found.hash,
      magnet: magnetUri(found.hash, row.name, sanitizeTrackers([...found.trackers, ...PUBLIC_TRACKERS])),
      ...(row.size ? { size: row.size } : {}),
      ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
      ...(row.languages ? { languages: row.languages } : {})
    }];
  }));
  return details;
}
