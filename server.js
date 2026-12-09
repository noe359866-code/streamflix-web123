import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInboundRateLimit, handleApiRequest, inboundRequestId, resolveRequestUrl } from './addon/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// En desarrollo el visor de vista previa embebe la app en un iframe; en
// producción (Vercel o NODE_ENV=production) se mantiene el bloqueo total.
const EMBED_PREVIEW = !process.env.VERCEL && process.env.NODE_ENV !== 'production';
const FRAME_ANCESTORS = EMBED_PREVIEW
  ? "'self' https://*.e2b.app https://arena.ai https://*.arena.ai"
  : "'none'";

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  ...(EMBED_PREVIEW ? {} : { 'X-Frame-Options': 'SAMEORIGIN' }),
  'Content-Security-Policy': `default-src 'self'; script-src 'self' https://storage.ko-fi.com/cdn/scripts/overlay-widget.js; style-src 'self' 'unsafe-inline' https://storage.ko-fi.com; img-src 'self' https: data:; media-src 'self' https:; frame-src https:; connect-src 'self' https://v3-cinemeta.strem.io https://cinemeta.strem.io; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors ${FRAME_ANCESTORS}`
};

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

export async function handleRequest(req, res) {
  try {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader?.(name, value);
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

    // Los estáticos también tienen límite por IP en el servidor local; en
    // Vercel los sirve el CDN y esta ruta no se ejecuta.
    const decision = await checkInboundRateLimit(req, ['static'], { requestId, method: req.method });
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
    try {
      data = await readFile(filePath);
    } catch {
      const requestedExt = path.extname(pathname).toLowerCase();
      if (requestedExt && requestedExt !== '.html' && MIME[requestedExt]) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : 'Not found');
        return;
      }
      try {
        data = await readFile(path.join(PUBLIC_DIR, 'index.html'));
      } catch {
        res.writeHead(500);
        res.end('Internal server error');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME['.html'],
        'Cache-Control': 'no-cache',
        ...SECURITY_HEADERS
      });
      res.end(req.method === 'HEAD' ? undefined : data);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=300',
      ...SECURITY_HEADERS
    });
    res.end(req.method === 'HEAD' ? undefined : data);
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
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 100;
  server.listen(PORT, HOST, () => {
    console.log(`StreamFlix corriendo en http://${HOST}:${PORT}`);
  });
}
