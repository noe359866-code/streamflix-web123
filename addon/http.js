import { handleKofiGoal, readKofiGoal } from './kofi-goal.js';
import { supportTitle } from './support-message.js';
import { isLiveFetcher, runtimeFetch } from './compat.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { isPublicAddress } from './destinations.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { classifyInboundRoute, getDefaultRateLimiter, resetDefaultRateLimiter } from './rate-limit.js';
import { getAuditLogger } from './audit.js';
import { AddonError, REQUEST_BUDGET_MS, budgetMs, classifyError, getRequestSignal, runWithRequestContext, validStreamId, waitForAbort, withDeadline } from './errors.js';
import { manifest, getStreams, parseConfig } from './index.js';
import { DEFAULT_REGION, getPlatformCatalog, platformCatalogs, isValidRegion } from './platforms.js';
import { cinemetaCatalogs, getCinemetaCatalog, isCinemetaCatalog } from './catalog.js';
import { getNuvioCatalog, getNuvioCatalogs } from './nuvio-catalogs.js';
import { getBotCatalog, getBotDetail, resolveBotStreams, searchBot } from './spinflix-bot.js';
import { handleWebTorrentSearch } from './web-torrents.js';

const UPSTREAM = 'https://v3-cinemeta.strem.io';
const API_MOUNT_PATHS = new Set(['/api/index', '/api/index.js']);

const CATALOG_CACHE_CONTROL = 'public, max-age=60, s-maxage=900, stale-while-revalidate=3600';
const MANIFEST_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=900';
const CINEMETA_PROXY_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=900';
const STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=900, stale-while-revalidate=900';
const EMPTY_STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120';
const GOAL_STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=60';
const STREAM_CACHE_TTL_MS = 15 * 60_000;
const EMPTY_STREAM_CACHE_TTL_MS = 60_000;
const PROCESS_STARTED_AT_MS = Date.now();

/**
 * Small bounded response cache with in-process request coalescing.
 * The Vercel CDN is the shared cache; this only prevents duplicate work inside
 * a warm function instance and is intentionally not treated as a distributed cache.
 */
export function createResponseCache({ maxEntries = 256, maxBytes = 8 * 1024 * 1024 } = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError('maxEntries must be a positive integer');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError('maxBytes must be a positive safe integer');
  }

  const cache = new Map();
  const inflight = new Map();
  let cacheBytes = 0;
  let generation = 0;

  const remove = key => {
    const entry = cache.get(key);
    if (!entry) return;
    cache.delete(key);
    cacheBytes -= entry.sizeBytes;
  };

  return {
    get(key, producer) {
      const now = Date.now();
      const cached = cache.get(key);
      if (cached) {
        if (cached.expiresAt > now) {
          // Map insertion order is used as a bounded LRU.
          cache.delete(key);
          cache.set(key, cached);
          return Promise.resolve(cached.value);
        }
        remove(key);
      }

      const pending = inflight.get(key);
      if (pending) return pending;

      const requestGeneration = generation;
      let request;
      request = Promise.resolve()
        .then(producer)
        .then(value => {
          const ttlMs = Number(value?.ttlMs);
          const sizeBytes = typeof value?.body === 'string' ? Buffer.byteLength(value.body) : 0;
          if (requestGeneration === generation && Number.isFinite(ttlMs) && ttlMs > 0 && sizeBytes <= maxBytes) {
            while (cache.size >= maxEntries || cacheBytes + sizeBytes > maxBytes) {
              remove(cache.keys().next().value);
            }
            cache.set(key, { value, expiresAt: Date.now() + ttlMs, sizeBytes });
            cacheBytes += sizeBytes;
          }
          return value;
        })
        .finally(() => {
          if (inflight.get(key) === request) inflight.delete(key);
        });

      inflight.set(key, request);
      return request;
    },
    clear() {
      generation += 1;
      cache.clear();
      inflight.clear();
      cacheBytes = 0;
    },
    get size() {
      return cache.size;
    },
    get bytes() {
      return cacheBytes;
    }
  };
}

const streamResponseCache = createResponseCache({ maxEntries: 512 });

// El trabajo compartido no pertenece al primer cliente: su desconexión o un
// presupuesto más corto no cancelan a los demás. Aun así nunca supera el tope
// global `REQUEST_BUDGET_MS`, para no seguir trabajando tras el corte del host.
export function runSharedStreamTask(task, timeoutMs = REQUEST_BUDGET_MS) {
  const preferred = Number(timeoutMs);
  const ms = Number.isFinite(preferred) && preferred > 0 ? Math.min(preferred, REQUEST_BUDGET_MS) : REQUEST_BUDGET_MS;
  return runWithRequestContext({ signal: AbortSignal.timeout(ms), deadlineAt: Date.now() + ms }, task);
}

