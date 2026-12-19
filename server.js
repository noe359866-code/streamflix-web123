import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants as zlibConstants, gzipSync } from 'node:zlib';
import { acceptsGzip, checkInboundRateLimit, handleApiRequest, inboundRequestId, resolveRequestUrl } from './addon/http.js';
import { getNuvioCatalogs } from './addon/nuvio-catalogs.js';
import { warmCinemetaCatalogs } from './addon/catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// En desarrollo el visor de vista previa embebe la app en un iframe; en
// producción (NODE_ENV=production) se mantiene el bloqueo total.
const EMBED_PREVIEW = process.env.NODE_ENV !== 'production';
const FRAME_ANCESTORS = EMBED_PREVIEW
  ? "'self' https://*.e2b.app https://arena.ai https://*.arena.ai"
  : "'none'";

const HSTS_HEADER = 'Strict-Transport-Security';
const HSTS_VALUE = 'max-age=31536000';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  ...(EMBED_PREVIEW ? {} : { 'X-Frame-Options': 'DENY' }),
  'Content-Security-Policy': `default-src 'self'; script-src 'self' https://storage.ko-fi.com/cdn/scripts/overlay-widget.js; style-src 'self' 'unsafe-inline' https://storage.ko-fi.com; img-src 'self' https: data:; media-src 'self' https:; frame-src https:; connect-src 'self' https://v3-cinemeta.strem.io https://cinemeta.strem.io; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors ${FRAME_ANCESTORS}`
};

/**
 * ¿La petición llegó cifrada? Detrás del proxy de Beamup el TLS termina en
 * nginx, así que `x-forwarded-proto` es la única pista fiable; el socket
 * cifrado cubre un despliegue directo con HTTPS.
 */
function isSecureRequest(req) {
  if (req?.socket?.encrypted === true) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

/**
 * Cabeceras de seguridad por petición. HSTS se envía solo cuando el cliente ya
 * habló HTTPS y el despliegue es de producción: el visor de vista previa
 * comparte dominio público y no debe fijar una política de un año en el
 * navegador de quien revisa los cambios.
 */
export function securityHeadersFor(req, env = process.env) {
  const headers = { ...SECURITY_HEADERS };
  if (env.NODE_ENV === 'production' && isSecureRequest(req)) headers[HSTS_HEADER] = HSTS_VALUE;
  return headers;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const COMPRESSIBLE_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.map']);
const RANGE_MEDIA_EXT = new Set(['.mp3', '.ogg', '.wav']);
const STATIC_GZIP_CACHE = new Map();
const MAX_STATIC_GZIP_ENTRIES = 64;

function weakEtag(stats) {
  return `W/"${stats.size.toString(16)}-${Math.trunc(stats.mtimeMs).toString(16)}"`;
}

function matchesIfNoneMatch(headerValue, etag) {
  if (!headerValue || !etag) return false;
  const raw = String(headerValue).trim();
  if (raw === '*') return true;
  return raw.split(',').some(token => token.trim() === etag);
}

function getCompressedStatic(filePath, etag, data) {
  const hit = STATIC_GZIP_CACHE.get(filePath);
  if (hit && hit.etag === etag) {
    STATIC_GZIP_CACHE.delete(filePath);
    STATIC_GZIP_CACHE.set(filePath, hit);
    return hit.buffer;
  }
  const buffer = gzipSync(data, { level: zlibConstants.Z_BEST_SPEED });
  if (STATIC_GZIP_CACHE.size >= MAX_STATIC_GZIP_ENTRIES) {
    STATIC_GZIP_CACHE.delete(STATIC_GZIP_CACHE.keys().next().value);
  }
  STATIC_GZIP_CACHE.set(filePath, { etag, buffer });
  return buffer;
}

function parseSingleByteRange(rangeHeader, totalLength) {
  const raw = String(rangeHeader || '').trim();
  const match = raw.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (totalLength <= 0) return { unsatisfiable: true };
  let start;
  let end;
  if (match[1] === '') {
    const suffixLength = Number(match[2]);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return { unsatisfiable: true };
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? totalLength - 1 : Number(match[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= totalLength || end < start) {
      return { unsatisfiable: true };
    }
    end = Math.min(end, totalLength - 1);
  }
  return { start, end };
}

function sendStaticAsset(req, res, filePath, ext, data, stats) {
  const isHtml = ext === '.html';
  const cacheControl = isHtml ? 'no-cache' : 'public, max-age=300';
  const contentType = MIME[ext] || 'application/octet-stream';
  const etag = stats ? weakEtag(stats) : '';
  const method = req.method || 'GET';
  const compressible = COMPRESSIBLE_EXT.has(ext);
  const baseHeaders = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    ...(etag ? { ETag: etag } : {}),
    ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
    ...(RANGE_MEDIA_EXT.has(ext) ? { 'Accept-Ranges': 'bytes' } : {}),
    ...SECURITY_HEADERS
  };

  if (etag && matchesIfNoneMatch(req.headers?.['if-none-match'], etag)) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  if (RANGE_MEDIA_EXT.has(ext) && req.headers?.range) {
    const parsedRange = parseSingleByteRange(req.headers.range, data.length);
    if (parsedRange?.unsatisfiable) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${data.length}`
      });
      res.end();
      return;
    }
    if (parsedRange) {
      const slice = data.subarray(parsedRange.start, parsedRange.end + 1);
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${parsedRange.start}-${parsedRange.end}/${data.length}`,
        'Content-Length': String(slice.length)
      });
      res.end(method === 'HEAD' ? undefined : slice);
      return;
    }
  }

  if (compressible && data.length >= 1024 && etag && acceptsGzip(req)) {
    const compressed = getCompressedStatic(filePath, etag, data);
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Encoding': 'gzip',
      'Content-Length': String(compressed.length)
    });
    res.end(method === 'HEAD' ? undefined : compressed);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(data.length)
  });
  res.end(method === 'HEAD' ? undefined : data);
}

