import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from './provider-support.js';
// rargb.to: índice público heredero de RARBG. La búsqueda usa el buscador filtrado
// (`/search/?search=<clave>&category[]=movies|tv`), la tabla publica tamaño, seeders y leechers reales
// y el magnet está en la ficha `/torrent/<slug>-<id>.html` (se leen como máximo 12 por búsqueda).
// Sigue la misma pauta que el resto: solo HTML público, nunca el `.torrent`.
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';

// En series el episodio pedido llega como «Título S02E05»: esas fichas se abren primero.
function matchesEpisodeTag(name, query) {
  const tag = String(query || '').match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (!tag) return true;
  const pattern = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  return pattern.test(String(name || ''));
}

export const RARGB_BASE = 'https://rargb.to';
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
// 12 fichas por búsqueda: una temporada con muchos episodios necesita abrir la del capítulo visto.
const MAX_DETAILS = 12;
const MAX_ITEMS = 60;

// rargb.to no marca el idioma en una columna: se deduce de las etiquetas del release.
// «iTA», «ITA-ENG», «MULTi» (con francés habitual) y «PL» son los casos más frecuentes.
function languageTag(name) {
  const value = String(name);
  const tags = [];
  if (/\bita\b|\biTALIAN\b/i.test(value)) tags.push('[Italian]');
  if (/\b(?:truefrench|french|vff|multi)\b/i.test(value) && !/\bvostfr\b/i.test(value)) tags.push('[French]');
  if (/\bpl\b|DEVIL-TORRENTS\.PL/i.test(value)) tags.push('[Polish]');
  if (/\b(?:castellano|castiliano|castizo|iberic[oa]?|peninsular|castilian|dual[\s._-]*(?:cast(?:ellano|iliano|izo)?|cas)|es[\s._-]+(?:es|cas|cast)|(?:esp|spa)[\s._-]+(?:es|cas|cast)|sca)\b/i.test(value) && !/\b(?:full[\s._-]+cast|cast[\s._-]+away|cast[\s._-]+commentary|no[\s._-]+(?:cast|cas)|sin[\s._-]+(?:cast|cas)|vose|subtitul\w*)\b/i.test(value)) {
    tags.push('[Castilian Spanish]');
  } else if (/\b(?:espanol|español|spanish)\b/i.test(value) && !/\b(?:vose|subtitul\w*|subs?)\b/i.test(value)) {
    tags.push('[Spanish]');
  }
  if (/\b(?:latino|latina|latam|dual[\s._-]*(?:lat(?:ino|am|in)?|la|mx|419|neutro)|(?:es|esp|spa)[\s._-]+(?:419|la|mx|lat)|spl|snl)\b/i.test(value) && !/\b(?:no[\s._-]+latino|sin[\s._-]+latino|vose|subtitul\w*)\b/i.test(value)) {
    tags.push('[Latin Spanish]');
  }
  return mergeLanguageTags(tags.join(' '), bracketLanguageTags(value));
}

// Fila real: icono de categoría, enlace con título, género, categoría, fecha, tamaño, seeds, peers.
export function parseRargbListHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const link = row.match(/<a\b[^>]*href=["'](?:\/|https:\/\/rargb\.to\/)torrent\/([^"']+-\d+)\.html["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const name = htmlText(link[2]).replace(/\s+/g, ' ').trim();
    if (!name || name.length > 190 || seen.has(link[1])) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => htmlText(match[1]));
    const size = parseSize(cells.find(cell => /^\d[\d.,]*\s*(?:[KMGT]i?B)$/i.test(cell.trim())) || '');
    // Tras el tamaño vienen seeds y peers, en ese orden.
    const sizeIndex = cells.findIndex(cell => /^\d[\d.,]*\s*(?:[KMGT]i?B)$/i.test(cell.trim()));
    const counts = sizeIndex >= 0 ? cells.slice(sizeIndex + 1, sizeIndex + 3).map(cell => Number.parseInt(cell.replace(/[^\d]/g, ''), 10)) : [];
    const seeders = Number.isFinite(counts[0]) ? counts[0] : undefined;
    const leechers = Number.isFinite(counts[1]) ? counts[1] : undefined;
    // La celda anterior al tamaño es la fecha de publicación «AAAA-MM-DD HH:mm:ss»
    // (la tabla la publica en UTC); se conserva la hora real si viene.
    const dateMatch = String(sizeIndex > 0 ? cells[sizeIndex - 1] : '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    const parsedDate = dateMatch ? new Date(`${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${dateMatch[4] || '00'}:${dateMatch[5] || '00'}:${dateMatch[6] || '00'}Z`) : null;
    // Date rueda las fechas imposibles (31 de febrero): solo se conserva la
    // celda si los componentes UTC son exactamente los publicados.
    const publishedAt = parsedDate && Number.isFinite(parsedDate.getTime())
      && parsedDate.getUTCFullYear() === Number(dateMatch[1])
      && parsedDate.getUTCMonth() + 1 === Number(dateMatch[2])
      && parsedDate.getUTCDate() === Number(dateMatch[3])
      && parsedDate.getUTCHours() === Number(dateMatch[4] || 0)
      && parsedDate.getUTCMinutes() === Number(dateMatch[5] || 0)
      && parsedDate.getUTCSeconds() === Number(dateMatch[6] || 0)
      ? parsedDate.toISOString()
      : '';
    const language = languageTag(name);
    seen.add(link[1]);
    items.push({
      slug: link[1],
      name,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(leechers !== undefined ? { leechers } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(language ? { languages: language } : {})
    });
  }
  return items;
}

export function parseRargbMagnetHtml(html) {
  const raw = String(html).match(/href=["'](magnet:\?[^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
  const hash = hashOf(raw || '');
  if (!hash) return null;
  let trackers = [];
  try { trackers = new URL(raw).searchParams.getAll('tr'); } catch { /* magnet sin trackers */ }
  return { hash, trackers };
}

export async function queryRargb(fetcher, type, query, context = {}) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const section = type === 'series' ? 'tv' : 'movies';
  const listUrl = `${RARGB_BASE}/search/?search=${encodeURIComponent(search)}&category[]=${section}`;
  const headers = { 'User-Agent': USER_AGENT };
  const listHtml = await text(fetcher, listUrl, 'text/html, */*;q=0.8', 8000, headers);
  if (!/rargb\.to/i.test(listHtml)) throw new SyntaxError('HTML inválido');
  const rows = parseRargbListHtml(listHtml)
    .sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1))
    .slice(0, MAX_ITEMS);
  requireSearchPage(listHtml, rows.length > 0, /rargb\.to/i);
  checkCancellation();
  const ordered = selectDetailRows(rows, { type, query, meta: context.meta, season: context.season, episode: context.episode, maxDetails: MAX_DETAILS, matchesEpisodeTag });
  if (!ordered.length) return [];
  return collectResults(ordered.map(async row => {
    const body = await text(fetcher, `${RARGB_BASE}/torrent/${row.slug}.html`, 'text/html, */*;q=0.8', 8000, headers);
    const found = parseRargbMagnetHtml(body);
    if (!found) return [];
    return [{
      source: 'RARBG',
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
}
