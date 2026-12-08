import { fetchUpstream } from './request.js';
export const PUBLIC_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'https://1.tracker.eu.org/announce',
  'https://2.tracker.eu.org/announce'
];

export async function text(fetcher, url, accept = 'application/xml, text/xml;q=0.9, */*;q=0.8', timeoutMs = 8000, headers = {}, maxBytes = 2_000_000) {
  const response = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(timeoutMs), maxBytes, headers: { Accept: accept, ...headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (typeof body !== 'string' || Buffer.byteLength(body) > maxBytes) throw new SyntaxError('Respuesta demasiado grande');
  return body;
}

export function urlWith(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export function hashOf(value) {
  if (typeof value !== 'string') return null;
  let hash = value.match(/^(?:[a-f\d]{40}|[a-z2-7]{32})$/i)?.[0];
  if (!hash && value.startsWith('magnet:?')) {
    try {
      const xt = new URL(value).searchParams.getAll('xt').find(x => /^urn:btih:(?:[a-f\d]{40}|[a-z2-7]{32})$/i.test(x));
      hash = xt?.slice(9);
    } catch { return null; }
  }
  if (!hash) return null;
  if (hash.length === 40) return hash.toLowerCase();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, buffer = 0, hex = '';
  for (const c of hash.toUpperCase()) {
    buffer = (buffer << 5) | alphabet.indexOf(c); bits += 5;
    if (bits >= 8) { bits -= 8; hex += ((buffer >>> bits) & 255).toString(16).padStart(2, '0'); }
  }
  return hex;
}

export function sanitizeTrackers(list) {
  const clean = [];
  const seen = new Set();
  for (const tr of Array.isArray(list) ? list : []) {
    if (typeof tr !== 'string' || tr.length > 512 || seen.has(tr)) continue;
    try {
      const u = new URL(tr);
      const validHost = u.hostname === 'localhost' || (u.hostname.includes('.') && /\.[a-z]{2,}$/i.test(u.hostname)) || /^\[?[a-f\d:.]+\]?$/i.test(u.hostname);
      if (!['udp:', 'http:', 'https:'].includes(u.protocol) || !validHost || u.username || u.password) continue;
    } catch { continue; }
    seen.add(tr);
    clean.push(tr);
    if (clean.length >= 30) break;
  }
  return clean;
}

export function trackers(magnet) {
  if (typeof magnet !== 'string' || !magnet.startsWith('magnet:?')) return [];
  try {
    return sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')).map(tr => `tracker:${tr}`);
  } catch { return []; }
}

export function magnetUri(hash, name = '', trackerList = []) {
  const cleanTrackers = sanitizeTrackers(trackerList);
  const tr = cleanTrackers.map(tracker => `&tr=${encodeURIComponent(tracker)}`).join('');
  return `magnet:?xt=urn:btih:${hash}${name ? `&dn=${encodeURIComponent(name)}` : ''}${tr}`;
}

export function normalize(s) {
  // Se conservan letras y números de cualquier alfabeto: los títulos rusos, japoneses o árabes de
  // Cinemeta también deben poder compararse con el nombre del release (antes quedaban vacíos).
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Variante para comparar títulos: «Fast & Furious» y «Fast.and.Furious» son el mismo título y
// «and» no aporta significado al emparejar, así que se omite en ambos lados.
function comparable(value) {
  return normalize(String(value || '').replace(/&/g, ' and ')).replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
}

// Acepta S01E02, S01.E02, S01 E02, S01-E02 y 1x02.
const EPISODE_TAG = /\bS(\d{1,2})[\s._-]*E(\d{1,3})(?!\d)|\b(\d{1,2})x(\d{1,3})(?!\d)/i;

export function matches(title, name, type, season, episode, year) {
  const release = String(name || '');
  const normalizedTitle = comparable(title);
  if (!normalizedTitle || !(` ${comparable(release)} `.includes(` ${normalizedTitle} `))) return false;
  if (type === 'series') {
    const match = release.match(EPISODE_TAG);
    if (!match) return false;
    const matchSeason = Number(match[1] ?? match[3]);
    const matchEpisode = Number(match[2] ?? match[4]);
    // Sin fileIdx no se puede elegir el archivo: se rechazan packs multi-episodio
    // (S01E02E03, S01E02-E03, S01E02.03, 1x02-1x03) para no reproducir el capítulo equivocado.
    const tail = release.slice(match.index + match[0].length);
    if (/^[\s._-]*E\d{1,3}(?!\d)/i.test(tail) || /^[\s._-]*(?:-|x)\s*E?\d{1,3}(?!\d)/i.test(tail) || /^\.\d{1,3}(?!\d)(?!p)/i.test(tail)) return false;
    return matchSeason === season && matchEpisode === episode;
  }
  if (/\bS\d{1,2}(?:[\s._-]*E\d{1,3})?\b/i.test(release)) return false;
  const years = release.match(/\b(?:19|20)\d{2}\b/g);
  return !year || !years || years.includes(String(year));
}

export function decodeXml(value) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return String(value || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (token, cdata, entity) => {
    // CDATA is literal text: entity-looking substrings inside it must not be decoded.
    if (cdata !== undefined) return cdata;
    if (!entity) return token;
    if (entity[0] !== '#') return entities[entity.toLowerCase()] ?? token;
    const codePoint = entity[1]?.toLowerCase() === 'x'
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    const validXmlCodePoint = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    return validXmlCodePoint ? String.fromCodePoint(codePoint) : token;
  });
}

export function xmlText(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i'));
  return match ? decodeXml(match[1]).trim() : '';
}

export function xmlAttribute(attributes, name) {
  const match = String(attributes).match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match ? decodeXml(match[2]) : '';
}

export function xmlNamespacedText(xml, localName) {
  const match = String(xml).match(new RegExp(`<(?:[\\w.-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${localName}\\s*>`, 'i'));
  return match ? decodeXml(match[1]).trim() : '';
}

export function htmlText(value) {
  return decodeXml(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function htmlHref(value) {
  const match = String(value || '').match(/href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  return decodeXml(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

export function parseSize(value) {
  const match = String(value || '').trim().match(/^([\d.,]+)\s*([kmgt]i?b|bytes?)?$/i);
  if (!match) return 0;
  const rawAmount = match[1];
  const hasComma = rawAmount.includes(',');
  const hasDot = rawAmount.includes('.');
  let normalizedAmount = rawAmount;
  if (hasComma && hasDot) {
    const decimalSeparator = rawAmount.lastIndexOf(',') > rawAmount.lastIndexOf('.') ? ',' : '.';
    normalizedAmount = decimalSeparator === ','
      ? rawAmount.replace(/\./g, '').replace(',', '.')
      : rawAmount.replace(/,/g, '');
  } else if (hasComma && /,\d{1,2}$/.test(rawAmount)) {
    normalizedAmount = rawAmount.replace(',', '.');
  } else {
    normalizedAmount = rawAmount.replace(/,/g, '');
  }
  const amount = Number(normalizedAmount);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  const unit = (match[2] || 'b').toLowerCase();
  const power = unit.startsWith('k') ? 1 : unit.startsWith('m') ? 2 : unit.startsWith('g') ? 3 : unit.startsWith('t') ? 4 : 0;
  const bytes = Math.round(amount * (1024 ** power));
  return Number.isSafeInteger(bytes) ? bytes : 0;
}

export { createRequestGate } from './request-gate.js';
