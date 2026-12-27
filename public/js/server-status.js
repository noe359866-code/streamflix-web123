/**
 * Muestra el tiempo en línea del proceso de Torrent Pro.
 *
 * Toma la hora de arranque desde /api/status y actualiza el contador cada
 * segundo en el cliente, sin volver a consultar al servidor.
 */
(() => {
  const root = document.getElementById('server-uptime');
  const labelEl = document.getElementById('server-uptime-label');
  const valueEl = document.getElementById('server-uptime-value');
  const eyebrowEl = document.getElementById('server-uptime-eyebrow');
  const noteEl = document.getElementById('server-uptime-note');
  if (!root || !labelEl || !valueEl) return;

  const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

  const formatUptime = (totalSeconds) => {
    const total = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return `${hours} h ${pad2(minutes)} min ${pad2(seconds)} s`;
  };

  const setState = (state, text, label, note, eyebrow) => {
    root.dataset.state = state;
    if (typeof label === 'string') labelEl.textContent = label;
    if (typeof text === 'string') valueEl.textContent = text;
    if (noteEl && typeof note === 'string') noteEl.textContent = note;
    if (eyebrowEl && typeof eyebrow === 'string') eyebrowEl.textContent = eyebrow;
  };

  const startCounter = (startedAtMs, serverNowMs, version) => {
    // Compensa el desfase entre el reloj del cliente y el del servidor.
    const offsetMs = serverNowMs - Date.now();
    const startedAt = Number(startedAtMs);
    if (!Number.isFinite(startedAt)) {
      setState(
        'offline',
        'no disponible',
        'Tiempo en línea del servidor',
        'No se pudo leer la hora de arranque.',
        'Sin conexión'
      );
      return;
    }

    const label = 'Tiempo en línea del servidor';
    const cleanVersion = typeof version === 'string' && /^[0-9A-Za-z._-]{1,24}$/.test(version) ? version : '';
    const activeNote = cleanVersion ? `Servidor activo · v${cleanVersion}` : 'Servidor activo';
    root.title = 'Tiempo en línea de esta instancia de Torrent Pro';

    const tick = () => {
      const nowMs = Date.now() + offsetMs;
      const elapsedSeconds = Math.floor((nowMs - startedAt) / 1000);
      setState('live', formatUptime(elapsedSeconds), label, activeNote, 'En vivo');
    };

    let timer = null;
    const startInterval = () => {
      if (timer !== null) return;
      timer = window.setInterval(tick, 1000);
    };
    const stopInterval = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };

    tick();
    if (!document.hidden) startInterval();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopInterval();
      } else {
        tick();
        startInterval();
      }
    });

    // Limpieza defensiva si el documento se descarga.
    window.addEventListener('pagehide', stopInterval, { once: true });
  };

  const load = async () => {
    try {
      const response = await fetch(`/api/status?t=${Date.now()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data || data.ok !== true) throw new Error('Respuesta inválida');

      const startedAtMs = Number(data.startedAtMs);
      const serverNowMs = Number(data.nowMs);

      if (!Number.isFinite(startedAtMs) || !Number.isFinite(serverNowMs)) {
        throw new Error('Marca de tiempo inválida');
      }
      startCounter(startedAtMs, serverNowMs, data.version);
    } catch {
      // Si la API no está disponible (p. ej. apertura directa del HTML sin servidor),
      // mostramos un estado discreto sin romper la página.
      setState(
        'offline',
        'sin conexión',
        'Tiempo en línea del servidor',
        'No se pudo consultar el estado del servidor.',
        'Sin conexión'
      );
      root.title = 'No se pudo consultar el estado del servidor';
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load, { once: true });
  } else {
    load();
  }
})();
