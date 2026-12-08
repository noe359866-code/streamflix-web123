import { AsyncLocalStorage } from 'node:async_hooks';

/* Public error messages never contain upstream URLs, tokens or response bodies. */
export class AddonError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.name = 'AddonError';
    this.code = code;
    this.status = status;
  }
}

export function classifyError(error) {
  if (error instanceof AddonError) return error;
  const message = String(error?.message || '');
  if (['AbortError', 'TimeoutError'].includes(error?.name) || error?.code === 'ABORT_ERR') {
    return new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  }
  if (/\bHTTP 429\b/.test(message)) return new AddonError('RATE_LIMITED', 'Una fuente alcanzó su límite temporal de consultas.', 503);
  if (/\bHTTP (401|403)\b/.test(message)) return new AddonError('SOURCE_ACCESS_DENIED', 'Una fuente rechazó el acceso. Revisa su configuración.', 503);
  if (/\bHTTP 404\b/.test(message)) return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503);
  if (/\bHTTP 504\b/.test(message)) return new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  if (/\bHTTP 5\d\d\b/.test(message)) return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503);
  if (error instanceof SyntaxError) return new AddonError('INVALID_RESPONSE', 'Una fuente devolvió una respuesta inválida.', 502);
  if (error instanceof TypeError) return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503);
  return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503);
}

// El contexto llega a las consultas anidadas sin sustituir la identidad del fetcher.
const requestScope = new AsyncLocalStorage();
export const getRequestSignal = () => requestScope.getStore();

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

/* Acota la espera y cancela transporte/colas; consume también rechazos tardíos. */
export async function withDeadline(task, timeoutMs = 12_000) {
  const parent = getRequestSignal();
  parent?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(parent.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504)), timeoutMs);
  try {
    return await requestScope.run(controller.signal, () => waitForAbort(Promise.resolve().then(() => {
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
  if (type === 'movie') return /^tt\d+$/.test(id);
  if (type !== 'series') return false;
  const match = id.match(/^tt\d+:(\d+):(\d+)$/);
  return !!match && Number(match[1]) >= 1 && Number(match[1]) <= 999 && Number(match[2]) >= 1 && Number(match[2]) <= 999;
}

export function runWithRequestSignal(signal, fn) {
  return requestScope.run(signal, fn);
}
