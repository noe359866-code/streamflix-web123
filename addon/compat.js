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
 */
import { File as BufferFile } from 'node:buffer';
import { fetch as undiciFetch } from 'undici';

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

/**
 * Fetch del transporte del servidor. Debe usarse en el servidor (addon/API)
 * para que el `dispatcher` con DNS validado se aplique en cualquier Node.
 *
 * Es un binding vivo: las pruebas pueden sustituirlo con `setRuntimeFetch`
 * y los consumidores (parámetros por defecto incluidos) ven el cambio.
 */
export let runtimeFetch = undiciFetch;

/**
 * Sustituye el transporte. Solo para pruebas: devuelve la función que
 * restaura el valor anterior. El fetch de undici no se reasigna nunca en
 * producción, así que el `dispatcher` con DNS validado sigue en su sitio.
 */
export function setRuntimeFetch(fetcher) {
  const previous = runtimeFetch;
  runtimeFetch = typeof fetcher === 'function' ? fetcher : undiciFetch;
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
  node: process.versions.node,
  undici: process.versions.undici,
  hasFile: typeof globalThis.File !== 'undefined',
  hasAbortSignalAny: typeof AbortSignal.any === 'function'
};
