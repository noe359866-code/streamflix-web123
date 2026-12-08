import ipaddr from 'ipaddr.js';

/*
 * Rate limiting de entrada.
 *
 * Algoritmo: ventana deslizante ponderada sobre contadores de dos ventanas
 * (actual y anterior). Solo necesita INCR+GET por ventana, así que el mismo
 * algoritmo funciona con un almacén en memoria (una instancia) o con Redis
 * vía REST (Upstash/Vercel KV, compartido entre instancias).
 *
 * Las peticiones rechazadas también incrementan el contador de la ventana
 * actual: reintentar en bucle no es gratis y el castigo decae con la ventana.
 * `/health` queda exento (lo sondea la monitorización externa); ver
 * docs/operations.md para los límites por categoría y sus variables.
 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
  global: Object.freeze({ limit: 240, windowMs: 60_000 }),
  stream: Object.freeze({ limit: 30, windowMs: 60_000 }),
  catalog: Object.freeze({ limit: 120, windowMs: 60_000 }),
  metrics: Object.freeze({ limit: 30, windowMs: 60_000 }),
  static: Object.freeze({ limit: 600, windowMs: 60_000 }),
  default: Object.freeze({ limit: 120, windowMs: 60_000 })
});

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
  if (/(?:^|\/)stream\/(?:movie|series)\//.test(path)) return 'stream';
  if (path === '/api/metrics') return 'metrics';
  if (
    path.startsWith('/api/cinemeta/')
    || path.startsWith('/api/platforms')
    || path.startsWith('/api/bot/')
    || /(?:^|\/)catalog\//.test(path)
    || /(?:^|\/)manifest\.json$/.test(path)
  ) return 'catalog';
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
 * (también las variables KV_REST_API_* de Vercel KV). Una sola petición
 * pipeline por comprobación: INCR ventana actual, GET anterior y PEXPIRE.
 * El TTL de la clave actual cubre lo que queda de ventana más la siguiente,
 * para que sobreviva como «anterior» en la ventana siguiente.
 */
export function createUpstashStore({ url, token, fetcher = fetch, timeoutMs = 750, keyPrefix = 'sf:rl:' } = {}) {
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
        signal: AbortSignal.timeout(Math.max(1, timeoutMs))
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

export function createRateLimiter({ store, fallbackStore, now = Date.now, limits = DEFAULT_RATE_LIMITS, prefix = 'sf:rl:', onStoreError } = {}) {
  if (!store) throw new TypeError('createRateLimiter requiere un store');
  const byCategory = {};
  let allowed = 0;
  let denied = 0;
  let storeErrors = 0;
  let fallbackUses = 0;
  let lastStoreErrorNoticeAt = -Infinity;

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
      try {
        counts = await store.incrementWindow(currentKey, previousKey, ttlMs);
      } catch (error) {
        noteStoreError(error);
        if (!fallbackStore) throw error;
        counts = await fallbackStore.incrementWindow(currentKey, previousKey, ttlMs);
      }
      const current = Number(counts?.current) || 0;
      const previous = Number(counts?.previous) || 0;
      const estimated = previous * (1 - elapsed / windowMs) + current;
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
    mode: fallbackStore && store !== fallbackStore ? 'distributed' : 'memory',
    get distributed() { return this.mode === 'distributed'; },
    stats() {
      return {
        allowed,
        denied,
        storeErrors,
        fallbackUses,
        byCategory: Object.fromEntries(Object.entries(byCategory).map(([name, counters]) => [name, { ...counters }]))
      };
    }
  };
}

export function createRateLimiterFromEnv(env = process.env, { fetcher = fetch, now = Date.now, onStoreError } = {}) {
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
      return createRateLimiter({ store, fallbackStore, now, limits, onStoreError });
    } catch {
      // Configuración inválida: se sigue con el límite local y se audita.
      try { onStoreError?.(new TypeError('Configuración del almacén de rate limiting inválida')); } catch { /* noop */ }
    }
  }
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
