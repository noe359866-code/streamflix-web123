import { AddonError, getRequestSignal, waitForAbort } from './errors.js';

/** Caché/coalescing y cola acotada. Nunca arranca una consulta cuyo plazo ya venció. */
export function createRequestGate({ ttlMs, emptyTtlMs = ttlMs, maxEntries = 200, minIntervalMs = 0, hourlyCap = Infinity, windowMs = 3_600_000, propagateErrors = false, maxPending = 64 }) {
  const cache = new Map();
  const inflight = new Map();
  const stamps = [];
  let queue = Promise.resolve();
  let lastStart = -Infinity;

  const limited = () => new AddonError('RATE_LIMITED', 'Límite temporal de consultas alcanzado.', 503);
  const acquire = signal => {
    const turn = queue.then(async () => {
      signal?.throwIfAborted();
      const wait = Math.max(0, lastStart + minIntervalMs - Date.now());
      if (wait > 0) {
        let timer;
        try { await waitForAbort(new Promise(resolve => { timer = setTimeout(resolve, wait); }), signal); }
        finally { clearTimeout(timer); }
      }
      signal?.throwIfAborted();
      const now = Date.now();
      while (stamps.length && now - stamps[0] >= windowMs) stamps.shift();
      if (stamps.length >= hourlyCap) throw limited();
      lastStart = now;
      // Sin cupo no se necesita retener una marca por cada consulta.
      if (Number.isFinite(hourlyCap)) stamps.push(now);
    });
    queue = turn.catch(() => {});
    return waitForAbort(turn, signal);
  };

  return (key, task) => {
    const signal = getRequestSignal();
    if (signal?.aborted) return Promise.reject(signal.reason);
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value);
    if (hit) cache.delete(key);
    if (inflight.has(key)) return waitForAbort(inflight.get(key), signal);
    if (inflight.size >= maxPending) return propagateErrors ? Promise.reject(limited()) : Promise.resolve([]);
    const pending = (async () => {
      try {
        await acquire(signal);
        signal?.throwIfAborted();
        const value = await waitForAbort(Promise.resolve().then(task), signal);
        signal?.throwIfAborted();
        if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
        cache.set(key, { value, expires: Date.now() + (value.length ? ttlMs : emptyTtlMs) });
        return value;
      } catch (error) {
        // No cachear fallos como si fueran un vacío válido, ni siquiera en modo tolerante.
        if (propagateErrors || signal?.aborted) throw error;
        return [];
      } finally { inflight.delete(key); }
    })();
    inflight.set(key, pending);
    return pending;
  };
}
