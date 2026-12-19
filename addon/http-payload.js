import { promisify } from 'node:util';
import { constants as zlibConstants, gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);
const GZIP_MIN_BYTES = 1024;

export function acceptsGzip(req) {
  const raw = String(req?.headers?.['accept-encoding'] || '');
  if (!raw || !/\bgzip\b/i.test(raw)) return false;
  return !/\bgzip\s*;\s*q\s*=\s*0(?:\.0{1,3})?(?!\.?\d)/i.test(raw);
}

export function retryAfterSeconds(retryAfterMs, fallbackSeconds = 15) {
  const ms = Number(retryAfterMs);
  if (!Number.isFinite(ms) || ms <= 0) return String(fallbackSeconds);
  return String(Math.min(120, Math.max(5, Math.ceil(ms / 1000))));
}

/**
 * Traduce `Cache-Control` a `X-Accel-Expires` para las respuestas que pasan
 * por este helper y para proxies nginx/OpenResty (como el frontal de
 * Beamup/Dokku). `proxy_cache_valid 200 302 2h` es el valor por defecto de la
 * plantilla: las cabeceras tienen prioridad y no hay que ignorarlas con
 * `proxy_ignore_headers`. Las llamadas directas a `res.writeHead` no heredan
 * esta traducción; conservan su `Cache-Control` o declaran la cabecera aparte.
 */
export function accelExpiresForCacheControl(cacheControl) {
  const raw = String(cacheControl || '').trim();
  if (!raw) return null;
  if (/\b(?:no-store|no-cache|private)\b/i.test(raw)) return '0';
  const shared = raw.match(/\bs-maxage=(\d+)\b/i);
  if (shared) return shared[1];
  const maxAge = raw.match(/\bmax-age=(\d+)\b/i);
  if (maxAge) return maxAge[1];
  return null;
}

function withEdgeCacheHeaders(headers = {}) {
  if ('X-Accel-Expires' in headers || 'x-accel-expires' in headers) return headers;
  const cc = headers['Cache-Control'] ?? headers['cache-control'];
  const accel = accelExpiresForCacheControl(cc);
  return accel !== null ? { ...headers, 'X-Accel-Expires': accel } : headers;
}

/**
 * `Vary: Accept-Encoding` en toda respuesta JSON con cuerpo. La variante sin
 * comprimir y la comprimida viven en la misma URL, así que una caché
 * compartida (el nginx de Beamup, por ejemplo) necesita saber que el cuerpo
 * depende de esa cabecera. Se respeta un `Vary` previo en lugar de pisarlo.
 */
function withEncodingVariance(headers = {}) {
  const current = headers.Vary ?? headers.vary;
  if (!current) return { ...headers, Vary: 'Accept-Encoding' };
  if (/\baccept-encoding\b/i.test(String(current))) return headers;
  return { ...headers, Vary: `${current}, Accept-Encoding` };
}

export async function sendJsonPayload(req, res, status, headers, body, method = req?.method || 'GET') {
  if (res.headersSent || res.writableEnded) return;
  const effectiveHeaders = withEdgeCacheHeaders(headers);
  if (method === 'HEAD' || status === 204 || body === undefined) {
    res.writeHead(status, effectiveHeaders);
    res.end();
    return;
  }
  const variedHeaders = withEncodingVariance(effectiveHeaders);
  if (typeof body === 'string' && Buffer.byteLength(body) >= GZIP_MIN_BYTES && acceptsGzip(req)) {
    const compressed = await gzipAsync(body, { level: zlibConstants.Z_BEST_SPEED });
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, {
      ...variedHeaders,
      'Content-Encoding': 'gzip',
      'Content-Length': String(compressed.byteLength)
    });
    res.end(compressed);
    return;
  }
  res.writeHead(status, variedHeaders);
  res.end(body);
}
