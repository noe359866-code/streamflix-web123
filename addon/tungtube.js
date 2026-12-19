/**
 * TungTube: fuente HLS/MP4 opcional, activada por el operador.
 *
 * No se rastrea `media.tung.download`: su `robots.txt` declara `Disallow: /`
 * para todos los agentes y su catálogo son estrenos comerciales. Lo que sí
 * existe es la integración de un endpoint que el operador del servicio expone
 * y autoriza, igual que `TPB_API_URL` o `CPASBIEN_BASE_URL`:
 *
 *   TUNGTUBE_URL       Base HTTPS del servicio (p. ej. https://media.ejemplo.tld)
 *   TUNGTUBE_API_KEY   Opcional. Si se define, se envía como Bearer.
 *
 * Contrato que debe cumplir el servidor configurado:
 *
 *   GET {TUNGTUBE_URL}/api/streams?type=movie&imdb=tt0111161
 *   GET {TUNGTUBE_URL}/api/streams?type=series&imdb=tt0944947&season=1&episode=2
 *   Accept: application/json
 *   Authorization: Bearer <TUNGTUBE_API_KEY>   (sólo si está definida)
 *
 *   200 { "streams": [ {
 *          "url": "https://cdn.ejemplo.tld/pelicula/1080.m3u8",
 *          "name": "1080p",                       // opcional (alias: "label")
 *          "title": "Latino · 1080p",             // opcional
 *          "behaviorHints": {                     // opcional
 *            "notWebReady": true,
 *            "videoSize": 2147483648,
 *            "proxyHeaders": { "request": { "Referer": "https://…" } }
 *          }
 *        } ] }
 *
 * Sólo se aceptan URLs HTTPS públicas y con extensión `.m3u8` o `.mp4`; el
 * resto se descarta. Sin `TUNGTUBE_URL` válida no se hace ninguna petición.
 */
import { runtimeFetch } from './compat.js';
import { isPublicHttpUrl } from './destinations.js';
import { budgetMs, validStreamId } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';

export const TUNGTUBE_STREAM_NAME = 'TungTube · HLS';
export const MAX_TUNGTUBE_STREAMS = 5;
export const TUNGTUBE_PROVIDER = Object.freeze({
  id: 'tungtube',
  urlEnv: 'TUNGTUBE_URL',
  keyEnv: 'TUNGTUBE_API_KEY',
  label: 'TungTube'
});
export const TUNGTUBE_CONTRACT = Object.freeze({
  path: '/api/streams',
  params: Object.freeze(['type', 'imdb', 'season', 'episode']),
  extensions: Object.freeze(['.m3u8', '.mp4'])
});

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

/**
 * Base del servicio: HTTPS, host público, sin credenciales ni consulta. Un
 * `http://` explícito desactiva el proveedor en vez de degradar TLS.
 */
export function validTungTubeBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    if (!isPublicHttpUrl(url)) return null;
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url;
  } catch {
    return null;
  }
}

export function isTungTubeConfigured(env = process.env) {
  return Boolean(validTungTubeBaseUrl(env?.[TUNGTUBE_PROVIDER.urlEnv]));
}

export function buildTungTubeUrl(base, { type, imdb, season, episode }) {
  // `pathname` es "/" cuando la base no lleva prefijo: concatenarlo tal cual
  // daría "//api/streams", que el parser interpreta como host nuevo.
  const prefix = base.pathname === '/' ? '' : base.pathname;
  const url = new URL(`${prefix}${TUNGTUBE_CONTRACT.path}`, base.origin);
  url.searchParams.set('type', type);
  url.searchParams.set('imdb', imdb);
  if (type === 'series') {
    url.searchParams.set('season', String(season));
    url.searchParams.set('episode', String(episode));
  }
  return url;
}

function safeMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value.trim());
    const extension = url.pathname.slice(url.pathname.lastIndexOf('.')).toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || !isPublicHttpUrl(url)) return null;
    if (!TUNGTUBE_CONTRACT.extensions.includes(extension)) return null;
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

export function parseTungTubeStreams(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.streams)) {
    throw new SyntaxError('Respuesta de TungTube inválida');
  }
  const seen = new Set();
  const streams = [];
  for (const item of data.streams.slice(0, 50)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const url = safeMediaUrl(item.url);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    const label = safeText(item.name ?? item.label, 180);
    const details = safeText(item.title ?? item.description);
    const title = safeText([label, details].filter(Boolean).join(' · ')) || 'Reproducción directa';
    const behaviorHints = safeBehaviorHints(item.behaviorHints);
    streams.push({
      name: TUNGTUBE_STREAM_NAME,
      title,
      url: url.href,
      ...(behaviorHints ? { behaviorHints } : {})
    });
    if (streams.length >= MAX_TUNGTUBE_STREAMS) break;
  }
  return streams;
}

/**
 * Consulta el endpoint configurado. Devuelve `[]` sin hacer red cuando el
 * operador no ha definido `TUNGTUBE_URL` (comportamiento idéntico a no tener
 * el proveedor) y para IDs que no son IMDb.
 */
export async function getTungTubeStreams(type, imdb, season, episode, fetcher = runtimeFetch, env = process.env) {
  const base = validTungTubeBaseUrl(env?.[TUNGTUBE_PROVIDER.urlEnv]);
  if (!base) return [];
  // El id que se envía es siempre el IMDb base: en series, el estado de
  // temporada/episodio viaja en la consulta, no dentro del id (a diferencia de
  // `validStreamId`, que para series exige `tt…:S:E`).
  if (!['movie', 'series'].includes(type) || !/^tt\d+$/.test(String(imdb))) return [];
  if (type === 'series' && !(Number.isInteger(season) && Number.isInteger(episode) && season >= 1 && episode >= 1)) return [];
  const target = buildTungTubeUrl(base, { type, imdb, season, episode });
  const headers = { Accept: 'application/json' };
  const apiKey = safeText(env?.[TUNGTUBE_PROVIDER.keyEnv], 512);
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetchUpstream(fetcher, target, {
    signal: AbortSignal.timeout(Math.max(1, budgetMs(6500))),
    maxBytes: 512 * 1024,
    headers
  });
  assertCompleteResponse(response, 'TungTube');
  let data;
  try { data = await response.json(); }
  catch { throw new SyntaxError('JSON de TungTube inválido'); }
  return parseTungTubeStreams(data);
}
