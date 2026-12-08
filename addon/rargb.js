import { collectResults } from './provider-support.js';
import { fetchUpstream } from './request.js';
// rargb.to: índice público heredero de RARBG. La búsqueda es por categoría
// (`/movies/?search=` o `/tv/?search=`), la tabla publica tamaño, seeders y leechers reales y el
// magnet está en la ficha `/torrent/<slug>-<id>.html` (se leen como máximo 12 por búsqueda).
// Sigue la misma pauta que el resto: solo HTML público, nunca el `.torrent`.
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers } from './common.js';

// En series el episodio pedido llega como «Título S02E05»: esas fichas se abren primero.
function matchesEpisodeTag(name, query) {
  const tag = String(query || '').match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (!tag) return true;
  const pattern = new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i');
  return pattern.test(String(name || ''));
}

export const RARGB_BASE = 'https://rargb.to';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
// 12 fichas por búsqueda: una temporada con muchos episodios necesita abrir la del capítulo visto.
const MAX_DETAILS = 12;
const MAX_ITEMS = 60;

const AUDIO_LANGUAGE_LABELS = {
  es: 'Spanish', 'es-419': 'Latin Spanish', 'es-la': 'Latin Spanish', 'es-mx': 'Latin Spanish',
  'es-es': 'Castilian Spanish', en: 'English', pt: 'Portuguese', 'pt-br': 'Brazilian Portuguese',
  fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  uk: 'Ukrainian', zh: 'Chinese', tr: 'Turkish', pl: 'Polish', hi: 'Hindi', ta: 'Tamil'
};

// rargb.to no marca el idioma en una columna: se deduce de las etiquetas del release.
// «iTA», «ITA-ENG», «MULTi» (con francés habitual) y «PL» son los casos más frecuentes.
function languageTag(name) {
  const tags = [];
  const value = String(name);
  if (/\bita\b|\biTALIAN\b/i.test(value)) tags.push('[Italian]');
  if (/\b(?:truefrench|french|vff|multi)\b/i.test(value) && !/\bvostfr\b/i.test(value)) tags.push('[French]');
  if (/\bpl\b|DEVIL-TORRENTS\.PL/i.test(value)) tags.push('[Polish]');
  if (/\b(?:castellano|espanol|spanish)\b/i.test(value)) tags.push('[Spanish]');
  if (/\b(?:latino|latam)\b/i.test(value)) tags.push('[Latin Spanish]');
  for (const [, code] of value.matchAll(/\[(es(?:-[a-z0-9]{2,3})?|en|pt(?:-br)?|fr|de|it|ja|ko|zh|uk|tr|pl|hi|ta)\]/gi)) {
    const label = AUDIO_LANGUAGE_LABELS[String(code).toLowerCase()];
    if (label && !tags.includes(`[${label}]`)) tags.push(`[${label}]`);
  }
  return tags.join(' ');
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
    const language = languageTag(name);
    seen.add(link[1]);
    items.push({
      slug: link[1],
      name,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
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

export async function queryRargb(fetcher, type, query) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const section = type === 'series' ? 'tv' : 'movies';
  const listUrl = `${RARGB_BASE}/${section}/?search=${encodeURIComponent(search)}`;
  const response = await fetchUpstream(fetcher, listUrl, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
  });
  if (!response.ok) throw new Error(`rargb HTTP ${response.status}`);
  const listHtml = await response.text();
  if (typeof listHtml !== 'string' || listHtml.length > 2_000_000) throw new SyntaxError('HTML inválido');
  if (!/rargb\.to/i.test(listHtml)) throw new Error('HTML inválido');
  const rows = parseRargbListHtml(listHtml)
    .sort((a, b) => (b.seeders || 0) - (a.seeders || 0))
    .slice(0, MAX_ITEMS);
  if (!rows.length) return [];
  const ordered = rows.filter(row => matchesEpisodeTag(row.name, query))
    .concat(rows.filter(row => !matchesEpisodeTag(row.name, query)));
  const details = await collectResults(ordered.slice(0, MAX_DETAILS).map(async row => {
    const detail = await fetchUpstream(fetcher, `${RARGB_BASE}/torrent/${row.slug}.html`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
    });
    if (!detail.ok) throw new Error(`rargb ficha HTTP ${detail.status}`);
    const body = await detail.text();
    if (typeof body !== 'string' || body.length > 2_000_000) throw new SyntaxError('HTML inválido');
    const found = parseRargbMagnetHtml(body);
    if (!found) return [];
    return [{
      source: 'RARBG',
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
