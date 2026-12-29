import { runtimeFetch } from './compat.js';
import { classifyWebInboundRoute, getDefaultRateLimiter } from './rate-limit.js';
import { getAuditLogger } from './audit.js';
import { AddonError, REQUEST_BUDGET_MS, getRequestSignal, runWithRequestContext, waitForAbort } from './errors.js';
import { sendJsonPayload } from './http-payload.js';
import { providerGateStats } from './index.js';
import { handleWebTorrentSearch } from './web-torrents.js';
import { handleWebCatalogRequest } from './web-catalog.js';
import { handleWebMediaSearchRequest } from './web-media.js';
import { WEB_VERSION } from './web-version.js';
import { deployRevisionFields } from './deploy-info.js';
import { buildSitemap } from './sitemap.js';
import { resolveWebOrigin } from './web-links.js';
import {
  processStartedAtMs,
  streamResponseCache,
  runSharedStreamTask,
  resolveRequestUrl,
  inboundClientAddress,
  inboundRequestId,
  bearerMatches,
  rateLimitHeaders,
  deniedHeaders,
  checkInboundRateLimit
} from './http-shared.js';

const PUBLIC_WEB_API_ROUTES = new Set([
  '/health',
  '/api/status',
  '/api/metrics',
  '/api/torrent-search',
  '/api/torrent-search/titles',
  '/api/catalog',
  '/api/media-search'
]);
const REMOVED_ADDON_ROUTE_RE = /^\/(?:[A-Za-z0-9_-]+\/)?(?:manifest\.json(?:\/|$)|(?:stream|catalog|meta)(?:\/|$))/;
const REMOVED_CONFIGURATOR_RE = /^\/(?:(?:[A-Za-z0-9_-]+\/)?configure\/?|(?:[A-Za-z0-9_-]+\/)?addon\.html|js\/config-[^/]+\.js|css\/config(?:-[^/]+)?\.css)$/;

export function isPublicWebApiRoute(pathname) {
  return PUBLIC_WEB_API_ROUTES.has(String(pathname || ''));
}

export function isRemovedAddonRoute(pathname) {
  const path = String(pathname || '');
  return REMOVED_ADDON_ROUTE_RE.test(path)
    || REMOVED_CONFIGURATOR_RE.test(path)
    || (path.startsWith('/api/') && !isPublicWebApiRoute(path));
}

function summarizeProviderGates(snapshot) {
  const entries = Object.values(snapshot || {});
  let cachedEntries = 0;
  let inflightRequests = 0;
  let openCircuits = 0;
  for (const stat of entries) {
    cachedEntries += Number(stat?.cached) || 0;
    inflightRequests += Number(stat?.inflight) || 0;
    if ((Number(stat?.backoffUntil) || 0) > 0) openCircuits += 1;
  }
  return { total: entries.length, cachedEntries, inflightRequests, openCircuits };
}

function clientAbortController(req, res) {
  const controller = new AbortController();
  const abort = () => {
    if (!res?.writableEnded) controller.abort();
  };
  req?.once?.('aborted', abort);
  // IncomingMessage `close` también puede emitirlo una petición ya leída por
  // completo. El cierre prematuro de la respuesta sí identifica al cliente.
  res?.once?.('close', () => {
    if (!res?.writableEnded) abort();
  });
  return controller;
}

function responseChannelOpen(req, res) {
  return !res?.writableEnded && !res?.destroyed && !req?.aborted && !req?.socket?.destroyed;
}

async function sendRequestBudgetTimeout(req, res, { requestId, audit }) {
  if (res?.writableEnded || res?.destroyed || req?.aborted || req?.socket?.destroyed) return;
  const method = req.method || 'GET';
  (audit || getAuditLogger())('api.request_timeout', { requestId, status: 504, method, routeType: 'web' });
  try {
    if (res.headersSent) {
      res.end();
      return;
    }
    await sendJsonPayload(req, res, 504, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Expires': '0',
      'Retry-After': '15',
      'X-Request-Id': requestId
    }, JSON.stringify({
      error: 'La petición agotó su tiempo disponible. Inténtalo de nuevo en unos segundos.',
      code: 'UPSTREAM_TIMEOUT',
      requestId
    }), method);
  } catch {
    // El cliente puede cerrar la conexión mientras se escribe el error.
  }
}

