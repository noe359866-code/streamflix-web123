import { episodeMatches } from './episodes.js';
import { budgetMs } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { isPublicHttpUrl } from './destinations.js';
export const PUBLIC_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'https://1.tracker.eu.org/announce',
  'https://2.tracker.eu.org/announce'
];
const PUBLIC_TRACKER_SET = new Set(PUBLIC_TRACKERS);

export async function text(fetcher, url, accept = 'application/xml, text/xml;q=0.9, */*;q=0.8', timeoutMs = 8000, headers = {}, maxBytes = 2_000_000) {
  const response = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(budgetMs(timeoutMs)), maxBytes, headers: { Accept: accept, ...headers } });
  assertCompleteResponse(response);
  const body = await response.text();
  if (typeof body !== 'string' || Buffer.byteLength(body) > maxBytes) throw new SyntaxError('Respuesta demasiado grande');
  return body;
}

export function urlWith(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

const MAGNET_BTIH_RE = /(?:^|[?&])xt=urn(?::|%3a)btih(?::|%3a)([a-f\d]{40}|[a-z2-7]{32})(?:[&#]|$)/i;
const RAW_BTIH_RE = /^(?:[a-f\d]{40}|[a-z2-7]{32})$/i;
const VALID_TRACKER_CACHE = new Map();
const MAX_VALID_TRACKER_CACHE = 512;

export function hashOf(value) {
  if (typeof value !== 'string' || !value || value.length > 8192) return null;
  let hash = RAW_BTIH_RE.test(value) ? value : null;
  if (!hash && (value.startsWith('magnet:?') || value.slice(0, 8).toLowerCase() === 'magnet:?')) {
    hash = value.match(MAGNET_BTIH_RE)?.[1] || null;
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

/**
 * Devuelve el BTIH sólo cuando todas las identificaciones válidas coinciden.
 * Un valor ausente o malformado no impone nada; dos hashes distintos sí invalidan
 * la fila en vez de dejar que un parser elija uno y reconstruya un magnet ajeno.
 */
export function consistentHash(...values) {
  const hashes = values.map(value => hashOf(value)).filter(Boolean);
  if (!hashes.length) return null;
  return hashes.every(hash => hash === hashes[0]) ? hashes[0] : null;
}

function isSafeTrackerUrl(tr) {
  if (PUBLIC_TRACKER_SET.has(tr)) return true;
  const cached = VALID_TRACKER_CACHE.get(tr);
  if (cached !== undefined) {
    VALID_TRACKER_CACHE.delete(tr);
    VALID_TRACKER_CACHE.set(tr, cached);
    return cached;
  }
  let valid = false;
  try {
    const u = new URL(tr);
    // Normalizar con URL HTTP también detecta IPv4 abreviadas, octales o hexadecimales.
    // DNS puede cambiar después: el cliente torrent debe aplicar su propia política de red.
    valid = ['udp:', 'http:', 'https:'].includes(u.protocol)
      && !u.username
      && !u.password
      && isPublicHttpUrl(`http://${u.host}/`);
  } catch {
    valid = false;
  }
  if (VALID_TRACKER_CACHE.size >= MAX_VALID_TRACKER_CACHE) {
    VALID_TRACKER_CACHE.delete(VALID_TRACKER_CACHE.keys().next().value);
  }
  VALID_TRACKER_CACHE.set(tr, valid);
  return valid;
}

export function sanitizeTrackers(list) {
  const clean = [];
  const seen = new Set();
  for (const tr of Array.isArray(list) ? list.slice(0, 256) : []) {
    if (typeof tr !== 'string' || tr.length > 512 || seen.has(tr)) continue;
    if (!isSafeTrackerUrl(tr)) continue;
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

// El addon no sirve contenido para adultos. Los índices lo mezclan con cualquier consulta (códigos
// JAV, estudios o palabras del título), así que se descarta antes de comparar títulos: un título
// corto («It», «123») podría coincidir por casualidad con una ficha de ese tipo.
export const ADULT_RELEASE_TITLE = /\b(?:jav|hentai|r-?18|xxx|porn|onlyfans|adult|18禁|milf|faphouse|brazzers|bangbros|realitykings|naughtyamerica)\b|成人|無碼|无码|有码|有碼|里番|裏番|人妖|伪娘|無修正|无修正/i;

const HAS_NON_ASCII_RE = /[^\u0000-\u007f]/;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const APOSTROPHES_RE = /['’ʼ`´]/g;
const NON_ALNUM_UNICODE_RE = /[^\p{L}\p{N}]+/gu;
const NON_ALNUM_ASCII_RE = /[^a-z0-9]+/g;

export function normalize(s) {
  if (!s) return '';
  const raw = String(s);
  if (!HAS_NON_ASCII_RE.test(raw)) {
    return raw.toLowerCase().replace(APOSTROPHES_RE, '').replace(NON_ALNUM_ASCII_RE, ' ').trim();
  }
  // Se conservan letras y números de cualquier alfabeto: los títulos rusos, japoneses o árabes de
  // Cinemeta también deben poder compararse con el nombre del release (antes quedaban vacíos).
  return raw.normalize('NFD').replace(COMBINING_MARKS_RE, '').toLowerCase().replace(APOSTROPHES_RE, '').replace(NON_ALNUM_UNICODE_RE, ' ').trim();
}

/** Quita diacríticos para rutas latinas: «Amélie» → «amelie», no «am-lie». */
export function deburr(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe').replace(/[ßẞ]/g, 'ss')
    .replace(/[øØ]/g, 'o').replace(/[đĐðÐ]/g, 'd').replace(/[þÞ]/g, 'th').replace(/[łŁ]/g, 'l');
}

/** Slug para buscadores de ruta (`/torrents/<slug>.html`), cortado en límite de palabra. */
export function asciiSlug(value, { lower = true, maxLength = 80 } = {}) {
  const source = lower ? deburr(value).toLowerCase() : deburr(value);
  const parts = source.replace(/['’ʼ`´]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  let slug = '';
  for (const part of parts) {
    const next = slug ? `${slug}-${part}` : part;
    if (next.length > maxLength) {
      if (!slug) slug = part.slice(0, maxLength);
      break;
    }
    slug = next;
  }
  return slug;
}

/** Recuento entero >= 0; `undefined` cuando el origen no informa (nunca un 0 inventado). */
export function parseCount(value) {
  if (value === null || value === undefined) return undefined;
  const raw = String(value).trim();
  if (!raw) return undefined;
  const digits = /^\d{1,3}(?:[.,\s\u00a0]\d{3})+$/.test(raw) ? raw.replace(/[.,\s\u00a0]/g, '') : raw;
  if (!/^\d+$/.test(digits)) return undefined;
  const count = Number(digits);
  return Number.isFinite(count) ? Math.min(Number.MAX_SAFE_INTEGER, count) : undefined;
}

/** Seeders numéricos de APIs JSON: admite `"12"`, rechaza `''`, `null`, negativos e `Infinity`. */
export function safeSeeders(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return undefined;
  if (typeof value === 'string' && !value.trim()) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(n)) : undefined;
}

export function safeBytes(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

const COMPARABLE_CACHE = new Map();
const MAX_COMPARABLE_CACHE = 128;

// Variante para comparar títulos: «Fast & Furious» y «Fast.and.Furious» son el mismo título y
// «and» no aporta significado al emparejar, así que se omite en ambos lados.
export function comparableTitle(value) {
  if (!value) return '';
  const raw = String(value);
  const cacheable = raw.length <= 120;
  if (cacheable) {
    const cached = COMPARABLE_CACHE.get(raw);
    if (cached !== undefined) {
      COMPARABLE_CACHE.delete(raw);
      COMPARABLE_CACHE.set(raw, cached);
      return cached;
    }
  }
  const result = normalize(raw.includes('&') ? raw.replace(/&/g, ' and ') : raw)
    .replace(/\band\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cacheable) {
    if (COMPARABLE_CACHE.size >= MAX_COMPARABLE_CACHE) {
      COMPARABLE_CACHE.delete(COMPARABLE_CACHE.keys().next().value);
    }
    COMPARABLE_CACHE.set(raw, result);
  }
  return result;
}
const comparable = comparableTitle;

// Acepta S01E02, S01.E02, S01 E02, S01-E02, T01E02, T01C02, T1x01, 1x02, «Cap. 102» y «Ep 01».
// Qué temporada y episodio son lo decide `episodeMatches`.
const EPISODE_TAG = /\b[ST]\d{1,3}[\s._-]*[EC]\d{1,4}(?!\d)|\b[ST]\d{1,3}x\d{1,4}(?!\d|p\b)|\b\d{1,3}x\d{1,4}(?!\d|p\b)|\b(?:cap(?:[ií]tulo)?|episodio|episode|ep|e)[.\s_-]*\d{1,4}(?!\d)|\b[ST]\d{1,3}[\s._-]+(?:ep(?:isodio|isode)?[.\s_-]*|[-–]\s*)\d{1,3}(?!\d)/i;
const EXPLICIT_ANIME_EPISODE = /^\s*(?:[-–]\s*\d{1,3}(?:v\d+)?(?=$|[\s._\[\]()])|[\[(]\d{1,3}(?:v\d+)?[\])]|#\d{1,3}(?!\d)|(?:ep|episode|episodio|cap(?:[ií]tulo?)?)[.\s_-]*\d{1,4}(?!\d)|(?:^|[\s._\[(-])\d{1,2}\s?de\s?\d{1,2}(?![\da-z])|第\s*(?:\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*[集话話]|제\s*\d{1,3}\s*화)/i;
const QUALITY_START = /^(?:(?:2160|1080|720|576|480)p?(?!\d)|4k|uhd|hdr|dv|bluray|blu-ray|bdremux|remux|web(?:-?dl|-?rip)?|hdtv|hdrip|dvdrip|dvd|brrip|x26[45]|h\.?26[45]|hevc|avc|10bit|8bit|aac|ac3|dts|atmos|proper|repack|extended|unrated|directors?|theatrical|remastered|multi|dual|vostfr|truefrench|french|spanish|espa[nñ]ol|latino|latam|latin|lat|castellano|castilian|castiliano|castizo|cast|cas|iberico|peninsular|neutro|english|ita|ger|rus|jpn|sub|subs|dubbed|mkv|mp4|avi|mov|webm)\b/i;
const SEQUEL_PREFIX = /^(?:part|pt|chapter)\s*[._-]*(?:[2-9]|i{2,3}|iv|v|two|three|four|five)\b/i;

// Sin año en el release, `Heat` no debe casar con `Heat 2 1080p` ni `Dune` con
// `Dune Part Two 1080p`. Solo se mira el comienzo del resto antes de la calidad;
// el grupo release al final (`...x264-GROUP`) nunca se penaliza.
export function impliesAnotherMovie(release, title, precomputedNormRelease) {
  const normRelease = precomputedNormRelease ?? comparable(release);
  const index = ` ${normRelease} `.indexOf(` ${title} `);
  if (index < 0) return false;
  // `index` ya incluye el espacio inicial de la cadena acolchada: sumar otro +1
  // se comía el primer carácter del resto («2 1080p» → «1080p», «ii» → «i»).
  const tail = normRelease.slice(index + title.length).trim();
  if (!tail) return false;
  const words = tail.split(' ');
  const lead = [];
  for (const word of words) {
    if (QUALITY_START.test(word)) break;
    lead.push(word);
    if (lead.length >= 3) break;
  }
  const prefix = lead.join(' ');
  // En anime «Obra II - 11» / «Obra III - 02» es otra entrega, no «Obra» T1.
  const romanSequel = /^(?:ii|iii|iv)(?:\s+\d{1,3}(?:\s|$)|$)/.test(prefix);
  return SEQUEL_PREFIX.test(prefix) || /^[2-9]$/.test(lead[0] || '') || romanSequel;
}

export function matchesWithPreparedTitle(normalizedTitle, paddedTitle, name, type, season, episode, yearStr) {
  if (!normalizedTitle) return false;
  const release = String(name || '');
  const normRelease = comparable(release);
  if (!(` ${normRelease} `.includes(paddedTitle))) return false;
  if (type === 'series') {
    if (!episodeMatches(release, season, episode)) return false;
    if (EPISODE_TAG.test(release)) return true;
    if (Number(season) === 1) {
      // Solo se acepta cuando el título pedido abre el segmento (tras etiquetas [Grupo] o alias «/»)
      // y le sigue directamente el marcador de episodio anime (« - 01», «[01]», «#01»).
      const stripped = release.replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+\s*/u, '');
      const segments = [stripped, ...stripped.split('/')].map(part => part.trim()).filter(Boolean);
      const escaped = normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s._-]+');
      const titleRe = new RegExp(`^${escaped}(?![\\p{L}\\p{N}])`, 'iu');
      const titleWords = normalizedTitle.split(' ').length;
      for (const segment of segments) {
        const normSeg = comparableTitle(segment);
        if (normSeg !== normalizedTitle && !normSeg.startsWith(`${normalizedTitle} `)) continue;
        const direct = segment.match(titleRe);
        let tail = direct ? segment.slice(direct[0].length) : '';
        if (!tail && normSeg.startsWith(`${normalizedTitle} `)) {
          const words = segment.trim().split(/[\s._]+/).filter(Boolean);
          let consumed = 0;
          let idx = 0;
          for (; idx < words.length && consumed < titleWords; idx++) {
            const w = comparableTitle(words[idx]);
            if (w) consumed += w.split(' ').length;
          }
          tail = words.slice(idx).join(' ');
        }
        if (tail && EXPLICIT_ANIME_EPISODE.test(tail)) return true;
      }
      return false;
    }
    return false;
  }
  if (/\bS\d{1,2}(?:[\s._-]*E\d{1,3})?\b/i.test(release)) return false;
  const years = release.match(/\b(?:19|20)\d{2}\b/g);
  if (yearStr && years && !years.includes(yearStr)) return false;
  return !impliesAnotherMovie(release, normalizedTitle, normRelease);
}

export function matches(title, name, type, season, episode, year) {
  const normalizedTitle = comparable(title);
  if (!normalizedTitle) return false;
  return matchesWithPreparedTitle(
    normalizedTitle,
    ` ${normalizedTitle} `,
    name,
    type,
    season,
    episode,
    year ? String(year) : ''
  );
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
  const match = String(xml).match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}\\s*>`, 'i'));
  return match ? decodeXml(match[1]).trim() : '';
}

/** En RSS <link> es texto; en Atom es `<link rel="alternate" href="…"/>`. */
export function xmlLink(xml) {
  const source = String(xml || '');
  const plain = xmlText(source, 'link');
  if (plain) return plain;
  let fallback = '';
  for (const [, attrs] of source.matchAll(/<(?:[\w.-]+:)?link\b([^>]*)\/?\s*>/gi)) {
    const href = xmlAttribute(attrs, 'href');
    if (!href) continue;
    const rel = xmlAttribute(attrs, 'rel').toLowerCase();
    if (!rel || rel === 'alternate') return href;
    if (!fallback) fallback = href;
  }
  return fallback;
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
  } else if (hasComma && /^\d{1,3},\d{3}$/.test(rawAmount) && /^[gt]i?b$/i.test(match[2] || '')) {
    // En trackers ES/FR/RU «1,234 GB» son 1,234 GB decimales; sin este caso se
    // mostraba ×1000 (1,23 TB). En bytes/KB/MB («1,024 bytes», «1,234 MB») y con
    // varios grupos de millares («1,234,567») la coma sigue siendo de miles.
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
