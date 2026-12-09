/**
 * Muestra un contador en vivo de las horas de vida del servicio en Vercel
 * (o del servidor local en desarrollo).
 *
 * Toma la hora de arranque desde /api/status y actualiza el contador cada
 * segundo en el cliente, sin volver a consultar al servidor.
 */
(() => {
  const root = document.getElementById('vercel-uptime');
  const labelEl = document.getElementById('vercel-uptime-label');
  const valueEl = document.getElementById('vercel-uptime-value');
  const eyebrowEl = document.getElementById('vercel-uptime-eyebrow');
  const noteEl = document.getElementById('vercel-uptime-note');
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

  const startCounter = (startedAtMs, serverNowMs, vercel, vercelRegion) => {
    // Compensa el desfase entre el reloj del cliente y el del servidor.
    const offsetMs = serverNowMs - Date.now();
    const startedAt = Number(startedAtMs);
    if (!Number.isFinite(startedAt)) {
      setState(
        'offline',
        'no disponible',
        vercel ? 'Horas de vida en Vercel' : 'Horas de vida del servidor',
        'No se pudo leer la hora de arranque.',
        'Sin conexión'
      );
      return;
    }

    const label = vercel ? 'Horas de vida en Vercel' : 'Horas de vida del servidor';
    const eyebrow = vercel ? 'En vivo en Vercel' : 'En vivo';
    const regionNote = vercel && vercelRegion ? ` · región ${vercelRegion}` : '';
    const note = vercel
      ? `Instancia activa en Vercel${regionNote}`
      : 'Servidor local activo';

    root.title = vercel
      ? 'Tiempo en línea de esta instancia en Vercel (en vivo)'
      : 'Tiempo en línea del servidor local (en vivo)';

    const tick = () => {
      const nowMs = Date.now() + offsetMs;
      const elapsedSeconds = Math.floor((nowMs - startedAt) / 1000);
      setState('live', formatUptime(elapsedSeconds), label, note, eyebrow);
    };

    tick();
    const timer = window.setInterval(tick, 1000);

    // Limpieza defensiva si el documento se descarga.
    window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
  };

  const load = async () => {
    try {
      const response = await fetch('/api/status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data || data.ok !== true) throw new Error('Respuesta inválida');

      const startedAtMs = Number(data.startedAtMs);
      const serverNowMs = Number(data.nowMs);
      const vercel = Boolean(data.vercel);
      const vercelRegion = typeof data.vercelRegion === 'string' ? data.vercelRegion : null;

      if (!Number.isFinite(startedAtMs) || !Number.isFinite(serverNowMs)) {
        throw new Error('Marca de tiempo inválida');
      }
      startCounter(startedAtMs, serverNowMs, vercel, vercelRegion);
    } catch {
      // Si la API no está disponible (p. ej. apertura directa del HTML sin servidor),
      // mostramos un estado discreto sin romper la página.
      setState(
        'offline',
        'sin conexión',
        'Horas de vida en Vercel',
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

/**
 * Muestra el porcentaje de donaciones y el alcance estimado en meses.
 * La meta se mueve con cada donación, no en tiempo real: se consulta al
 * cargar y cada 5 min solo con la pestaña visible. Así muchas pestañas
 * abiertas no multiplican lecturas del almacén compartido (Upstash).
 */
(() => {
  const card = document.getElementById('donation-card');
  const percentEl = document.getElementById('donation-percent');
  const amountEl = document.getElementById('donation-amount');
  const targetEl = document.getElementById('donation-target');
  const monthsEl = document.getElementById('donation-months');
  const noteEl = document.getElementById('donation-note');
  const barEl = document.getElementById('donation-bar');
  const fillEl = document.getElementById('donation-bar-fill');
  if (!card || !percentEl || !amountEl || !targetEl || !monthsEl || !noteEl || !barEl || !fillEl) return;

  const USD_PER_MONTH_CENTS = 500; // Estimación aproximada del costo mensual del VPS (USD 5/mes).
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const percentFmt = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });
  const monthsFmt = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });

  const formatMonths = (months) => {
    const rounded = Math.round(months * 10) / 10;
    if (rounded === 1) return '1 mes aprox.';
    return `${monthsFmt.format(rounded)} meses aprox.`;
  };

  const setUnavailable = (message) => {
    card.dataset.state = 'offline';
    percentEl.textContent = '—%';
    amountEl.textContent = '—';
    targetEl.textContent = '$50.00 USD';
    monthsEl.textContent = '—';
    noteEl.textContent = message;
    barEl.setAttribute('aria-valuenow', '0');
    fillEl.style.width = '0%';
  };

  const render = (data) => {
    const amountCents = Number(data.amountCents);
    const targetCents = Number(data.targetCents);
    if (!Number.isSafeInteger(amountCents) || amountCents < 0 || !Number.isSafeInteger(targetCents) || targetCents <= 0) {
      throw new Error('Datos inválidos');
    }

    const pct = Math.min(100, (amountCents / targetCents) * 100);
    const months = amountCents / USD_PER_MONTH_CENTS;
    const pctRounded = Math.round(pct * 10) / 10;

    card.dataset.state = 'ready';
    percentEl.textContent = `${percentFmt.format(pctRounded)}%`;
    amountEl.textContent = currency.format(amountCents / 100);
    targetEl.textContent = `${currency.format(targetCents / 100)} USD`;
    monthsEl.textContent = formatMonths(months);
    noteEl.textContent = 'Cálculo aproximado: el VPS cuesta unos USD 5/mes · actualiza cada 5 min';
    barEl.setAttribute('aria-valuenow', String(Math.round(pct)));
    fillEl.style.width = `${pct}%`;
  };

  let pending = false;
  const load = async () => {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const response = await fetch('/api/kofi/goal', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('No disponible');
      const data = await response.json();
      render(data);
    } catch {
      setUnavailable('Progreso de donaciones no disponible por ahora.');
    } finally {
      pending = false;
    }
  };

  const REFRESH_MS = 5 * 60_000;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
  window.setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
})();
