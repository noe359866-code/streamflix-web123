import { runtimeFetch } from './compat.js';
import { AddonError, budgetMs, getRequestSignal, parseRetryAfterMs, remainingRequestMs, waitForAbort } from './errors.js';
import { assertPublicDestination, publicDispatcher } from './destinations.js';

export const MAX_UPSTREAM_BYTES = 4 * 1024 * 1024;

/**
 * Búsquedas, feeds, fichas y APIs de consulta deben entregar contenido ya.
 * Un 202 Accepted suele ser un intersticial anti-bot o una cola del origen:
 * tratarlo como `response.ok` lo convertía en un vacío cacheable y frenaba
 * la rotación de mirrors. No se usa en las altas debrid, cuyo contrato difiere.
 */
export function assertCompleteResponse(response, label = '') {
  const retryAfterMs = parseRetryAfterMs(response?.headers?.get?.('retry-after'));
  if (response.status === 202) {
    throw new AddonError(
      'UPSTREAM_UNAVAILABLE',
      'Una fuente devolvió una respuesta provisional.',
      503,
      retryAfterMs ? { retryAfterMs } : undefined
    );
  }
  if (!response.ok) {
    const error = new Error(`${label ? `${label} ` : ''}HTTP ${response.status}`);
    error.status = response.status;
    if (retryAfterMs && [429, 503].includes(response.status)) error.retryAfterMs = retryAfterMs;
    throw error;
  }
  return response;
}

/**
 * Límite compartido por proceso, con dos carriles de prioridad (`high` para búsquedas
 * y metadatos primarios; `low` para fichas secundarias y descargas `.torrent`) y
 * cancelación O(1) sin barridos lineales al abortar ráfagas.
 */
