(() => {
  const amount = document.querySelector('[data-amount]');
  const percent = document.querySelector('[data-percent]');
  const remaining = document.querySelector('[data-remaining]');
  const progress = document.querySelector('[data-progress]');
  const status = document.querySelector('[data-progress-status]');
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  // La meta se mueve con cada donación, no en tiempo real: 5 min con la
  // pestaña visible, sin sondeo en segundo plano. Así cada pestaña abierta
  // no multiplica lecturas del almacén compartido.
  const REFRESH_MS = 5 * 60_000;
  let pending = false;
  let timer = null;

  async function refresh() {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const response = await fetch('/api/kofi/goal', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('unavailable');
      const data = await response.json();
      if (!Number.isSafeInteger(data.amountCents) || data.amountCents < 0 || data.targetCents !== 5000 || data.currency !== 'USD' || data.estimated !== true) throw new Error('invalid');
      const pct = Math.min(100, data.amountCents / data.targetCents * 100);
      amount.textContent = currency.format(data.amountCents / 100);
      percent.textContent = `${new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(pct)}%`;
      remaining.textContent = currency.format(Math.max(0, data.targetCents - data.amountCents) / 100);
      progress.value = Math.min(data.amountCents, data.targetCents);
      progress.hidden = false;
      status.textContent = 'Estimación desde la activación · actualiza cada 5 min';
    } catch {
      amount.textContent = '—'; percent.textContent = '—'; remaining.textContent = '—';
      progress.hidden = true;
      status.textContent = 'Progreso temporalmente no disponible';
    } finally { pending = false; }
  }

  function schedule() {
    if (timer) clearInterval(timer);
    timer = null;
    if (document.hidden) return;
    refresh();
    timer = setInterval(refresh, REFRESH_MS);
  }

  document.addEventListener('visibilitychange', schedule);
  // Al volver desde bfcache no hay recarga ni visibilitychange fiable: reprograma
  // y refresca con el valor actual del contador.
  window.addEventListener('pageshow', event => { if (event.persisted) schedule(); });
  schedule();
})();
