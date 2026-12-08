import { fetchUpstream } from './request.js';
// torrent.by: tracker ruso con magnets públicos en las listas de resultados. La búsqueda es
// `GET /search/?search=<texto>`; el sitio no ofrece API ni feed filtrado (`/rss.xml` solo lista
// las últimas subidas). Nunca se accede a `/d/` (descarga de .torrent) ni a rutas privadas.
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseSize } from './common.js';

export const TORRENTBY_BASE = 'https://torrent.by';
const SEARCH_PATH = '/search/';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 75;
const MAX_TITLE = 190;

// Solo audio: «| Sub» / «| P» son subtítulos o doblaje profesional, no un idioma concreto.
const AUDIO_LANGUAGE_LABELS = {
  es: 'Spanish', 'es-419': 'Latin Spanish', 'es-la': 'Latin Spanish', 'es-mx': 'Latin Spanish',
  'es-es': 'Castilian Spanish', en: 'English', pt: 'Portuguese', 'pt-br': 'Brazilian Portuguese',
  fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  uk: 'Ukrainian', zh: 'Chinese', tr: 'Turkish', pl: 'Polish', hi: 'Hindi', ta: 'Tamil'
};

function languageTag(name) {
  const tags = [];
  // El tracker rotula el doblaje ruso como «| D»; las etiquetas latinas se respetan si aparecen.
  if (/\|\s*(?:D|Д)\b|MVO|DVO|дубл/i.test(name)) tags.push('[Russian]');
  for (const [, code] of String(name).matchAll(/\[(es(?:-[a-z0-9]{2,3})?|en|pt|fr|de|it|ja|ko|zh|uk|tr|pl|hi|ta)\]/gi)) {
    const label = AUDIO_LANGUAGE_LABELS[String(code).toLowerCase()];
    if (label && !tags.includes(`[${label}]`)) tags.push(`[${label}]`);
  }
  return tags.join(' ');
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
    const seeders = peers ? Number(peers[1].replace(/[^\d]/g, '')) : NaN;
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
      magnet: magnetUri(hash, name, [...trackerList, ...PUBLIC_TRACKERS]),
      ...(Number.isSafeInteger(size) && size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) && seeders >= 0 ? { seeders } : {}),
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
  const response = await fetchUpstream(fetcher, url, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
  });
  if (!response.ok) throw new Error(`torrent.by HTTP ${response.status}`);
  const html = await response.text();
  if (typeof html !== 'string' || html.length > 2_000_000) throw new SyntaxError('HTML inválido');
  if (!/torrent\.by/i.test(html) || !/Поиск/i.test(html)) throw new Error('HTML inválido');
  return parseTorrentByHtml(html);
}
