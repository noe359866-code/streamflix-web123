(() => {
  let pending = false;
  async function refresh() {
    const blocks = document.querySelectorAll('[data-kofi-goal]');
    if (!blocks.length || document.hidden || pending) return;
    pending = true;
    try {
      const response = await fetch('/api/kofi/goal');
      if (!response.ok) throw new Error('unavailable');
      const data = await response.json();
      if (!Number.isSafeInteger(data.amountCents) || data.amountCents < 0 || data.targetCents !== 5000 || data.currency !== 'USD') throw new Error('invalid');
      const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
      document.querySelectorAll('[data-kofi-goal]').forEach(block => {
        block.querySelector('[data-kofi-amount]').textContent = `${formatter.format(data.amountCents / 100)} / ${formatter.format(data.targetCents / 100)}`;
        block.querySelector('progress').value = Math.min(data.amountCents, data.targetCents);
        block.hidden = false;
      });
    } catch {
      document.querySelectorAll('[data-kofi-goal]').forEach(block => { block.hidden = true; });
    } finally { pending = false; }
  }
  document.addEventListener('kofi-notice-rendered', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
  setInterval(refresh, 120000);
})();
