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

export async function sendJsonPayload(req, res, status, headers, body, method = req?.method || 'GET') {
  if (res.headersSent || res.writableEnded) return;
  if (method === 'HEAD' || status === 204 || body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  if (typeof body === 'string' && Buffer.byteLength(body) >= GZIP_MIN_BYTES && acceptsGzip(req)) {
    const compressed = await gzipAsync(body, { level: zlibConstants.Z_BEST_SPEED });
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, {
      ...headers,
      'Content-Encoding': 'gzip',
      Vary: headers.Vary ? `${headers.Vary}, Accept-Encoding` : 'Accept-Encoding',
      'Content-Length': String(compressed.byteLength)
    });
    res.end(compressed);
    return;
  }
  res.writeHead(status, headers);
  res.end(body);
}
