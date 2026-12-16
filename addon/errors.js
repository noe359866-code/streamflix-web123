import { AsyncLocalStorage } from 'node:async_hooks';

/* Public error messages never contain upstream URLs, tokens or response bodies. */
export class AddonError extends Error {
  constructor(code, message, status = 503, options = undefined) {
    super(message);
    this.name = 'AddonError';
    this.code = code;
    this.status = status;
    const retry = Number(options?.retryAfterMs);
    this.retryAfterMs = Number.isFinite(retry) && retry > 0
      ? Math.min(15 * 60_000, Math.max(1_000, Math.floor(retry)))
      : null;
  }
}

export function parseRetryAfterMs(raw, nowMs = Date.now(), { minMs = 1_000, maxMs = 15 * 60_000 } = {}) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text || text.length > 64) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(maxMs, Math.max(minMs, Math.ceil(seconds * 1000)));
  }
  const dateMs = Date.parse(text);
  if (!Number.isFinite(dateMs)) return null;
  const delta = dateMs - nowMs;
  if (delta <= 0) return null;
  return Math.min(maxMs, Math.max(minMs, Math.ceil(delta)));
}

const TIMEOUT_ERROR_CODES = new Set([
  'ABORT_ERR',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT'
]);

export function classifyError(error) {
  if (error instanceof AddonError) return error;
  const message = String(error?.message || '');
  const code = String(error?.code || '');
  const causeCode = String(error?.cause?.code || '');
  const retryOpts = Number.isFinite(error?.retryAfterMs) && error.retryAfterMs > 0
    ? { retryAfterMs: error.retryAfterMs }
    : undefined;

  if (['AbortError', 'TimeoutError'].includes(error?.name)
    || TIMEOUT_ERROR_CODES.has(code)
    || TIMEOUT_ERROR_CODES.has(causeCode)) {
    return new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  }
  if (/\bHTTP 429\b/.test(message)) return new AddonError('RATE_LIMITED', 'Una fuente alcanzó su límite temporal de consultas.', 503, retryOpts);
  if (/\bHTTP (401|403|451)\b/.test(message)) return new AddonError('SOURCE_ACCESS_DENIED', 'Una fuente rechazó el acceso. Revisa su configuración.', 503, retryOpts);
  if (/\bHTTP 404\b/.test(message)) return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503, retryOpts);
  if (/\bHTTP 504\b/.test(message)) return new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  if (/\bHTTP 5\d\d\b/.test(message)) return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503, retryOpts);
  if (error instanceof SyntaxError || error instanceof URIError || error instanceof RangeError) {
    return new AddonError('INVALID_RESPONSE', 'Una fuente devolvió una respuesta inválida.', 502);
  }
  return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503, retryOpts);
}

// El contexto llega a las consultas anidadas sin sustituir la identidad del fetcher.
// Conserva la señal y el vencimiento absoluto de la petición: las etapas encadenadas
// comparten un mismo presupuesto en vez de reiniciarlo en cada `withDeadline`.
const requestScope = new AsyncLocalStorage();
const asContext = value => {
  if (!value) return null;
  return typeof value === 'object' && 'signal' in value
    ? { signal: value.signal ?? null, deadlineAt: Number.isFinite(value.deadlineAt) ? value.deadlineAt : null }
    : { signal: value, deadlineAt: null };
};
export const getRequestContext = () => asContext(requestScope.getStore());
export const getRequestSignal = () => getRequestContext()?.signal;

export function remainingRequestMs() {
  const deadlineAt = getRequestContext()?.deadlineAt;
  return Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : Infinity;
}

export function waitForAbort(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) {
    Promise.resolve(promise).catch(() => {});
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

// Presupuesto compartido por las etapas de la petición, en milisegundos.
export function defaultRequestBudgetMs(env = process.env) {
  const raw = env.REQUEST_BUDGET_MS;
  if (raw !== undefined && String(raw).trim() !== '') {
    const value = Number(raw);
    if (Number.isFinite(value)) return Math.min(120_000, Math.max(1_000, Math.floor(value)));
  }
  return 24_000;
}

export const REQUEST_BUDGET_MS = defaultRequestBudgetMs();

/* Ningún paso interno debe esperar más que el presupuesto total restante de la petición. */
export function budgetMs(preferred, ceiling = REQUEST_BUDGET_MS) {
  const capValue = Number(ceiling);
  const cap = Number.isFinite(capValue) && capValue > 0 ? capValue : REQUEST_BUDGET_MS;
  const value = Number(preferred);
  let ms = Number.isFinite(value) && value > 0 ? Math.min(value, cap) : cap;
  const remaining = remainingRequestMs();
  if (Number.isFinite(remaining)) ms = Math.min(ms, Math.max(0, Math.ceil(remaining)));
  return ms;
}

const timeoutError = () => new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);

/* Acota la espera y cancela transporte/colas; consume también rechazos tardíos. */
export async function withDeadline(task, timeoutMs = 12_000) {
  const context = getRequestContext();
  const parent = context?.signal;
  parent?.throwIfAborted();
  const ms = budgetMs(timeoutMs);
  if (ms <= 0) throw timeoutError();
  const startedAt = Date.now();
  const parentDeadline = context?.deadlineAt;
  const deadlineAt = Number.isFinite(parentDeadline) ? Math.min(parentDeadline, startedAt + ms) : startedAt + ms;
  const controller = new AbortController();
  const cancel = () => controller.abort(parent.reason?.name === 'TimeoutError' ? timeoutError() : parent.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(timeoutError()), ms);
  try {
    return await requestScope.run({ signal: controller.signal, deadlineAt }, () => waitForAbort(Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return task(controller.signal);
    }), controller.signal));
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
    controller.abort();
  }
}

export function validStreamId(type, id) {
  if (typeof id !== 'string' || id.length > 80) return false;
  if (type === 'movie') return /^(?:tt\d+|tmdb:[1-9]\d*)$/.test(id);
  if (type !== 'series') return false;
  const match = id.match(/^(?:tt\d+|tmdb:[1-9]\d*):(\d+):(\d+)$/);
  return !!match && Number(match[1]) >= 1 && Number(match[1]) <= 999 && Number(match[2]) >= 1 && Number(match[2]) <= 999;
}

export function runWithRequestSignal(signal, fn) {
  // Una señal suelta anidada conserva el vencimiento de la petición envolvente;
  // si trae uno propio más corto, manda el más estricto de los dos.
  const parentDeadline = requestScope.getStore()?.deadlineAt;
  if (signal && typeof signal === 'object' && 'signal' in signal) {
    const ownDeadline = Number.isFinite(signal.deadlineAt) ? signal.deadlineAt : null;
    const hasParent = Number.isFinite(parentDeadline);
    const deadlineAt = ownDeadline !== null && hasParent ? Math.min(ownDeadline, parentDeadline) : (ownDeadline ?? (hasParent ? parentDeadline : null));
    return requestScope.run({ signal: signal.signal ?? null, deadlineAt }, fn);
  }
  return requestScope.run({ signal: signal || null, deadlineAt: Number.isFinite(parentDeadline) ? parentDeadline : null }, fn);
}

/** Ámbito explícito: usado por la tarea compartida para no heredar el plazo de un solo cliente. */
export function runWithRequestContext(context, fn) {
  return requestScope.run(asContext(context), fn);
}
