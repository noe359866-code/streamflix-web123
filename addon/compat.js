/*
 * Compatibilidad con los Node.js de los planes gratuitos.
 *
 * Los alojamientos gratuitos no siempre ofrecen la misma versión: unos usan
 * Node 22, otros dejan Node 20 e incluso Node 18. Este módulo se importa
 * antes que `undici` y normaliza lo que falta, sin cambiar nada cuando el
 * runtime ya trae las APIs:
 *
 * - `File`: el global llegó en Node 20; `node:buffer` expone la misma clase
 *   desde Node 18.
 * - `AbortSignal.any`: llegó en Node 20.3; en versiones anteriores se compone
 *   con un `AbortController` que sigue a todos los signals.
 *
 * Además exporta `runtimeFetch()`: el `fetch` del paquete `undici` pinneado.
 * Es el mismo motor en todas las versiones y acepta el `dispatcher` con
 * lookup/DNS validado. En Node 18 el fetch global ignora ese lookup cuando la
 * URL es un nombre de host; el de undici no.
 *
 * En Cloudflare Workers `undici` no puede funcionar (no hay sockets reales:
 * `node:net`/`node:tls` son shims que lanzan al usarse) y la plataforma ya
 * bloquea las salidas a IPs privadas/loopback, así que el transporte es el
 * `fetch` global y no se importa `undici` en absoluto. La detección usa el
 * `navigator.userAgent` que el runtime de Workers expone (`Cloudflare-Workers`).
 */
import { File as BufferFile } from 'node:buffer';

if (typeof globalThis.File === 'undefined') globalThis.File = BufferFile;

if (typeof AbortSignal.any !== 'function') {
  AbortSignal.any = function any(signals) {
    const list = (Array.isArray(signals) ? signals : []).filter(Boolean);
    const controller = new AbortController();
    const abort = signal => controller.abort(signal.reason);
    for (const signal of list) {
      if (signal.aborted) { abort(signal); break; }
    }
    if (!controller.signal.aborted) {
      const cleanup = [];
      for (const signal of list) {
        const listener = () => abort(signal);
        signal.addEventListener('abort', listener, { once: true });
        cleanup.push(() => signal.removeEventListener('abort', listener));
      }
      controller.signal.addEventListener('abort', () => {
        for (const off of cleanup) off();
      }, { once: true });
    }
    return controller.signal;
  };
}

export const IS_CLOUDFLARE_WORKERS = typeof navigator !== 'undefined'
  && /Cloudflare-Workers/i.test(String(navigator.userAgent || ''));

// El especificador va en una variable para que el bundler del Worker
// (esbuild vía wrangler) no incluya `undici` en el artefacto: en Workers la
// rama nunca se ejecuta y en Node se resuelve desde node_modules. Si la
// importación falla, el transporte es el fetch global.
const UNDICI_SPECIFIER = 'undici';
let undiciModule = null;
if (!IS_CLOUDFLARE_WORKERS) {
  try {
    undiciModule = await import(UNDICI_SPECIFIER);
  } catch {
    undiciModule = null;
  }
}

/** Módulo `undici` cuando el runtime lo soporta (Node); `null` en Workers. */
export { undiciModule };

/**
 * Fetch del transporte del servidor. Debe usarse en el servidor (addon/API)
 * para que el `dispatcher` con DNS validado se aplique en cualquier Node.
 *
 * Es un binding vivo: las pruebas pueden sustituirlo con `setRuntimeFetch`
 * y los consumidores (parámetros por defecto incluidos) ven el cambio.
 */
export let runtimeFetch = undiciModule?.fetch || globalThis.fetch;

/**
 * Sustituye el transporte. Solo para pruebas: devuelve la función que
 * restaura el valor anterior. El fetch de undici no se reasigna nunca en
 * producción, así que el `dispatcher` con DNS validado sigue en su sitio.
 */
export function setRuntimeFetch(fetcher) {
  const previous = runtimeFetch;
  runtimeFetch = typeof fetcher === 'function' ? fetcher : (undiciModule?.fetch || globalThis.fetch);
  return () => { runtimeFetch = previous; };
}

/**
 * ¿El fetcher es el transporte real del servidor? Las cachés y los gates de
 * producción solo deben activarse con él; un fetcher inyectado (pruebas,
 * integraciones, mocks de scripts) no los comparte.
 */
export function isLiveFetcher(fetcher) {
  return fetcher === runtimeFetch || fetcher === globalThis.fetch;
}

export const runtime = {
  node: typeof process !== 'undefined' && process.versions?.node ? process.versions.node : (IS_CLOUDFLARE_WORKERS ? 'cloudflare-workers' : 'unknown'),
  undici: typeof process !== 'undefined' && process.versions?.undici ? process.versions.undici : undefined,
  hasFile: typeof globalThis.File !== 'undefined',
  hasAbortSignalAny: typeof AbortSignal.any === 'function'
};
