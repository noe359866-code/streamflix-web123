import { checkCancellation } from './provider-support.js';
// torrent.by: tracker ruso con magnets públicos en las listas de resultados. La búsqueda es
// `GET /search/?search=<texto>`; el sitio no ofrece API ni feed filtrado (`/rss.xml` solo lista
// las últimas subidas). Nunca se accede a `/d/` (descarga de .torrent) ni a rutas privadas.
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseCount, parseSize, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';

export const TORRENTBY_BASE = 'https://torrent.by';
const SEARCH_PATH = '/search/';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 75;
const MAX_TITLE = 190;

// Solo audio: «| Sub» / «| P» son subtítulos o doblaje profesional, no un idioma concreto.
function languageTag(name) {
  // El tracker rotula el doblaje ruso como «| D»; las etiquetas latinas se respetan si aparecen.
  const russian = /\|\s*(?:D|Д)\b|MVO|DVO|дубл/i.test(name) ? '[Russian]' : '';
  return mergeLanguageTags(russian, bracketLanguageTags(name));
}

export function parseTorrentByHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const rawMagnet = row.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1];
    if (!rawMagnet) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    const titleMatch = row.match(/<a\b[^>]*href=["'](?:https:\/\/torrent\.by)?\/\d+\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const name = htmlText(titleMatch?.[1] || '');
    if (!name || name.length > MAX_TITLE) continue;
    // Celdas típicas: «↑ 0↓ 7» (juntas) o «↑ 3↓ 1» con celdas separadas para cada flecha.
    const peers = row.match(/↑\s*([\d\s.,]+)\s*↓\s*([\d\s.,]+)/)
      || (() => {
        const up = row.match(/↑\s*([\d\s.,]+)/), down = row.match(/↓\s*([\d\s.,]+)/);
        return up && down ? [up[0], up[1], down[1]] : null;
      })();
    const seeders = peers ? parseCount(peers[1]) : undefined;
    // La tabla no usa clases estables: el tamaño es la celda con unidad (GB, GiB, МБ…).
    const sizeCell = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)]
      .map(match => htmlText(match[1]))
      .find(cell => /^[\d.,]+\s*(?:[KMGT]i?B|байт)/i.test(cell));
    const size = parseSize(sizeCell || '');
    let trackerList;
    try { trackerList = new URL(magnet).searchParams.getAll('tr'); } catch { trackerList = []; }
    const language = languageTag(name);
    seen.add(hash);
    items.push({
      source: 'torrent.by',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackerList, ...PUBLIC_TRACKERS])),
      ...(Number.isSafeInteger(size) && size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(language ? { languages: language } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryTorrentBy(fetcher, query) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const url = `${TORRENTBY_BASE}${SEARCH_PATH}?search=${encodeURIComponent(search)}`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', 8000, { 'User-Agent': USER_AGENT });
  if (!/torrent\.by/i.test(html) || !/Поиск/i.test(html)) throw new SyntaxError('HTML inválido');
  checkCancellation();
  return parseTorrentByHtml(html);
}
