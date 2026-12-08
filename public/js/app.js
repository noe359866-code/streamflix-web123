// Punto de entrada: conecta navegación, vistas y diálogos; no contiene su lógica.
import { initCinema } from './cinema.js';
import { createRouter } from './router.js';
import { bindSearch, bindTVNavigation, setActiveNav } from './navigation.js';
import { updateProfileButton, openProfiles, openSettings } from './dialogs.js';
import { closeModal } from './ui.js';
import { renderHome } from './views/home.js';
import { renderCatalog, renderAnime, renderSearch } from './views/catalog.js';
import { renderPlatforms } from './views/platforms.js';
import { renderDetail } from './views/detail.js';
import { renderPlayer } from './views/player.js';
import { renderProviders } from './views/providers.js';
import { renderMyList } from './views/library.js';
import { renderNotFound } from './views/shared.js';

function resolve({ parts, params }) {
  if (!parts.length) return renderHome;
  switch (parts[0]) {
    case 'peliculas': return context => renderCatalog(context, 'movie');
    case 'series': return context => renderCatalog(context, 'series');
    case 'anime': return renderAnime;
    case 'plataformas': return renderPlatforms;
    case 'buscar': return context => renderSearch(context, params.get('q') || '');
    case 'pelicula': return context => renderDetail(context, 'movie', parts[1]);
    case 'serie': return context => renderDetail(context, 'series', parts[1]);
    case 'ver': return context => renderPlayer(context, parts[1], parts[2], Number(parts[3] ?? 1), Number(parts[4] ?? 1), params.get('server'));
    case 'servidores': return renderProviders;
    case 'mi-lista': return renderMyList;
    default: return renderNotFound;
  }
}

// Los errores de imagen no burbujean; capturarlos evita usar scripts inline.
document.addEventListener('error', event => {
  if (event.target?.tagName === 'IMG' && event.target.hasAttribute('data-remove-on-error')) event.target.remove();
}, true);

const router = createRouter({
  view: document.getElementById('view'),
  resolve,
  onNavigate({ parts }) {
    closeModal();
    setActiveNav(parts[0] === 'ver' ? parts[1] : (parts[0] || ''));
    const isHome = parts.length === 0;
    const isDetail = ['pelicula', 'serie', 'ver'].includes(parts[0]);
    document.body.classList.toggle('route-home', isHome);
    document.body.classList.toggle('route-detail', isDetail && !isHome);
    window.scrollTo(0, 0);
  }
});

bindSearch();
initCinema();

// La barra superior se vuelve sólida al abandonar la cabecera del héroe.
const topbar = document.getElementById('topbar');
const syncTopbar = () => topbar?.classList.toggle('scrolled', window.scrollY > 24);
window.addEventListener('scroll', syncTopbar, { passive: true });
syncTopbar();
bindTVNavigation();
updateProfileButton();
document.getElementById('profile-btn')?.addEventListener('click', () => openProfiles({ refresh: router.navigate }));
document.getElementById('settings-btn')?.addEventListener('click', () => openSettings({ refresh: router.navigate }));
window.addEventListener('keydown', event => {
  const input = document.getElementById('search-input');
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  if (!typing && (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'))) {
    event.preventDefault();
    input?.focus();
  }
  if (event.key === 'Escape' && target === input) input.blur();
});
document.addEventListener('favorites:changed', () => {
  if (location.hash.startsWith('#/mi-lista')) router.navigate();
});
window.addEventListener('hashchange', router.navigate);
window.addEventListener('pagehide', () => router.dispose());
window.addEventListener('pageshow', event => { if (event.persisted) router.navigate(); });
router.navigate();
