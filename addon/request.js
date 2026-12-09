import { runtimeFetch } from './compat.js';
import { AddonError, getRequestSignal, waitForAbort } from './errors.js';
import { assertPublicDestination, publicDispatcher } from './destinations.js';

export const MAX_UPSTREAM_BYTES = 4 * 1024 * 1024;

/** Límite compartido por proceso, no por usuario ni distribuido entre instancias. */
export function createRequestScheduler({ maxConcurrent = 24, perOrigin = 4, maxQueued = 256 } = {}) {
  const queue = [];
  const origins = new Map();
  let active = 0;

  function drain() {
    for (let i = 0; i < queue.length && active < maxConcurrent;) {
      const entry = queue[i];
      if ((origins.get(entry.origin) || 0) >= perOrigin) { i++; continue; }
      queue.splice(i, 1);
      entry.signal?.removeEventListener('abort', entry.cancel);
      if (entry.signal?.aborted) { entry.reject(entry.signal.reason); continue; }
      active++;
      origins.set(entry.origin, (origins.get(entry.origin) || 0) + 1);
      Promise.resolve().then(() => {
        entry.signal?.throwIfAborted();
        return entry.task();
      }).then(entry.resolve, entry.reject).finally(() => {
        active--;
        const remaining = origins.get(entry.origin) - 1;
        if (remaining) origins.set(entry.origin, remaining); else origins.delete(entry.origin);
        drain();
      });
    }
  }

  return {
    run(origin, task, signal) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (queue.length >= maxQueued) return Promise.reject(new AddonError('RATE_LIMITED', 'Demasiadas consultas pendientes.', 503));
      return new Promise((resolve, reject) => {
        const entry = { origin, task, signal, resolve, reject, cancel() {
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          reject(signal.reason);
        } };
        signal?.addEventListener('abort', entry.cancel, { once: true });
        queue.push(entry);
        drain();
      });
    },
    get active() { return active; },
    get queued() { return queue.length; }
  };
}

/** Se aplica mientras se lee, incluso sin Content-Length o con cuerpo comprimido. */
export async function boundResponse(response, signal, maxBytes = MAX_UPSTREAM_BYTES) {
  const tooLarge = () => new AddonError('INVALID_RESPONSE', 'La fuente devolvió una respuesta demasiado grande.', 502);
  if (Number(response.headers?.get?.('content-length')) > maxBytes) {
    Promise.resolve(response.body?.cancel?.()).catch(() => {});
    throw tooLarge();
  }
  // Los transportes de pruebas pueden devolver objetos sin un ReadableStream.
  if (!response.body?.getReader) return response;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await waitForAbort(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw tooLarge();
      chunks.push(Buffer.from(value));
    }
    const body = [204, 205, 304].includes(response.status) ? null : Buffer.concat(chunks, size);
    const buffered = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    Object.defineProperty(buffered, 'url', { value: response.url });
    Object.defineProperty(buffered, 'redirected', { value: response.redirected });
    return buffered;
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

const scheduler = createRequestScheduler();

/**
 * Mantiene la identidad de fetcher: no desactiva los gates de producción.
 * Cada salto se valida y pasa por la cola de su origen; el plazo incluye el cuerpo.
 * Solo Torznab, configurado por el administrador, puede permitir una red privada.
 */
export async function fetchUpstream(fetcher = runtimeFetch, url, options = {}) {
  const { allowPrivate = false, maxBytes = MAX_UPSTREAM_BYTES, ...init } = options;
  const signal = AbortSignal.any([getRequestSignal(), init.signal, AbortSignal.timeout(8000)].filter(Boolean));
  let destination = new URL(String(url));
  let method = String(init.method || 'GET').toUpperCase();
  let body = init.body;
  const headers = new Headers(init.headers);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    if (!['http:', 'https:'].includes(destination.protocol) || destination.username || destination.password) {
      throw new AddonError('INVALID_RESPONSE', 'URL de fuente inválida.', 502);
    }
    if (!allowPrivate) assertPublicDestination(destination);
    const response = await scheduler.run(destination.origin, async () => {
      const result = await waitForAbort(Promise.resolve().then(() => {
        signal.throwIfAborted();
        return fetcher(redirects === 0 && url instanceof URL ? new URL(destination) : destination.href, {
          ...init, method, body, headers: Object.fromEntries(headers), signal,
          redirect: init.redirect === 'error' ? 'error' : 'manual', ...(!allowPrivate ? { dispatcher: publicDispatcher } : {})
        });
      }), signal);
      if ([301, 302, 303, 307, 308].includes(result.status)) {
        Promise.resolve(result.body?.cancel?.()).catch(() => {});
        return result;
      }
      return boundResponse(result, signal, maxBytes);
    }, signal);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers?.get?.('location');
    if (init.redirect === 'error' || redirects >= 4 || !location) {
      throw new AddonError('INVALID_RESPONSE', 'Redirección de fuente no permitida.', 502);
    }
    if (init.redirect === 'manual') return response;
    const next = new URL(location, destination);
    if (next.origin !== destination.origin) {
      const hasCredentials = ['authorization', 'cookie', 'x-api-key'].some(header => headers.has(header))
        || [...destination.searchParams.keys()].some(key => /^(?:api_?key|wskey|access_token|token)$/i.test(key));
      if (hasCredentials || !['GET', 'HEAD'].includes(method)) throw new AddonError('INVALID_RESPONSE', 'Redirección de envío no permitida.', 502);
      for (const header of ['authorization', 'cookie', 'proxy-authorization', 'referer', 'origin']) headers.delete(header);
    }
    if (([301, 302].includes(response.status) && method === 'POST') || (response.status === 303 && method !== 'HEAD')) {
      method = 'GET'; body = undefined;
      for (const header of ['content-type', 'content-length', 'transfer-encoding']) headers.delete(header);
    }
    destination = next;
  }
}
