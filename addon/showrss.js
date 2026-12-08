// showRSS (showrss.info): servicio público que agrupa los episodios recién publicados de series
// de habla inglesa y los ofrece en un RSS con el magnet ya incluido, sin cuenta ni clave.
// El feed global `https://showrss.info/other/all.rss` es el único que publica releases: el de
// «shows» (`/other/shows.rss`) solo anuncia series nuevas con sinopsis, sin ningún torrent.
// Límites reales: el feed solo lista lo último publicado (unas horas o pocos días), no un
// catálogo histórico, y no informa de seeders ni de tamaño; aquí no se inventan esos datos.
import { PUBLIC_TRACKERS, hashOf, magnetUri, parseSize, sanitizeTrackers, text, trackers } from './common.js';

export const SHOWRSS_BASE = 'https://showrss.info';
export const SHOWRSS_FEED_PATH = '/other/all.rss';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
// El feed ronda 1-4 MB y se recorta en el servidor de origen; se pide con compresión.
const MAX_FEED_BYTES = 6_000_000;
const MAX_ITEMS = 300;

const decodeEntities = value => String(value || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&amp;/g, '&');

// Cada item del feed es plano: title, link (magnet), pubDate y campos propios de showRSS
// (raw_title, info_hash, show_id, show_name, episode_*). No hay namespaces, así que se leen
// como texto simple para no depender de que existan o no.
function itemField(block, tag) {
  const match = String(block).match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i'));
  return match ? decodeEntities(match[1]).trim() : '';
}

// El título del episodio no indica idioma (el feed es en inglés), así que se deja «sin etiqueta».
export function parseShowRssFeed(xml) {
  if (!/<rss\b/i.test(String(xml))) throw new Error('Respuesta no RSS');
  const items = [];
  const seen = new Set();
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const rawTitle = itemField(block, 'raw_title');
    const title = rawTitle || itemField(block, 'title');
    if (!title || title.length > 190) continue;
    const magnet = itemField(block, 'link');
    const declaredHash = itemField(block, 'info_hash');
    const hash = hashOf(magnet) || hashOf(declaredHash);
    if (!hash || seen.has(hash)) continue;
    const size = parseSize(itemField(block, 'size'));
    // Se conservan los trackers que ya trae el magnet de showRSS y se suman los públicos.
    const extraTrackers = trackers(magnet).map(entry => entry.slice('tracker:'.length));
    seen.add(hash);
    items.push({
      source: 'showRSS',
      name: title,
      hash,
      magnet: magnetUri(hash, title, sanitizeTrackers([...extraTrackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      showId: itemField(block, 'show_id'),
      pubDate: itemField(block, 'pubDate')
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryShowRss(fetcher) {
  const body = await text(
    fetcher,
    `${SHOWRSS_BASE}${SHOWRSS_FEED_PATH}`,
    'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
    8000,
    { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip, deflate' },
    MAX_FEED_BYTES
  );
  if (typeof body !== 'string' || !body.length || Buffer.byteLength(body) > MAX_FEED_BYTES) throw new SyntaxError('Feed RSS inválido');
  return parseShowRssFeed(body);
}
