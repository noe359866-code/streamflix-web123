/* Progressive enhancement: native horizontal scrolling remains available without JS. */
export function enhanceRows(root = document) {
  root.querySelectorAll('.section').forEach(section => {
    const row = section.querySelector('.row');
    const head = section.querySelector('.section-head');
    if (!row || !head || head.querySelector('.rail-controls')) return;
    const controls = document.createElement('div');
    controls.className = 'rail-controls';
    const label = head.querySelector('h2')?.textContent || 'contenido';
    [-1, 1].forEach(direction => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rail-arrow';
      button.textContent = direction < 0 ? '‹' : '›';
      button.setAttribute('aria-label', `${direction < 0 ? 'Anterior' : 'Siguiente'}: ${label}`);
      button.addEventListener('click', () => {
        const currentRow = section.querySelector('.row');
        currentRow?.scrollBy({ left: direction * currentRow.clientWidth * .85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      });
      controls.appendChild(button);
    });
    head.appendChild(controls);
  });
}

export function initCinema() {
  document.querySelector('[data-focus-search]')?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.getElementById('search-input')?.focus();
  });
  const view = document.getElementById('view');
  if (view) {
    const observer = new window.MutationObserver(() => enhanceRows(view));
    observer.observe(view, { childList: true, subtree: true });
    enhanceRows(view);
  }
}
