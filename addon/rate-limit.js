import { runtimeFetch } from './compat.js';
import { budgetMs, getRequestSignal } from './errors.js';
import ipaddr from 'ipaddr.js';

/*
 * Rate limiting de entrada.
 *
 * Algoritmo: ventana deslizante ponderada sobre contadores de dos ventanas
 * (actual y anterior). Solo necesita INCR+GET por ventana, así que el mismo
 * algoritmo funciona con un almacén en memoria (una instancia) o con Redis
 * vía REST (Upstash, compartido entre instancias).
 *
 * Las peticiones rechazadas también incrementan el contador de la ventana
 * actual: reintentar en bucle no es gratis y el castigo decae con la ventana.
 * `/health` queda exento (lo sondea la monitorización externa); ver
 * docs/operations.md para los límites por categoría y sus variables.
 *
 * Coste en Redis: cada categoría consumida cuesta 3 comandos facturables
 * (INCR + GET + PEXPIRE) y una petición de API consume dos categorías. Para no
 * gastar la cuota gratuita de Upstash con usuarios normales, el limitador
 * lleva un contador local por instancia y por categoría, y solo consulta el
 * almacén distribuido cuando el cliente se acerca a su límite
 * (`RATE_LIMIT_REMOTE_MARGIN`). Mientras nadie se acerque, el tráfico normal
 * no gasta ningún comando. Cerca del umbral se suma el consumo de las demás
 * instancias y el rechazo es exacto; lejos del umbral cada instancia decide
 * con su contador, así que un cliente repartido entre varias instancias puede
 * superar el total hasta en `margen × instancias` por ventana. Es el
 * compromiso a cambio de no gastar 3 comandos por petición (ver
 * docs/operations.md). Si el almacén falla se mantiene el límite local y se
 * audita (`rate_limit.store_error`).
 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
  global: Object.freeze({ limit: 240, windowMs: 60_000 }),
  stream: Object.freeze({ limit: 30, windowMs: 60_000 }),
  catalog: Object.freeze({ limit: 120, windowMs: 60_000 }),
  metrics: Object.freeze({ limit: 30, windowMs: 60_000 }),
  static: Object.freeze({ limit: 600, windowMs: 60_000 }),
  default: Object.freeze({ limit: 120, windowMs: 60_000 })
});

/**
 * Margen del contador local antes de consultar el almacén compartido.
 * 10 por defecto: un cliente que hace 5 peticiones/min de 30 no gasta ni un
 * comando; uno que llega a 20 sí, y entonces se comprueba el total compartido
 * hasta el límite. Por encima del límite no se consulta: ya toca rechazar.
 */
export const DEFAULT_REMOTE_MARGIN = 10;

export function remoteMarginFromEnv(env = process.env) {
  const raw = env?.RATE_LIMIT_REMOTE_MARGIN;
  if (raw === undefined || raw === '') return DEFAULT_REMOTE_MARGIN;
  const value = Number(raw);
  // Fuera de rango o no entero: se ignora y se usa el valor por defecto.
  return Number.isInteger(value) && value >= 0 && value <= 100_000 ? value : DEFAULT_REMOTE_MARGIN;
}

const ENV_LIMIT_KEYS = {
  global: 'RATE_LIMIT_GLOBAL_PER_MIN',
  stream: 'RATE_LIMIT_STREAM_PER_MIN',
  catalog: 'RATE_LIMIT_CATALOG_PER_MIN',
  metrics: 'RATE_LIMIT_METRICS_PER_MIN',
  static: 'RATE_LIMIT_STATIC_PER_MIN',
  default: 'RATE_LIMIT_DEFAULT_PER_MIN'
};

export function rateLimitsFromEnv(env = process.env, base = DEFAULT_RATE_LIMITS) {
  const limits = {};
  for (const [category, fallback] of Object.entries(base)) limits[category] = { ...fallback };
  for (const [category, envKey] of Object.entries(ENV_LIMIT_KEYS)) {
    const raw = env?.[envKey];
    if (raw === undefined || raw === '') continue;
    const value = Number(raw);
    // Fuera de rango o no entero: se ignora la variable, no se rompe el arranque.
    if (Number.isInteger(value) && value >= 1 && value <= 100_000) {
      limits[category] = { ...limits[category], limit: value };
    }
  }
  return limits;
}

