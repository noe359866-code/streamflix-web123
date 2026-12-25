import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from './provider-support.js';
// Torlock: índice público con la tabla de resultados ordenada por seeders reales. La lista publica
// nombre, fecha, tamaño y pares, pero el magnet solo está en la ficha (`/torrent/<id>/<slug>.html`),
// así que se leen como máximo 12 fichas por búsqueda. Nunca se descarga el `.torrent`.
import { PUBLIC_TRACKERS, asciiSlug, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';

function torlockLanguageTag(name) {
  const value = String(name || '');
  const esSub = /\b(?:vose|subtitul\w*|subs?)\b/i.test(value) && !/\b(?:audio|doblaje|doblado|dublado)\b/i.test(value);
  const esCast = !esSub && /\b(?:castellano|castiliano|castizo|iberic[oa]?|peninsular|castilian|dual[\s._-]*(?:cast(?:ellano|iliano|izo)?|cas)|es[\s._-]+(?:es|cas|cast)|(?:esp|spa)[\s._-]+(?:es|cas|cast)|sca)\b/i.test(value)
    && !/\b(?:full[\s._-]+cast|cast[\s._-]+away|cast[\s._-]+commentary|no[\s._-]+(?:cast|cas)|sin[\s._-]+(?:cast|cas))\b/i.test(value);
  const esLat = !esSub && /\b(?:latino|latina|latam|dual[\s._-]*(?:lat(?:ino|am|in)?|la|mx|419|neutro)|(?:es|esp|spa)[\s._-]+(?:419|la|mx|lat)|spl|snl)\b/i.test(value)
    && !/\b(?:no[\s._-]+latino|sin[\s._-]+latino)\b/i.test(value);
  const esEsp = !esSub && !esLat && (esCast || (/\b(?:espanol|español|spanish|esp)\b/i.test(value) && !/\b(?:no|sin)[\s._-]+(?:espanol|español|spanish)\b/i.test(value)));
  const heuristics = [
    esCast ? '[Castilian Spanish]' : esEsp ? '[Spanish]' : '',
    esLat ? '[Latin Spanish]' : '',
    /\b(?:truefrench|french|vff)\b/i.test(value) && !/\bvostfr\b/i.test(value) ? '[French]' : '',
    /\b(?:ita|italian)\b/i.test(value) ? '[Italian]' : '',
    /\b(?:ger|german|deutsch)\b/i.test(value) ? '[German]' : '',
    /\b(?:pt-?br|brazilian)\b/i.test(value) ? '[Brazilian Portuguese]' : ''
  ].filter(Boolean).join(' ');
  return mergeLanguageTags(heuristics, bracketLanguageTags(value));
}

// En series el episodio pedido llega como «Título S02E05»: esas fichas se abren primero.
function matchesEpisodeTag(name, query) {
  const tag = String(query || '').match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (!tag) return true;
  const pattern = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  return pattern.test(String(name || ''));
}

export const TORLOCK_BASE = 'https://www.torlock.com';
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
// 12 fichas por búsqueda: una temporada con muchos episodios necesita abrir la del capítulo visto.
const MAX_DETAILS = 12;
const MAX_ITEMS = 60;

// La tabla real es: nombre | añadido (MM/DD o MM/DD/YY) | tamaño | seeds | peers.
// El parseo es estructural (nada de clases CSS): así tolera cambios de maquetación.
export function parseTorlockListHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchor = row.match(/<a\b[^>]*href=["'](?:\/|https:\/\/www\.torlock\.com\/)(torrent\/\d+\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const path = anchor[1];
    const id = path.match(/torrent\/(\d+)\//)?.[1];
    const name = htmlText(anchor[2]).replace(/\s+/g, ' ').trim();
    if (!id || !name || name.length > 190 || seen.has(id)) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => htmlText(match[1]));
    const dateIndex = cells.findIndex(cell => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(cell.trim()));
    const sizeIndex = cells.findIndex(cell => /^\d[\d.,]*\s*(?:[KMGT]i?B)$/i.test(cell.trim()));
    const size = sizeIndex >= 0 ? parseSize(cells[sizeIndex]) : 0;
    // Seeds y peers van inmediatamente después del tamaño; seeders primero.
    const counts = sizeIndex >= 0 ? cells.slice(sizeIndex + 1, sizeIndex + 3).map(cell => Number.parseInt(cell.replace(/[^\d]/g, ''), 10)) : [];
    const seeders = Number.isFinite(counts[0]) ? counts[0] : undefined;
    seen.add(id);
    items.push({
      id,
      path,
      name,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(dateIndex >= 0 ? { date: cells[dateIndex] } : {})
    });
  }
  return items;
}

export function parseTorlockMagnetHtml(html) {
  const raw = String(html).match(/href=["'](magnet:\?[^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
  const hash = hashOf(raw || '');
  if (!hash) return null;
  let trackers = [];
  try { trackers = new URL(raw).searchParams.getAll('tr'); } catch { /* magnet sin trackers */ }
  return { hash, trackers };
}

export async function queryTorlock(fetcher, type, query, context = {}) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  // La ruta separa películas y series, así se evitan adultos y juegos sin filtrar después.
  const section = type === 'series' ? 'television' : 'movie';
  const slug = asciiSlug(search);
  if (!slug) return [];
  const listUrl = `${TORLOCK_BASE}/${section}/torrents/${encodeURIComponent(slug)}.html`;
  const headers = { 'User-Agent': USER_AGENT };
  const listHtml = await text(fetcher, listUrl, 'text/html, */*;q=0.8', 8000, headers);
  if (!/torlock\.com/i.test(listHtml)) throw new SyntaxError('HTML inválido');
  const rows = parseTorlockListHtml(listHtml)
    .sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1))
    .slice(0, MAX_ITEMS);
  requireSearchPage(listHtml, rows.length > 0, /torlock\.com/i);
  checkCancellation();
  const ordered = selectDetailRows(rows, { type, query, meta: context.meta, season: context.season, episode: context.episode, maxDetails: MAX_DETAILS, matchesEpisodeTag });
  if (!ordered.length) return [];
  return collectResults(ordered.map(async row => {
    const body = await text(fetcher, `${TORLOCK_BASE}/${row.path}`, 'text/html, */*;q=0.8', 8000, headers);
    const found = parseTorlockMagnetHtml(body);
    if (!found) return [];
    const languages = torlockLanguageTag(row.name);
    return [{
      source: 'Torlock',
      name: row.name,
      hash: found.hash,
      magnet: magnetUri(found.hash, row.name, sanitizeTrackers([...found.trackers, ...PUBLIC_TRACKERS])),
      ...(row.size ? { size: row.size } : {}),
      ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
      ...(languages ? { languages } : {})
    }];
  }));
}
