import { runtimeFetch } from './compat.js';
import { isPublicHttpUrl } from './destinations.js';
import { budgetMs, validStreamId } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';

export const FANPELIS_MANIFEST_URL = 'https://7e2a912be9c9-fanpelis-stremio.baby-beamup.club/manifest.json';
export const FANPELIS_ORIGIN = new URL(FANPELIS_MANIFEST_URL).origin;
export const FANPELIS_MANIFEST_CONTRACT = Object.freeze({
  resources: Object.freeze(['stream']),
  types: Object.freeze(['movie', 'series']),
  idPrefixes: Object.freeze(['tt', 'tmdb:'])
});
export const FANPELIS_STREAM_NAME = 'FanPelis · HLS';
export const MAX_FANPELIS_STREAMS = 5;

const MAX_TITLE_LENGTH = 1200;
const SAFE_REQUEST_HEADERS = new Map([
  ['accept', 'Accept'],
  ['accept-language', 'Accept-Language'],
  ['origin', 'Origin'],
  ['referer', 'Referer'],
  ['user-agent', 'User-Agent']
]);

function safeText(value, maxLength = MAX_TITLE_LENGTH) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function validFanPelisStreamId(type, id) {
  return typeof id === 'string'
    && id.length <= 80
    && FANPELIS_MANIFEST_CONTRACT.types.includes(type)
    && FANPELIS_MANIFEST_CONTRACT.idPrefixes.some(prefix => id.startsWith(prefix))
    && validStreamId(type, id);
}

function safeHlsUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || !isPublicHttpUrl(url) || !/\.m3u8$/i.test(url.pathname)) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function safeProxyHeaders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rawRequest = value.request;
  if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) return undefined;
  const request = {};
  for (const [rawName, rawValue] of Object.entries(rawRequest).slice(0, 12)) {
    const name = SAFE_REQUEST_HEADERS.get(String(rawName).toLowerCase());
    const headerValue = safeText(rawValue, 512);
    if (!name || !headerValue || /[\r\n]/.test(headerValue)) continue;
    if (name === 'Origin' || name === 'Referer') {
      try {
        const url = new URL(headerValue);
        if (url.protocol !== 'https:' || url.username || url.password || !isPublicHttpUrl(url)) continue;
      } catch { continue; }
    }
    request[name] = headerValue;
  }
  return Object.keys(request).length ? { request } : undefined;
}

function safeBehaviorHints(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const hints = {};
  const bingeGroup = safeText(value.bingeGroup, 128);
  if (bingeGroup) hints.bingeGroup = bingeGroup;
  if (value.notWebReady === true) hints.notWebReady = true;
  if (Number.isSafeInteger(value.videoSize) && value.videoSize > 0) hints.videoSize = value.videoSize;
  const proxyHeaders = safeProxyHeaders(value.proxyHeaders);
  if (proxyHeaders) hints.proxyHeaders = proxyHeaders;
  return Object.keys(hints).length ? hints : undefined;
}

export function parseFanPelisStreams(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.streams)) {
    throw new SyntaxError('Respuesta HLS de FanPelis inválida');
  }
  const seen = new Set();
  const streams = [];
  for (const item of data.streams.slice(0, 50)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const url = safeHlsUrl(item.url);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    const sourceName = safeText(item.name, 180);
    const sourceTitle = safeText(item.title);
    const title = safeText([sourceName, sourceTitle].filter(Boolean).join(' · ')) || 'Reproducción HLS directa';
    const behaviorHints = safeBehaviorHints(item.behaviorHints);
    streams.push({
      name: FANPELIS_STREAM_NAME,
      title,
      url: url.href,
      ...(behaviorHints ? { behaviorHints } : {})
    });
    if (streams.length >= MAX_FANPELIS_STREAMS) break;
  }
  return streams;
}

export async function getFanPelisStreams(type, id, fetcher = runtimeFetch) {
  if (!validFanPelisStreamId(type, id)) return [];
  const target = new URL(`/stream/${type}/${encodeURIComponent(id)}.json`, FANPELIS_ORIGIN);
  const response = await fetchUpstream(fetcher, target, {
    signal: AbortSignal.timeout(Math.max(1, budgetMs(6500))),
    maxBytes: 512 * 1024,
    headers: { Accept: 'application/json' }
  });
  assertCompleteResponse(response, 'FanPelis HLS');
  let data;
  try { data = await response.json(); }
  catch { throw new SyntaxError('JSON HLS de FanPelis inválido'); }
  return parseFanPelisStreams(data);
}
