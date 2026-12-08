import { getActiveProfile, getFavorites, getContinueWatching, removeContinueWatching } from '../store.js';
import { esc, cardHTML, emptyHTML, bindFavButtons } from '../ui.js';

export function renderMyList({ view }) {
  document.title = 'Mi biblioteca — StreamFlix';
  view.innerHTML = `<div class="page-head"><div class="eyebrow">EL ESPACIO DE ${esc(getActiveProfile().name.toUpperCase())}</div><h1>Mi biblioteca</h1><p>Tus historias favoritas, a tu ritmo. Guardadas en este navegador.</p></div>
    <div class="library-summary"><div><strong>${getFavorites().length}</strong><span>En Mi lista</span></div><div><strong>${getContinueWatching().length}</strong><span>Abiertos recientemente</span></div><div><strong>${esc(getActiveProfile().name)}</strong><span>Perfil local activo</span></div></div>
    <div class="library-toolbar"><div class="mood-filters" role="group" aria-label="Sección de biblioteca"><button class="mood-chip active" data-library="saved" aria-pressed="true">Mi lista</button><button class="mood-chip" data-library="history" aria-pressed="false">Abiertos recientemente</button></div><label class="library-filter">Mostrar <select id="library-type"><option value="all">Todo</option><option value="movie">Películas</option><option value="series">Series</option></select></label></div><div id="library-results" aria-live="polite"></div>`;
  let tab = 'saved';
  const draw = () => {
    const type = document.getElementById('library-type').value;
    const items = (tab === 'saved' ? getFavorites() : getContinueWatching()).filter(item => type === 'all' || item.type === type);
    const results = document.getElementById('library-results');
    results.innerHTML = items.length ? `<div class="grid">${items.map(item => tab === 'saved' ? cardHTML(item) : `<div class="history-item">${cardHTML(item)}<button class="history-remove" data-remove-history="${esc(item.id)}" data-type="${esc(item.type)}" aria-label="Quitar ${esc(item.name)} del historial">Quitar del historial ×</button></div>`).join('')}</div>` : emptyHTML(tab === 'saved' ? 'Aquí empieza tu próxima maratón' : 'Todavía no hay títulos recientes', tab === 'saved' ? 'Guarda títulos con el corazón para encontrarlos aquí.' : 'Los títulos que abras en el reproductor aparecerán aquí. No se registra el minuto de reproducción.', '<a class="btn btn-primary" href="#/peliculas">Explorar películas</a>');
    bindFavButtons(results);
    results.querySelectorAll('[data-remove-history]').forEach(button => button.addEventListener('click', () => { removeContinueWatching(button.dataset.removeHistory, button.dataset.type); draw(); }));
  };
  view.querySelectorAll('[data-library]').forEach(button => button.addEventListener('click', () => {
    tab = button.dataset.library;
    view.querySelectorAll('[data-library]').forEach(el => { el.classList.toggle('active', el === button); el.setAttribute('aria-pressed', String(el === button)); });
    draw();
  }));
  document.getElementById('library-type').addEventListener('change', draw);
  draw();
}
