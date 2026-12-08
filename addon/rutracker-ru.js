import { fetchUpstream } from './request.js';
// rutracker.ru: tracker ruso sin registro con magnets en la lista de resultados. Solo habla HTTP
// (no hay HTTPS en el dominio), la búsqueda es `GET /tracker.php?f[]=-1&nm=<texto>&o=10&s=2&tm=-1`
// y cada fila trae magnet `btih`, tamaño y pares reales. Nunca se pide `dl.php` ni `viewtopic.php`.
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers } from './common.js';

export const RUTRACKER_RU_BASE = 'http://rutracker.ru';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 75;

// El tracker marca el doblaje ruso con «MVO»/«DVO»/«Dub» y, a veces, subtítulos RUS aparte.
function languageTag(name) {
  const value = String(name);
  const russian = /\b(?:MVO|DVO|AVO|Dub)\b/i.test(value)
    || /Дубл|Многоголос|Одноголос|Любительск|Закадров/i.test(value);
  // Se usa la forma «audio Russian» y no «[Russian]»: muchos títulos acaban en «+Sub (Rus, Eng)» y
  // el detector compartido descarta una etiqueta entre corchetes que siga a «sub» por considerarla
  // subtítulos. «audio …» expresa lo mismo (doblaje/МВО ruso) sin caer en esa ambigüedad.
  return russian ? 'audio Russian' : '';
}

// Los títulos de series usan «Сезон: 2, серии: 1-20 (из 20)» o «2 сезон / 1-10 серия из 10».
// Se normaliza a SxxEyy solo cuando es un episodio suelto: un pack de varios episodios se queda
// sin etiqueta y el filtro común lo descarta para no abrir el archivo equivocado.
export function rutrackerRuEpisodeTag(name) {
  const value = String(name || '');
  // Sin `\b` junto a letras cirílicas: en JS `\b` solo entiende ASCII, así que «сезон /» no
  // formaría límite y la expresión nunca casaría.
  const season = value.match(/[СсC]езон[а-яё]*\s*[:№]?\s*(\d{1,2})(?!\d)/i)?.[1]
    || value.match(/(?<!\d)(\d{1,2})\s*[СсC]езон/i)?.[1];
  // «Сезон: 2, серия: 3 (из 10)», «4 серия из 8» y «Серии 1-20» (este último lo descarta `multi`).
  const episode = value.match(/(?:[СсC]ери[яий][а-яё]*|[Ээ]пизод[а-яё]*|[Вв]ыпуск[а-яё]*)\s*[:№]?\s*(\d{1,3})(?!\d)/i)?.[1]
    || value.match(/(?:^|[\s/])(\d{1,3})\s*[СсC]ери[яий][а-яё]*/i)?.[1];
  if (!season || !episode) return '';
  const multi = /[СсC]ери[яий][а-яё]*\s*[:№]?\s*\d{1,3}\s*[-–]\s*\d{1,3}/i.test(value)
    || /\d{1,3}\s*[-–]\s*\d{1,3}\s*[СсC]ери[яий]/i.test(value);
  if (multi) return '';
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

// Ruso «1.43 GB», pero también «1 536,2 МБ»: se aceptan unidades latinas y cirílicas.
export function parseRutrackerRuSize(cell) {
  const value = String(cell || '').trim();
  const latin = parseSize(value);
  if (latin) return latin;
  const match = value.match(/([\d\s.,]+)\s*(?:мб|гб|кб|тб)/i);
  if (!match) return 0;
  const amount = Number(match[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = value.toLowerCase().match(/(?:мб|гб|кб|тб)/)[0];
  const power = unit === 'кб' ? 1 : unit === 'мб' ? 2 : unit === 'гб' ? 3 : 4;
  const bytes = Math.round(amount * 1024 ** power);
  return Number.isSafeInteger(bytes) ? bytes : 0;
}

export function parseRutrackerRuHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*\bid=["']tor_\d+["'][^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const rawMagnet = row.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1];
    if (!rawMagnet) continue;
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    // El título incluye los iconos de estado (oro/plata): se quitan del texto visible.
    const titleMatch = row.match(/<a\b[^>]*href=["'][^"']*viewtopic\.php\?t=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const rawName = htmlText(titleMatch?.[1] || '');
    const episode = rutrackerRuEpisodeTag(rawName);
    // `matches()` solo reconoce SxxEyy: se añade la forma normalizada sin tocar el título original.
    const name = episode ? `${rawName} ${episode}` : rawName;
    if (!rawName || name.length > 190) continue;
    const sizeCell = row.match(/<u>([^<]*(?:GB|GiB|MB|MiB|МБ|ГБ|КБ|ТБ)[^<]*)<\/u>/i)?.[1];
    const seedersCell = row.match(/<td\b[^>]*class=["'][^"']*\bseedmed\b[^"']*["'][^>]*>[\s\S]*?<b>([\d\s]+)<\/b>/i)?.[1];
    const size = parseRutrackerRuSize(htmlText(sizeCell || ''));
    const seeders = Number.parseInt(String(seedersCell || '').replace(/[^\d]/g, ''), 10);
    let trackers = [];
    try { trackers = new URL(magnet).searchParams.getAll('tr'); } catch { /* magnet sin trackers */ }
    const language = languageTag(name);
    seen.add(hash);
    items.push({
      source: 'RuTracker.RU',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) ? { seeders } : {}),
      ...(language ? { languages: language } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryRutrackerRu(fetcher, query) {
  const search = String(query || '').replace(/\bS(\d{1,2})E(\d{1,3})\b/gi, 'сезон $1 сери $2').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const url = `${RUTRACKER_RU_BASE}/tracker.php?f%5B%5D=-1&nm=${encodeURIComponent(search)}&o=10&s=2&tm=-1`;
  const response = await fetchUpstream(fetcher, url, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'text/html, */*;q=0.8', 'User-Agent': USER_AGENT }
  });
  if (!response.ok) throw new Error(`rutracker.ru HTTP ${response.status}`);
  const html = await response.text();
  if (typeof html !== 'string' || html.length > 2_000_000) throw new SyntaxError('HTML inválido');
  if (!/rutracker\.ru/i.test(html)) throw new Error('HTML inválido');
  return parseRutrackerRuHtml(html);
}