export async function handleRequest(req, res) {
  try {
    for (const [name, value] of Object.entries(securityHeadersFor(req))) res.setHeader?.(name, value);
    const requestId = inboundRequestId(req);
    res.setHeader?.('X-Request-Id', requestId);
    // Sin `fetch` explícito: `handleApiRequest` usa el transporte pinneado (undici)
    // para que el `dispatcher` con DNS validado se aplique en cualquier Node.
    if (await handleApiRequest(req, res, undefined, { requestId })) return;
    if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
      res.end('Method not allowed');
      return;
    }

    const url = resolveRequestUrl(req);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/donation' || pathname === '/donation/') pathname = '/donation.html';
    if (/^\/(?:[A-Za-z0-9_-]+\/)?configure\/?$/.test(pathname)) pathname = '/addon.html';

    const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);

    // Path traversal guard: only serve inside public/
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    // Los estáticos también tienen límite por IP.
    const decision = await checkInboundRateLimit(req, ['static'], { requestId, method: req.method, failOpen: true });
    if (decision && !decision.allowed) {
      res.writeHead(429, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': String(Math.max(1, Math.ceil((decision.retryAfterMs || 1000) / 1000))),
        'RateLimit-Limit': String(decision.limit),
        'RateLimit-Remaining': '0',
        'RateLimit-Reset': String(Math.ceil((decision.resetAt || 0) / 1000)),
        'X-Request-Id': requestId
      });
      res.end(req.method === 'HEAD' ? undefined : 'Too many requests');
      return;
    }

    let data;
    let fileStats = null;
    try {
      fileStats = await stat(filePath);
      if (!fileStats.isFile()) throw new Error('Not a regular file');
      data = await readFile(filePath);
    } catch {
      const requestedExt = path.extname(pathname).toLowerCase();
      if (requestedExt && requestedExt !== '.html' && MIME[requestedExt]) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : 'Not found');
        return;
      }
      const fallbackPath = path.join(PUBLIC_DIR, 'index.html');
      try {
        [fileStats, data] = await Promise.all([stat(fallbackPath), readFile(fallbackPath)]);
      } catch {
        res.writeHead(500);
        res.end('Internal server error');
        return;
      }
      sendStaticAsset(req, res, fallbackPath, '.html', data, fileStats);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    sendStaticAsset(req, res, filePath, ext, data, fileStats);
  } catch (error) {
    console.error(error?.name || 'Error');
    if (!res.headersSent) res.writeHead(500, { 'Cache-Control': 'no-store' });
    if (!res.writableEnded) res.end('Internal server error');
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  process.on('unhandledRejection', error => {
    console.error('unhandledRejection', error?.name || 'Error');
  });
  process.on('uncaughtException', error => {
    console.error('uncaughtException', error?.name || 'Error');
  });
  const server = http.createServer(handleRequest);
  // Detrás de nginx/Dokku, keepAliveTimeout por defecto de Node (5 s) puede
  // cerrar sockets antes que el proxy y provocar 502 esporádicos. Se fija por
  // encima del keepalive_timeout documentado de nginx (60 s); headersTimeout
  // debe superar siempre a keepAliveTimeout. El timeout efectivo del proxy
  // instalado debe comprobarse si se investigan errores 502.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 1000;
  server.on('clientError', (err, socket) => {
    if (err?.code === 'ECONNRESET' || !socket.writable) {
      socket.destroy();
      return;
    }
    socket.end('HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: 11\r\n\r\nBad Request');
  });
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.closeIdleConnections?.();
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(0);
    }, 8_000);
    forceTimer.unref?.();
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  server.listen(PORT, HOST, () => {
    console.log(`Magnetar corriendo en http://${HOST}:${PORT}`);
    if (process.env.NODE_ENV === 'production') {
      // Precalienta en segundo plano las primeras páginas para que el catálogo
      // inicial responda desde caché. Las listas dinámicas de Nuvio también se
      // descubren antes del primer /manifest.json, salvo que se desactive.
      const warmupTimer = setTimeout(() => {
        warmCinemetaCatalogs().catch(() => {});
        if (process.env.WARM_NUVIO_ON_BOOT !== '0') getNuvioCatalogs().catch(() => {});
      }, 50);
      warmupTimer.unref?.();
    }
  });
}