export async function handleWebApiRequest(req, res, fetcher = runtimeFetch, options = {}) {
  const requestId = options.requestId || inboundRequestId(req);
  if (!getRequestSignal()) {
    // Todas las etapas descuentan del mismo presupuesto absoluto.
    const client = clientAbortController(req, res);
    const requested = Number(options.requestBudgetMs);
    const totalMs = Number.isFinite(requested) && requested > 0
      ? Math.min(Math.max(1, Math.floor(requested)), REQUEST_BUDGET_MS)
      : REQUEST_BUDGET_MS;
    const deadlineAt = Date.now() + totalMs;
    const controller = new AbortController();
    const onClientAbort = () => controller.abort(client.signal.reason);
    if (client.signal.aborted) onClientAbort();
    else client.signal.addEventListener('abort', onClientAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new AddonError('UPSTREAM_TIMEOUT', 'La petición agotó su tiempo disponible.', 504));
    }, totalMs);
    try {
      return await runWithRequestContext({ signal: controller.signal, deadlineAt }, () => {
        const pending = Promise.resolve().then(() => handleWebApiRequest(req, res, fetcher, { ...options, requestId }));
        return waitForAbort(pending, controller.signal);
      });
    } catch (error) {
      if (timedOut) {
        await sendRequestBudgetTimeout(req, res, { requestId, audit: options.audit });
        return true;
      }
      if (client.signal.aborted) return true;
      throw error;
    } finally {
      clearTimeout(timer);
      client.signal.removeEventListener('abort', onClientAbort);
    }
  }

  const url = resolveRequestUrl(req);
  const method = req.method || 'GET';
  res.setHeader?.('X-Request-Id', requestId);

  // Sitemap con URLs absolutas del origen público (apex). Se sirve igual en
  // Node y en el Worker, sin un XML estático que pueda quedarse con un host viejo,
  // y queda fuera de la allowlist de la API porque no consume cupo de datos.
  if (url.pathname === '/sitemap.xml') {
    const headers = {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': requestId
    };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : buildSitemap(resolveWebOrigin(options.env || process.env)));
    return true;
  }

  // Esta allowlist es toda la API pública. Las rutas históricas nunca llegan
  // al router interno desde server.js.
  if (!isPublicWebApiRoute(url.pathname)) {
    if (!isRemovedAddonRoute(url.pathname)) return false;
    await sendJsonPayload(req, res, 404, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': requestId
    }, JSON.stringify({
      ok: false,
      error: 'Ruta no disponible en esta web.',
      code: 'NOT_FOUND',
      requestId
    }), method);
    return true;
  }

  const audit = options.audit || getAuditLogger();
  const limiter = options.rateLimiter || getDefaultRateLimiter(process.env, {
    onStoreError: error => audit('rate_limit.store_error', {
      requestId,
      errorName: error?.name || 'Error',
      rateLimitMode: 'distributed'
    })
  });
  try {
  // Métricas para la monitorización externa: sin token configurado la ruta
  // no existe (404); con token exige Bearer y está limitada por IP.
  if (url.pathname === '/api/metrics') {
    const metricsToken = options.metricsToken !== undefined ? options.metricsToken : (process.env.METRICS_TOKEN || '');
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Request-Id': requestId };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, Allow: 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    const decision = await checkInboundRateLimit(req, ['global', 'metrics'], { limiter, audit, requestId, method });
    if (decision && !decision.allowed) {
      res.writeHead(429, deniedHeaders(decision, requestId));
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }));
      return true;
    }
    if (!metricsToken) {
      res.writeHead(404, headers);
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Not found' }));
      return true;
    }
    if (!bearerMatches(req, metricsToken)) {
      audit('metrics.unauthorized', { requestId, ip: inboundClientAddress(req) || undefined, status: 401, method });
      res.writeHead(401, { ...headers, 'WWW-Authenticate': 'Bearer' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'No autorizado' }));
      return true;
    }
    const memory = process.memoryUsage();
    const body = JSON.stringify({
      ok: true,
      service: 'torrent-pro',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      rateLimit: {
        mode: limiter.mode || 'memory',
        distributed: Boolean(limiter.distributed),
        limits: limiter.limits || {},
        stats: limiter.stats ? limiter.stats() : null
      },
      responseCache: {
        entries: streamResponseCache.size,
        bytes: streamResponseCache.bytes
      },
      providerGates: summarizeProviderGates(providerGateStats()),
      memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal }
    });
    res.writeHead(200, { ...headers, ...rateLimitHeaders(decision) });
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  }

  const inboundCategory = classifyWebInboundRoute(url.pathname);
  if (inboundCategory) {
    const decision = await checkInboundRateLimit(req, ['global', inboundCategory], { limiter, audit, requestId, method });
    if (decision && !decision.allowed) {
      res.writeHead(429, deniedHeaders(decision, requestId));
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }));
      return true;
    }
    if (decision && !decision.exempt) {
      for (const [name, value] of Object.entries(rateLimitHeaders(decision))) res.setHeader?.(name, value);
    }
  }

  // Catálogos y fichas en directo desde TMDb (proxy con la credencial del servidor).
  if (url.pathname === '/api/catalog') {
    return await handleWebCatalogRequest(req, res, url, { fetcher, env: options.env });
  }

  // Metadatos y portadas de juegos, música, audio y libros. Estas fuentes no
  // participan en el motor de torrents ni modifican su buscador.
  if (url.pathname === '/api/media-search') {
    return await handleWebMediaSearchRequest(req, res, url, { fetcher });
  }

  // Buscador de la portada: solo nombre + ID TMDb + ID IMDb; ya pasó por `global` + `stream`/`catalog`.
  if (url.pathname === '/api/torrent-search' || url.pathname === '/api/torrent-search/titles') {
    return await handleWebTorrentSearch(req, res, url, {
      fetcher,
      cache: streamResponseCache,
      runShared: task => runSharedStreamTask(task),
      env: options.env
    });
  }

  if (url.pathname === '/health') {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Expires': '0',
      'X-Content-Type-Options': 'nosniff'
    };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    // El 405 declara los métodos que sí existen, como exige RFC 9110 §15.5.6.
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Método no permitido' }));
      return true;
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({
      ok: true,
      service: 'torrent-pro',
      version: WEB_VERSION,
      ...deployRevisionFields(),
      uptime: process.uptime(),
      rateLimit: { mode: limiter.mode || 'memory', distributed: Boolean(limiter.distributed) }
    }));
    return true;
  }

  // Estado público para la web: hora de inicio del proceso y marca de despliegue.
  if (url.pathname === '/api/status') {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Expires': '0'
    };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Método no permitido' }));
      return true;
    }
    const startedAtMs = processStartedAtMs();
    const now = Date.now();
    const body = JSON.stringify({
      ok: true,
      service: 'torrent-pro',
      version: WEB_VERSION,
      ...deployRevisionFields(),
      startedAt: new Date(startedAtMs).toISOString(),
      startedAtMs,
      now: new Date(now).toISOString(),
      nowMs: now,
      uptimeSeconds: Math.max(0, Math.floor((now - startedAtMs) / 1000))
    });
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  }


    await sendJsonPayload(req, res, 404, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId
    }, JSON.stringify({ ok: false, error: 'Not found', code: 'NOT_FOUND', requestId }), method);
    return true;
  } catch (error) {
    if (getRequestSignal()?.aborted && (res.headersSent || res.writableEnded)) return true;
    audit('api.unhandled_error', {
      requestId,
      errorName: error?.name || 'Error',
      status: 500,
      method
    });
    if (!res.headersSent && !res.writableEnded) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId
      });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({
        error: 'Error interno al procesar la solicitud.',
        code: 'INTERNAL_ERROR',
        requestId
      }));
    }
    return true;
  }
}
