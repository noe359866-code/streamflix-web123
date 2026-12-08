// Navegación y teclado, sin renderizado ni llamadas de red.

export function setActiveNav(key) {
  const map = { pelicula: 'peliculas', serie: 'series', movie: 'peliculas', series: 'series' };
  const active = map[key] || key || 'home';
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.classList.toggle('active', link.dataset.nav === active);
    if (link.dataset.nav === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

export function bindSearch() {
  const form = document.getElementById('search-form');
  const input = document.getElementById('search-input');
  if (!form || !input) return;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    location.hash = `#/buscar?q=${encodeURIComponent(query)}`;
    input.blur();
  });

  // La lupa enfoca el campo y despliega el buscador dentro de la píldora.
  form.querySelector('svg')?.addEventListener('click', () => {
    form.classList.add('expanded');
    input.focus();
  });
  input.addEventListener('blur', () => form.classList.remove('expanded'));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') input.blur();
  });

  window.addEventListener('hashchange', syncSearchInput);
  syncSearchInput();
}

function syncSearchInput() {
  const input = document.getElementById('search-input');
  if (!input) return;
  const query = new URLSearchParams(location.hash.split('?')[1] || '').get('q');
  if (query !== null) input.value = query;
}

/* Spatial focus navigation for TV remotes; native text editing is untouched. */
export function bindTVNavigation() {
  document.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], video')) return;
    const modal = document.querySelector('.modal');
    const scope = modal || document;
    const elements = [...scope.querySelectorAll('a[href], button:not(:disabled), input, select')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const current = document.activeElement;
    if (!elements.includes(current)) { elements[0]?.focus(); event.preventDefault(); return; }
    const rect = current.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const sign = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    let best, score = Infinity;
    for (const el of elements) {
      if (el === current || current.contains(el)) continue;
      const r = el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - x, dy = r.top + r.height / 2 - y;
      const forward = (horizontal ? dx : dy) * sign;
      if (forward < 4) continue;
      const distance = forward + Math.abs(horizontal ? dy : dx) * 3;
      if (distance < score) { best = el; score = distance; }
    }
    if (best) { event.preventDefault(); best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
  });
}
