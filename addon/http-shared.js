import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import ipaddr from 'ipaddr.js';
import { isPublicAddress, isPublicHttpUrl } from './destinations.js';
import { getDefaultRateLimiter, resetDefaultRateLimiter } from './rate-limit.js';
import { getAuditLogger } from './audit.js';
import { REQUEST_BUDGET_MS, runWithRequestContext } from './errors.js';

/* Momento de arranque, leído de forma perezosa: en Cloudflare Workers el
 * ámbito global no puede consultar el reloj (`Date.now()` allí devuelve 0), y
 * `/api/status` acababa publicando 1970-01-01 con una antigüedad imposible.
 * Se fija en la primera petición real del isolate o del proceso Node. */
let processStartedAtMsCache = 0;
function processStartedAtMs() {
  if (!processStartedAtMsCache) processStartedAtMsCache = Date.now();
  return processStartedAtMsCache;
}

/** ¿El host ya es una IP (v4 o v6)? Evita `node:net` en runtimes sin sockets. */
function isIP(host) {
  try {
    const parsed = ipaddr.parse(String(host).replace(/^\[|\]$/g, ''));
    return parsed.kind() === 'ipv4' || parsed.kind() === 'ipv6';
  } catch { return false; }
}

/**
 * Small bounded response cache with in-process request coalescing.
 * Only coalesces requests inside this Node process.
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
            const storedAt = Date.now();
            if (cache.size >= maxEntries || cacheBytes + sizeBytes > maxBytes) {
              for (const [k, item] of cache) {
                if (item.expiresAt <= storedAt) remove(k);
              }
            }
            while (cache.size >= maxEntries || cacheBytes + sizeBytes > maxBytes) {
              remove(cache.keys().next().value);
            }
            cache.set(key, { value, expiresAt: storedAt + ttlMs, sizeBytes });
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

function responseCacheConfigFromEnv(env = process.env) {
  const rawEntries = Number(env?.RESPONSE_CACHE_MAX_ENTRIES);
  const rawBytes = Number(env?.RESPONSE_CACHE_MAX_BYTES);
  const maxEntries = Number.isInteger(rawEntries) && rawEntries >= 16 && rawEntries <= 4096 ? rawEntries : 512;
  const maxBytes = Number.isSafeInteger(rawBytes) && rawBytes >= 262_144 && rawBytes <= 67_108_864 ? rawBytes : 8 * 1024 * 1024;
  return { maxEntries, maxBytes };
}

const streamResponseCache = createResponseCache(responseCacheConfigFromEnv());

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

/**
 * Host público con el que se construyen las URLs absolutas de la petición. Detrás de un proxy que no reescribe
 * `Host` —algunos proxies de Dokku/nginx— el `Host` que llega al proceso es
 * `127.0.0.1:PUERTO`; en ese caso se prefiere `X-Forwarded-Host` aunque no
 * haya `X-Forwarded-Proto`. En producción no se publica una IP privada como
 * fallback; en desarrollo se conserva el Host local para las pruebas.
 */
// Un `Host`/`X-Forwarded-Host` llega como nombre DNS, IPv4 (con puerto
// opcional) o IPv6 entre corchetes. Cualquier otra cosa se descarta entera:
// ese valor se usa para construir la URL de la petición.
const PUBLIC_HOST_RE = /^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::\d{1,5})?$/;

function configuredPublicOrigin(env = process.env) {
  const raw = String(env?.PUBLIC_ORIGIN || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || (url.pathname && url.pathname !== '/') || url.search || url.hash) return null;
    // Un origen configurado no debe convertir una IP privada o un nombre interno
    // en una URL pública; en desarrollo se permite localhost:PUERTO.
    if (env?.NODE_ENV === 'production' && !isPublicHttpUrl(raw)) return null;
    return url;
  } catch { return null; }
}

function validPublicHost(value) {
  if (!value || !PUBLIC_HOST_RE.test(value)) return false;
  const port = value.match(/:(\d+)$/)?.[1];
  return !port || (Number(port) >= 1 && Number(port) <= 65535);
}

