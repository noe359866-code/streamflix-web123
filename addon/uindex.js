import { fetchUpstream } from './request.js';
// uindex: índice público de la DHT. La búsqueda es `GET /search.php?search=<texto>&c=0` y la tabla
// publica magnet completo, tamaño y pares reales por fila, así que basta una petición por consulta.
// No se accede a `/details.php` ni a `/download.php` (solo metadatos de la lista).
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers } from './common.js';

export const UINDEX_BASE = 'https://uindex.org';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 75;

const AUDIO_LANGUAGE_LABELS = {
  es: 'Spanish', 'es-419': 'Latin Spanish', 'es-la': 'Latin Spanish', 'es-mx': 'Latin Spanish',
  'es-es': 'Castilian Spanish', en: 'English', pt: 'Portuguese', 'pt-br': 'Brazilian Portuguese',
  fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  uk: 'Ukrainian', zh: 'Chinese', tr: 'Turkish', pl: 'Polish', hi: 'Hindi', ta: 'Tamil'
};

function languageTag(name) {
  const tags = [];
  // El índice rota poco y publica copias en varios idiomas: solo se etiqueta lo que dice el título.
  if (/\b(?:castellano|espanol|spanish)\b/i.test(name)) tags.push('[Spanish]');
  if (/\b(?:latino|latam|esp\s*lat)\b/i.test(name)) tags.push('[Latin Spanish]');
  for (const [, code] of String(name).matchAll(/\[(es(?:-[a-z0-9]{2,3})?|en|pt(?:-br)?|fr|de|it|ja|ko|zh|uk|tr|pl|hi|ta)\]/gi)) {
    const label = AUDIO_LANGUAGE_LABELS[String(code).toLowerCase()];
    if (label && !tags.includes(`[${label}]`)) tags.push(`[${label}]`);
  }
  return tags.join(' ');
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
    const seeders = Number.parseInt(cell('sr-col-seeders').replace(/[^\d]/g, ''), 10);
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
      ...(Number.isFinite(seeders) && seeders >= 0 ? { seeders } : {}),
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
  const response = await fetchUpstream(fetcher, url, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
  });
  if (!response.ok) throw new Error(`uindex HTTP ${response.status}`);
  const html = await response.text();
  if (typeof html !== 'string' || html.length > 2_000_000) throw new SyntaxError('HTML inválido');
  if (!/uindex\.org/i.test(html)) throw new Error('HTML inválido');
  return parseUindexHtml(html);
}
