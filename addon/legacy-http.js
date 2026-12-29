import { createHash } from 'node:crypto';
import { isLiveFetcher, runtimeFetch } from './compat.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { classifyInboundRoute, getDefaultRateLimiter } from './rate-limit.js';
import { getAuditLogger } from './audit.js';
import { AddonError, REQUEST_BUDGET_MS, budgetMs, classifyError, getRequestSignal, runWithRequestContext, validStreamId, waitForAbort, withDeadline } from './errors.js';
import { manifest, getStreams, parseConfig, providerGateStats } from './index.js';
import { retryAfterSeconds, sendJsonPayload } from './http-payload.js';
import { DEFAULT_REGION, getPlatformCatalog, platformCatalogs, isValidRegion, hasTmdbCredentials } from './platforms.js';
import { cinemetaCatalogs, getCinemetaCatalog, isCinemetaCatalog } from './catalog.js';
import { effectiveCatalogSources, effectiveTmdbEnv, selectPlatformCatalogs } from './catalog-options.js';
import { applyCatalogPresentation, buildRatingsStreamCard, enrichMetaWithRatings, getTitleRatings } from './ratings.js';
import { getNuvioCatalog, getNuvioCatalogs } from './nuvio-catalogs.js';
import { applyKeylessPosters } from './keyless-posters.js';
import { getBotCatalog, getBotDetail, resolveBotStreams, searchBot } from './spinflix-bot.js';
import { FANPELIS_STREAM_NAME } from './fanpelis.js';
import { TUNGTUBE_STREAM_NAME } from './tungtube.js';
import { PENCARIMOVIE_STREAM_NAME, isPencariMovieConfigured } from './pencarimovie.js';
import { YOUPLEX_STREAM_NAME, isYouplexConfigured } from './youplex-direct.js';
import { handleWebTorrentSearch } from './web-torrents.js';
import { handleWebCatalogRequest } from './web-catalog.js';
import { deployRevisionFields } from './deploy-info.js';
import { fitManifestToStremio } from './manifest.js';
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

const UPSTREAM = 'https://v3-cinemeta.strem.io';

const CATALOG_CACHE_CONTROL = 'public, max-age=60, s-maxage=900, stale-while-revalidate=3600';
const MANIFEST_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=900';
const NUVIO_MANIFEST_WAIT_MS = 1500;
const CINEMETA_PROXY_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=900';
const STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=900, stale-while-revalidate=900';
const EMPTY_STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120';
const STREAM_CACHE_TTL_MS = 15 * 60_000;
const EMPTY_STREAM_CACHE_TTL_MS = 60_000;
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

