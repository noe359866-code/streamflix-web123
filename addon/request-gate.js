import { AddonError, classifyError, getRequestSignal, remainingRequestMs, waitForAbort } from './errors.js';

const gateTimeout = () => new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);

/**
 * Caché/coalescing LRU, cola de ritmo acotada y cortacircuitos exponencial opcional.
 * Nunca cachea errores ni arranca una consulta cuyo presupuesto ya venció.
 */
export function createRequestGate({
  ttlMs,
  emptyTtlMs = ttlMs,
  maxEntries = 200,
  minIntervalMs = 0,
  hourlyCap = Infinity,
  windowMs = 3_600_000,
  propagateErrors = false,
  maxPending = 64,
  failureThreshold = Infinity,
  baseBackoffMs = 5_000,
  maxBackoffMs = 60_000,
  respectRetryAfter = false,
  now: clock = Date.now
}) {
  const cache = new Map();
  const inflight = new Map();
  let stamps = [];
  let stampHead = 0;
  let queue = Promise.resolve();
  let lastStart = -Infinity;
  let consecutiveFailures = 0;
  let backoffUntil = 0;
  let lastErrorCode = null;

  const limited = retryAfterMs => new AddonError(
    'RATE_LIMITED',
    'Límite temporal de consultas alcanzado.',
    503,
    retryAfterMs ? { retryAfterMs } : undefined
  );

  const circuitError = now => new AddonError(
    lastErrorCode === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
    'La fuente está temporalmente en enfriamiento tras fallos consecutivos.',
    503,
    { retryAfterMs: Math.max(1_000, backoffUntil - now) }
  );

  const pruneStamps = now => {
    while (stampHead < stamps.length && now - stamps[stampHead] >= windowMs) stampHead++;
    if (stampHead > 64 && stampHead * 2 >= stamps.length) {
      stamps = stamps.slice(stampHead);
      stampHead = 0;
    }
  };

  const acquire = signal => {
    const turn = queue.then(async () => {
      signal?.throwIfAborted();
      const nowBeforeWait = clock();
      if (backoffUntil > nowBeforeWait) throw circuitError(nowBeforeWait);
      const wait = Math.max(0, lastStart + minIntervalMs - nowBeforeWait);
      if (wait > 0) {
        // Si ni siquiera cabe la espera del ritmo del proveedor en lo que queda de
        // petición, fallar ya libera `inflight` y no bloquea la cola hasta el corte.
        if (wait >= remainingRequestMs()) throw gateTimeout();
        let timer;
        try { await waitForAbort(new Promise(resolve => { timer = setTimeout(resolve, wait); }), signal); }
        finally { clearTimeout(timer); }
      }
      signal?.throwIfAborted();
      if (remainingRequestMs() <= 0) throw gateTimeout();
      const now = clock();
      if (backoffUntil > now) throw circuitError(now);
      if (Number.isFinite(hourlyCap)) {
        pruneStamps(now);
        if (stamps.length - stampHead >= hourlyCap) {
          const oldest = stamps[stampHead];
          const retryMs = Number.isFinite(oldest) ? Math.max(1_000, windowMs - (now - oldest)) : undefined;
          throw limited(retryMs);
        }
        stamps.push(now);
      }
      lastStart = now;
    });
    queue = turn.catch(() => {});
    return waitForAbort(turn, signal);
  };

  const pruneAndEnsureCapacity = (key, now) => {
    cache.delete(key);
    if (cache.size < maxEntries) return;
    for (const [k, entry] of cache) {
      if (entry.expires <= now) cache.delete(k);
    }
    while (cache.size >= maxEntries) {
      cache.delete(cache.keys().next().value);
    }
  };

  const recordFailure = (error, signal) => {
    // Una cancelación iniciada por el cliente no penaliza la salud del proveedor.
    const clientAbort = signal?.aborted && signal.reason?.code !== 'UPSTREAM_TIMEOUT' && error?.code !== 'UPSTREAM_TIMEOUT';
    if (clientAbort) return;
    const classified = classifyError(error);
    lastErrorCode = classified.code;
    consecutiveFailures += 1;
    const now = clock();
    if (respectRetryAfter && Number.isFinite(classified.retryAfterMs) && classified.retryAfterMs > 0) {
      backoffUntil = Math.max(backoffUntil, now + Math.min(maxBackoffMs, classified.retryAfterMs));
      return;
    }
    if (consecutiveFailures >= failureThreshold) {
      const exp = Math.min(6, consecutiveFailures - failureThreshold);
      const delay = Math.min(maxBackoffMs, baseBackoffMs * (2 ** exp));
      backoffUntil = Math.max(backoffUntil, now + delay);
    }
  };

  const runGate = (key, task) => {
    const signal = getRequestSignal();
    if (signal?.aborted) return Promise.reject(signal.reason);
    const now = clock();
    const hit = cache.get(key);
    if (hit && hit.expires > now) {
      cache.delete(key);
      cache.set(key, hit);
      return Promise.resolve(hit.value);
    }
    if (hit) cache.delete(key);
    if (inflight.has(key)) return waitForAbort(inflight.get(key), signal);
    if (backoffUntil > now) {
      return propagateErrors ? Promise.reject(circuitError(now)) : Promise.resolve([]);
    }
    if (inflight.size >= maxPending) return propagateErrors ? Promise.reject(limited()) : Promise.resolve([]);
    const pending = (async () => {
      try {
        // Presupuesto agotado o aborto no son un vacío del proveedor; el cupo horario
        // conserva en modo tolerante su contrato de backpressure silencioso (`[]`).
        try { await acquire(signal); }
        catch (error) {
          if (propagateErrors || signal?.aborted || error?.code === 'UPSTREAM_TIMEOUT') throw error;
          return [];
        }
        signal?.throwIfAborted();
        try {
          const value = await waitForAbort(Promise.resolve().then(task), signal);
          signal?.throwIfAborted();
          const completedAt = clock();
          consecutiveFailures = 0;
          backoffUntil = 0;
          lastErrorCode = null;
          pruneAndEnsureCapacity(key, completedAt);
          const nonEmpty = Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined;
          cache.set(key, { value, expires: completedAt + (nonEmpty ? ttlMs : emptyTtlMs) });
          return value;
        } catch (error) {
          recordFailure(error, signal);
          // No cachear fallos como si fueran un vacío válido, ni siquiera en modo tolerante.
          if (propagateErrors || signal?.aborted || error?.code === 'UPSTREAM_TIMEOUT') throw error;
          return [];
        }
      } finally { inflight.delete(key); }
    })();
    inflight.set(key, pending);
    return pending;
  };

  runGate.stats = () => ({
    cached: cache.size,
    inflight: inflight.size,
    consecutiveFailures,
    lastErrorCode,
    backoffUntil: backoffUntil > clock() ? backoffUntil : 0
  });

  runGate.clear = () => {
    cache.clear();
    consecutiveFailures = 0;
    backoffUntil = 0;
    lastErrorCode = null;
    stamps = [];
    stampHead = 0;
  };

  return runGate;
}