function publicHost(req, env = process.env) {
  const configured = configuredPublicOrigin(env);
  if (configured) return configured.host;
  // Orden: primero lo que el proxy declara (`X-Forwarded-Host`), luego `Host`.
  // En un proxy que no reescribe `Host` (algunos despliegues de Dokku/nginx)
  // el segundo es `127.0.0.1:PUERTO`, interno del proxy.
  // Con `PUBLIC_ORIGIN` el operador fija el host y se ignora X-Forwarded-Host.
  const candidates = [firstHeader(req.headers?.['x-forwarded-host']), firstHeader(req.headers?.host)]
    .map(value => String(value || '').split(',')[0].trim())
    .filter(validPublicHost);
  const publicName = value => {
    let hostname;
    try {
      hostname = new URL(`http://${value}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    } catch { return false; }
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
  if (qualified) {
    // En Beamup el tráfico público entra siempre por HTTPS estándar (:443):
    // descartar puertos internos (:80, :5000…) que algunos proxies añaden.
    if (/\.baby-beamup\.club:\d+$/i.test(qualified)) {
      return qualified.replace(/:\d+$/, '').toLowerCase();
    }
    return qualified;
  }
  // Beamup también puede entregar SOLO el nombre interno <hash>-<proyecto>.
  // Su dominio público sigue la convención documentada del servicio. No
  // añadir el sufijo a nombres cortos arbitrarios de otros alojamientos.
  const beamup = publicCandidates.find(value => /^[a-f0-9]{12}-[a-z0-9]+(?:-[a-z0-9]+)*(?::\d{1,5})?$/i.test(value));
  if (beamup) return `${beamup.replace(/:\d+$/, '').toLowerCase()}.baby-beamup.club`;
  // En desarrollo se conserva el Host local para las pruebas HTTP y el
  // configurador. En producción no debe publicarse una IP privada/loopback ni
  // un nombre corto de contenedor como origen absoluto: localhost señala que
  // falta PUBLIC_ORIGIN o un host público en las cabeceras del proxy.
  if (env?.NODE_ENV !== 'production') return publicCandidates[0] || candidates[0] || 'localhost';
  return 'localhost';
}

export const BEAMUP_SWARM_CIDRS = '127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7';

export function isBeamupRequest(req, env = process.env) {
  if (String(env?.BEAMUP || '').trim() === '1') return true;
  const host = publicHost(req, env).replace(/:\d+$/, '').toLowerCase();
  return host === 'baby-beamup.club' || host.endsWith('.baby-beamup.club');
}

export function resolveRequestUrl(req, env = process.env) {
  const configured = configuredPublicOrigin(env);
  const forwardedProtocol = firstHeader(req.headers?.['x-forwarded-proto']).toLowerCase();
  // Los hosts públicos de producción se sirven por HTTPS. Algunos proxies
  // Dokku/Beamup omiten X-Forwarded-Proto.
  const protocol = configured?.protocol
    || (env?.NODE_ENV === 'production' || forwardedProtocol === 'https' ? 'https:' : 'http:');
  const rawHost = publicHost(req, env);
  try {
    return new URL(req.url || '/', `${protocol}//${rawHost}`);
  } catch {
    return new URL(req.url || '/', `${protocol}//localhost`);
  }
}

/**
 * Cabecera con la IP real del cliente cuando la plataforma la escribe ella
 * misma y el proceso no es alcanzable directamente. Sin configurar
 * `CLIENT_IP_HEADER` solo cuenta el socket y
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

// Solo aceptar X-Forwarded-For desde proxies expresamente configurados
// (o desde las redes internas de Docker Swarm/Dokku cuando la petición entra por Beamup
// y no se ha definido TRUSTED_PROXY_CIDRS). Se recorre la cadena desde el socket hacia
// el cliente, parando en el primer salto no confiable.
export function inboundClientAddress(req, trustedCidrs) {
  const effectiveCidrs = trustedCidrs !== undefined
    ? trustedCidrs
    : (process.env.TRUSTED_PROXY_CIDRS !== undefined
      ? process.env.TRUSTED_PROXY_CIDRS
      : (isBeamupRequest(req) ? BEAMUP_SWARM_CIDRS : ''));
  const parseAddress = value => {
    try { return ipaddr.process(value); } catch { return null; }
  };
  const networks = String(effectiveCidrs).split(',').map(value => {
    try { return ipaddr.parseCIDR(value.trim()); } catch { return null; }
  }).filter(Boolean);
  const trusted = address => address && networks.some(([network, bits]) => address.kind() === network.kind() && address.match(network, bits));
  // Plataformas que escriben la IP del cliente en una cabecera propia:
  // se acepta solo si está configurada a mano,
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
export async function checkInboundRateLimit(req, categories, { limiter, audit, requestId, method, failOpen = false } = {}) {
  const ip = inboundClientAddress(req);
  if (!ip || !req.socket) return null;
  const activeLimiter = limiter || getDefaultRateLimiter(process.env, {
    onStoreError: error => getAuditLogger()('rate_limit.store_error', {
      errorName: error?.name || 'Error',
      rateLimitMode: 'distributed'
    })
  });
  let decision;
  try {
    decision = await activeLimiter.consume(ip, categories);
  } catch (error) {
    if (!failOpen) throw error;
    // Los estáticos son recursos independientes de las APIs: si su limitador
    // falla, se audita y se sirven sin convertir una imagen en un 500. Las
    // rutas dinámicas conservan su contrato de error estructurado.
    (audit || getAuditLogger())('rate_limit.store_error', {
      requestId,
      errorName: error?.name || 'Error',
      category: Array.isArray(categories) ? categories.join(',') : categories,
      rateLimitMode: activeLimiter.mode,
      method: method || req.method || undefined
    });
    return null;
  }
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


export { processStartedAtMs, streamResponseCache, bearerMatches, rateLimitHeaders, deniedHeaders };