// Los archivos de `public/` no son rutas de la API. Especialmente cuando el
// limitador distribuido está configurado, pasarlos por él duplicaba el consumo
// y podía convertir un fallo del almacén en un 500 para una imagen o un audio.
const STATIC_FILE_RE = /\.(?:html|css|js|mjs|png|jpe?g|webp|svg|ico|woff2?|txt|map|mp3|ogg|wav)$/i;
function isStaticAssetPath(pathname) {
  const path = String(pathname || '');
  if (path === '/' || /^\/(?:legal|terms|privacy|cookies|dmca)\/?$/.test(path)
    || /^\/(?:[A-Za-z0-9_-]+\/)?configure\/?$/.test(path)) return true;
  // Estas rutas terminan en .json o tienen otras extensiones, pero las resuelve
  // `handleApiRequest`; no deben desviarse al servidor de archivos.
  if (path.startsWith('/api/') || path === '/health'
    || /(?:^|\/)manifest\.json$/.test(path)
    || /(?:^|\/)catalog\//.test(path)
    || /(?:^|\/)stream\//.test(path)) return false;
  return STATIC_FILE_RE.test(path);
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
  if (!responseChannelOpen(req, res)) return;
  const method = req.method || 'GET';
  const pathname = resolveRequestUrl(req).pathname;
  const route = /^\/(?:[A-Za-z0-9_-]+\/)?stream\//.test(pathname)
    ? 'stream'
    : /^\/(?:[A-Za-z0-9_-]+\/)?catalog\//.test(pathname)
      ? 'catalog'
      : /^\/(?:[A-Za-z0-9_-]+\/)?meta\//.test(pathname) ? 'meta' : 'other';
  const error = 'La petición agotó su tiempo disponible. Inténtalo de nuevo en unos segundos.';
  const payload = {
    error,
    code: 'UPSTREAM_TIMEOUT',
    ...(route === 'stream' ? { streams: [] } : route === 'catalog' ? { metas: [] } : route === 'meta' ? { meta: null } : { requestId })
  };
  const stremioRoute = ['stream', 'catalog', 'meta'].includes(route) || /^\/(?:[A-Za-z0-9_-]+\/)?manifest\.json$/.test(pathname);
  (audit || getAuditLogger())('api.request_timeout', { requestId, status: 504, method, routeType: route });
  try {
    // Si una ruta ya envió cabeceras no se puede cambiar el status; cerrar la
    // respuesta evita igualmente que el proxy reciba una conexión colgada.
    if (res.headersSent) {
      res.end();
      return;
    }
    await sendJsonPayload(req, res, 504, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Expires': '0',
      'Retry-After': '15',
      'X-Request-Id': requestId,
      ...(stremioRoute ? { 'Access-Control-Allow-Origin': '*' } : {})
    }, JSON.stringify(payload), method);
  } catch {
    // El cliente puede cerrarse entre la comprobación y el envío; no hay otro
    // destinatario para ese error y no debe convertirse en un rejection global.
  }
}

