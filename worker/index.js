/*
 * Entrada de Cloudflare Workers para Magnetar.
 *
 * Los estáticos de `dist/` los sirve Workers Assets (binding `ASSETS`); este
 * Worker atiende la API pública (`/health`, `/api/*`), las rutas addon
 * retiradas (404 JSON) y el 404 web-only, con las mismas cabeceras de
 * seguridad y caché. El motor no cambia: se adapta la petición
 * Fetch a `req`/`res` estilo Node (`./node-shim.js`) y se delega en
 * `handleWebApiRequest`, igual que `server.js`.
 */
// Debe ser la primera importación de la aplicación: inicializa SHA, versión y
// NODE_ENV antes de que web-version.js y web-security.js se evalúen.
import './generated/deploy-meta.js';
// Debe ir antes que el motor: rellena process.uptime/memoryUsage/cwd, que
// Cloudflare Workers no expone, antes de que ningún módulo lo necesite.
import './runtime-shim.js';
import { handleWebApiRequest } from '../addon/web-http.js';
import { securityHeadersFor } from '../addon/web-security.js';
import { checkInboundRateLimit, inboundRequestId } from '../addon/http-shared.js';
import { createShims } from './node-shim.js';
import { PAGES } from './generated/pages.js';

const PAGE_ROUTES = new Map([
  ['/legal', '/legal.html'],
  ['/terms', '/terms.html'],
  ['/privacy', '/privacy.html'],
  ['/cookies', '/cookies.html'],
  ['/dmca', '/dmca.html']
]);

// Mismas reglas que el hosting/server.js: HTML sin caché, metadata de
// despliegue sin almacenar y el resto con caché corta en el borde.
function assetCacheControl(pathname) {
  if (pathname === '/deploy-revision.json') return 'no-store';
  if (pathname.endsWith('.html')) return 'no-cache';
  return 'public, max-age=300';
}

function plainTextResponse(req, requestId, status, body, extraHeaders = {}) {
  const method = req.method || 'GET';
  return new Response(method === 'HEAD' ? null : body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...securityHeadersFor(req),
      'X-Request-Id': requestId,
      ...extraHeaders
    }
  });
}

/**
 * Fábrica del handler Fetch. `assetsFetch(request, env)` sirve los estáticos
 * (en producción, `env.ASSETS.fetch`); separarlo permite probar el Worker en
 * Node sin wrangler.
 */
export function createCloudflareHandler({ assetsFetch } = {}) {
  if (typeof assetsFetch !== 'function') {
    throw new TypeError('createCloudflareHandler requiere assetsFetch(request, env)');
  }
  return async function cloudflareFetch(request, env) {
    // Las variables del Worker llegan por `env`; el motor lee `process.env`
    // en cada petición (límites, tokens, origen público). Si el runtime ya
    // las expone en `process.env`, esta copia es un no-op.
    if (env && typeof process !== 'undefined' && process.env) {
      try {
        for (const [name, value] of Object.entries(env)) {
          if (typeof value === 'string') process.env[name] = value;
        }
      } catch { /* copiar el entorno nunca debe romper una petición */ }
    }

    const { req, res } = createShims(request);
    const requestId = inboundRequestId(req);
    try {
      for (const [name, value] of Object.entries(securityHeadersFor(req))) res.setHeader(name, value);
      res.setHeader('X-Request-Id', requestId);
      // La entrada pública solo monta la API de la web. Si no es una ruta de
      // API ni una retirada, `handleWebApiRequest` devuelve `false` y se
      // continúa con los estáticos (o el 404 web-only).
      if (await handleWebApiRequest(req, res, undefined, { requestId })) {
        return res.toResponse();
      }

      const method = req.method || 'GET';
      if (!['GET', 'HEAD'].includes(method)) {
        return plainTextResponse(req, requestId, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      }

      const url = new URL(request.url);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return plainTextResponse(req, requestId, 400, 'Bad request');
      }
      if (pathname === '/') pathname = '/index.html';
      const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
      const assetPath = PAGE_ROUTES.get(normalizedPath) || pathname;

      // Los estáticos también tienen límite por IP, como en server.js.
      const decision = await checkInboundRateLimit(req, ['static'], { requestId, method, failOpen: true });
      if (decision && !decision.allowed) {
        return plainTextResponse(req, requestId, 429, 'Too many requests', {
          'Retry-After': String(Math.max(1, Math.ceil((decision.retryAfterMs || 1000) / 1000))),
          'RateLimit-Limit': String(decision.limit),
          'RateLimit-Remaining': '0',
          'RateLimit-Reset': String(Math.ceil((decision.resetAt || 0) / 1000))
        });
      }

      // `/deploy-revision.json` se sirve dinámicamente: Workers Assets
      // reemplazaría el Cache-Control no-store por su política de archivo.
      if (assetPath === '/deploy-revision.json') {
        return new Response(method === 'HEAD' ? null : JSON.stringify({
          ok: true,
          service: 'magnetar',
          version: String(process.env.MAGNETAR_WEB_VERSION || ''),
          commit: String(process.env.CF_DEPLOY_REVISION || '').slice(0, 7),
          revision: String(process.env.CF_DEPLOY_REVISION || ''),
          context: 'cloudflare-workers'
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...securityHeadersFor(req),
            'X-Request-Id': requestId
          }
        });
      }

      // Los HTML se sirven del bundle incrustado: así conservan no-cache,
      // CSP y X-Request-Id (el layer de Workers Assets los reemplazaba).
      const pageHtml = PAGES[assetPath];
      if (pageHtml !== undefined) {
        return new Response(method === 'HEAD' ? null : pageHtml, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
            ...securityHeadersFor(req),
            'X-Request-Id': requestId
          }
        });
      }

      const assetRequest = new Request(new URL(assetPath, request.url), request);
      const assetResponse = await assetsFetch(assetRequest, env);
      if (assetResponse.status === 404) {
        // Esta web no tiene router de cliente ni SPA: una ruta desconocida
        // es un 404 real, nunca la portada con estado 200.
        return plainTextResponse(req, requestId, 404, 'Not found');
      }

      const headers = new Headers(assetResponse.headers);
      for (const [name, value] of Object.entries(securityHeadersFor(req))) headers.set(name, value);
      headers.set('X-Request-Id', requestId);
      headers.set('Cache-Control', assetCacheControl(assetPath));
      return new Response(assetResponse.body, { status: assetResponse.status, headers });
    } catch (error) {
      console.error(error?.name || 'Error');
      if (!res.headersSent && !res.writableEnded) {
        return plainTextResponse(req, requestId, 500, 'Internal server error');
      }
      return res.toResponse();
    }
  };
}

export default {
  fetch: createCloudflareHandler({ assetsFetch: (request, env) => env.ASSETS.fetch(request) })
};
