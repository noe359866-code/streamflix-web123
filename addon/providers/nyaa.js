import { sourceUnavailable, checkCancellation } from '../provider-support.js';
import { PUBLIC_TRACKERS, decodeXml, hashOf, htmlText, magnetUri, parseSize, text, urlWith, xmlNamespacedText, xmlText } from '../common.js';
import { endpoints, UPSTREAM_COOLDOWN_MS, isAntiBotChallenge } from './support.js';

export const NYAA_TRACKERS = [
  'http://nyaa.tracker.wf:7777/announce',
  ...PUBLIC_TRACKERS.slice(0, 4)
];
// Anime y Live Action subtitulados/raw; excluye AMV (1_1), Idol/PV (4_2), audio, libros, imágenes y software.
// El nombre de categoría se verifica además para no admitir IDs equivalentes de Sukebei si se cambia el dominio.
const NYAA_ALLOWED_CATEGORIES = new Set(['1_2', '1_3', '1_4', '4_1', '4_3', '4_4']);
function nyaaCategoryAllowed(categoryId, categoryName) {
  if (categoryId && !NYAA_ALLOWED_CATEGORIES.has(categoryId)) return false;
  const cleaned = String(categoryName || '').replace(/^Category:\s*/i, '').trim();
  if (cleaned) return /^(?:Anime|Live Action) - (?:English-translated|Non-English-translated|Raw)$/i.test(cleaned);
  return NYAA_ALLOWED_CATEGORIES.has(categoryId);
}
function nyaaMagnet(hash, name) {
  return magnetUri(hash, name, NYAA_TRACKERS);
}
export function parseNyaaRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const categoryId = xmlNamespacedText(block, 'categoryId');
    const category = xmlNamespacedText(block, 'category');
    if (!nyaaCategoryAllowed(categoryId, category)) continue;
    const name = xmlText(block, 'title');
    const rawMagnet = block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '';
    const feedMagnet = decodeXml(rawMagnet);
    const hash = hashOf(xmlNamespacedText(block, 'infoHash')) || hashOf(feedMagnet);
    if (!name || !hash) continue;
    const magnet = hashOf(feedMagnet) === hash ? feedMagnet : nyaaMagnet(hash, name);
    const seeders = Math.max(0, Number(xmlNamespacedText(block, 'seeders')) || 0);
    const size = parseSize(xmlNamespacedText(block, 'size'));
    items.push({ source: 'Nyaa', name, hash, magnet, size, seeders });
    if (items.length >= 75) break;
  }
  return items;
}
export function parseNyaaHtml(html) {
  const items = [];
  const rowPattern = /<tr\b[^>]*class=(["'])[^"']*\b(?:default|success|danger)\b[^"']*\1[^>]*>([\s\S]*?)<\/tr\s*>/gi;
  for (const [, , row] of String(html).matchAll(rowPattern)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => match[1]);
    if (cells.length < 7) continue;
    const categoryId = cells[0].match(/[?&]c=(\d+_\d+)/i)?.[1] || '';
    const category = decodeXml(cells[0].match(/\balt=(["'])(.*?)\1/i)?.[2] || '');
    if (!nyaaCategoryAllowed(categoryId, category)) continue;
    const titleLinks = [...cells[1].matchAll(/<a\b[^>]*href=(["'])[^"']*\/view\/\d+\1[^>]*>([\s\S]*?)<\/a\s*>/gi)];
    const name = htmlText(titleLinks.at(-1)?.[2] || '');
    const magnet = decodeXml(cells[2].match(/href=(["'])(magnet:\?[^"']+)\1/i)?.[2] || '');
    const hash = hashOf(magnet);
    if (!name || !hash) continue;
    const size = parseSize(htmlText(cells[3]));
    const seeders = Math.max(0, Number(htmlText(cells[5])) || 0);
    items.push({ source: 'Nyaa', name, hash, magnet, size, seeders });
    if (items.length >= 75) break;
  }
  return items;
}
function nyaaBaseUrls() {
  const configured = process.env.NYAA_BASE_URL?.trim();
  const bases = [];
  for (const candidate of configured ? [configured] : endpoints.nyaa) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password && !bases.includes(url.origin)) bases.push(url.origin);
    } catch { /* ignorar dominio inválido */ }
  }
  return bases;
}
const nyaaCooldownUntil = new Map();
async function queryNyaaBase(fetcher, base, query, timeoutMs) {
  try {
    const xml = await text(fetcher, urlWith(`${base}/`, { page: 'rss', q: query, c: '0_0', f: '0' }), 'application/xml, text/xml;q=0.9, */*;q=0.8', timeoutMs);
    if (isAntiBotChallenge(xml)) throw new Error('SOURCE_CHALLENGE');
    const items = parseNyaaRss(xml);
    const completeFeed = !/<item\b/i.test(xml) || /<(?:[\w.-]+:)?infohash\b/i.test(xml) || /magnet:\?/i.test(xml);
    if (completeFeed) return items;
  } catch (error) {
    checkCancellation();
    // No intentar sortear el desafío de acceso del mismo dominio.
    if (error.message === 'SOURCE_CHALLENGE') throw sourceUnavailable();
  }
  // Algunos mirrors omiten hashes en RSS y sí los incluyen en su tabla HTML.
  const html = await text(fetcher, urlWith(`${base}/`, { q: query, c: '0_0', f: '0', s: 'seeders', o: 'desc' }), 'text/html, */*;q=0.8', timeoutMs);
  if (!/<table\b/i.test(html) || isAntiBotChallenge(html)) throw new SyntaxError('HTML inválido');
  return parseNyaaHtml(html);
}
export async function queryNyaa(fetcher, query, trackHealth = false) {
  const all = nyaaBaseUrls();
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (nyaaCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) throw sourceUnavailable();
  let lastError = sourceUnavailable();
  for (const base of bases.length ? bases : all) {
    try {
      const items = await queryNyaaBase(fetcher, base, query, trackHealth ? 5000 : 8000);
      if (trackHealth) nyaaCooldownUntil.delete(base);
      return items;
    } catch (error) {
      checkCancellation();
      lastError = error;
      if (trackHealth) nyaaCooldownUntil.set(base, Date.now() + UPSTREAM_COOLDOWN_MS);
    }
  }
  throw lastError;
}