function firstHeader(value) {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value.split(',')[0].trim() : '';
}

const CATALOG_EXTRA_PART = /^[A-Za-z][A-Za-z0-9_-]{0,39}=[A-Za-z0-9%._~+-]{0,200}$/;
const SPLIT_CATALOG_PATH = /^\/(?:[A-Za-z0-9_-]{1,512}\/)?catalog\/(?:movie|series)\/[^/?#\\]{1,200}\/[^/?#\\]{1,300}$/;

function readRewrittenPath(url) {
  const search = url.search;
  if (search.length <= 1) return null;
  const parts = search.slice(1).split('&');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const eq = part.indexOf('=');
    const key = eq === -1 ? part : part.slice(0, eq);
    if (key !== '__path') continue;
    const value = eq === -1 ? '' : part.slice(eq + 1);
    let decoded;
    try { decoded = decodeURIComponent(value); }
    catch { decoded = url.searchParams.get('__path'); }
    if (!decoded) return null;
    // Vercel interpola capturas en la query sin volver a codificar `&`: un extra
    // Stremio `genre=Drama&skip=20` llega como `__path=.../genre=Drama&skip=20.json`.
    // Solo se reincorporan pares `clave=valor` estrictamente seguros hasta el `.json`
    // final; los parámetros de query posteriores siguen siendo query.
    if (SPLIT_CATALOG_PATH.test(decoded)) {
      let rebuilt = decoded;
      const consumed = new Set([i]);
      for (let j = i + 1; j < Math.min(parts.length, i + 6); j++) {
        const candidate = parts[j];
        if (!CATALOG_EXTRA_PART.test(candidate)) break;
        rebuilt += `&${candidate}`;
        consumed.add(j);
        if (/\.json$/i.test(candidate)) return { path: rebuilt, consumed };
      }
    }
    return { path: decoded, consumed: new Set([i]) };
  }
  return null;
}

/**
 * Host público con el que se construyen las URLs absolutas (logo del
 * manifiesto, origen de la petición). Detrás de un proxy que no reescribe
 * `Host` —algunos proxies de Dokku/nginx— el `Host` que llega al proceso es
 * `127.0.0.1:PUERTO`; en ese caso se prefiere `X-Forwarded-Host` aunque no
 * haya `X-Forwarded-Proto`, y nunca se devuelve un host local.
 */
// Un `Host`/`X-Forwarded-Host` llega como nombre DNS, IPv4 (con puerto
// opcional) o IPv6 entre corchetes. Cualquier otra cosa se descarta entera:
// ese valor se interpola en una URL absoluta del manifiesto.
const PUBLIC_HOST_RE = /^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::\d{1,5})?$/;

function configuredPublicOrigin(env = process.env) {
  const raw = String(env.PUBLIC_ORIGIN || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || (url.pathname && url.pathname !== '/') || url.search || url.hash) return null;
    return url;
  } catch { return null; }
}

function validPublicHost(value) {
  if (!value || !PUBLIC_HOST_RE.test(value)) return false;
  const port = value.match(/:(\d+)$/)?.[1];
  return !port || (Number(port) >= 1 && Number(port) <= 65535);
}

