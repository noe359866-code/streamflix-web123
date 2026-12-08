import { emptyHTML } from './ui.js';
import { catalogErrorCopy, isAbortError } from './errors.js';

export function parseHash(hash = '') {
  const raw = hash.replace(/^#/, '') || '/';
  const separator = raw.indexOf('?');
  const path = separator < 0 ? raw : raw.slice(0, separator);
  const query = separator < 0 ? '' : raw.slice(separator + 1);
  const parts = path.split('/').filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  return { parts, params: new URLSearchParams(query) };
}

/**
 * Cada navegación posee su señal y sus recursos. Las vistas comprueban
 * isCurrent() después de esperar: una respuesta antigua nunca pinta la nueva ruta.
 * Se espera al renderer dentro del try para capturar también errores asíncronos.
 */
export function createRouter({ view, resolve, onNavigate = () => {}, browser = window }) {
  let current = null;

  function disposeCurrent() {
    if (!current) return;
    current.controller.abort();
    for (const cleanup of current.cleanups) cleanup();
    current = null;
  }

  async function navigate() {
    disposeCurrent();
    const entry = { controller: new AbortController(), cleanups: [] };
    current = entry;
    const context = {
      view,
      signal: entry.controller.signal,
      isCurrent: () => current === entry && !entry.controller.signal.aborted,
      reload: navigate,
      onCleanup(cleanup) {
        if (context.isCurrent()) entry.cleanups.push(cleanup);
        else cleanup();
      }
    };
    view.setAttribute('aria-busy', 'true');
    try {
      const route = parseHash(browser.location.hash);
      onNavigate(route);
      await resolve(route)(context);
    } catch (error) {
      if (!context.isCurrent() || isAbortError(error)) return;
      const copy = catalogErrorCopy(error);
      view.ownerDocument.title = 'No se pudo cargar — StreamFlix';
      view.innerHTML = emptyHTML(
        copy.title,
        copy.message,
        '<button class="btn btn-primary" type="button" data-route-retry>Reintentar</button> <a class="btn btn-ghost" href="#/">Volver al inicio</a>'
      );
      view.querySelector('[data-route-retry]').addEventListener('click', navigate);
      console.error('Error al cargar la ruta:', error?.name || 'Error');
    } finally {
      if (context.isCurrent()) view.setAttribute('aria-busy', 'false');
    }
  }

  return { navigate, dispose: disposeCurrent };
}