export function createRequestScheduler({ maxConcurrent = 24, perOrigin = 4, maxQueued = 256 } = {}) {
  const highQueue = [];
  const lowQueue = [];
  const origins = new Map();
  let active = 0;
  let queuedCount = 0;
  let fairLowTurn = false;

  function drainLane(lane, limit = maxConcurrent, maxStarts = Infinity) {
    let started = 0;
    for (let i = 0; i < lane.length && active < limit && started < maxStarts;) {
      const entry = lane[i];
      if (entry.cancelled) {
        lane.splice(i, 1);
        continue;
      }
      if (entry.signal?.aborted) {
        lane.splice(i, 1);
        queuedCount = Math.max(0, queuedCount - 1);
        entry.signal.removeEventListener('abort', entry.cancel);
        entry.reject(entry.signal.reason);
        continue;
      }
      if ((origins.get(entry.origin) || 0) >= perOrigin) {
        i++;
        continue;
      }
      lane.splice(i, 1);
      queuedCount = Math.max(0, queuedCount - 1);
      entry.started = true;
      entry.signal?.removeEventListener('abort', entry.cancel);
      active++;
      started++;
      origins.set(entry.origin, (origins.get(entry.origin) || 0) + 1);
      Promise.resolve().then(() => {
        entry.signal?.throwIfAborted();
        return entry.task();
      }).then(entry.resolve, entry.reject).finally(() => {
        active--;
        const remaining = origins.get(entry.origin) - 1;
        if (remaining > 0) origins.set(entry.origin, remaining);
        else origins.delete(entry.origin);
        drain();
      });
    }
    return started;
  }

  function drain() {
    // Con carga normal se conserva la prioridad estricta de las búsquedas. Cuando
    // la cola high está saturada, se alterna una ranura con las descargas low:
    // las fichas y .torrent no pueden quedar atrás indefinidamente detrás de una
    // ráfaga de proveedores. Si un carril está bloqueado por su origen, se usa el
    // otro sin dejar la ranura inactiva.
    if (highQueue.length + lowQueue.length <= maxConcurrent) {
      fairLowTurn = false;
      drainLane(highQueue);
      if (active < maxConcurrent) drainLane(lowQueue);
    } else {
      while (active < maxConcurrent && (highQueue.length > 0 || lowQueue.length > 0)) {
        const preferLow = fairLowTurn && lowQueue.length > 0;
        const first = preferLow ? lowQueue : (highQueue.length > 0 ? highQueue : lowQueue);
        const second = first === highQueue ? lowQueue : highQueue;
        let lane = first;
        if (!drainLane(lane, maxConcurrent, 1)) {
          lane = second;
          if (!drainLane(lane, maxConcurrent, 1)) break;
        }
        fairLowTurn = lane === highQueue;
      }
    }
    if (queuedCount === 0 && (highQueue.length > 0 || lowQueue.length > 0)) {
      highQueue.length = 0;
      lowQueue.length = 0;
    }
  }

  return {
    run(origin, task, signal, priority = 'high') {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (queuedCount >= maxQueued) {
        return Promise.reject(new AddonError('RATE_LIMITED', 'Demasiadas consultas pendientes.', 503));
      }
      const lane = priority === 'low' ? lowQueue : highQueue;
      return new Promise((resolve, reject) => {
        const entry = {
          origin,
          task,
          signal,
          resolve,
          reject,
          cancelled: false,
          started: false,
          cancel() {
            if (entry.cancelled || entry.started) return;
            entry.cancelled = true;
            queuedCount = Math.max(0, queuedCount - 1);
            reject(signal.reason);
          }
        };
        signal?.addEventListener('abort', entry.cancel, { once: true });
        queuedCount++;
        lane.push(entry);
        drain();
      });
    },
    get active() { return active; },
    get queued() { return queuedCount; }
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
const TLS_CERT_CODE = /^(?:UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|CERT_|ERR_TLS|SSL routines|Hostname\/IP)/i;
const NO_TLS_CODE = /^(?:ECONNREFUSED|ECONNRESET|EPROTO|ENETUNREACH|EHOSTUNREACH|ERR_SSL_WRONG_VERSION_NUMBER|ERR_SSL_PACKET_LENGTH_TOO_LONG|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/i;

/**
 * ¿El origen no ha llegado a negociar TLS/HTTP (puerto cerrado o socket cortado)?
 * Un certificado inválido, una respuesta HTTP, un anti-bot o un timeout de
 * petición devuelven `false`: nunca justifican bajar de HTTPS a HTTP en claro.
 */
export function isMissingTlsTransportError(error) {
  if (!error || error instanceof AddonError || error instanceof SyntaxError) return false;
  if (['AbortError', 'TimeoutError'].includes(error.name) || error.code === 'ABORT_ERR') return false;
  if (/\bHTTP \d{3}\b/i.test(String(error.message || ''))) return false;
  const codes = [error.code, error.cause?.code, ...((Array.isArray(error.cause?.errors) ? error.cause.errors : []).map(e => e?.code))].filter(Boolean);
  if (codes.some(code => TLS_CERT_CODE.test(String(code))) || /certificate|certificado/i.test(String(error.cause?.message || error.message || ''))) return false;
  if (codes.some(code => NO_TLS_CODE.test(String(code)))) return true;
  return error instanceof TypeError && !error.cause?.code;
}

/**
 * Mantiene la identidad de fetcher: no desactiva los gates de producción.
 * Cada salto se valida y pasa por la cola de su origen; el plazo incluye el cuerpo.
 * Solo Torznab, configurado por el administrador, puede permitir una red privada.
 */
export async function fetchUpstream(fetcher = runtimeFetch, url, options = {}) {
  const { allowPrivate = false, maxBytes = MAX_UPSTREAM_BYTES, priority = 'high', hopMs = 8000, ...init } = options;
  const remaining = remainingRequestMs();
  if (remaining <= 0) {
    getRequestSignal()?.throwIfAborted();
    throw new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  }
  const hopTimeout = Number.isFinite(remaining)
    ? Math.max(1, Math.min(budgetMs(hopMs), Math.floor(remaining)))
    : budgetMs(hopMs);
  const signal = AbortSignal.any([getRequestSignal(), init.signal, AbortSignal.timeout(hopTimeout)].filter(Boolean));
  let destination = new URL(String(url));
  let method = String(init.method || 'GET').toUpperCase();
  let body = init.body;
  const headers = new Headers(init.headers);
  for (let redirects = 0; ; redirects++) {
    try {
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
      }, signal, priority);
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      const location = response.headers?.get?.('location');
      if (init.redirect === 'error' || redirects >= 4 || !location) {
        throw new AddonError('INVALID_RESPONSE', 'Redirección de fuente no permitida.', 502);
      }
      if (init.redirect === 'manual') return response;
      const next = new URL(location, destination);
      if (next.origin !== destination.origin) {
        const hasCredentials = [...headers.keys()].some(header => /^(?:authorization|proxy-authorization|cookie|x-api-key|x-auth-token|x-access-token|private-token)$/i.test(header))
          || [...destination.searchParams.keys()].some(key => /^(?:api_?key|apikey|wskey|key|access_?token|auth_?token|refresh_?token|token|secret|passkey|password|signature|sig)$/i.test(key));
        if (hasCredentials || !['GET', 'HEAD'].includes(method)) throw new AddonError('INVALID_RESPONSE', 'Redirección de envío no permitida.', 502);
        for (const header of ['authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'x-auth-token', 'x-access-token', 'private-token', 'referer', 'origin']) headers.delete(header);
      }
      if (([301, 302].includes(response.status) && method === 'POST') || (response.status === 303 && method !== 'HEAD')) {
        method = 'GET'; body = undefined;
        for (const header of ['content-type', 'content-length', 'transfer-encoding']) headers.delete(header);
      }
      destination = next;
    } catch (error) {
      // `Math.floor(remaining)` puede hacer saltar el plazo del salto un milisegundo antes
      // que `withDeadline`: el contrato de transporte sigue siendo `UPSTREAM_TIMEOUT` (504),
      // nunca un DOMException `TimeoutError` crudo. `AbortError` del cliente se conserva.
      if (!(error instanceof AddonError)
        && (error?.name === 'TimeoutError' || (signal.aborted && signal.reason?.name === 'TimeoutError'))) {
        throw new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
      }
      throw error;
    }
  }
}