function publicHost(req) {
  const configured = configuredPublicOrigin();
  if (configured) return configured.host;
  // Orden: primero lo que el proxy declara (`X-Forwarded-Host`), luego `Host`.
  // En un proxy que no reescribe `Host` (algunos despliegues de Dokku/nginx)
  // el segundo es `127.0.0.1:PUERTO`, que no sirve para el logo del manifiesto.
  // Con `PUBLIC_ORIGIN` el operador fija el host y se ignora X-Forwarded-Host.
  const candidates = [firstHeader(req.headers?.['x-forwarded-host']), firstHeader(req.headers?.host)]
    .map(value => String(value || '').split(',')[0].trim())
    .filter(validPublicHost);
  const publicName = value => {
    const hostname = value.replace(/^\[/, '').replace(/\](?::\d+)?$/, '').replace(/:\d+$/, '').toLowerCase();
    if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) return false;
    // Una IP privada/loopback tiene puntos y sin esta comprobación ganaba al dominio de `Host`.
    if (isIP(hostname)) return isPublicAddress(hostname);
    return true;
  };
  // Un nombre corto de contenedor no es un dominio público, aunque no sea
  // localhost. Algunos proxies Beamup lo envían en X-Forwarded-Host y dejan
  // el dominio completo en Host: preferir siempre el nombre cualificado.
  const publicCandidates = candidates.filter(publicName);
  const qualified = publicCandidates.find(value => {
    try {
      const hostname = new URL(`http://${value}`).hostname;
      return hostname.includes('.') || hostname.startsWith('[');
    } catch { return false; }
  });
  if (qualified) return qualified;
  // Beamup también puede entregar SOLO el nombre interno <hash>-<proyecto>.
  // Su dominio público sigue la convención documentada del servicio. No
  // añadir el sufijo a nombres cortos arbitrarios de otros alojamientos.
  const beamup = publicCandidates.find(value => /^[a-f0-9]{12}-[a-z0-9]+(?:-[a-z0-9]+)*(?::\d{1,5})?$/i.test(value));
  if (beamup) return `${beamup.replace(/:\d+$/, '').toLowerCase()}.baby-beamup.club`;
  return publicCandidates[0] || candidates[0] || 'localhost';
}

export function resolveRequestUrl(req) {
  const configured = configuredPublicOrigin();
  const forwardedProtocol = firstHeader(req.headers?.['x-forwarded-proto']).toLowerCase();
  // All production hosts for this addon are served publicly over HTTPS. Some
  // Dokku/Beamup proxy paths omit X-Forwarded-Proto, which would otherwise
  // publish an http:// logo URL in the Stremio manifest.
  const protocol = configured?.protocol
    || (process.env.NODE_ENV === 'production' || forwardedProtocol === 'https' ? 'https:' : 'http:');
  const rawHost = publicHost(req);
  let url;
  try {
    url = new URL(req.url || '/', `${protocol}//${rawHost}`);
  } catch {
    url = new URL(req.url || '/', `${protocol}//localhost`);
  }

  // En Vercel, las reglas de `rewrites` envían las rutas dinámicas a `/api/index`
  // pasando la ruta original en `__path`, ya que la plataforma puede entregar la ruta de destino.
  if (API_MOUNT_PATHS.has(url.pathname)) {
    const rewrite = readRewrittenPath(url);
    const rewritten = rewrite?.path;
    if (rewritten && rewritten.startsWith('/') && !rewritten.startsWith('//') && !/[\\\r\n]/.test(rewritten)) {
      const safePath = rewritten.replace(/\?/g, '%3F').replace(/#/g, '%23');
      try {
        const target = new URL(safePath, url.origin);
        if (target.origin === url.origin) {
          // `url.searchParams` itera en el mismo orden que los pares crudos examinados.
          let index = 0;
          for (const [key, value] of url.searchParams.entries()) {
            if (rewrite.consumed.has(index++)) continue;
            target.searchParams.append(key, value);
          }
          return target;
        }
      } catch {
        // Deja `/api/index` sin modificar para responder 404 de forma segura.
      }
    }
  }

  return url;
}

function clientAbortController(req, res) {
  const controller = new AbortController();
  const abort = () => {
    if (!res?.writableEnded) controller.abort();
  };
  req?.once?.('aborted', abort);
  req?.once?.('close', () => {
    if (!res?.writableEnded && !res?.headersSent) abort();
  });
  return controller;
}

/**
 * Cabecera con la IP real del cliente cuando la plataforma la escribe ella
 * misma y el proceso no es alcanzable directamente: `fly-client-ip` en
 * Fly.io, o la que use cualquier otro host. Se configura con
 * `CLIENT_IP_HEADER=fly-client-ip`; sin ella solo cuenta el socket y
 * `X-Forwarded-For` de proxies de confianza.
 */
export function inboundClientHeader(req, name) {
  const header = String(name ?? process.env.CLIENT_IP_HEADER ?? '').trim().toLowerCase();
  if (!/^[a-z0-9-]{1,64}$/.test(header)) return '';
  // Sin `firstHeader`: una lista de IPs en esta cabecera es sospechosa y se descarta.
  const raw = req.headers?.[header];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || value.length > 64 || value.includes(',')) return '';
  if (!value.trim()) return '';
  try { return ipaddr.process(value.trim()).toString(); } catch { return ''; }
}

