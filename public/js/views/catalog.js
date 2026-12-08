import { getTopMovies, getTopSeries, searchAll } from '../api.js';
import { esc, cardHTML, skeletonGrid, emptyHTML, yearOf, bindFavButtons } from '../ui.js';
import { catalogNoticeHTML, bindCatalogNotice } from './shared.js';

export async function renderCatalog(context, type) {
  const { view, signal, isCurrent, reload } = context;
  const label = type === 'movie' ? 'Películas' : 'Series';
  document.title = `${label} — StreamFlix`;

  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Catálogo</div>
      <h1>${label}</h1>
      <p>${type === 'movie'
        ? 'Descubre películas y consulta sus opciones de reproducción externa.'
        : 'Explora series por temporada y episodio. El contenido y el idioma dependen del proveedor.'}</p>
    </div>
    <div class="toolbar">
      <button class="chip-btn active" type="button" data-sort="popular" aria-pressed="true">Populares</button>
      <button class="chip-btn" type="button" data-sort="rating" aria-pressed="false">Mejor valoradas</button>
      <button class="chip-btn" type="button" data-sort="new" aria-pressed="false">Más recientes</button>
    </div>
    <div id="catalog-grid">${skeletonGrid(14)}</div>
  `;

  const items = type === 'movie' ? await getTopMovies({ signal }) : await getTopSeries({ signal });
  if (!isCurrent()) return;

  view.querySelector('.page-head')?.insertAdjacentHTML('afterend', catalogNoticeHTML(items));
  bindCatalogNotice(view, reload);
  const grid = view.querySelector('#catalog-grid');
  if (!grid) return;
  const genres = [...new Set(items.flatMap(item => item.genres || []))].sort((a,b) => a.localeCompare(b, 'es'));
  grid.insertAdjacentHTML('beforebegin', `<div class="catalog-filters"><label>Género<select id="catalog-genre"><option value="">Todos los géneros</option>${genres.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select></label><label>Década<select id="catalog-decade"><option value="">Todas las épocas</option>${[...new Set(items.map(item => Math.floor(Number(yearOf(item)) / 10) * 10).filter(Boolean))].sort((a,b) => b-a).map(y => `<option value="${y}">${y}–${y+9}</option>`).join('')}</select></label><button class="reset-filters" id="catalog-reset">Restablecer</button><span id="catalog-count" role="status"></span></div>`);
  let sort = 'popular';
  const draw = () => {
    const genre = document.getElementById('catalog-genre').value;
    const decade = document.getElementById('catalog-decade').value;
    const list = items.filter(item => (!genre || item.genres?.includes(genre)) && (!decade || Math.floor(Number(yearOf(item)) / 10) * 10 === Number(decade)));
    if (sort === 'rating') list.sort((a,b) => (b.rating || 0) - (a.rating || 0));
    if (sort === 'new') list.sort((a,b) => Number(yearOf(b)) - Number(yearOf(a)));
    document.getElementById('catalog-count').textContent = `${list.length} títulos`;
    grid.innerHTML = list.length ? `<div class="grid">${list.map(cardHTML).join('')}</div>` : emptyHTML('No hay coincidencias', 'Prueba otro género o restablece los filtros.');
    bindFavButtons(grid);
  };
  ['catalog-genre', 'catalog-decade'].forEach(id => document.getElementById(id).addEventListener('change', draw));
  document.getElementById('catalog-reset').addEventListener('click', () => { document.getElementById('catalog-genre').value = ''; document.getElementById('catalog-decade').value = ''; draw(); });
  view.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => {
    sort = button.dataset.sort;
    view.querySelectorAll('[data-sort]').forEach(other => { other.classList.toggle('active', other === button); other.setAttribute('aria-pressed', String(other === button)); });
    draw();
  }));
  draw();
}

export async function renderAnime(context) {
  const { view, signal, isCurrent, reload } = context;
  document.title = 'Anime — StreamFlix';
  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Selección animada</div>
      <h1>Anime y animación</h1>
      <p>Películas y series animadas en un solo lugar. Abre un título para consultar sus opciones de reproducción.</p>
    </div>
    <div class="toolbar" role="group" aria-label="Filtrar anime">
      <button class="chip-btn active" type="button" data-anime-filter="all">Todo</button>
      <button class="chip-btn" type="button" data-anime-filter="series">Series</button>
      <button class="chip-btn" type="button" data-anime-filter="movie">Películas</button>
      <button class="chip-btn" type="button" data-anime-sort="rating">★ Mejor valoradas</button>
    </div>
    <div id="anime-grid">${skeletonGrid(10)}</div>
  `;

  const [movies, series] = await Promise.all([getTopMovies({ signal }), getTopSeries({ signal })]);
  if (!isCurrent()) return;
  view.querySelector('.page-head')?.insertAdjacentHTML('afterend', catalogNoticeHTML([...movies, ...series]));
  bindCatalogNotice(view, reload);
  const allAnime = [...movies, ...series].filter((item) =>
    (item.genres || []).some((genre) => /^(anime|animation|animación)$/i.test(genre))
  );
  const grid = document.getElementById('anime-grid');
  if (!grid) return;

  let filter = 'all';
  let sortByRating = false;
  const draw = () => {
    let items = allAnime.filter((item) => filter === 'all' || item.type === filter);
    if (sortByRating) items = [...items].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    grid.innerHTML = items.length
      ? `<div class="grid">${items.map((item) => cardHTML(item, { badge: item.type === 'series' ? 'Anime · Serie' : 'Anime · Película' })).join('')}</div>`
      : emptyHTML('Todavía no hay títulos aquí', 'Prueba la búsqueda para encontrar más anime y animación.');
    bindFavButtons(grid);
  };

  view.querySelectorAll('[data-anime-filter]').forEach((button) => button.addEventListener('click', () => {
    filter = button.dataset.animeFilter;
    sortByRating = false;
    view.querySelectorAll('[data-anime-filter], [data-anime-sort]').forEach((other) => other.classList.toggle('active', other === button));
    draw();
  }));
  view.querySelector('[data-anime-sort]')?.addEventListener('click', (event) => {
    sortByRating = !sortByRating;
    event.currentTarget.classList.toggle('active', sortByRating);
    draw();
  });
  draw();
}

export async function renderSearch(context, query) {
  const { view, signal, isCurrent, reload } = context;
  document.title = query ? `Buscar: ${query} — StreamFlix` : 'Buscar — StreamFlix';

  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Búsqueda</div>
      <h1>Resultados</h1>
      <p>${query ? `Buscando «${esc(query)}» en películas y series.` : 'Escribe un título en la barra superior.'}</p>
    </div>
    ${query ? `<div id="search-grid">${skeletonGrid(10)}</div>` : emptyHTML('Busca algo', 'Usa la barra superior para encontrar películas o series.')}
  `;

  if (!query) return;

  const { items, partial } = await searchAll(query, { signal });
  if (!isCurrent()) return;
  const grid = view.querySelector('#search-grid');
  if (partial) {
    grid.insertAdjacentHTML('beforebegin', '<aside class="catalog-notice" role="status">Resultados parciales: una parte del catálogo no respondió. <button class="btn btn-ghost btn-sm" type="button" data-retry-catalog>Reintentar</button></aside>');
    bindCatalogNotice(view, reload);
  }
  if (!grid) return;
  grid.innerHTML = items.length
    ? `<div class="grid">${items.map(cardHTML).join('')}</div>`
    : emptyHTML('Sin resultados', 'Prueba con otro título o con el nombre original en inglés.');
  bindFavButtons(grid);
}
