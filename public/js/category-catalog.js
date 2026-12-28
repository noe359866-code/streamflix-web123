/* Catálogos /movies y /tv: sólo pinta listas devueltas por /api/catalog.
   Las tarjetas enlazan a las fichas limpias, que a su vez usan el buscador
   existente. No hay títulos, pósters ni resultados de demostración. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  // /catalog.html es la plantilla accesible también como asset directo; sin
  // esta rama quedaría mostrando indefinidamente «Consultando el catálogo».
  if (!['/movies', '/tv', '/catalog.html'].includes(path)) return;
  const isMovies = path !== '/tv';
  const tmdbType = isMovies ? 'movie' : 'tv';
  const title = document.getElementById('catalog-title');
  const lead = document.getElementById('catalog-lead');
  const breadcrumb = document.getElementById('catalog-breadcrumb');
  const kicker = document.getElementById('catalog-kicker');
  const container = document.getElementById('catalog-sections');
  const status = document.getElementById('catalog-status');
  const sort = document.getElementById('catalog-sort');

  document.title = `${isMovies ? 'Películas' : 'Series'} · Torrent Pro`;
  if (title) title.textContent = isMovies ? 'Películas' : 'Series';
  if (lead) lead.textContent = isMovies
    ? 'Explora películas populares, próximos estrenos y tendencias con información real de TMDb. Abre una tarjeta para ver su ficha y buscar torrents.'
    : 'Explora series mejor valoradas y en tendencia con información real de TMDb. Abre una tarjeta para ver su ficha y buscar torrents.';
  if (breadcrumb) breadcrumb.textContent = isMovies ? 'Películas' : 'Series';
  if (kicker) kicker.textContent = 'CATÁLOGO EN DIRECTO · TMDb';
  for (const link of document.querySelectorAll('[data-category-link]')) {
    const active = link.dataset.categoryLink === (isMovies ? 'movies' : 'tv');
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
  }

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const safeUrl = value => {
    if (typeof value !== 'string' || value.length > 500) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (['openposterdb.com', 'image.tmdb.org', 'images.metahub.space'].includes(url.hostname)) return url.href;
    } catch { /* se prueba el siguiente origen */ }
    return '';
  };
  const tmdbImage = (size, pathValue) => {
    if (typeof pathValue !== 'string' || !/^\/[\w./-]+$/.test(pathValue)) return '';
    return `https://image.tmdb.org/t/p/${size}${pathValue}`;
  };
  const imageSources = item => [
    safeUrl(item.posterUrl), tmdbImage('w500', item.posterPath),
    safeUrl(item.backdropUrl), tmdbImage('w780', item.backdropPath)
  ].filter(Boolean);
  const applyImage = (image, sources) => {
    if (!sources.length) { image.hidden = true; return; }
    let index = 0;
    image.hidden = false;
    image.onerror = () => {
      index += 1;
      if (index < sources.length) image.src = sources[index];
      else { image.onerror = null; image.hidden = true; image.removeAttribute('src'); }
    };
    image.src = sources[0];
  };
  const normalize = raw => {
    if (!raw || !Number.isSafeInteger(raw.id) || raw.id <= 0) return null;
    const type = raw.type === 'tv' ? 'tv' : raw.type === 'movie' ? 'movie' : null;
    if (type !== tmdbType) return null;
    const titleText = String(raw.title || '').trim().slice(0, 200);
    if (!titleText) return null;
    return {
      id: raw.id,
      type,
      title: titleText,
      rating: Number.isFinite(Number(raw.rating)) ? Number(raw.rating) : 0,
      year: raw.year || (typeof raw.date === 'string' ? raw.date.slice(0, 4) : ''),
      date: raw.date || '',
      posterUrl: raw.posterUrl || '',
      posterPath: raw.posterPath || '',
      backdropUrl: raw.backdropUrl || '',
      backdropPath: raw.backdropPath || ''
    };
  };

  function buildCard(raw) {
    const item = normalize(raw);
    if (!item) return null;
    const card = make('a', 'media-card');
    card.href = `/torrent/${item.type}/${item.id}?auto=1`;
    card.dataset.title = item.title.toLocaleLowerCase('es');
    card.dataset.rating = String(item.rating);
    card.dataset.year = String(item.year || 0);
    card.setAttribute('aria-label', `Ver ficha de ${item.title}${item.year ? ` (${item.year})` : ''} y buscar torrents`);
    const media = make('span', 'media-card-image');
    const image = make('img');
    image.alt = `Póster de ${item.title}`;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    applyImage(image, imageSources(item));
    media.appendChild(image);
    if (item.rating > 0) media.appendChild(make('span', 'media-card-rating', `★ ${item.rating.toFixed(1)}`));
    media.appendChild(make('span', 'media-card-type', item.type === 'tv' ? 'Serie' : 'Película'));
    card.appendChild(media);
    const body = make('span', 'media-card-body');
    body.appendChild(make('span', 'media-card-title', item.title));
    body.appendChild(make('span', 'media-card-meta', `${item.year || 'Sin año'}${item.date ? ` · ${item.date.slice(0, 10)}` : ''}`));
    body.appendChild(make('span', 'media-card-cta', 'Ver ficha y torrents →'));
    card.appendChild(body);
    return card;
  }

  function renderSection(key, heading, rawItems) {
    const items = (Array.isArray(rawItems) ? rawItems : []).map(normalize).filter(Boolean);
    if (!items.length) return;
    const section = make('section', 'catalog-section');
    section.dataset.section = key;
    const head = make('div', 'catalog-page-head catalog-section-head');
    const copy = make('div');
    copy.appendChild(make('p', 'section-index', 'TMDb · EN DIRECTO'));
    copy.appendChild(make('h2', '', heading));
    copy.appendChild(make('p', '', `${items.length} ${items.length === 1 ? 'título disponible' : 'títulos disponibles'}`));
    head.appendChild(copy);
    const grid = make('div', 'media-grid');
    items.forEach((item, index) => {
      const card = buildCard(item);
      if (card) {
        card.dataset.index = String(index);
        grid.appendChild(card);
      }
    });
    section.append(head, grid);
    container?.appendChild(section);
  }

  function render(data) {
    if (!container) return;
    container.replaceChildren();
    const sections = data?.sections || {};
    const trending = Array.isArray(sections.trending) ? sections.trending : [];
    if (isMovies) {
      renderSection('popular', 'Películas populares', sections.popularMovies);
      renderSection('upcoming', 'Próximos estrenos', sections.upcoming);
      renderSection('trending', 'Películas en tendencia', trending);
    } else {
      renderSection('top-rated', 'Series mejor valoradas', sections.topRatedTv);
      renderSection('trending', 'Series en tendencia', trending);
    }
    if (!container.children.length) {
      const empty = make('p', 'catalog-unavailable', 'TMDb respondió, pero no hay títulos disponibles en esta categoría ahora.');
      container.appendChild(empty);
    }
    if (status) status.hidden = true;
    applySort();
  }

  function applySort() {
    if (!sort || !container) return;
    const mode = sort.value;
    for (const grid of container.querySelectorAll('.media-grid')) {
      const cards = [...grid.children];
      if (mode === 'default') cards.sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
      else if (mode === 'rating') cards.sort((a, b) => Number(b.dataset.rating) - Number(a.dataset.rating));
      else if (mode === 'year') cards.sort((a, b) => Number(b.dataset.year) - Number(a.dataset.year));
      else cards.sort((a, b) => a.dataset.title.localeCompare(b.dataset.title, 'es'));
      cards.forEach(card => grid.appendChild(card));
    }
  }
  sort?.addEventListener('change', applySort);

  async function load() {
    if (!container) return;
    try {
      const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        const code = data?.code;
        const message = code === 'TMDB_NOT_CONFIGURED'
          ? 'El catálogo necesita la credencial de TMDb configurada como secreto en el servidor. El buscador por título sigue disponible.'
          : `No se pudo obtener el catálogo de TMDb${response.status ? ` (HTTP ${response.status})` : ''}. No se muestran resultados inventados; puedes reintentarlo más tarde.`;
        throw new Error(message);
      }
      render(data);
    } catch (error) {
      container?.replaceChildren();
      if (status) {
        status.textContent = String(error?.message || 'El catálogo no está disponible.').slice(0, 400);
        status.hidden = false;
      }
    }
  }
  load();
})();