// Solo aceptar X-Forwarded-For desde proxies expresamente configurados.
// Se recorre la cadena desde el socket hacia el cliente, parando en el primer salto no confiable.
export function inboundClientAddress(req, trustedCidrs = process.env.TRUSTED_PROXY_CIDRS || '') {
  const parseAddress = value => {
    try { return ipaddr.process(value); } catch { return null; }
  };
  const networks = String(trustedCidrs).split(',').map(value => {
    try { return ipaddr.parseCIDR(value.trim()); } catch { return null; }
  }).filter(Boolean);
  const trusted = address => address && networks.some(([network, bits]) => address.kind() === network.kind() && address.match(network, bits));
  // Plataformas que escriben la IP del cliente en una cabecera propia
  // (p. ej. `fly-client-ip`): se acepta solo si está configurada a mano,
  // porque una cabecera arbitraria sí puede suplantarse.
  const platformClient = inboundClientHeader(req);
  if (platformClient) return platformClient;
  const peer = parseAddress(req.socket?.remoteAddress || '');
  if (!peer) return '';
  let client = peer;
  const forwarded = req.headers?.['x-forwarded-for'];
  if (!trusted(client) || typeof forwarded !== 'string' || forwarded.length > 4096) return client.toString();
  const chain = forwarded.split(',');
  if (chain.length > 32) return client.toString();
  for (let i = chain.length - 1; i >= 0 && trusted(client); i--) {
    const previous = parseAddress(chain[i].trim());
    if (!previous) return peer.toString();
    client = previous;
  }
  return client.toString();
}

export function inboundRequestId(req) {
  const incoming = firstHeader(req.headers?.['x-request-id']);
  return /^[A-Za-z0-9_-]{1,64}$/.test(incoming) ? incoming : randomUUID();
}

function digest(value) {
  return createHash('sha256').update(String(value || '')).digest();
}

function bearerMatches(req, expectedToken) {
  const header = firstHeader(req.headers?.authorization);
  const provided = /^Bearer\s+(.+)$/i.exec(header)?.[1] || '';
  return timingSafeEqual(digest(provided), digest(expectedToken));
}

function rateLimitHeaders(decision) {
  if (!decision || decision.exempt || decision.limit === null || decision.limit === undefined) return {};
  return {
    'RateLimit-Limit': String(decision.limit),
    'RateLimit-Remaining': String(decision.remaining ?? 0),
    'RateLimit-Reset': String(Math.ceil((decision.resetAt || 0) / 1000))
  };
}

function deniedHeaders(decision, requestId) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': String(Math.max(1, Math.ceil((decision.retryAfterMs || 1000) / 1000))),
    ...rateLimitHeaders(decision),
    ...(requestId ? { 'X-Request-Id': requestId } : {})
  };
}

/**
 * Comprueba el límite de entrada para una categoría. Sin socket/IP
 * identificable (llamadas internas y pruebas) no limita, como antes;
 * en producción el socket siempre existe. Devuelve la decisión o null
 * si la petición está exenta. Un fallo del almacén distribuido cae al
 * almacén local de la instancia (fail-open acotado) y queda auditado.
 */
export async function checkInboundRateLimit(req, categories, { limiter, audit, requestId, method } = {}) {
  const ip = inboundClientAddress(req);
  if (!ip || !req.socket) return null;
  const activeLimiter = limiter || getDefaultRateLimiter(process.env, {
    onStoreError: error => getAuditLogger()('rate_limit.store_error', {
      errorName: error?.name || 'Error',
      rateLimitMode: 'distributed'
    })
  });
  const decision = await activeLimiter.consume(ip, categories);
  if (decision?.allowed || decision?.exempt) return decision;
  (audit || getAuditLogger())('rate_limit.denied', {
    requestId,
    ip,
    category: decision.category || undefined,
    status: 429,
    limit: decision.limit ?? undefined,
    remaining: 0,
    retryAfterMs: decision.retryAfterMs,
    rateLimitMode: activeLimiter.mode,
    method: method || req.method || undefined
  });
  return decision;
}