export async function handleApiRequest(req, res, fetcher = runtimeFetch, options = {}) {
  const requestId = options.requestId || inboundRequestId(req);
  if (!getRequestSignal()) {
    // Presupuesto absoluto de la petición: todas las etapas (`withDeadline`,
    // colas y transporte) descuentan del mismo `deadlineAt` y se cancelan aquí.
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
        // La carrera externa hace real el presupuesto absoluto incluso si una ruta
        // olvida propagar la cancelación. Se registra antes de arrancar la ruta para
        // que el 504 del envoltorio gane la carrera con sus manejadores internos.
        const pending = Promise.resolve().then(() => handleApiRequest(req, res, fetcher, { ...options, requestId }));
        return waitForAbort(pending, controller.signal);
      });
    } catch (error) {
      if (timedOut) {
        await sendRequestBudgetTimeout(req, res, { requestId, audit: options.audit });
        return true;
      }
      // Una desconexión real no tiene destinatario para un JSON de error.
      if (client.signal.aborted) return true;
      throw error;
    } finally {
      clearTimeout(timer);
      client.signal.removeEventListener('abort', onClientAbort);
    }
  }
  const url = resolveRequestUrl(req);
  // Devolver false permite que `server.js` sirva el archivo por su propio camino,
  // sin inicializar ni consumir el limitador de la API.
  if (isStaticAssetPath(url.pathname)) return false;
  const audit = options.audit || getAuditLogger();
  const limiter = options.rateLimiter || getDefaultRateLimiter(process.env, {
    onStoreError: error => audit('rate_limit.store_error', {
      requestId,
      errorName: error?.name || 'Error',
      rateLimitMode: 'distributed'
    })
  });
  res.setHeader?.('X-Request-Id', requestId);
  const method = req.method || 'GET';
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

  const inboundCategory = classifyInboundRoute(url.pathname);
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

  // Muestra configuración, no disponibilidad ni URLs de las fuentes.
  if (url.pathname === '/api/direct-sources') {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Allow: 'GET, HEAD, OPTIONS' };
    if (method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, headers); res.end(); return true; }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({
      telegram: { configured: isPencariMovieConfigured() },
      youplex: { configured: isYouplexConfigured(), imdbLookupConfigured: hasTmdbCredentials() }
    }));
    return true;
  }

  // Catálogo de portada en directo desde TMDB (proxy con la credencial del servidor).
  if (url.pathname === '/api/catalog') {
    return await handleWebCatalogRequest(req, res, url, { fetcher });
  }

  // Buscador de la portada: solo nombre + ID TMDb + ID IMDb; ya pasó por `global` + `stream`/`catalog`.
  if (url.pathname === '/api/torrent-search' || url.pathname === '/api/torrent-search/titles') {
    return await handleWebTorrentSearch(req, res, url, {
      fetcher,
      cache: streamResponseCache,
      runShared: task => runSharedStreamTask(task)
    });
  }

  // API propia de la web: no expone las credenciales y permite cambiar de región.
  const platformRoute = url.pathname.match(/^\/api\/platforms(?:\/(movie|series)\/(\d+))?$/);
  if (platformRoute) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, 'Allow': 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, 'Allow': 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    const region = url.searchParams.get('region') ?? DEFAULT_REGION;
    const skipText = url.searchParams.get('skip') ?? '0';
    if (!isValidRegion(region) || !/^\d+$/.test(skipText) || Number(skipText) > 980) {
      res.writeHead(400, headers);
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Región o página inválida' }));
      return true;
    }
    if (method === 'HEAD') { res.writeHead(200, headers); res.end(); return true; }
    try {
      const data = platformRoute[1]
        ? { metas: await withDeadline(() => getPlatformCatalog(platformRoute[1], platformRoute[2], region, Number(skipText), fetcher), budgetMs(40_000)) }
        : { catalogs: await withDeadline(() => platformCatalogs(region, fetcher), 12_000) };
      await sendJsonPayload(req, res, 200, { ...headers, 'Cache-Control': CATALOG_CACHE_CONTROL }, JSON.stringify(data), method);
    } catch (error) {
      if (getRequestSignal()?.aborted) {
        if (!res.headersSent) {
          res.writeHead(503, headers);
          res.end(JSON.stringify({ error: 'La consulta se canceló', code: 'UPSTREAM_TIMEOUT' }));
        }
        return true;
      }
      const safe = classifyError(error);
      if (!res.headersSent) {
        res.writeHead(safe.status === 504 ? 504 : 503, headers);
        res.end(JSON.stringify({
          error: 'No se pudo consultar TMDb. Revisa la configuración del servidor o inténtalo de nuevo.',
          code: safe.code
        }));
      }
    }
    return true;
  }

  // API propia de la web principal para el bot de SpinFlix (LaMovieBot), separada del addon Stremio.
  const botRoute = url.pathname.match(/^\/api\/bot\/(catalog|search|detail|resolve)$/);
  if (botRoute) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, Allow: 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS' }); res.end(); return true; }
    if (method === 'HEAD') { res.writeHead(200, headers); res.end(); return true; }
    const action = botRoute[1];
    try {
      if (action === 'catalog') {
        const kind = url.searchParams.get('kind') || 'peliculas';
        const page = Number(url.searchParams.get('page') || 1);
        if (!['peliculas', 'series', 'animes'].includes(kind) || !Number.isInteger(page) || page < 1 || page > 100) {
          res.writeHead(400, headers);
          res.end(JSON.stringify({ error: 'Catálogo o página inválida' }));
          return true;
        }
        const data = await withDeadline(() => getBotCatalog(kind, page, fetcher), 15_000);
        res.writeHead(200, { ...headers, 'Cache-Control': data.items.length ? CATALOG_CACHE_CONTROL : 'no-store' });
        res.end(JSON.stringify(data));
        return true;
      }
      if (action === 'search') {
        const q = (url.searchParams.get('q') || '').trim();
        const page = Number(url.searchParams.get('page') || 1);
        if (!q || q.length > 200 || !Number.isInteger(page) || page < 1 || page > 50) {
          res.writeHead(400, headers);
          res.end(JSON.stringify({ error: 'Consulta de búsqueda inválida' }));
          return true;
        }
        const data = await withDeadline(() => searchBot(q, page, fetcher), 15_000);
        res.writeHead(200, { ...headers, 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' });
        res.end(JSON.stringify(data));
        return true;
      }
      if (action === 'detail') {
        const kind = url.searchParams.get('kind') || '';
        const slug = url.searchParams.get('slug') || '';
        if (!['pelicula', 'serie', 'anime'].includes(kind) || !/^[a-z0-9_-]+$/i.test(slug)) {
          res.writeHead(400, headers);
          res.end(JSON.stringify({ error: 'Identificador inválido' }));
          return true;
        }
        const item = await withDeadline(() => getBotDetail(kind, slug, fetcher), 15_000);
        res.writeHead(200, { ...headers, 'Cache-Control': CATALOG_CACHE_CONTROL });
        res.end(JSON.stringify({ meta: item }));
        return true;
      }
      const type = url.searchParams.get('type') === 'series' ? 'series' : 'movie';
      const id = (url.searchParams.get('id') || '').trim();
      const kind = (url.searchParams.get('kind') || '').trim();
      const slug = (url.searchParams.get('slug') || '').trim();
      const title = (url.searchParams.get('title') || '').trim();
      const altTitle = (url.searchParams.get('altTitle') || '').trim();
      const year = (url.searchParams.get('year') || '').trim();
      const tmdbId = (url.searchParams.get('tmdbId') || '').trim();
      const season = Number(url.searchParams.get('season') || 1);
      const episode = Number(url.searchParams.get('episode') || 1);
      if (type === 'series' && (!Number.isInteger(season) || season < 1 || season > 999 || !Number.isInteger(episode) || episode < 1 || episode > 999)) {
        res.writeHead(400, headers);
        res.end(JSON.stringify({ error: 'Temporada o episodio inválido' }));
        return true;
      }
      if (!id && !title && !(kind && slug)) {
        res.writeHead(400, headers);
        res.end(JSON.stringify({ error: 'Falta identificador o título' }));
        return true;
      }
      const data = await withDeadline(() => resolveBotStreams({
        type, id, kind, slug, season, episode, title, altTitle, year, tmdbId
      }, fetcher), 20_000);
      res.writeHead(200, { ...headers, 'Cache-Control': data.found ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' : 'no-store' });
      res.end(JSON.stringify(data));
    } catch (error) {
      if (getRequestSignal()?.aborted) {
        if (!res.headersSent) {
          res.writeHead(503, headers);
          res.end(JSON.stringify({ error: 'La consulta se canceló', code: 'UPSTREAM_TIMEOUT' }));
        }
        return true;
      }
      const safe = classifyError(error);
      if (!res.headersSent) {
        res.writeHead(safe.status || 503, headers);
        res.end(JSON.stringify({ error: 'No se pudo consultar SpinFlix Bot en este momento.', code: safe.code }));
      }
    }
    return true;
  }

  // Stremio envía extras en la ruta, p. ej. /genre=Drama&skip=100.json.
  const catalogRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
  if (catalogRoute) {
    const [, token, type, catalogId, pathExtras] = catalogRoute;
    const extras = new URLSearchParams(pathExtras || '');
    const rawSkip = extras.get('skip') ?? url.searchParams.get('skip') ?? '0';
    const genre = extras.get('genre') ?? url.searchParams.get('genre');
    const config = token ? parseConfig(token) : undefined;
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': CATALOG_CACHE_CONTROL
    };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (token && !config) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Configuración inválida' }));
      return true;
    }
    if (method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (!/^\d+$/.test(rawSkip) || !Number.isSafeInteger(Number(rawSkip))) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Desplazamiento inválido' }));
      return true;
    }
    const skip = Number(rawSkip);
    const match = catalogId.match(/^watch_(movie|series)_(\d+)$/);
    const catalogSources = effectiveCatalogSources(config);
    const allowPlatformCatalog = config?.catalogSources ? catalogSources.tmdb : true;
    const hasPrivateCatalogKey = Boolean(config?.rpdbKey || config?.tmdbKey || config?.mdblistKey);
    const catalogCacheControl = hasPrivateCatalogKey ? 'no-store' : CATALOG_CACHE_CONTROL;
    let metas = [];
    try {
      // Las listas propias (CinemaMeta) no necesitan credenciales y responden siempre.
      metas = isCinemetaCatalog(type, catalogId)
        ? (catalogSources.imdb ? await withDeadline(() => getCinemetaCatalog(type, catalogId, skip, fetcher, genre)) : [])
        : catalogId.startsWith('nuvio_')
          ? (catalogSources.nuvio ? (await withDeadline(() => getNuvioCatalog(type, catalogId, pathExtras, url.searchParams, fetcher)) || []) : [])
          : match && match[1] === type && allowPlatformCatalog
            ? await withDeadline(() => getPlatformCatalog(type, match[2], config?.region ?? DEFAULT_REGION, skip, fetcher, effectiveTmdbEnv(config), 100))
            : [];
    } catch (error) {
      const safe = classifyError(error);
      if (!res.headersSent) {
        res.writeHead(safe.status === 504 ? 504 : 503, { ...headers, 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'No se pudo consultar el catálogo', code: safe.code }));
      }
      return true;
    }
    metas = applyCatalogPresentation(metas, config);
    // Pósters sin clave (TVmaze/Wikipedia): capa async acotada; si agota el plazo se sirve lo ya presentado.
    if (config?.posterProvider === 'keyless' && metas.length) {
      metas = await withDeadline(() => applyKeylessPosters(metas, config, fetcher), 6000).catch(() => metas);
    }
    await sendJsonPayload(req, res, 200, { ...headers, 'Cache-Control': catalogCacheControl }, JSON.stringify({ metas }), method);
    return true;
  }

  // Recurso opcional `meta` (solo anunciado cuando el usuario activa ratings.includeMeta):
  // devuelve la ficha de Cinemeta enriquecida con chips multiplataforma, descripción y póster.
  const metaRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?meta\/(movie|series)\/([^/]+)\.json$/);
  if (metaRoute) {
    const [, token, type, rawId] = metaRoute;
    const config = token ? parseConfig(token) : undefined;
    const hasPrivateMetaKey = Boolean(config?.rpdbKey || config?.tmdbKey || config?.mdblistKey || (Array.isArray(config?.debrid) && config.debrid.length));
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': hasPrivateMetaKey ? 'no-store' : CINEMETA_PROXY_CACHE_CONTROL
    };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (token && !config) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Configuración inválida' }));
      return true;
    }
    let decodedId;
    try { decodedId = decodeURIComponent(rawId); } catch { decodedId = ''; }
    if (!/^(?:tt\d{5,12}|tmdb:\d{1,12})$/i.test(decodedId)) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ meta: null, error: 'Identificador inválido', code: 'INVALID_ID' }));
      return true;
    }
    if (method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    try {
      const ratings = await withDeadline(
        () => getTitleRatings({ type, id: decodedId, config, fetcher }),
        budgetMs(4500)
      ).catch(() => null);
      // En modo local no se consulta Cinemeta: la ficha mínima sale del JSON.
      const baseMeta = ratings?.cinemetaMeta || ratings?.localMeta || null;
      if (!baseMeta) {
        await sendJsonPayload(req, res, 200, { ...headers, 'Cache-Control': 'no-store' }, JSON.stringify({ meta: null }), method);
        return true;
      }
      let enriched = enrichMetaWithRatings(baseMeta, ratings, config);
      if (config?.posterProvider === 'keyless') {
        enriched = (await withDeadline(() => applyKeylessPosters([enriched], config, fetcher), 4000).catch(() => [enriched]))[0];
      }
      await sendJsonPayload(req, res, 200, headers, JSON.stringify({ meta: enriched }), method);
    } catch {
      await sendJsonPayload(req, res, 200, { ...headers, 'Cache-Control': 'no-store' }, JSON.stringify({ meta: null }), method);
    }
    return true;
  }

  // Configuración codificada en la ruta: Stremio resuelve streams relativos al manifiesto.
  const addonRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?(manifest\.json|stream\/(movie|series)\/([^/]+)\.json)$/);
  if (addonRoute) {
    const [, token, resource, type, rawId] = addonRoute;
    const config = token ? parseConfig(token) : undefined;
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': MANIFEST_CACHE_CONTROL
    };
    if (method === 'OPTIONS') { res.writeHead(204, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, { ...headers, 'Cache-Control': 'no-store' }); res.end(); return true; }
    if (token && !config) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Configuración inválida' }));
      return true;
    }
    let decodedStreamId;
    if (resource !== 'manifest.json') {
      try { decodedStreamId = decodeURIComponent(rawId); } catch { decodedStreamId = ''; }
      if (!validStreamId(type, decodedStreamId)) {
        res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
        res.end(method === 'HEAD' ? undefined : JSON.stringify({ streams: [], error: 'Identificador de título o episodio inválido', code: 'INVALID_ID' }));
        return true;
      }
    }
    if (method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (resource === 'manifest.json') {
      const logo = `${url.protocol}//${url.host}/images/torrent-pro-icon.png`;
      const catalogSources = effectiveCatalogSources(config);
      const hasPrivateCatalogKey = Boolean(config?.rpdbKey || config?.tmdbKey || config?.mdblistKey);
      // Son fuentes independientes: consultarlas en paralelo evita sumar sus esperas.
      // Nuvio sigue siendo complementario y su refresh puede terminar en segundo plano.
      const nuvioTask = (async () => {
        if (!catalogSources.nuvio) return { catalogs: [], error: false };
        const requestedWaitMs = Number(options.nuvioManifestWaitMs);
        const nuvioWaitMs = Number.isFinite(requestedWaitMs)
          ? Math.max(1, Math.min(NUVIO_MANIFEST_WAIT_MS, Math.floor(requestedWaitMs)))
          : NUVIO_MANIFEST_WAIT_MS;
        try {
          const nuvioRefresh = runWithRequestContext(null, () => getNuvioCatalogs(fetcher));
          nuvioRefresh.catch(() => {});
          const catalogs = await withDeadline(() => nuvioRefresh, nuvioWaitMs);
          return { catalogs, error: false };
        } catch {
          return { catalogs: [], error: true };
        }
      })();
      const tmdbTask = (async () => {
        if (!catalogSources.tmdb) return { catalogs: [], error: false };
        const tmdbEnv = effectiveTmdbEnv(config);
        if (!hasTmdbCredentials(tmdbEnv)) return { catalogs: [], error: true };
        try {
          const allPlatforms = await withDeadline(
            () => platformCatalogs(config?.region ?? DEFAULT_REGION, fetcher, tmdbEnv),
            budgetMs(6000)
          );
          return { catalogs: selectPlatformCatalogs(allPlatforms, config?.tmdbProviders), error: false };
        } catch {
          return { catalogs: [], error: true };
        }
      })();
      const [nuvioResult, tmdbResult] = await Promise.all([nuvioTask, tmdbTask]);
      const nuvioCatalogs = nuvioResult.catalogs;
      const nuvioError = nuvioResult.error;
      const tmdbCatalogs = tmdbResult.catalogs;
      const tmdbError = tmdbResult.error;
      const combinedCatalogs = [
        ...(catalogSources.imdb ? cinemetaCatalogs() : []),
        ...tmdbCatalogs,
        ...nuvioCatalogs.map(({ sourceId, ...catalog }) => catalog)
      ];
      const resources = combinedCatalogs.length ? [...manifest.resources] : ['stream'];
      const displayMode = config?.displayMode;
      const wantsInfoMeta = displayMode
        ? displayMode !== 'poster'
        : config?.ratings?.includeMeta === true;
      const wantsPosterMeta = (displayMode === 'poster' || displayMode === 'both')
        && Boolean(config?.posterProvider && config.posterProvider !== 'none');
      if ((wantsInfoMeta || wantsPosterMeta) && !resources.includes('meta')) resources.push('meta');
      const body = {
        ...manifest,
        resources,
        logo,
        catalogs: combinedCatalogs,
        ...(token ? { behaviorHints: { ...manifest.behaviorHints, configurationRequired: false } } : {})
      };
      const fitted = fitManifestToStremio(body);
      // Si ni siquiera la base cabe, el catch general responde 500 no-store;
      // nunca publicamos un JSON que Stremio rechazaría por tamaño.
      if (!fitted.fits) throw new AddonError('INVALID_RESPONSE', 'No se pudo generar un manifiesto compatible con Stremio', 500);
      const cacheControl = (nuvioError || tmdbError || hasPrivateCatalogKey || fitted.changed) ? 'no-store' : MANIFEST_CACHE_CONTROL;
      await sendJsonPayload(req, res, 200, { ...headers, 'Cache-Control': cacheControl }, JSON.stringify(fitted.manifest), method);
      return true;
    }

    let id;
    try { id = decodeURIComponent(rawId); } catch { id = ''; }
    // Con claves privadas (debrid, MDBList, TMDb o RPDB), la clave de caché en memoria es un
    // hash (nunca el token en claro) y la respuesta no se cachea ni en memoria ni en el CDN.
    const hasDebrid = Array.isArray(config?.debrid) && config.debrid.length > 0;
    const hasPrivateKey = hasDebrid || Boolean(config?.mdblistKey || config?.tmdbKey || config?.rpdbKey);
    const cacheKey = hasPrivateKey && token
      ? `priv:${createHash('sha256').update(token).digest('hex')}\n${type}\n${id}`
      : `${token || 'default'}\n${type}\n${id}`;
    const createStreamResponse = async () => {
      const diagnostics = { errors: [] };
      const ratingsInfoEnabled = config?.displayMode
        ? config.displayMode !== 'poster'
        : config?.ratings?.enabled === true;
      const ratingsPromise = ratingsInfoEnabled
        ? withDeadline(
          () => getTitleRatings({ type, id, config, fetcher }),
          budgetMs(3500)
        ).catch(() => null)
        : null;
      let streams;
      try { streams = await getStreams(type, id, fetcher, config, diagnostics); }
      catch (error) {
        const safe = classifyError(error);
        return {
          status: safe.status,
          body: JSON.stringify({ streams: [], error: safe.message, code: safe.code }),
          ttlMs: 0,
          cacheControl: 'no-store',
          retryAfterMs: safe.retryAfterMs
        };
      }
      let resolvedRatingsCard = null;
      // La tarjeta informativa no depende de que exista un enlace reproducible.
      // Los errores de fuentes siguen devolviendo su respuesta de error anterior.
      if (ratingsPromise) {
        const ratings = await ratingsPromise;
        if (ratings) {
          resolvedRatingsCard = buildRatingsStreamCard({
            ratings,
            type,
            imdbId: ratings.imdbId,
            season: ratings.season,
            episode: ratings.episode,
            selectedSources: config.ratings?.sources,
            showEpisodes: config.ratings?.episodes === true
          });
        }
      }
      const degraded = diagnostics.errors.length > 0;
      const hasEphemeralHls = streams.some(stream => [FANPELIS_STREAM_NAME, TUNGTUBE_STREAM_NAME, PENCARIMOVIE_STREAM_NAME, YOUPLEX_STREAM_NAME].includes(stream?.name));
      // Incluso un vacío de Pencari puede cambiar enseguida; no fijarlo en el CDN.
      const hasPencariEnabled = (isPencariMovieConfigured() || isYouplexConfigured()) && (!config || config.linkMode !== 'torrents');
      // Un vacío parcial sigue siendo compatible con clientes que no manejan errores,
      // pero no se cachea: una fuente caída puede recuperarse en el siguiente intento.
      const successful = diagnostics.successes ?? 0;
      if (!streams.length && degraded && !successful) {
        const timedOut = diagnostics.errors.some(error => error.code === 'UPSTREAM_TIMEOUT');
        return {
          status: timedOut ? 504 : 503,
          body: JSON.stringify({ streams: [], error: 'No se pudieron consultar todas las fuentes. Inténtalo de nuevo en unos segundos o revisa la configuración del addon.', code: timedOut ? 'UPSTREAM_TIMEOUT' : 'SOURCES_UNAVAILABLE' }),
          ttlMs: 0,
          cacheControl: 'no-store',
          retryAfterMs: diagnostics.retryAfterMs || null
        };
      }
      const body = JSON.stringify({
        streams: [
          ...(resolvedRatingsCard ? [resolvedRatingsCard] : []),
          ...streams
        ]
      });
      const hasResults = streams.length > 0;
      // Con un pack a medio leer, la siguiente consulta puede traer más: no se guarda.
      const parcial = degraded || diagnostics.pendiente === true;
      if (!hasResults) return parcial || hasPrivateKey || hasPencariEnabled
        ? { body, ttlMs: 0, cacheControl: 'no-store' }
        : { body, ttlMs: EMPTY_STREAM_CACHE_TTL_MS, cacheControl: EMPTY_STREAM_CACHE_CONTROL };
      return {
        body,
        ttlMs: parcial || hasPrivateKey || hasEphemeralHls || hasPencariEnabled ? 0 : STREAM_CACHE_TTL_MS,
        cacheControl: parcial || hasPrivateKey || hasEphemeralHls || hasPencariEnabled ? 'no-store' : STREAM_CACHE_CONTROL
      };
    };

    // Custom fetchers are used by tests and integrations; only the real production fetch
    // uses the shared module cache so mock responses cannot leak between tests.
    let streamResponse;
    try {
      streamResponse = isLiveFetcher(fetcher)
        ? await waitForAbort(streamResponseCache.get(cacheKey, () => runSharedStreamTask(createStreamResponse)), getRequestSignal())
        : await createStreamResponse();
    } catch (error) {
      if (getRequestSignal()?.aborted) return true;
      throw error;
    }
    if (getRequestSignal()?.aborted) return true;
    await sendJsonPayload(
      req,
      res,
      streamResponse.status || 200,
      {
        ...headers,
        'Cache-Control': streamResponse.cacheControl,
        ...(streamResponse.status ? { 'Retry-After': retryAfterSeconds(streamResponse.retryAfterMs) } : {})
      },
      streamResponse.body,
      method
    );
    return true;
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
      version: manifest.version,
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
      version: manifest.version,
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

  // Proxy opcional del catálogo (evita problemas de CORS en algunos navegadores)
  if (url.pathname.startsWith('/api/cinemeta/')) {
    const baseHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...baseHeaders, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    const apiPath = url.pathname.slice('/api/cinemeta'.length);
    let decodedApiPath = apiPath;
    try { decodedApiPath = decodeURIComponent(apiPath); } catch { decodedApiPath = ''; }
    const allowed = Boolean(decodedApiPath)
      && /^\/(catalog|meta|stream)\//.test(apiPath)
      && !apiPath.includes('..')
      && !decodedApiPath.includes('..')
      && !decodedApiPath.includes('\\');
    if (!allowed) {
      res.writeHead(400, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Ruta no permitida' }));
      return true;
    }
    // Un sondeo HEAD valida ruta sin descargar el cuerpo del catálogo aguas arriba.
    if (method === 'HEAD') {
      res.writeHead(200, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    try {
      const upstream = await fetchUpstream(fetcher, UPSTREAM + apiPath, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(Math.max(1, budgetMs(8000)))
      });
      assertCompleteResponse(upstream);
      const body = await upstream.text();
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SyntaxError('Respuesta de catálogo inválida');
      await sendJsonPayload(req, res, 200, { ...baseHeaders, 'Cache-Control': CINEMETA_PROXY_CACHE_CONTROL }, body, method);
    } catch (error) {
      const safe = classifyError(error);
      if (!res.headersSent) {
        res.writeHead(safe.status === 504 ? 504 : 502, { ...baseHeaders, 'Cache-Control': 'no-store' });
        res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'No se pudo conectar al catálogo', code: safe.code }));
      }
    }
    return true;
  }

  return false;
  } catch (error) {
    if (getRequestSignal()?.aborted && (res.headersSent || res.writableEnded)) return true;
    audit('api.unhandled_error', {
      requestId,
      errorName: error?.name || 'Error',
      status: 500,
      method
    });
    if (!res.headersSent && !res.writableEnded) {
      const isStremioRoute = /^\/(?:[A-Za-z0-9_-]+\/)?(?:manifest\.json|catalog\/|stream\/)/.test(url.pathname);
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
        ...(isStremioRoute ? { 'Access-Control-Allow-Origin': '*' } : {})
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
