import { getTopMovies, getTopSeries, searchAll, getBotCatalog, searchBot } from '../api.js';
import { esc, cardHTML, skeletonGrid, emptyHTML, yearOf, bindFavButtons } from '../ui.js';
import { catalogNoticeHTML, bindCatalogNotice } from './shared.js';

export async function renderCatalog(context, type) {
  const { view, signal, isCurrent, reload } = context;
  const label = type === 'movie' ? 'Películas' : 'Series';
  const botKind = type === 'movie' ? 'peliculas' : 'series';
  document.title = `${label} — StreamFlix`;

  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Catálogo</div>
      <h1>${label}</h1>
      <p>${type === 'movie'
        ? 'Descubre películas en Cinemeta o explora directamente el catálogo en español de SpinFlix Bot.'
        : 'Explora series por temporada y episodio en Cinemeta o en el catálogo en español de SpinFlix Bot.'}</p>
    </div>
    <div class="toolbar">
      <button class="chip-btn active" type="button" data-source="cinemeta" aria-pressed="true">Populares (Cinemeta)</button>
      <button class="chip-btn" type="button" data-source="bot" aria-pressed="false">⚡ SpinFlix Bot (Español)</button>
      <span class="nav-sep" aria-hidden="true"></span>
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

  let source = 'cinemeta';
  let sort = 'popular';
  let botItems = [];
  let botPage = 0;
  let botHasMore = false;
  let botLoaded = false;

  const draw = () => {
    const activeItems = source === 'bot' ? botItems : items;
    const genre = document.getElementById('catalog-genre').value;
    const decade = document.getElementById('catalog-decade').value;
    const list = activeItems.filter(item => (!genre || item.genres?.includes(genre)) && (!decade || Math.floor(Number(yearOf(item)) / 10) * 10 === Number(decade)));
    if (sort === 'rating') list.sort((a,b) => (b.rating || 0) - (a.rating || 0));
    if (sort === 'new') list.sort((a,b) => Number(yearOf(b)) - Number(yearOf(a)));
    document.getElementById('catalog-count').textContent = `${list.length} títulos`;
    const moreBtn = source === 'bot' && botHasMore
      ? '<div class="platform-more"><button id="bot-catalog-more" class="btn btn-ghost" type="button">Cargar más de SpinFlix Bot</button></div>'
      : '';
    grid.innerHTML = list.length
      ? `<div class="grid">${list.map(cardHTML).join('')}</div>${moreBtn}`
      : emptyHTML('No hay coincidencias', 'Prueba otro género o restablece los filtros.');
    bindFavButtons(grid);
    grid.querySelector('#bot-catalog-more')?.addEventListener('click', () => loadBotPage(botPage + 1));
  };

  async function loadBotPage(page = 1) {
    const btn = grid.querySelector('#bot-catalog-more');
    if (btn) { btn.disabled = true; btn.textContent = 'Cargando…'; }
    else if (page === 1) grid.innerHTML = skeletonGrid(14);
    try {
      const data = await getBotCatalog(botKind, page, { signal });
      if (!isCurrent()) return;
      botPage = page;
      botHasMore = data.hasMore;
      const seen = new Set(botItems.map(i => i.id));
      botItems = [...botItems, ...data.items.filter(i => !seen.has(i.id))];
      botLoaded = true;
      draw();
    } catch {
      signal.throwIfAborted();
      if (!isCurrent()) return;
      grid.innerHTML = emptyHTML('No se pudo cargar SpinFlix Bot', 'El bot no respondió en este momento. Puedes volver al catálogo de Cinemeta.');
    }
  }

  ['catalog-genre', 'catalog-decade'].forEach(id => document.getElementById(id).addEventListener('change', draw));
  document.getElementById('catalog-reset').addEventListener('click', () => { document.getElementById('catalog-genre').value = ''; document.getElementById('catalog-decade').value = ''; draw(); });
  view.querySelectorAll('[data-source]').forEach(button => button.addEventListener('click', () => {
    source = button.dataset.source;
    view.querySelectorAll('[data-source]').forEach(other => { other.classList.toggle('active', other === button); other.setAttribute('aria-pressed', String(other === button)); });
    if (source === 'bot' && !botLoaded) loadBotPage(1);
    else draw();
  }));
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
      <p>Catálogo de anime desde SpinFlix Bot (audio latino y subtitulado) junto con animación destacada de Cinemeta.</p>
    </div>
    <div class="toolbar" role="group" aria-label="Filtrar anime">
      <button class="chip-btn active" type="button" data-anime-filter="all">Todo</button>
      <button class="chip-btn" type="button" data-anime-filter="series">Series</button>
      <button class="chip-btn" type="button" data-anime-filter="movie">Películas</button>
      <button class="chip-btn" type="button" data-anime-sort="rating">★ Mejor valoradas</button>
    </div>
    <div id="anime-grid">${skeletonGrid(10)}</div>
  `;

  const [movies, series, botAnime] = await Promise.all([
    getTopMovies({ signal }),
    getTopSeries({ signal }),
    getBotCatalog('animes', 1, { signal }).catch(() => ({ items: [], hasMore: false }))
  ]);
  if (!isCurrent()) return;
  view.querySelector('.page-head')?.insertAdjacentHTML('afterend', catalogNoticeHTML([...movies, ...series]));
  bindCatalogNotice(view, reload);
  const cinemetaAnime = [...movies, ...series].filter((item) =>
    (item.genres || []).some((genre) => /^(anime|animation|animación)$/i.test(genre))
  );
  let botItems = botAnime.items || [];
  let botPage = 1;
  let botHasMore = Boolean(botAnime.hasMore);

  const grid = document.getElementById('anime-grid');
  if (!grid) return;

  let filter = 'all';
  let sortByRating = false;
  const mergeAnime = () => {
    const seen = new Set();
    const merged = [];
    for (const item of [...botItems, ...cinemetaAnime]) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  };
  const draw = () => {
    let items = mergeAnime().filter((item) => filter === 'all' || item.type === filter);
    if (sortByRating) items = [...items].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    const moreBtn = botHasMore
      ? '<div class="platform-more"><button id="anime-more" class="btn btn-ghost" type="button">Cargar más anime</button></div>'
      : '';
    grid.innerHTML = items.length
      ? `<div class="grid">${items.map((item) => cardHTML(item, { badge: item.spfxId ? 'Anime · Bot' : (item.type === 'series' ? 'Anime · Serie' : 'Anime · Película') })).join('')}</div>${moreBtn}`
      : emptyHTML('Todavía no hay títulos aquí', 'Prueba la búsqueda para encontrar más anime y animación.');
    bindFavButtons(grid);
    grid.querySelector('#anime-more')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Cargando…';
      try {
        const next = await getBotCatalog('animes', botPage + 1, { signal });
        if (!isCurrent()) return;
        botPage += 1;
        botHasMore = next.hasMore;
        const seen = new Set(botItems.map(i => i.id));
        botItems = [...botItems, ...next.items.filter(i => !seen.has(i.id))];
        draw();
      } catch {
        signal.throwIfAborted();
        if (isCurrent()) { btn.disabled = false; btn.textContent = 'Reintentar cargar más'; }
      }
    });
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
      <p>${query ? `Buscando «${esc(query)}» en Cinemeta y SpinFlix Bot.` : 'Escribe un título o pega un enlace de spinoff.link/pelis/#/ver/… en la barra superior.'}</p>
    </div>
    ${query ? `<div id="search-grid">${skeletonGrid(10)}</div>` : emptyHTML('Busca algo', 'Usa la barra superior para encontrar películas, series o anime.')}
  `;

  if (!query) return;

  const [cmOutcome, botOutcome] = await Promise.allSettled([
    searchAll(query, { signal }),
    searchBot(query, 1, { signal })
  ]);
  signal.throwIfAborted();
  if (!isCurrent()) return;

  if (cmOutcome.status === 'rejected' && botOutcome.status === 'rejected') {
    throw cmOutcome.reason;
  }

  const cmItems = cmOutcome.status === 'fulfilled' ? cmOutcome.value.items : [];
  const botItems = botOutcome.status === 'fulfilled' ? botOutcome.value.items : [];
  const partial = cmOutcome.status === 'fulfilled' ? cmOutcome.value.partial : true;

  // Fusionar deduplicando por id (tt... o spfx:...), priorizando resultados del Bot con coincidencia exacta en español
  const merged = [];
  const seen = new Set();
  for (const item of [...botItems, ...cmItems]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  const grid = view.querySelector('#search-grid');
  if (partial) {
    grid.insertAdjacentHTML('beforebegin', '<aside class="catalog-notice" role="status">Resultados parciales: una parte del catálogo no respondió. <button class="btn btn-ghost btn-sm" type="button" data-retry-catalog>Reintentar</button></aside>');
    bindCatalogNotice(view, reload);
  }
  if (!grid) return;
  grid.innerHTML = merged.length
    ? `<div class="grid">${merged.map(item => cardHTML(item, item.spfxId ? { badge: `${item.type === 'series' ? 'Serie' : 'Película'} · Bot` } : {})).join('')}</div>`
    : emptyHTML('Sin resultados', 'Prueba con otro título, en inglés, o pega un enlace directo de SpinFlix.');
  bindFavButtons(grid);
}