export function resetInboundRateLimiterForTests() {
  resetDefaultRateLimiter();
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
    const timer = setTimeout(() => controller.abort(new AddonError('UPSTREAM_TIMEOUT', 'La petición agotó su tiempo disponible.', 504)), totalMs);
    try {
      return await runWithRequestContext({ signal: controller.signal, deadlineAt }, () => handleApiRequest(req, res, fetcher, { ...options, requestId }));
    } finally {
      clearTimeout(timer);
      client.signal.removeEventListener('abort', onClientAbort);
    }
  }
  const audit = options.audit || getAuditLogger();
  const limiter = options.rateLimiter || getDefaultRateLimiter(process.env, {
    onStoreError: error => audit('rate_limit.store_error', {
      requestId,
      errorName: error?.name || 'Error',
      rateLimitMode: 'distributed'
    })
  });
  res.setHeader?.('X-Request-Id', requestId);
  const url = resolveRequestUrl(req);
  const method = req.method || 'GET';

  if (url.pathname === '/api/kofi/webhook' || url.pathname === '/api/kofi/goal') {
    const decision = await checkInboundRateLimit(req, ['global', 'default'], { limiter, audit, requestId, method });
    if (decision && !decision.allowed) {
      res.writeHead(429, deniedHeaders(decision, requestId));
      res.end(JSON.stringify({ error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }));
      return true;
    }
    if (await handleKofiGoal(req, res, url.pathname, { fetcher })) return true;
  }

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
      service: 'streamflix-web',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      rateLimit: {
        mode: limiter.mode || 'memory',
        distributed: Boolean(limiter.distributed),
        limits: limiter.limits || {},
        stats: limiter.stats ? limiter.stats() : null
      },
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

  // Buscador de la portada: solo nombre + ID TMDb + ID IMDb; ya pasó por `global` + `stream`/`catalog`.
  if (url.pathname === '/api/torrent-search' || url.pathname === '/api/torrent-search/titles') {
    return handleWebTorrentSearch(req, res, url, {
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
      res.writeHead(200, { ...headers, 'Cache-Control': CATALOG_CACHE_CONTROL });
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
    let metas = [];
    try {
      // Las listas propias (CinemaMeta) no necesitan credenciales y responden siempre.
      metas = isCinemetaCatalog(type, catalogId)
        ? await withDeadline(() => getCinemetaCatalog(type, catalogId, skip, fetcher, genre))
        : catalogId.startsWith('nuvio_')
          ? (await withDeadline(() => getNuvioCatalog(type, catalogId, pathExtras, url.searchParams, fetcher)) || [])
          : match && match[1] === type
            ? await withDeadline(() => getPlatformCatalog(type, match[2], config?.region ?? DEFAULT_REGION, skip, fetcher, process.env, 100))
            : [];
    } catch (error) {
      const safe = classifyError(error);
      if (!res.headersSent) {
        res.writeHead(safe.status === 504 ? 504 : 503, { ...headers, 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'No se pudo consultar el catálogo', code: safe.code }));
      }
      return true;
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({ metas }));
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
      let nuvioCatalogs = [];
      let nuvioError = false;
      try { nuvioCatalogs = await withDeadline(() => getNuvioCatalogs(fetcher), 12_000); }
      catch { nuvioError = true; }
      const body = {
        ...manifest,
        logo,
        catalogs: [...cinemetaCatalogs(), ...nuvioCatalogs.map(({ sourceId, ...catalog }) => catalog)],
        ...(token ? { behaviorHints: { ...manifest.behaviorHints, configurationRequired: false } } : {})
      };
      res.writeHead(200, { ...headers, 'Cache-Control': nuvioError ? 'no-store' : MANIFEST_CACHE_CONTROL });
      res.end(method === 'HEAD' ? undefined : JSON.stringify(body));
      return true;
    }

    let id;
    try { id = decodeURIComponent(rawId); } catch { id = ''; }
    // Con debrid, el token contiene claves de la cuenta: la clave de caché en memoria es un
    // hash (nunca el token en claro) y la respuesta no se cachea ni en memoria ni en el CDN,
    // porque puede contener URLs firmadas de corta vida ligadas a esa cuenta.
    const hasDebrid = Array.isArray(config?.debrid) && config.debrid.length > 0;
    const cacheKey = hasDebrid && token
      ? `debrid:${createHash('sha256').update(token).digest('hex')}\n${type}\n${id}`
      : `${token || 'default'}\n${type}\n${id}`;
    const createStreamResponse = async () => {
      const diagnostics = { errors: [] };
      let streams;
      try { streams = await getStreams(type, id, fetcher, config, diagnostics); }
      catch (error) {
        const safe = classifyError(error);
        return { status: safe.status, body: JSON.stringify({ streams: [], error: safe.message, code: safe.code }), ttlMs: 0, cacheControl: 'no-store' };
      }
      const degraded = diagnostics.errors.length > 0;
      // Un vacío parcial sigue siendo compatible con clientes que no manejan errores,
      // pero no se cachea: una fuente caída puede recuperarse en el siguiente intento.
      const successful = diagnostics.successes ?? 0;
      if (!streams.length && degraded && !successful) {
        const timedOut = diagnostics.errors.some(error => error.code === 'UPSTREAM_TIMEOUT');
        return { status: timedOut ? 504 : 503, body: JSON.stringify({ streams: [], error: 'No se pudieron consultar todas las fuentes. Inténtalo de nuevo en unos segundos o revisa la configuración del addon.', code: timedOut ? 'UPSTREAM_TIMEOUT' : 'SOURCES_UNAVAILABLE' }), ttlMs: 0, cacheControl: 'no-store' };
      }
      const body = JSON.stringify({
        streams: streams.length
          ? [{ name: 'Torrent Pro', title: supportTitle(config?.region ?? 'NI'), externalUrl: 'https://ko-fi.com/torrentpro' }, ...streams]
          : streams
      });
      const hasResults = streams.length > 0;
      if (!hasResults) return degraded || hasDebrid
        ? { body, ttlMs: 0, cacheControl: 'no-store' }
        : { body, ttlMs: EMPTY_STREAM_CACHE_TTL_MS, cacheControl: EMPTY_STREAM_CACHE_CONTROL };
      return {
        body,
        ttlMs: degraded || hasDebrid ? 0 : STREAM_CACHE_TTL_MS,
        cacheControl: degraded || hasDebrid ? 'no-store' : STREAM_CACHE_CONTROL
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
    // La lista de torrents sigue cacheada independientemente; el aviso de la meta
    // se incorpora al final para no conservar el porcentaje 15 minutos en memoria.
    let body = streamResponse.body;
    let cacheControl = streamResponse.cacheControl;
    if (!streamResponse.status && process.env.KOFI_GOAL_ENABLED === '1') {
      const result = JSON.parse(body);
      if (result.streams.length) {
        try {
          const goal = await readKofiGoal({ fetcher });
          const percent = Math.min(100, goal.amountCents / goal.targetCents * 100);
          result.streams[0].title = supportTitle(config?.region ?? 'NI', percent);
          body = JSON.stringify(result);
          if (cacheControl !== 'no-store') cacheControl = GOAL_STREAM_CACHE_CONTROL;
        } catch {
          // Si falla la lectura o necesita revisión, conserva el aviso sin cifra.
          cacheControl = 'no-store';
        }
      }
    }
    if (getRequestSignal()?.aborted) return true;
    res.writeHead(streamResponse.status || 200, { ...headers, 'Cache-Control': cacheControl, ...(streamResponse.status ? { 'Retry-After': '15' } : {}) });
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  }

  if (url.pathname === '/health') {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, headers);
      res.end();
      return true;
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({
      ok: true,
      service: 'streamflix-web',
      uptime: process.uptime(),
      rateLimit: { mode: limiter.mode || 'memory', distributed: Boolean(limiter.distributed) }
    }));
    return true;
  }

  // Estado público para la web: hora de inicio del proceso y marca de despliegue.
  // Permite mostrar en la interfaz un contador "en vivo" de horas de vida en Vercel.
  if (url.pathname === '/api/status') {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Método no permitido' }));
      return true;
    }
    const now = Date.now();
    const vercel = Boolean(process.env.VERCEL);
    const rawCommit = process.env.VERCEL_GIT_COMMIT_SHA
      || process.env.SOURCE_COMMIT || process.env.GIT_COMMIT_SHA || process.env.COMMIT_SHA
      || process.env.RENDER_GIT_COMMIT || process.env.RAILWAY_GIT_COMMIT_SHA
      || process.env.HEROKU_SLUG_COMMIT || process.env.SOURCE_VERSION || '';
    const commit = /^[a-f0-9]{7,40}$/i.test(rawCommit.trim()) ? rawCommit.trim().slice(0, 7) : null;
    const body = JSON.stringify({
      ok: true,
      service: 'streamflix-web',
      startedAt: new Date(PROCESS_STARTED_AT_MS).toISOString(),
      startedAtMs: PROCESS_STARTED_AT_MS,
      now: new Date(now).toISOString(),
      nowMs: now,
      uptimeSeconds: Math.max(0, Math.floor((now - PROCESS_STARTED_AT_MS) / 1000)),
      vercel,
      vercelRegion: process.env.VERCEL_REGION || null,
      vercelEnv: process.env.VERCEL_ENV || null,
      commit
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
      res.writeHead(200, { ...baseHeaders, 'Cache-Control': CINEMETA_PROXY_CACHE_CONTROL });
      res.end(method === 'HEAD' ? undefined : body);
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
}
