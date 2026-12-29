/* Catálogos /movies, /tv y /anime: sólo pinta listas devueltas por /api/catalog.
   Las tarjetas enlazan a las fichas limpias, que a su vez usan el buscador
   existente. No hay títulos, pósters ni resultados de demostración. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  // /catalog.html es la plantilla accesible también como asset directo; sin
  // esta rama quedaría mostrando indefinidamente «Consultando el catálogo».
  if (!['/movies', '/tv', '/anime', '/catalog.html'].includes(path)) return;
  const category = path === '/tv' ? 'tv' : path === '/anime' ? 'anime' : 'movies';
  // /catalog.html no tiene categoría propia: se comporta como Películas.
  const isTv = category === 'tv';
  const isAnime = category === 'anime';
  const tmdbType = isTv || isAnime ? 'tv' : 'movie';
  const label = isAnime ? 'Anime' : isTv ? 'Series' : 'Películas';

  // Modo plataforma (?provider=<id de TMDb>): la página muestra el catálogo
  // de ese servicio en esta categoría, igual que los accesos de la portada.
  // En anime no aplica (las plataformas enlazan a /anime sin provider).
  const PLATFORM_NAMES = {
    8: 'Netflix', 350: 'Apple TV+', 1899: 'Max', 337: 'Disney+', 9: 'Prime Video',
    15: 'Hulu', 531: 'Paramount+', 386: 'Peacock', 43: 'STARZ', 34: 'MGM+',
    73: 'Tubi', 526: 'AMC+', 11: 'MUBI', 99: 'Shudder', 258: 'Criterion',
    149: 'Movistar Plus+', 63: 'Filmin'
  };
  const providerRaw = new URLSearchParams(window.location.search).get('provider') || '';
  const providerId = /^\d{1,5}$/.test(providerRaw) ? Number(providerRaw) : null;
  const providerMode = providerId !== null && !isAnime;
  const platformName = providerMode ? (PLATFORM_NAMES[providerId] || `la plataforma ${providerId}`) : '';

  // Modo género (?genre=<id de TMDb>): se pide el discover de ese género, como
  // los «See all» de las referencias. Solo películas y series; el anime
  // conserva sus secciones habituales.
  const MOVIE_GENRES = [
    [28, 'Acción'], [12, 'Aventura'], [16, 'Animación'], [35, 'Comedia'], [80, 'Crimen'],
    [99, 'Documental'], [18, 'Drama'], [10751, 'Familia'], [14, 'Fantasía'], [36, 'Historia'],
    [27, 'Terror'], [10402, 'Música'], [9648, 'Misterio'], [10749, 'Romance'],
    [878, 'Ciencia ficción'], [53, 'Suspense'], [10752, 'Guerra'], [37, 'Western']
  ];
  const TV_GENRES = [
    [10759, 'Acción y aventura'], [16, 'Animación'], [35, 'Comedia'], [80, 'Crimen'],
    [99, 'Documental'], [18, 'Drama'], [10751, 'Familia'], [10762, 'Infantil'],
    [9648, 'Misterio'], [10765, 'Ciencia ficción y fantasía'], [10766, 'Telenovela'],
    [10767, 'Entrevistas'], [10768, 'Guerra y política'], [37, 'Western'],
    [10763, 'Noticias'], [10764, 'Reality']
  ];
  const genreList = isAnime ? [] : isTv ? TV_GENRES : MOVIE_GENRES;
  const genreRaw = new URLSearchParams(window.location.search).get('genre') || '';
  const genreCandidate = /^\d{1,5}$/.test(genreRaw) ? Number(genreRaw) : null;
  const genreEntry = genreCandidate !== null ? genreList.find(([id]) => id === genreCandidate) : undefined;
  const genreMode = !providerMode && Boolean(genreEntry);
  const genreId = genreMode ? genreEntry[0] : null;
  const genreName = genreMode ? genreEntry[1] : '';

  const CONFIG = {
    movies: {
      lead: 'Explora películas populares, próximos estrenos y tendencias con información real de TMDb. Abre una tarjeta para ver su ficha y buscar torrents.',
      badge: 'Top 10 · #1 in Movies',
      heroFrom: ['popularMovies', 'trending'],
      sections: [
        ['trending', 'Top 10 Movies Today'],
        ['popularMovies', 'Popular Movies'],
        ['upcoming', 'In Theaters']
      ]
    },
    tv: {
      lead: 'Explora series populares, mejor valoradas y los nuevos episodios de la semana con información real de TMDb. Abre una tarjeta para ver su ficha y buscar torrents.',
      badge: 'Hot pick · #1 in Series',
      heroFrom: ['trendingTv', 'popularTv', 'topRatedTv'],
      sections: [
        ['trendingTv', 'Top 10 TV Shows Today'],
        ['popularTv', 'Popular Series'],
        ['airingNow', 'New Episodes This Week'],
        ['topRatedTv', 'Series mejor valoradas']
      ]
    },
    anime: {
      lead: 'Anime en emisión y las series de animación más populares, con información real de TMDb. Abre una tarjeta para ver su ficha y buscar torrents.',
      badge: 'Hot pick · #1 in Anime',
      heroFrom: ['popularAnime', 'airingNow', 'trendingTv'],
      sections: [
        ['popularAnime', 'Top 10 Anime'],
        ['airingNow', 'Airing Now'],
        ['trendingTv', 'Trending Anime']
      ]
    }
  }[category];

  const title = document.getElementById('catalog-title');
  const lead = document.getElementById('catalog-lead');
  const breadcrumb = document.getElementById('catalog-breadcrumb');
  const kicker = document.getElementById('catalog-kicker');
  const hero = document.getElementById('catalog-hero');
  const container = document.getElementById('catalog-sections');
  const status = document.getElementById('catalog-status');
  const sectionTitle = document.getElementById('catalog-section-title');
  const sectionDescription = document.getElementById('catalog-section-description');
  const genresBox = document.getElementById('catalog-genres');
  const sort = document.getElementById('catalog-sort');

  document.title = providerMode
    ? `${platformName} · ${label} · Torrent Pro`
    : genreMode ? `${genreName} · ${label} · Torrent Pro` : `${label} · Torrent Pro`;
  if (title) title.textContent = providerMode
    ? `${platformName} en ${label}`
    : genreMode ? `${genreName} en ${label}` : label;
  if (lead) lead.textContent = providerMode
    ? `${isTv ? 'Series' : 'Películas'} disponibles en ${platformName} según TMDb, ordenadas por popularidad. Abre una tarjeta para ver su ficha y buscar torrents.`
    : genreMode
      ? `${isTv ? 'Series' : 'Películas'} de ${genreName} según TMDb, ordenadas por popularidad. Abre una tarjeta para ver su ficha y buscar torrents.`
      : CONFIG.lead;
  if (breadcrumb) breadcrumb.textContent = label;
  if (kicker) kicker.textContent = 'CATÁLOGO EN DIRECTO · TMDb';
  for (const link of document.querySelectorAll('[data-category-link]')) {
    const active = link.dataset.categoryLink === category;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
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
  const backdropSources = item => [
    safeUrl(item.backdropUrl), tmdbImage('w1280', item.backdropPath)
  ].filter(Boolean);
  const posterSources = item => [
    safeUrl(item.posterUrl), tmdbImage('w500', item.posterPath),
    safeUrl(item.backdropUrl), tmdbImage('w780', item.backdropPath)
  ].filter(Boolean);
  const applyImage = (image, rawSources) => {
    const sources = [...new Set(rawSources.filter(Boolean))];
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
      overview: typeof raw.overview === 'string' ? raw.overview.trim().slice(0, 400) : '',
      posterUrl: raw.posterUrl || '',
      posterPath: raw.posterPath || '',
      backdropUrl: raw.backdropUrl || '',
      backdropPath: raw.backdropPath || ''
    };
  };

  // Las fichas de serie/anime abren su tabla del primer episodio
  // (?season=1&episode=1), igual que la ficha de referencia por episodio.
  const detailHref = item => item.type === 'tv'
    ? `/torrent/tv/${item.id}?auto=1&season=1&episode=1`
    : `/torrent/movie/${item.id}?auto=1`;

  /* Destacado con fondo, como la portada de la referencia: la primera obra de
     la sección principal, con su año, valoración, sinopsis y acceso a ficha. */
  function renderHero(candidates, badgeText = CONFIG.badge) {
    if (!hero) return;
    const pick = (Array.isArray(candidates) ? candidates : [])
      .map(items => (Array.isArray(items) ? items : []))
      .flat()
      .map(normalize)
      .filter(Boolean)[0];
    if (!pick) { hero.hidden = true; hero.replaceChildren(); return; }
    const sources = backdropSources(pick);
    if (!sources.length) { hero.hidden = true; hero.replaceChildren(); return; }
    hero.replaceChildren();
    hero.hidden = false;
    const media = make('div', 'catalog-hero-media');
    const image = make('img');
    image.alt = `Fondo de ${pick.title}`;
    image.loading = 'eager';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    applyImage(image, sources);
    media.appendChild(image);
    hero.appendChild(media);
    hero.appendChild(make('div', 'catalog-hero-shade'));

    const body = make('div', 'catalog-hero-body');
    body.appendChild(make('p', 'catalog-hero-badge', badgeText));
    body.appendChild(make('h2', 'catalog-hero-title', pick.title));
    const meta = make('p', 'catalog-hero-meta');
    if (pick.year) meta.appendChild(make('span', 'is-year', String(pick.year)));
    if (pick.rating) meta.appendChild(make('span', 'is-rating', `★ ${pick.rating.toFixed(1)}`));
    meta.appendChild(make('span', '', pick.type === 'tv' ? 'Series' : 'Película'));
    body.appendChild(meta);
    if (pick.overview) body.appendChild(make('p', 'catalog-hero-overview', pick.overview));
    const actions = make('div', 'catalog-hero-actions');
    const cta = make('a', 'xp-button', 'Ver ficha y torrents');
    cta.href = detailHref(pick);
    actions.appendChild(cta);
    body.appendChild(actions);
    hero.appendChild(body);
  }

  function buildCard(raw) {
    const item = normalize(raw);
    if (!item) return null;
    const card = make('a', 'media-card');
    card.href = detailHref(item);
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
    applyImage(image, posterSources(item));
    media.appendChild(image);
    if (item.rating > 0) media.appendChild(make('span', 'media-card-rating', `★ ${item.rating.toFixed(1)}`));
    media.appendChild(make('span', 'media-card-type', item.type === 'tv' ? 'Serie' : 'Película'));
    card.appendChild(media);
    const body = make('span', 'media-card-body');
    body.appendChild(make('span', 'media-card-facts'));
    const facts = body.querySelector('.media-card-facts');
    if (item.year) facts.appendChild(make('span', 'is-year', String(item.year)));
    if (item.rating > 0) facts.appendChild(make('span', 'is-rating', item.rating.toFixed(1)));
    body.appendChild(make('span', 'media-card-title', item.title));
    if (item.date) body.appendChild(make('span', 'media-card-meta', item.date.slice(0, 10)));
    body.appendChild(make('span', 'media-card-cta', 'Ver ficha y torrents'));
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
    renderHero((Array.isArray(CONFIG.heroFrom) ? CONFIG.heroFrom : [CONFIG.heroFrom])
      .map(key => sections[key]));
    for (const [key, heading] of CONFIG.sections) renderSection(key, heading, sections[key]);
    if (!container.children.length) {
      const empty = make('p', 'catalog-unavailable', 'TMDb respondió, pero no hay títulos disponibles en esta categoría ahora.');
      container.appendChild(empty);
    } else if (sectionTitle) {
      sectionTitle.textContent = 'Explorar';
      if (sectionDescription) sectionDescription.textContent = `${container.querySelectorAll('.media-card').length} títulos de TMDb en esta categoría.`;
    }
    if (status) status.hidden = true;
    applySort();
  }

  // En modo plataforma la respuesta trae una sola lista (`items`): destacado
  // con el nombre del servicio y una sección con esos títulos reales.
  function renderProvider(data) {
    if (!container) return;
    container.replaceChildren();
    const items = Array.isArray(data?.items) ? data.items : [];
    renderHero([items], platformName);
    renderSection('provider', `${isTv ? 'Series' : 'Películas'} en ${platformName}`, items);
    if (!container.children.length) {
      container.appendChild(make('p', 'catalog-unavailable', `TMDb no devuelve títulos disponibles en ${platformName} en esta categoría ahora mismo.`));
    } else if (sectionTitle) {
      sectionTitle.textContent = 'Explorar';
      if (sectionDescription) sectionDescription.textContent = `${container.querySelectorAll('.media-card').length} títulos de ${platformName} en esta categoría.`;
    }
    if (status) status.hidden = true;
    applySort();
  }

  // En modo género la respuesta trae una sola lista (`items`): destacado con
  // el nombre del género y una sección con esos títulos reales.
  function renderGenre(data) {
    if (!container) return;
    container.replaceChildren();
    const items = Array.isArray(data?.items) ? data.items : [];
    renderHero([items], genreName);
    renderSection('genre', `${genreName} en ${label}`, items);
    if (!container.children.length) {
      container.appendChild(make('p', 'catalog-unavailable', `TMDb no devuelve títulos de ${genreName} en esta categoría ahora mismo.`));
    } else if (sectionTitle) {
      sectionTitle.textContent = 'Explorar';
      if (sectionDescription) sectionDescription.textContent = `${container.querySelectorAll('.media-card').length} títulos de ${genreName} en esta categoría.`;
    }
    if (status) status.hidden = true;
    applySort();
  }

  // Pastillas de género de la propia categoría (enlaces normales ?genre=<id>).
  // El anime no las muestra: su grilla sigue siendo la de siempre.
  function renderGenrePills() {
    if (!genresBox || isAnime) return;
    genresBox.replaceChildren();
    const all = make('a', 'catalog-genre-pill' + (!genreMode && !providerMode ? ' is-active' : ''), 'Todos');
    all.href = window.location.pathname;
    if (!genreMode && !providerMode) all.setAttribute('aria-current', 'true');
    genresBox.appendChild(all);
    for (const [id, name] of genreList) {
      const active = genreMode && genreId === id;
      const pill = make('a', 'catalog-genre-pill' + (active ? ' is-active' : ''), name);
      pill.href = `?genre=${id}`;
      if (active) pill.setAttribute('aria-current', 'true');
      genresBox.appendChild(pill);
    }
    genresBox.hidden = false;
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
    renderGenrePills();
    try {
      const catalogUrl = providerMode
        ? `/api/catalog?type=${tmdbType}&provider=${providerId}`
        : genreMode
          ? `/api/catalog?type=${tmdbType}&genre=${genreId}`
          : '/api/catalog';
      const response = await fetch(catalogUrl, { headers: { Accept: 'application/json' } });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        const code = data?.code;
        const message = code === 'TMDB_NOT_CONFIGURED'
          ? 'El catálogo necesita la credencial de TMDb configurada como secreto en el servidor. El buscador por título sigue disponible.'
          : `No se pudo obtener el catálogo de TMDb${response.status ? ` (HTTP ${response.status})` : ''}. No se muestran resultados inventados; puedes reintentarlo más tarde.`;
        throw new Error(message);
      }
      if (providerMode) renderProvider(data);
      else if (genreMode) renderGenre(data);
      else render(data);
    } catch (error) {
      container?.replaceChildren();
      if (hero) { hero.hidden = true; hero.replaceChildren(); }
      if (status) {
        status.textContent = String(error?.message || 'El catálogo no está disponible.').slice(0, 400);
        status.hidden = false;
      }
      // Sin datos no se deja el titular de carga ni pastillas que llevan a
      // otra consulta igualmente fallida: el estado vacío explica qué pasa.
      if (sectionTitle) sectionTitle.textContent = 'Catálogo no disponible';
      if (sectionDescription) sectionDescription.textContent = 'El buscador por título sigue funcionando sin catálogo.';
      if (genresBox) {
        genresBox.replaceChildren();
        genresBox.hidden = true;
      }
    }
  }
  load();
})();
