(() => {
  const amount = document.querySelector('[data-amount]');
  const percent = document.querySelector('[data-percent]');
  const remaining = document.querySelector('[data-remaining]');
  const progress = document.querySelector('[data-progress]');
  const status = document.querySelector('[data-progress-status]');
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  let pending = false;

  async function refresh() {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const response = await fetch('/api/kofi/goal');
      if (!response.ok) throw new Error('unavailable');
      const data = await response.json();
      if (!Number.isSafeInteger(data.amountCents) || data.amountCents < 0 || data.targetCents !== 5000 || data.currency !== 'USD' || data.estimated !== true) throw new Error('invalid');
      const pct = Math.min(100, data.amountCents / data.targetCents * 100);
      amount.textContent = currency.format(data.amountCents / 100);
      percent.textContent = `${new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(pct)}%`;
      remaining.textContent = currency.format(Math.max(0, data.targetCents - data.amountCents) / 100);
      progress.value = Math.min(data.amountCents, data.targetCents);
      progress.hidden = false;
      status.textContent = 'Estimación desde la activación · actualiza cada 2 min';
    } catch {
      amount.textContent = '—'; percent.textContent = '—'; remaining.textContent = '—';
      progress.hidden = true;
      status.textContent = 'Progreso temporalmente no disponible';
    } finally { pending = false; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
  setInterval(refresh, 120000);
})();
