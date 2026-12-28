/* Modo buscador de las rutas /search y /torrents.
   Reutiliza el panel de torrent-search.js; no duplica resultados ni crea una
   API paralela. La consulta de la URL permite compartir una búsqueda real. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (!['/search', '/torrents'].includes(path)) return;

  document.body.classList.add('is-search-page');
  const hero = document.getElementById('search-page-hero');
  const title = document.getElementById('search-page-title');
  const lead = document.getElementById('search-page-lead');
  if (hero) hero.hidden = false;
  if (title) title.textContent = path === '/torrents' ? 'Explora los torrents' : 'Encuentra lo que buscas';
  if (lead) lead.textContent = path === '/torrents'
    ? 'Busca entre las fuentes integradas de películas y series. Revisa tamaño, seeders, calidad, idioma y enlaces antes de abrir un magnet.'
    : 'Escribe un título de película o serie. Torrent Pro consultará las fuentes integradas y mostrará los resultados en una tabla con filtros.';

  const form = document.getElementById('ts-form');
  const name = document.getElementById('ts-name');
  const tmdb = document.getElementById('ts-tmdb');
  const imdb = document.getElementById('ts-imdb');
  const season = document.getElementById('ts-season');
  const episode = document.getElementById('ts-episode');
  const params = new URLSearchParams(window.location.search);

  const fireSubmit = () => {
    if (!form) return;
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  };
  const setType = type => {
    const normalized = type === 'series' || type === 'tv' ? 'series' : 'movie';
    const radio = form?.querySelector(`input[name="ts-type"][value="${normalized}"]`);
    if (radio) {
      radio.checked = true;
      radio.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
  };

  const query = String(params.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (query && name) name.value = query;
  if (params.get('tmdb') && tmdb) tmdb.value = params.get('tmdb').slice(0, 200);
  if (params.get('imdb') && imdb) imdb.value = params.get('imdb').slice(0, 200);
  if (tmdb?.value || imdb?.value) {
    window.dispatchEvent(new window.CustomEvent('tp:ids-loaded'));
  }
  if (params.get('type')) setType(params.get('type'));
  if (season && /^\d{1,3}$/.test(params.get('season') || '')) season.value = params.get('season');
  if (episode && /^\d{1,3}$/.test(params.get('episode') || '')) episode.value = params.get('episode');

  const headerForm = document.getElementById('site-search-form');
  const headerInput = document.getElementById('site-search');
  headerForm?.addEventListener('submit', event => {
    event.preventDefault();
    const value = String(headerInput?.value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!value) { headerInput?.focus(); return; }
    if (name) name.value = value;
    if (tmdb) tmdb.value = '';
    if (imdb) imdb.value = '';
    setType('movie');
    try { window.history.replaceState(null, '', `/search?q=${encodeURIComponent(value)}`); } catch { /* la búsqueda local sigue funcionando */ }
    fireSubmit();
  });

  // Una URL con q/IDs representa una búsqueda, no un catálogo inventado.
  if (query || params.get('tmdb') || params.get('imdb')) window.setTimeout(fireSubmit, 0);
})();