/** `/health` -> null (exento). El resto se clasifica solo por la forma de la ruta. */
export function classifyInboundRoute(pathname = '') {
  const path = String(pathname || '');
  if (path === '/health') return null;
  if (path === '/api/torrent-search' || /(?:^|\/)stream\/(?:movie|series)\//.test(path)) return 'stream';
  if (path === '/api/catalog') return 'catalog';
  if (path === '/api/metrics') return 'metrics';
  if (
    path === '/api/torrent-search/titles'
    || path.startsWith('/api/cinemeta/')
    || path.startsWith('/api/platforms')
    || path.startsWith('/api/bot/')
    || /(?:^|\/)catalog\//.test(path)
    || /(?:^|\/)manifest\.json$/.test(path)
  ) return 'catalog';
  return 'default';
}

// Clasificación de la única API que monta el servidor público. El clasificador
// anterior se conserva para el router interno histórico y sus consumidores.
export function classifyWebInboundRoute(pathname = '') {
  const path = String(pathname || '');
  if (path === '/health') return null;
  if (path === '/api/torrent-search') return 'stream';
  if (path === '/api/torrent-search/titles') return 'catalog';
  if (path === '/api/catalog' || path === '/api/media-search') return 'catalog';
  if (path === '/api/metrics') return 'metrics';
  return 'default';
}

/**
 * Clave de limitación por cliente. En IPv6 se agrupa por el /64: las
 * direcciones de privacidad rotan dentro de ese prefijo y limitar por
 * dirección completa permitiría evadir el límite cambiando de dirección.
 */
export function rateLimitKeyForIp(ip) {
  const value = String(ip || '').trim();
  if (!value) return '';
  let parsed;
  try { parsed = ipaddr.process(value); } catch { return ''; }
  if (parsed.kind() === 'ipv4') return parsed.toString();
  return `${parsed.parts.slice(0, 4).map(part => part.toString(16)).join(':')}::/64`;
}

/** Almacén en memoria acotado. `incrementWindow` es atómico dentro del proceso. */
export function createMemoryStore({ maxKeys = 10_000, now = Date.now } = {}) {
  const entries = new Map(); // key -> { count, expiresAt }

  const pruneExpired = () => {
    const at = now();
    for (const [key, entry] of entries) if (entry.expiresAt <= at) entries.delete(key);
  };
  const read = key => {
    const entry = entries.get(key);
    if (!entry) return 0;
    if (entry.expiresAt <= now()) { entries.delete(key); return 0; }
    return entry.count;
  };

  return {
    incrementWindow(currentKey, previousKey, ttlMs) {
      const at = now();
      let entry = entries.get(currentKey);
      if (!entry || entry.expiresAt <= at) {
        entry = { count: 0, expiresAt: at + ttlMs };
        entries.set(currentKey, entry);
      } else {
        entry.expiresAt = at + ttlMs;
      }
      entry.count += 1;
      const previous = read(previousKey);
      if (entries.size > maxKeys) {
        pruneExpired();
        while (entries.size > maxKeys) entries.delete(entries.keys().next().value);
      }
      return { current: entry.count, previous };
    },
    get size() { return entries.size; }
  };
}

/**
 * Almacén distribuido: Redis compatible con la REST API de Upstash
 * (también las variables KV_REST_API_*). Una sola petición
 * pipeline por comprobación: INCR ventana actual, GET anterior y PEXPIRE.
 * El TTL de la clave actual cubre lo que queda de ventana más la siguiente,
 * para que sobreviva como «anterior» en la ventana siguiente.
 */
export function createUpstashStore({ url, token, fetcher = runtimeFetch, timeoutMs = 750, keyPrefix = 'sf:rl:' } = {}) {
  const base = String(url || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) throw new TypeError('La URL del almacén de rate limiting debe ser HTTPS');
  if (!token) throw new TypeError('Falta el token del almacén de rate limiting');
  const fullKey = key => `${keyPrefix}${key}`;
  return {
    async incrementWindow(currentKey, previousKey, ttlMs) {
      const response = await fetcher(`${base}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          ['INCR', fullKey(currentKey)],
          ['GET', fullKey(previousKey)],
          ['PEXPIRE', fullKey(currentKey), Math.max(1, Math.round(ttlMs))]
        ]),
        signal: AbortSignal.any([getRequestSignal(), AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs)))].filter(Boolean))
      });
      if (!response?.ok) throw new Error(`Rate limit store HTTP ${response?.status || 'sin respuesta'}`);
      const data = await response.json();
      if (!Array.isArray(data) || data.length < 2 || data.some(entry => entry?.error)) {
        throw new Error('Respuesta inválida del almacén de rate limiting');
      }
      return {
        current: Number(data[0].result) || 0,
        previous: Number(data[1].result || 0) || 0
      };
    }
  };
}

function retryAfterMsFor({ limit, windowMs, windowStart, elapsed, current, previous }) {
  const remainingInWindow = Math.max(1, windowMs - elapsed);
  let wait;
  if (current >= limit) {
    // Ni esperando a que la ventana anterior decaiga basta: el contador
    // actual se convierte en «anterior» en la siguiente ventana.
    const intoNext = current > 0 ? windowMs * (1 - limit / current) : 0;
    wait = remainingInWindow + intoNext;
  } else if (previous > 0) {
    // previous * (1 - (elapsed+t)/windowMs) + current <= limit
    const needed = windowMs * (1 - (limit - current) / previous);
    wait = Math.max(1, needed - elapsed);
    if (wait > remainingInWindow) {
      const intoNext = current > 0 ? windowMs * (1 - limit / current) : 0;
      wait = remainingInWindow + Math.max(0, intoNext);
    }
  } else {
    wait = remainingInWindow;
  }
  return Math.min(Math.max(1, Math.ceil(wait)), windowMs * 2);
}

export function createRateLimiter({ store, fallbackStore, now = Date.now, limits = DEFAULT_RATE_LIMITS, prefix = 'sf:rl:', onStoreError, remoteMargin } = {}) {
  if (!store) throw new TypeError('createRateLimiter requiere un store');
  const byCategory = {};
  let allowed = 0;
  let denied = 0;
  let storeErrors = 0;
  let fallbackUses = 0;
  let remoteChecks = 0;
  let lastStoreErrorNoticeAt = -Infinity;
  // Con dos almacenes, el local es el primero en contar y los comandos de
  // Redis solo se gastan cerca del umbral. Sin almacén distribuido el margen
  // no aplica y todo pasa por el almacén (que ya es local).
  const distributed = Boolean(fallbackStore && store !== fallbackStore);
  const margin = distributed
    ? (Number.isInteger(remoteMargin) && remoteMargin >= 0 && remoteMargin <= 100_000 ? remoteMargin : DEFAULT_REMOTE_MARGIN)
    : Infinity;
  // Peticiones de esta instancia ya enviadas a Redis, por clave de ventana.
  // Se descuentan de la lectura compartida para no contar dos veces lo mismo.
  const pushed = new Map(); // windowKey -> peticiones enviadas en esa ventana

  const noteStoreError = error => {
    storeErrors += 1;
    fallbackUses += 1;
    const at = now();
    // El aviso de auditoría se emite como mucho una vez por minuto; el
    // contador conserva el total real para `/api/metrics`.
    if (at - lastStoreErrorNoticeAt >= 60_000) {
      lastStoreErrorNoticeAt = at;
      try { onStoreError?.(error); } catch { /* la auditoría nunca rompe la petición */ }
    }
  };

  const forgetOldPushes = windowIndex => {
    if (pushed.size < 64) return;
    for (const key of pushed.keys()) {
      const index = Number(key.split(':').pop());
      if (Number.isFinite(index) && index < windowIndex - 1) pushed.delete(key);
    }
  };

  async function remoteCount(currentKey, previousKey, ttlMs) {
    remoteChecks += 1;
    const alreadyCurrent = pushed.get(currentKey) || 0;
    const alreadyPrevious = pushed.get(previousKey) || 0;
    try {
      // La lectura compartida incluye esta misma petición (INCR antes de
      // leer); se descuenta junto con las anteriores de esta instancia.
      const counts = await store.incrementWindow(currentKey, previousKey, ttlMs);
      pushed.set(currentKey, alreadyCurrent + 1);
      return {
        current: Math.max(0, (Number(counts?.current) || 0) - alreadyCurrent - 1),
        previous: Math.max(0, (Number(counts?.previous) || 0) - alreadyPrevious)
      };
    } catch (error) {
      pushed.set(currentKey, alreadyCurrent + 1);
      noteStoreError(error);
      return null;
    }
  }

  async function consume(rawKey, categories) {
    const key = rateLimitKeyForIp(rawKey);
    const list = (Array.isArray(categories) ? categories : [categories]).filter(Boolean);
    if (!key || !list.length) {
      return { allowed: true, exempt: true, limit: null, remaining: null, retryAfterMs: 0, resetAt: 0, category: null };
    }
    let tightest = null;
    for (const category of list) {
      const config = limits[category];
      if (!config) continue;
      const at = now();
      const { limit, windowMs } = config;
      const windowIndex = Math.floor(at / windowMs);
      const windowStart = windowIndex * windowMs;
      const elapsed = at - windowStart;
      const currentKey = `${prefix}${category}:${key}:${windowIndex}`;
      const previousKey = `${prefix}${category}:${key}:${windowIndex - 1}`;
      const ttlMs = (windowMs - elapsed) + windowMs;

      let counts;
      if (distributed) {
        counts = await fallbackStore.incrementWindow(currentKey, previousKey, ttlMs);
        forgetOldPushes(windowIndex);
      } else {
        try {
          counts = await store.incrementWindow(currentKey, previousKey, ttlMs);
        } catch (error) {
          noteStoreError(error);
          throw error;
        }
      }
      // `current` incluye esta petición; `previous` es la ventana anterior local.
      let current = Number(counts?.current) || 0;
      let previous = Number(counts?.previous) || 0;
      let estimated = previous * (1 - elapsed / windowMs) + current;

      // Paso 2: solo al acercarse al límite se suma el consumo de otras
      // instancias (una llamada pipeline a Redis ≈ 3 comandos). Mientras el
      // contador local esté lejos, el tráfico normal no gasta ni un comando.
      // Si el contador local ya superó el límite, la decisión es rechazar de
      // todos modos (el compartido solo puede sumar), así que tampoco se
      // consulta: un cliente en bucle no fuerza otra petición a Redis.
      const nearLimit = estimated >= (limit - margin) && estimated <= limit;
      if (distributed && nearLimit) {
        const shared = await remoteCount(currentKey, previousKey, ttlMs);
        if (shared) {
          current += shared.current;
          previous += shared.previous;
          estimated = previous * (1 - elapsed / windowMs) + current;
        }
      }

      const remaining = Math.max(0, Math.floor(limit - estimated));
      const decision = {
        allowed: estimated <= limit,
        exempt: false,
        category,
        limit,
        remaining,
        retryAfterMs: 0,
        resetAt: windowStart + windowMs
      };
      if (!decision.allowed) {
        decision.retryAfterMs = retryAfterMsFor({ limit, windowMs, windowStart, elapsed, current, previous });
        denied += 1;
        byCategory[category] = byCategory[category] || { allowed: 0, denied: 0 };
        byCategory[category].denied += 1;
        return decision;
      }
      byCategory[category] = byCategory[category] || { allowed: 0, denied: 0 };
      byCategory[category].allowed += 1;
      if (!tightest || remaining < tightest.remaining) tightest = decision;
    }
    if (tightest) allowed += 1;
    return tightest || { allowed: true, exempt: true, limit: null, remaining: null, retryAfterMs: 0, resetAt: 0, category: null };
  }

  return {
    consume,
    limits,
    mode: distributed ? 'distributed' : 'memory',
    get distributed() { return distributed; },
    get remoteMargin() { return margin; },
    stats() {
      return {
        allowed,
        denied,
        storeErrors,
        fallbackUses,
        remoteChecks,
        byCategory: Object.fromEntries(Object.entries(byCategory).map(([name, counters]) => [name, { ...counters }]))
      };
    }
  };
}

export function createRateLimiterFromEnv(env = process.env, { fetcher = runtimeFetch, now = Date.now, onStoreError } = {}) {
  const limits = rateLimitsFromEnv(env);
  if (env?.RATE_LIMIT_DISABLED === '1') {
    return createRateLimiter({ store: createMemoryStore({ now }), now, limits: {}, onStoreError });
  }
  const url = env?.UPSTASH_REDIS_REST_URL || env?.KV_REST_API_URL || '';
  const token = env?.UPSTASH_REDIS_REST_TOKEN || env?.KV_REST_API_TOKEN || '';
  const fallbackStore = createMemoryStore({ now });
  if (url && token) {
    const timeoutRaw = Number(env?.RATE_LIMIT_STORE_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 50 && timeoutRaw <= 5_000 ? timeoutRaw : 750;
    try {
      const store = createUpstashStore({ url, token, fetcher, timeoutMs });
      return createRateLimiter({ store, fallbackStore, now, limits, onStoreError, remoteMargin: remoteMarginFromEnv(env) });
    } catch {
      // Configuración inválida: se sigue con el límite local y se audita.
      try { onStoreError?.(new TypeError('Configuración del almacén de rate limiting inválida')); } catch { /* noop */ }
    }
  }
  // Sin almacén en Redis el limitador es solo local: no hay nada que ahorrar.
  return createRateLimiter({ store: fallbackStore, now, limits, onStoreError });
}

let defaultLimiter;
export function getDefaultRateLimiter(env = process.env, options = {}) {
  if (!defaultLimiter) defaultLimiter = createRateLimiterFromEnv(env, options);
  return defaultLimiter;
}

export function resetDefaultRateLimiter() {
  defaultLimiter = undefined;
}
