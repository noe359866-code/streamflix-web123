import { checkCancellation } from './provider-support.js';
import { isAntiBotChallenge } from './providers/support.js';
// uindex: índice público de la DHT. La búsqueda es `GET /search.php?search=<texto>&c=0` y la tabla
// publica magnet completo, tamaño y pares reales por fila, así que basta una petición por consulta.
// No se accede a `/details.php` ni a `/download.php` (solo metadatos de la lista).
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseCount, parseSize, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';

export const UINDEX_BASE = 'https://uindex.org';
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ITEMS = 75;

function languageTag(name) {
  // El índice rota poco y publica copias en varios idiomas: solo se etiqueta lo que dice el título.
  const value = String(name || '');
  const esSub = /\b(?:vose|subtitul\w*|subs?)\b/i.test(value) && !/\b(?:audio|doblaje|doblado|dublado)\b/i.test(value);
  const esCast = !esSub && /\b(?:castellano|castiliano|castizo|iberic[oa]?|peninsular|castilian|dual[\s._-]*(?:cast(?:ellano|iliano|izo)?|cas)|es[\s._-]+(?:es|cas|cast)|(?:esp|spa)[\s._-]+(?:es|cas|cast)|sca)\b/i.test(value)
    && !/\b(?:full[\s._-]+cast|cast[\s._-]+away|cast[\s._-]+commentary|no[\s._-]+(?:cast|cas)|sin[\s._-]+(?:cast|cas))\b/i.test(value);
  const esLat = !esSub && /\b(?:latino|latina|latam|dual[\s._-]*(?:lat(?:ino|am|in)?|la|mx|419|neutro)|(?:es|esp|spa)[\s._-]+(?:419|la|mx|lat)|spl|snl)\b/i.test(value)
    && !/\b(?:no[\s._-]+latino|sin[\s._-]+latino)\b/i.test(value);
  const tags = [];
  if (esCast) tags.push('[Castilian Spanish]');
  else if (!esSub && !esLat && /\b(?:espanol|español|spanish)\b/i.test(value)) tags.push('[Spanish]');
  if (esLat) tags.push('[Latin Spanish]');
  return mergeLanguageTags(tags.join(' '), bracketLanguageTags(value));
}

export function parseUindexHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const rawMagnet = row.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1];
    if (!rawMagnet) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    const link = row.match(/<a\b[^>]*href=["'](?:https:\/\/uindex\.org)?(\/details\.php\?id=\d+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const name = htmlText((link?.[2] || '').replace(/^Download Magnet$/i, '')).trim();
    if (!name || name.length > 190) continue;
    const cell = cls => {
      const match = row.match(new RegExp(`<td\\b[^>]*class=["'][^"']*${cls}[^"']*["'][^>]*>([\\s\\S]*?)<\\/td\\s*>`, 'i'));
      return match ? htmlText(match[1]) : '';
    };
    const seeders = parseCount(cell('sr-col-seeders').replace(/[^\d.,\s]/g, ''));
    const size = parseSize(cell('sr-col-size'));
    let trackers = [];
    try { trackers = new URL(magnet).searchParams.getAll('tr'); } catch { /* magnet sin trackers */ }
    const language = languageTag(name);
    seen.add(hash);
    items.push({
      source: 'UIndex',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      ...(Number.isSafeInteger(size) && size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(language ? { languages: language } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryUindex(fetcher, query) {
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const url = `${UINDEX_BASE}/search.php?search=${encodeURIComponent(search)}&c=0`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', 8000, { 'User-Agent': USER_AGENT });
  if (!/uindex\.org/i.test(html) || isAntiBotChallenge(html)) throw new SyntaxError('HTML inválido');
  checkCancellation();
  return parseUindexHtml(html);
}
