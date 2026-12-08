export const EMBED_TIMEOUT_MS = 15000;

/**
 * Solo observa la navegación del iframe, NO el vídeo de un origen externo.
 * Un iframe bloqueado puede emitir load: nunca lo traducimos a «reproduciendo».
 * Cambiar de servidor reemplaza el frame y retira listeners y temporizadores.
 */
export function createEmbedController({ host, onState, timeoutMs = EMBED_TIMEOUT_MS, timers = globalThis }) {
  let disposeFrame = () => {};
  let disposed = false;

  function load(url, title = 'Reproductor externo', { compatibility = false } = {}) {
    if (disposed) return;
    disposeFrame();
    const frame = host.ownerDocument.createElement('iframe');
    frame.id = 'player-iframe';
    frame.title = title;
    frame.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture; encrypted-media');
    frame.setAttribute('allowfullscreen', '');
    // El modo compatible es optativo y solo acepta una URL HTTPS de otro origen.
    let compatible = false;
    if (compatibility) {
      try {
        const target = new URL(url);
        compatible = target.protocol === 'https:' && target.origin !== host.ownerDocument.location.origin;
      } catch { /* Conserva el modo aislado. */ }
    }
    frame.setAttribute('referrerpolicy', compatible ? 'strict-origin' : 'no-referrer');
    // Nunca se permiten ventanas ni navegación de la página principal.
    frame.setAttribute('sandbox', `allow-scripts allow-forms allow-presentation${compatible ? ' allow-same-origin' : ''}`);
    let active = true;
    let timer;
    const update = state => { if (active && !disposed) onState(state); };
    const loaded = () => { timers.clearTimeout(timer); update('loaded-unverified'); };
    const failed = () => { timers.clearTimeout(timer); update('error'); };
    frame.addEventListener('load', loaded);
    frame.addEventListener('error', failed);
    disposeFrame = () => {
      active = false;
      timers.clearTimeout(timer);
      frame.removeEventListener('load', loaded);
      frame.removeEventListener('error', failed);
      frame.remove();
    };
    update('loading');
    timer = timers.setTimeout(() => update('timeout'), timeoutMs);
    // Registrar listeners antes de navegar, incluso cuando la respuesta está cacheada.
    frame.src = url;
    host.replaceChildren(frame);
  }

  return {
    load,
    clear() { disposeFrame(); disposeFrame = () => {}; },
    dispose() {
      disposed = true;
      disposeFrame();
    }
  };
}
