/* Navegación compartida de las páginas nuevas. No cambia el motor ni depende
   de una librería externa; todos los enlaces son URLs del propio sitio. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const header = document.querySelector('[data-site-header]');
  const toggle = document.querySelector('[data-nav-toggle]');
  const nav = document.querySelector('[data-main-nav]');

  const updateHeader = () => {
    header?.classList.toggle('is-scrolled', Number(window.scrollY || 0) > 20);
  };
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });

  const closeMenu = () => {
    if (!toggle || !nav) return;
    nav.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Abrir menú');
  };
  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    nav?.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  });
  nav?.addEventListener('click', event => {
    if (event.target.closest('a')) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
  });

  // Marca la sección correspondiente también en las rutas limpias.
  for (const link of document.querySelectorAll('.home-nav a[href], .mobile-nav a[href]')) {
    const href = link.getAttribute('href') || '';
    const current = href === path
      || (href === '/' && path === '/index.html')
      || (href === '/movies' && path.startsWith('/torrent/movie/'))
      || (href === '/tv' && path.startsWith('/torrent/tv/'))
      || (href === '/torrents' && (path === '/search' || path.startsWith('/torrent/')));
    link.classList.toggle('is-active', current);
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  // En las páginas que no montan el buscador de portada, la cabecera lleva
  // siempre a /search. Ahí search.js sí ejecuta la consulta.
  if (!['/', '/index.html', '/search', '/torrents'].includes(path)) {
    const form = document.getElementById('site-search-form');
    const input = document.getElementById('site-search');
    form?.addEventListener('submit', event => {
      event.preventDefault();
      const query = String(input?.value || '').replace(/\s+/g, ' ').trim();
      if (!query) { input?.focus(); return; }
      window.location.assign(`/search?q=${encodeURIComponent(query.slice(0, 120))}`);
    });
  }
})();
