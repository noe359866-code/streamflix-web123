import {
  AddonError,
  classifyError,
  getRequestContext,
  getRequestSignal,
  remainingRequestMs,
  runWithRequestContext,
  waitForAbort
} from './errors.js';

const gateTimeout = () => new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);

/**
 * Caché/coalescing LRU, cola de ritmo acotada y cortacircuitos exponencial opcional.
 * Nunca cachea errores ni arranca una consulta cuyo presupuesto ya venció.
 *
 * La tarea coalescida tiene su propia señal. Cada suscriptor conserva su plazo y,
 * si el primero se desconecta, los demás pueden seguir usando el mismo resultado.
 * Cuando el último suscriptor se va, la tarea compartida se cancela.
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

  // `remainingMs` puede venir del conjunto de suscriptores de una tarea compartida.
  // Así se conserva el fallo rápido ante un plazo corto sin convertir la señal del
  // primer cliente en dueña del transporte.
  const acquire = (signal, remainingMs = remainingRequestMs) => {
    const turn = queue.then(async () => {
      signal?.throwIfAborted();
      const nowBeforeWait = clock();
      if (backoffUntil > nowBeforeWait) throw circuitError(nowBeforeWait);
      const wait = Math.max(0, lastStart + minIntervalMs - nowBeforeWait);
      if (wait > 0) {
        // Si ni siquiera cabe la espera del ritmo del proveedor en lo que queda de
        // petición, fallar ya libera `inflight` y no bloquea la cola hasta el corte.
        if (wait >= remainingMs()) throw gateTimeout();
        let timer;
        try { await waitForAbort(new Promise(resolve => { timer = setTimeout(resolve, wait); }), signal); }
        finally { clearTimeout(timer); }
      }
      signal?.throwIfAborted();
      if (remainingMs() <= 0) throw gateTimeout();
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

  // El plazo más largo entre los suscriptores determina si todavía merece la pena
  // esperar el ritmo del proveedor. Un suscriptor sin deadline no lo acorta.
  const remainingWaitersMs = entry => {
    if (!entry.waiters.size) return 0;
    let longest = -Infinity;
    for (const waiter of entry.waiters.values()) {
      const remaining = Number.isFinite(waiter.deadlineAt) ? waiter.deadlineAt - Date.now() : Infinity;
      if (remaining === Infinity) return Infinity;
      longest = Math.max(longest, remaining);
    }
    return longest;
  };

  const waitForEntry = (entry, signal, deadlineAt) => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (Number.isFinite(deadlineAt) && deadlineAt <= Date.now()) return Promise.reject(gateTimeout());
    if (entry.settled) return waitForAbort(entry.promise, signal);

    const token = {};
    entry.waiters.set(token, { deadlineAt });
    // withDeadline ya tiene un temporizador y una señal. Si el contexto sólo trae
    // deadlineAt, o la señal no lo hace cumplir, creamos una señal de suscriptor que
    // combina ambos sin hacer que el primer cliente sea dueño del transporte.
    let waitSignal = signal;
    let subscriberController = null;
    let parentAbort = null;
    let deadlineTimer = null;
    if (Number.isFinite(deadlineAt)) {
      subscriberController = new AbortController();
      waitSignal = subscriberController.signal;
      if (signal) {
        parentAbort = () => subscriberController.abort(signal.reason);
        if (signal.aborted) parentAbort();
        else signal.addEventListener('abort', parentAbort, { once: true });
      }
      deadlineTimer = setTimeout(
        () => subscriberController.abort(gateTimeout()),
        Math.max(0, deadlineAt - Date.now())
      );
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (parentAbort) signal?.removeEventListener('abort', parentAbort);
      entry.waiters.delete(token);
      waitSignal?.removeEventListener('abort', release);
      if (!entry.settled && entry.waiters.size === 0) {
        const reason = waitSignal?.reason || Object.assign(new Error('La petición se canceló'), { name: 'AbortError' });
        entry.controller.abort(reason);
      }
    };
    waitSignal?.addEventListener('abort', release, { once: true });
    return waitForAbort(entry.promise, waitSignal).finally(release);
  };

  const runGate = (key, task) => {
    const signal = getRequestSignal();
    const context = getRequestContext();
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (Number.isFinite(context?.deadlineAt) && context.deadlineAt <= Date.now()) {
      return Promise.reject(gateTimeout());
    }
    const now = clock();
    const hit = cache.get(key);
    if (hit && hit.expires > now) {
      cache.delete(key);
      cache.set(key, hit);
      return Promise.resolve(hit.value);
    }
    if (hit) cache.delete(key);

    const existing = inflight.get(key);
    if (existing && !existing.settled && !existing.controller.signal.aborted) {
      return waitForEntry(existing, signal, context?.deadlineAt);
    }
    // Una entrada cancelada por sus últimos suscriptores no debe contaminar una
    // nueva consulta con la misma clave. Su finally comprueba la identidad.
    if (existing) inflight.delete(key);
    if (backoffUntil > now) {
      return propagateErrors ? Promise.reject(circuitError(now)) : Promise.resolve([]);
    }
    if (inflight.size >= maxPending) return propagateErrors ? Promise.reject(limited()) : Promise.resolve([]);

    const entry = {
      controller: new AbortController(),
      waiters: new Map(),
      settled: false,
      promise: null
    };
    // Un microtask permite registrar el primer suscriptor antes de ejecutar la tarea.
    entry.promise = (async () => {
      try {
        await Promise.resolve();
        return await runWithRequestContext({ signal: entry.controller.signal }, async () => {
          try {
            await acquire(entry.controller.signal, () => remainingWaitersMs(entry));
          } catch (error) {
            if (propagateErrors || entry.controller.signal.aborted || error?.code === 'UPSTREAM_TIMEOUT') throw error;
            return [];
          }
          entry.controller.signal.throwIfAborted();
          try {
            const value = await waitForAbort(Promise.resolve().then(task), entry.controller.signal);
            entry.controller.signal.throwIfAborted();
            const completedAt = clock();
            consecutiveFailures = 0;
            backoffUntil = 0;
            lastErrorCode = null;
            pruneAndEnsureCapacity(key, completedAt);
            const nonEmpty = Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined;
            cache.set(key, { value, expires: completedAt + (nonEmpty ? ttlMs : emptyTtlMs) });
            return value;
          } catch (error) {
            recordFailure(error, entry.controller.signal);
            // No cachear fallos como si fueran un vacío válido, ni siquiera en modo tolerante.
            if (propagateErrors || entry.controller.signal.aborted || error?.code === 'UPSTREAM_TIMEOUT') throw error;
            return [];
          }
        });
      } finally {
        entry.settled = true;
        if (inflight.get(key) === entry) inflight.delete(key);
      }
    })();
    inflight.set(key, entry);
    // Si todos los suscriptores se van antes de que la tarea termine, su rechazo
    // todavía debe consumirse aunque nadie esté esperando el promise interno.
    entry.promise.catch(() => {});
    return waitForEntry(entry, signal, context?.deadlineAt);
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
