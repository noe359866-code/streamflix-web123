/* Catálogo de portada de Torrent Pro. Las secciones y el hero usan datos reales
 * de TMDb; las tarjetas con identidad enlazan a sus fichas limpias. Los controles
 * explícitos de búsqueda conservan el buscador existente y las filas sus controles. */
(() => {
  'use strict';

  const TMDB = 'https://image.tmdb.org/t/p/';
  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const isHomeRoute = currentPath === '/' || currentPath === '/index.html';
  // La plantilla se comparte con /search y las fichas. Esta clase evita que el
  // hero parpadee en esas rutas antes de que sus scripts marquen el body.
  if (isHomeRoute) document.body?.classList.add('is-home-page');

  // TMDB devuelve `poster_path` y `backdrop_path` con una `/` inicial.
  // No la duplicemos al construir las URLs de respaldo.
  const img = (size, path) => {
    const clean = String(path || '').replace(/^\/+/, '');
    return clean ? `${TMDB}${size}/${clean}` : null;
  };

  /* Catálogo en directo: este módulo no incluye datos de demostración;
     las listas llegan de GET /api/catalog (proxy TMDB del servidor). */
  const SECTION_IDS = ['cat-tendencias', 'cat-peliculas', 'cat-series', 'cat-anime', 'cat-proximos', 'cat-netflix', 'cat-disneyplus'];
  const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const MONTHS_SHORT_LOWER = MONTHS_SHORT.map(month => month.toLowerCase());

  function parseIsoDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
    const [year, month, day] = iso.split('-').map(Number);
    return { year, month, day };
  }

  function shortDate(iso) {
    const parsed = parseIsoDate(iso);
    return parsed && MONTHS_SHORT[parsed.month - 1] ? `${MONTHS_SHORT[parsed.month - 1]} ${parsed.year}` : 'Sin fecha';
  }

  function fullDate(iso) {
    const parsed = parseIsoDate(iso);
    return parsed && MONTHS_SHORT_LOWER[parsed.month - 1] ? `${parsed.day} ${MONTHS_SHORT_LOWER[parsed.month - 1]} ${parsed.year}` : 'Sin fecha';
  }

  /* «Seguir explorando»: historial de obras buscadas, guardado solo en
     este dispositivo por torrent-search.js (misma clave) y leído aquí. */
  const RECENT_KEY = 'tp-recent-works-v1';
  let catalogFilter = 'all';
  let refreshMobileNavigation = () => {};

  function isSafeRecentUrl(value) {
    if (typeof value !== 'string' || value.length > 400) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password
        && ['image.tmdb.org', 'openposterdb.com', 'images.metahub.space'].includes(url.hostname);
    } catch { return false; }
  }

  function readRecents() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(entry => entry && typeof entry === 'object'
        && typeof entry.t === 'string' && entry.t.trim()
        && (entry.type === 'movie' || entry.type === 'series')).slice(0, 12);
    } catch { return []; }
  }

  /* Insignia para próximos estrenos: «Estreno 15 ene». */
  function releaseBadgeText(iso) {
    const parsed = parseIsoDate(iso);
    return parsed && MONTHS_SHORT_LOWER[parsed.month - 1] ? `Estreno ${parsed.day} ${MONTHS_SHORT_LOWER[parsed.month - 1]}` : null;
  }

  function toCardItem(raw, wide, options = {}) {
    return {
      t: String(raw.title || 'Sin título'),
      r: Number(raw.rating) > 0 ? Number(raw.rating) : null,
      y: raw.year || parseIsoDate(raw.date)?.year || '',
      type: raw.type === 'tv' ? 'series' : 'movie',
      date: raw.date || null,
      tmdb: raw.id,
      poster: raw.posterPath || null,
      backdrop: raw.backdropPath || null,
      posterUrl: raw.posterUrl || null,
      backdropUrl: raw.backdropUrl || null,
      overview: String(raw.overview || '').trim().slice(0, 1200),
      wide: Boolean(wide),
      upcoming: Boolean(options.upcoming),
      lastEpisode: raw.lastEpisode && Number.isSafeInteger(raw.lastEpisode.season) && Number.isSafeInteger(raw.lastEpisode.episode)
        ? { season: raw.lastEpisode.season, episode: raw.lastEpisode.episode, airDate: raw.lastEpisode.airDate || null }
        : null
    };
  }

  const typeLabel = type => (type === 'series' ? 'Serie' : 'Película');

  // Las tarjetas con identidad TMDb abren la ruta de ficha real. El ID se
  // valida igual que en la API para no crear rutas inventadas desde el historial.
  function detailPathFor(item) {
    const type = item?.type === 'series' || item?.type === 'tv' ? 'tv'
      : item?.type === 'movie' ? 'movie' : '';
    const rawId = item?.tmdb;
    if (!type || (typeof rawId !== 'number' && typeof rawId !== 'string')) return '';
    if (typeof rawId === 'string' && !/^\d+$/.test(rawId)) return '';
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) return '';
    return `/torrent/${type}/${id}`;
  }

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function ratingBadge(rating) {
    if (rating == null) return make('span', 'card-badge card-badge--none', 'Próximamente');
    const variant = rating >= 7 ? 'card-badge--ok' : rating >= 5 ? 'card-badge--warn' : 'card-badge--bad';
    const badge = make('span', `card-badge ${variant}`);
    badge.appendChild(make('span', 'star', '★'));
    badge.appendChild(make('span', '', rating.toFixed(1)));
    return badge;
  }

  /* ---------- Abrir una obra en el buscador cuando se solicita expresamente ---------- */
  function fireEvent(element, type) {
    const view = element.ownerDocument?.defaultView || window;
    const Ctor = view.Event || window.Event;
    if (Ctor) element.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true }));
  }

  function openInSearch(item) {
    const form = document.getElementById('ts-form');
    const nameInput = document.getElementById('ts-name');
    const tmdbInput = document.getElementById('ts-tmdb');
    const imdbInput = document.getElementById('ts-imdb');
    const seasonInput = document.getElementById('ts-season');
    const episodeInput = document.getElementById('ts-episode');
    if (!form || !nameInput) return;

    const type = item.type === 'series' ? 'series' : 'movie';
    // La URL se hace compartible sin interrumpir la búsqueda instantánea.
    // Al recargar, detail.js abre esa misma ficha por su ruta limpia.
    if (isHomeRoute && item.tmdb && window.history?.replaceState) {
      const tmdbType = type === 'series' ? 'tv' : 'movie';
      try { window.history.replaceState(null, '', `/torrent/${tmdbType}/${encodeURIComponent(String(item.tmdb))}`); } catch { /* el buscador sigue igual */ }
    }
    const radio = form.querySelector(`input[name="ts-type"][value="${type}"]`);
    if (radio && !radio.checked) {
      radio.checked = true;
      fireEvent(radio, 'change');
    }
    nameInput.value = String(item.title || item.t || '').slice(0, 120);
    if (tmdbInput) tmdbInput.value = item.tmdb ? String(item.tmdb) : '';
    if (imdbInput) imdbInput.value = '';
    if (seasonInput) seasonInput.value = '1';
    if (episodeInput) episodeInput.value = '1';

    // En los accesos explícitos al buscador, si la obra trae su ficha (ID de
    // TMDB), se pinta al instante —sinopsis arriba— y los torrents llegan
    // automáticamente debajo. Sin ficha, se baja al panel como siempre.
    if (item.tmdb) {
      try {
        const view = document.defaultView || window;
        if (view && typeof view.CustomEvent === 'function') {
          view.dispatchEvent(new view.CustomEvent('tp:preview-work', {
            detail: {
              title: String(item.title || item.t || ''),
              type,
              tmdb: item.tmdb,
              year: item.year || item.y || '',
              date: item.date || '',
              overview: String(item.overview || ''),
              posterUrl: item.posterUrl || '',
              posterPath: item.poster || '',
              backdropUrl: item.backdropUrl || '',
              backdropPath: item.backdrop || '',
              logoPath: item.logoPath || ''
            }
          }));
        }
      } catch { /* sin ficha instantánea: la búsqueda sigue igual */ }
    } else {
      const target = document.getElementById('torrent-search');
      if (target && typeof target.scrollIntoView === 'function') {
        try { target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }); } catch { /* sin scroll */ }
      }
    }
    fireEvent(form, 'submit');
  }


  /* OpenPosterDB primero; si una imagen falla, se prueba la siguiente
     fuente (respaldo TMDB) y solo se oculta la imagen si ninguna carga. */
  function applyImage(image, sources) {
    const list = [...new Set(sources.filter(Boolean))];
    if (!list.length) {
      image.hidden = true;
      return;
    }
    let index = 0;
    image.onerror = () => {
      index++;
      if (index < list.length) {
        image.src = list[index];
      } else {
        image.onerror = null;
        image.hidden = true;
        image.removeAttribute('src');
      }
    };
    image.hidden = false;
    image.src = list[0];
  }

  /* ---------- Hero en carrusel ---------- */
  function showHeroFallback() {
    const hero = document.getElementById('hero');
    const fallback = document.getElementById('hero-fallback');
    const track = document.getElementById('hero-track');
    if (hero) hero.hidden = false;
    if (track) track.replaceChildren();
    for (const id of ['hero-prev', 'hero-next', 'hero-dots']) {
      const node = document.getElementById(id);
      if (node) node.hidden = true;
    }
    if (fallback) fallback.hidden = false;
  }

  function buildHero(items) {
    const track = document.getElementById('hero-track');
    const dotsBox = document.getElementById('hero-dots');
    const hero = document.getElementById('hero');
    if (!track || !dotsBox) { showHeroFallback(); return; }
    if (!items?.length) { showHeroFallback(); return; }
    const fallback = document.getElementById('hero-fallback');
    if (fallback) fallback.hidden = true;
    for (const id of ['hero-prev', 'hero-next', 'hero-dots']) {
      const node = document.getElementById(id);
      if (node) node.hidden = false;
    }

    const slides = [];
    const dots = [];
    items.forEach((item, index) => {
      const slide = make('article', 'hero-slide');
      slide.setAttribute('aria-roledescription', 'slide');
      slide.setAttribute('aria-label', `${index + 1} de ${items.length}: ${item.title}`);
      slide.setAttribute('aria-hidden', index === 0 ? 'false' : 'true');

      const bg = make('img', 'hero-bg');
      applyImage(bg, [
        item.backdropUrl,
        item.backdrop ? img('w1280', item.backdrop) : null,
        item.posterUrl,
        item.poster ? img('w780', item.poster) : null
      ]);
      bg.alt = '';
      bg.loading = index === 0 ? 'eager' : 'lazy';
      bg.decoding = 'async';
      bg.referrerPolicy = 'no-referrer';
      slide.appendChild(bg);
      slide.appendChild(make('div', 'hero-shade'));

      const content = make('div', 'hero-content wrap');
      const textBox = make('div', 'hero-text');
      const badges = make('div', 'hero-badges');
      const rating = make('span', 'hero-badge hero-badge--rating');
      rating.appendChild(make('span', 'star', '★'));
      rating.appendChild(make('span', '', item.rating.toFixed(1)));
      badges.appendChild(rating);
      badges.appendChild(make('span', 'hero-badge hero-badge--type', typeLabel(item.type)));
      if (item.year) badges.appendChild(make('span', 'hero-badge hero-badge--year', String(item.year)));
      for (const genre of (Array.isArray(item.genres) ? item.genres : []).slice(0, 2)) {
        badges.appendChild(make('span', 'hero-badge hero-badge--genre', genre));
      }
      textBox.appendChild(badges);
      // Logo de la película cuando TMDB lo trae; el
      // título de texto queda para lectores de pantalla y sin logo.
      if (item.logoPath) {
        const logo = make('img', 'hero-logo');
        logo.src = img('w500', item.logoPath.replace(/^\//, ''));
        logo.alt = '';
        logo.loading = index === 0 ? 'eager' : 'lazy';
        logo.decoding = 'async';
        logo.referrerPolicy = 'no-referrer';
        textBox.appendChild(logo);
      }
      textBox.appendChild(make('h2', item.logoPath ? 'hero-title sr-only' : 'hero-title', item.title));
      textBox.appendChild(make('p', 'hero-overview', item.overview));

      const actions = make('div', 'hero-actions');
      const cta = make('button', 'hero-cta');
      cta.type = 'button';
      cta.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 5 11 7-11 7V5Z" fill="currentColor"/></svg>';
      cta.appendChild(make('span', '', 'Buscar torrents'));
      cta.addEventListener('click', () => openInSearch(item));
      // Este CTA explícito sigue la búsqueda; el póster y «Ver ficha» usan
      // su enlace real en lugar de simularla.
      actions.appendChild(cta);
      const more = make('a', 'hero-more');
      const detailPath = detailPathFor(item);
      more.href = detailPath || '#torrent-search';
      more.setAttribute('aria-label', detailPath ? `Ver ficha de ${item.title}` : `Buscar torrents de ${item.title}`);
      more.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v6M12 7.5v.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      more.appendChild(make('span', '', detailPath ? 'Ver ficha' : 'Buscar torrents'));
      if (!detailPath) more.addEventListener('click', event => { event.preventDefault(); openInSearch(item); });
      actions.appendChild(more);
      textBox.appendChild(actions);

      // El póster se conserva en las fichas y tarjetas; no tapa el
      // titular ni reduce el espacio de la sinopsis.
      content.appendChild(textBox);
      slide.appendChild(content);
      track.appendChild(slide);
      slides.push(slide);

      const dot = make('button', 'hero-dot');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Ir al destacado ${index + 1}: ${item.title}`);
      if (index === 0) dot.setAttribute('aria-current', 'true');
      dot.addEventListener('click', () => { show(index); restart(); });
      dotsBox.appendChild(dot);
      dots.push(dot);
    });

    let current = 0;
    let timer = null;
    function show(index) {
      current = (index + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        const active = i === current;
        slide.classList.toggle('is-active', active);
        slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      });
      dots.forEach((dot, i) => {
        dot.classList.toggle('is-active', i === current);
        if (i === current) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
    }
    function stop() {
      if (timer) { window.clearInterval(timer); timer = null; }
    }
    function restart() {
      stop();
      if (reducedMotion || slides.length < 2) return;
      timer = window.setInterval(() => {
        if (document.hidden) return;
        show(current + 1);
      }, 6000);
    }

    show(0);
    restart();

    const prev = document.getElementById('hero-prev');
    const next = document.getElementById('hero-next');
    prev?.addEventListener('click', () => { show(current - 1); restart(); });
    next?.addEventListener('click', () => { show(current + 1); restart(); });

    if (hero) {
      hero.addEventListener('mouseenter', stop);
      hero.addEventListener('mouseleave', restart);
      hero.addEventListener('focusin', stop);
      hero.addEventListener('focusout', restart);
    }
    window.addEventListener('pagehide', stop);
  }

  /* Proveedores reales de TMDb para los destacados. Son metadatos de
     streaming, no fuentes de torrents; se muestran como una fila visual. */
  function buildProviderStrip(items) {
    const section = document.getElementById('provider-section');
    const track = document.getElementById('provider-track');
    if (!section || !track) return;
    const providers = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      for (const provider of Array.isArray(item?.providers) ? item.providers : []) {
        if (!provider || typeof provider.name !== 'string' || !provider.name.trim()) continue;
        if (typeof provider.logoPath !== 'string' || !provider.logoPath.startsWith('/')) continue;
        const name = provider.name.trim();
        if (!providers.has(name)) providers.set(name, { ...provider, name });
      }
    }
    track.replaceChildren();
    section.hidden = providers.size === 0;
    for (const provider of providers.values()) {
      const tile = make('div', 'provider-tile');
      tile.title = `${provider.name}: disponible en los destacados`;
      const logo = make('img', 'provider-logo');
      const src = img('w154', provider.logoPath.replace(/^\/+/, ''));
      if (src) logo.src = src;
      logo.alt = '';
      logo.loading = 'lazy';
      logo.decoding = 'async';
      logo.referrerPolicy = 'no-referrer';
      tile.appendChild(logo);
      tile.appendChild(make('span', 'provider-name', provider.name));
      track.appendChild(tile);
    }
  }

  /* ---------- Tarjetas y filas ---------- */
  function buildCard(item) {
    const li = make('li', item.wide ? 'is-wide' : 'is-poster');
    li.dataset.type = item.type;
    li.dataset.year = String(item.y);
    li.dataset.rating = item.r == null ? '0' : String(item.r);
    li.dataset.title = item.t.toLowerCase();
    const href = detailPathFor(item);
    const card = make(href ? 'a' : 'button', `${item.wide ? 'card card--wide' : 'card card--poster'}${href ? '' : ' card--unavailable'}`);
    // Las series/anime abren la tabla de su primer episodio.
    const isSeries = item.type === 'tv' || item.type === 'series';
    // Con último episodio se abre ese; sin él, el primero de la temporada 1.
    const episodeLink = item.lastEpisode
      ? `&season=${item.lastEpisode.season}&episode=${item.lastEpisode.episode}`
      : isSeries ? '&season=1&episode=1' : '';
    if (href) card.href = `${href}?auto=1${episodeLink}`;
    else {
      card.type = 'button';
      card.disabled = true;
    }
    card.setAttribute('aria-label', href
      ? `Ver ficha y buscar torrents de ${item.t}${item.y ? ` (${item.y})` : ''}`
      : `${item.t} (${item.y || 'sin año'}): ficha no disponible`);

    const media = make('span', 'card-media');
    const image = make('img');
    applyImage(image, item.wide
      ? [item.backdropUrl, item.backdrop ? img('w780', item.backdrop) : null, item.posterUrl, item.poster ? img('w500', item.poster) : null]
      : [item.posterUrl, item.poster ? img('w500', item.poster) : null, item.backdropUrl, item.backdrop ? img('w780', item.backdrop) : null]);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    media.appendChild(image);

    if (item.wide) {
      const badges = make('span', 'card-wide-badges');
      const release = item.upcoming ? releaseBadgeText(item.date) : null;
      if (release) badges.appendChild(make('span', 'card-badge card-badge--release', release));
      badges.appendChild(ratingBadge(item.r));
      badges.appendChild(make('span', 'card-badge card-badge--torrents', href ? 'Ficha' : 'Sin ficha'));
      media.appendChild(badges);
      media.appendChild(make('span', 'card-shade'));
      const body = make('span', 'card-body');
      const meta = make('span', 'card-meta');
      meta.appendChild(make('span', 'card-typechip', typeLabel(item.type)));
      if (item.lastEpisode) {
        // Fila «Series al día»: el episodio sustituye al año de estreno.
        meta.appendChild(make('span', 'card-metasep', `• T${item.lastEpisode.season} E${item.lastEpisode.episode}`));
        const aired = fullDate(item.lastEpisode.airDate);
        if (aired) meta.appendChild(make('span', 'card-date', aired));
      } else {
        meta.appendChild(make('span', 'card-metasep', `• ${item.y} • ${fullDate(item.date)}`));
      }
      body.appendChild(meta);
      body.appendChild(make('span', 'card-title', item.t));
      const cta = make('span', 'card-cta');
      cta.appendChild(make('span', 'card-cta-icon', href ? '→' : '—'));
      cta.appendChild(make('span', '', href ? 'Ver ficha y torrents' : 'Ficha no disponible'));
      body.appendChild(cta);
      media.appendChild(body);
      card.appendChild(media);
    } else {
      // Tarjeta de póster limpia: la información va bajo el título en una
      // sola línea (★ nota · año · tipo), no encima de la carátula.
      card.appendChild(media);
      card.appendChild(make('span', 'card-title', item.t));
      const meta = make('span', 'card-meta');
      const parts = [];
      if (item.lastEpisode) {
        // Fila «Series al día»: manda el último episodio emitido, no el año.
        parts.push({ text: `T${item.lastEpisode.season} E${item.lastEpisode.episode}`, cls: 'card-episode' });
        const aired = fullDate(item.lastEpisode.airDate);
        if (aired) parts.push({ text: aired, cls: 'card-date' });
      } else {
        if (item.r != null) {
          const variant = item.r >= 7 ? 'ok' : item.r >= 5 ? 'warn' : 'bad';
          parts.push({ text: `★ ${item.r.toFixed(1)}`, cls: `card-score card-score--${variant}` });
        }
        if (item.y) parts.push({ text: String(item.y), cls: 'card-year' });
        parts.push({ text: typeLabel(item.type), cls: 'card-kind' });
        const release = item.upcoming ? releaseBadgeText(item.date) : '';
        if (release) parts.push({ text: release, cls: 'card-release' });
      }
      parts.forEach((part, index) => {
        if (index > 0) meta.appendChild(make('span', 'card-metadot', ' · '));
        meta.appendChild(make('span', part.cls, part.text));
      });
      card.appendChild(meta);
    }
    // Con identidad TMDb, la pulsación abre la ficha con `auto=1` y la ficha
    // inicia la consulta. Sin ID válido la tarjeta queda desactivada: nunca
    // inicia una búsqueda ni crea una ruta inventada.
    li.appendChild(card);
    return li;
  }

  // ---------- Esqueletos de carga ----------
  // Se pintan antes de pedir /api/catalog y se retiran en cuanto llegan las
  // tarjetas reales (o el aviso de error), para no dejar huecos fantasma.
  const SKELETON_CARDS = 6;

  function clearRowSkeletons() {
    for (const node of document.querySelectorAll('#catalog-rows .row-skeleton')) node.remove();
    const container = document.getElementById('catalog-rows');
    if (container) container.removeAttribute('aria-busy');
  }

  function showRowSkeletons() {
    const container = document.getElementById('catalog-rows');
    if (!container) return;
    container.setAttribute('aria-busy', 'true');
    for (const track of container.querySelectorAll('.row-track')) {
      if (track.children.length) continue;
      const fragment = document.createDocumentFragment();
      for (let index = 0; index < SKELETON_CARDS; index += 1) {
        const item = document.createElement('li');
        item.className = 'row-skeleton';
        item.setAttribute('aria-hidden', 'true');
        const media = document.createElement('span');
        media.className = 'row-skeleton-media';
        const line = document.createElement('span');
        line.className = 'row-skeleton-line';
        const shortLine = document.createElement('span');
        shortLine.className = 'row-skeleton-line is-short';
        item.append(media, line, shortLine);
        fragment.appendChild(item);
      }
      track.appendChild(fragment);
    }
  }

  /* Oculta las filas de datos que se han quedado sin tarjetas: en la ficha
   * (donde el catálogo no se carga) y cuando /api/catalog falla, las cabeceras
   * asomaban vacías con el recuento «–» del HTML. Las filas estáticas, como
   * Plataformas, no tienen pista y se quedan como están. */
  function hideEmptyRows() {
    for (const section of document.querySelectorAll('.catalog-row')) {
      const track = section.querySelector('.row-track, .top10-track, .recent-track');
      if (!track) continue;
      if (track.querySelector('li:not(.row-skeleton)')) continue;
      section.hidden = true;
    }
  }

  function buildRows(sections) {
    clearRowSkeletons();
    // Las cabeceras de fila viven en el HTML (anclas válidas sin JS);
    // aquí solo se rellenan las tarjetas y se cablean las flechas.
    const ordered = [
      ['cat-tendencias', sections.trending, 5],
      ['cat-peliculas', sections.popularMovies, 0],
      ['cat-series', sections.topRatedTv, 0],
      ['cat-anime', sections.popularAnime, 0],
      ['cat-proximos', sections.upcoming, 0, true],
      ['cat-cines', sections.nowPlaying, 0],
      ['cat-emision', sections.airingNow, 0],
      ['cat-aclamadas', sections.topRatedMovies, 0],
      ['cat-netflix', sections.popularNetflix, 0],
      ['cat-disneyplus', sections.popularDisney, 0]
    ];
    for (const [id, rawItems, skip, upcoming] of ordered) {
      const section = document.getElementById(id);
      const track = section?.querySelector('.row-track');
      if (!section || !track) continue;

      const items = (Array.isArray(rawItems) ? rawItems.slice(skip) : []);
      if (!items.length) {
        // Sin datos reales la fila no se publica: nada de «0» ni de huecos.
        section.hidden = true;
        continue;
      }
      const count = section.querySelector('.row-count');
      if (count) count.textContent = String(items.length);

      // La pista se vacía antes de pintar: así se van los esqueletos y una
      // recarga no duplica tarjetas.
      track.replaceChildren();
      items.forEach((raw, index) => track.appendChild(buildCard(toCardItem(raw, index < 4, { upcoming: Boolean(upcoming) }))));

      const heading = section.querySelector('h2')?.textContent?.trim() || id;
      const page = direction => {
        if (typeof track.scrollBy !== 'function') return;
        track.scrollBy({ left: direction * Math.max(320, (track.clientWidth || 640) * 0.85), behavior: reducedMotion ? 'auto' : 'smooth' });
      };
      for (const arrow of section.querySelectorAll('.row-arrow')) {
        const direction = arrow.dataset.dir === '-1' ? -1 : 1;
        arrow.setAttribute('aria-label', `Desplazar ${heading} hacia ${direction < 0 ? 'atrás' : 'adelante'}`);
        arrow.addEventListener('click', () => page(direction));
      }
    }
  }

  /* Cablea las flechas de una fila para desplazar su pista. */
  function wireRowArrows(section, track) {
    if (!section || !track || track.dataset.arrowsWired) return;
    track.dataset.arrowsWired = 'true';
    const heading = section.querySelector('h2')?.textContent?.trim() || 'catálogo';
    const page = direction => {
      if (typeof track.scrollBy !== 'function') return;
      track.scrollBy({ left: direction * Math.max(320, (track.clientWidth || 640) * 0.85), behavior: reducedMotion ? 'auto' : 'smooth' });
    };
    for (const arrow of section.querySelectorAll('.row-arrow')) {
      const direction = arrow.dataset.dir === '-1' ? -1 : 1;
      arrow.setAttribute('aria-label', `Desplazar ${heading} hacia ${direction < 0 ? 'atrás' : 'adelante'}`);
      arrow.addEventListener('click', () => page(direction));
    }
  }

  /* Top 10 de las tendencias devueltas por TMDb. */
  function buildTop10(rawItems) {
    const section = document.getElementById('cat-top10');
    const track = section?.querySelector('.top10-track');
    if (!section || !track) return;
    const items = (Array.isArray(rawItems) ? rawItems.slice(0, 10) : []);
    if (!items.length) return;
    const count = section.querySelector('.row-count');
    if (count) count.textContent = String(items.length);
    items.forEach((raw, index) => {
      const cardItem = toCardItem(raw, false);
      const li = buildCard(cardItem);
      const rank = make('span', 'top10-rank', String(index + 1));
      rank.setAttribute('aria-hidden', 'true');
      // El numeral se ancla al póster: nunca puede tapar título o fecha.
      const media = li.querySelector('.card-media');
      if (media) media.appendChild(rank);
      else li.appendChild(rank);
      const card = li.querySelector('.card');
      if (card) card.setAttribute('aria-label', `Puesto ${index + 1} de ${items.length}: ${cardItem.t} (${cardItem.y}): ${card.tagName === 'A' ? 'Ver ficha y buscar torrents' : 'ficha no disponible'}`);
      track.appendChild(li);
    });
    section.hidden = catalogFilter !== 'all';
    wireRowArrows(section, track);
  }

  /* ---------- Seguir explorando: tarjetas del historial local ---------- */
  function buildRecentCard(entry) {
    const type = entry.type === 'series' ? 'series' : 'movie';
    const year = entry.y || '';
    const li = make('li', 'is-poster');
    li.dataset.type = type;
    li.dataset.year = String(year);
    li.dataset.rating = '0';
    li.dataset.title = entry.t.toLowerCase();
    const item = {
      title: entry.t,
      type,
      tmdb: entry.tmdb || '',
      posterUrl: isSafeRecentUrl(entry.poster) ? entry.poster : '',
      poster: ''
    };
    const href = detailPathFor(item);
    const card = make(href ? 'a' : 'button', `card card--poster${href ? '' : ' card--unavailable'}`);
    if (href) card.href = `${href}?auto=1${type === 'series' ? '&season=1&episode=1' : ''}`;
    else {
      card.type = 'button';
      card.disabled = true;
    }
    card.setAttribute('aria-label', href
      ? (year ? `Ver ficha y buscar torrents de ${entry.t} (${year})` : `Ver ficha y buscar torrents de ${entry.t}`)
      : (year ? `${entry.t} (${year}): ficha no disponible` : `${entry.t}: ficha no disponible`));
    const media = make('span', 'card-media');
    const image = make('img');
    applyImage(image, [
      isSafeRecentUrl(entry.poster) ? entry.poster : null,
      isSafeRecentUrl(entry.posterFallback) ? entry.posterFallback : null
    ]);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    media.appendChild(image);
    card.appendChild(media);
    card.appendChild(make('span', 'card-title', entry.t));
    const meta = make('span', 'card-meta');
    meta.appendChild(make('span', `card-type card-type--${type}`, typeLabel(type)));
    meta.appendChild(make('span', 'card-date', year ? String(year) : 'Buscado'));
    card.appendChild(meta);
    li.appendChild(card);
    li.appendChild(buildRemoveButton(`Quitar ${entry.t} del historial`, () => removeRecent(entry)));
    return li;
  }

  /* La misma identidad que usa torrent-search.js al guardar el historial:
     TMDb manda, luego IMDb y, sin IDs, el título normalizado. */
  const recentKeyOf = item => (item?.tmdb
    ? `tmdb:${item.type}:${item.tmdb}`
    : item?.imdb ? `imdb:${item.imdb}` : `name:${String(item?.t || '').toLowerCase()}`);

  /* Quita una obra del historial local y repinta la fila. Sin almacenamiento
     disponible no hay nada que borrar: la fila sigue como estaba. */
  function removeRecent(entry) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
      const list = Array.isArray(parsed) ? parsed : [];
      const target = recentKeyOf(entry);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(
        list.filter(item => item && typeof item === 'object' && recentKeyOf(item) !== target)
      ));
    } catch { /* el historial es opcional */ }
    renderRecents();
    try { window.dispatchEvent(new window.CustomEvent('tp:recent-removed', { detail: entry })); } catch { /* sin aviso */ }
  }

  /* X de la esquina: vive fuera del enlace para no anidar controles dentro de
     una tarjeta pulsable, y conserva el foco dentro de la fila al borrar. */
  function buildRemoveButton(label, onRemove) {
    const button = make('button', 'card-remove', '×');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const row = button.closest('li');
      const track = row?.parentElement;
      const index = track ? [...track.children].indexOf(row) : -1;
      onRemove();
      // El foco no se pierde: pasa a la tarjeta que ocupó ese hueco.
      const cards = track ? [...track.querySelectorAll('.card')] : [];
      const next = cards[Math.min(Math.max(index, 0), cards.length - 1)];
      if (next && typeof next.focus === 'function') next.focus();
    });
    return button;
  }

  /* ---------- Mi lista: obras guardadas en este dispositivo ---------- */
  function watchlistEntries() {
    try {
      const store = window.TorrentProWatchlist;
      const list = store && typeof store.read === 'function' ? store.read() : [];
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  }

  function buildSavedCard(entry) {
    const type = entry.type === 'series' ? 'series' : 'movie';
    const li = make('li', 'is-poster');
    li.dataset.type = type;
    li.dataset.year = String(entry.year || 0);
    li.dataset.rating = '0';
    li.dataset.title = String(entry.title || '').toLowerCase();
    const card = make('a', 'card card--poster');
    card.href = `/torrent/${type === 'series' ? 'tv' : 'movie'}/${entry.tmdb}?auto=1${type === 'series' ? '&season=1&episode=1' : ''}`;
    card.setAttribute('aria-label', entry.year
      ? `Ver ficha de ${entry.title} (${entry.year}) y buscar torrents`
      : `Ver ficha de ${entry.title} y buscar torrents`);
    const media = make('span', 'card-media');
    const image = make('img');
    applyImage(image, [entry.poster]);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    media.appendChild(image);
    card.appendChild(media);
    card.appendChild(make('span', 'card-title', String(entry.title || '')));
    const meta = make('span', 'card-meta');
    meta.appendChild(make('span', `card-type card-type--${type}`, typeLabel(type)));
    meta.appendChild(make('span', 'card-date', entry.year ? String(entry.year) : 'Guardada'));
    card.appendChild(meta);
    li.appendChild(card);
    li.appendChild(buildRemoveButton(`Quitar ${entry.title} de Mi lista`, () => {
      try { window.TorrentProWatchlist?.remove?.({ tmdb: entry.tmdb, type: entry.type }); } catch { /* sin almacenamiento */ }
      renderWatchlist();
    }));
    return li;
  }

  function renderWatchlist() {
    const section = document.getElementById('cat-milista');
    const track = section?.querySelector('.recent-track');
    if (!section || !track) return;
    const entries = watchlistEntries();
    track.replaceChildren();
    const count = section.querySelector('.row-count');
    if (!entries.length) {
      if (count) count.textContent = '–';
      section.hidden = true;
      return;
    }
    // Lo último guardado va primero y la fila nunca crece sin control.
    entries.slice(0, 20).forEach(entry => track.appendChild(buildSavedCard(entry)));
    if (count) count.textContent = String(entries.length);
    section.hidden = catalogFilter !== 'all';
    wireRowArrows(section, track);
  }

  function renderRecents() {
    const section = document.getElementById('cat-recientes');
    const track = section?.querySelector('.recent-track');
    if (!section || !track) return;
    const entries = readRecents();
    track.replaceChildren();
    const count = section.querySelector('.row-count');
    if (!entries.length) {
      // Sin obras el recuento vuelve a su marcador para no anunciar un número viejo.
      if (count) count.textContent = '–';
      section.hidden = true;
      return;
    }
    entries.forEach(entry => track.appendChild(buildRecentCard(entry)));
    if (count) count.textContent = String(entries.length);
    section.hidden = catalogFilter !== 'all';
    wireRowArrows(section, track);
    refreshMobileNavigation();
  }

  function applyCatalogFilter(filter) {
    catalogFilter = filter;
    for (const id of SECTION_IDS) {
      const section = document.getElementById(id);
      if (!section) continue;
      // El anime es televisión: se oculta con la pestaña Películas y vuelve
      // con Series o con Todo. Una fila sin tarjetas tampoco se revela: en la
      // ficha (donde el catálogo no se carga) asomaban cabeceras vacías con
      // el recuento «–» del HTML.
      const empty = section.querySelectorAll('.row-track > li').length === 0;
      section.hidden = empty
        || (filter === 'movie' && (id === 'cat-series' || id === 'cat-anime'))
        || (filter === 'series' && (id === 'cat-peliculas' || id === 'cat-proximos' || id === 'cat-netflix' || id === 'cat-disneyplus'));
      let visible = 0;
      for (const li of section.querySelectorAll('.row-track > li')) {
        const show = filter === 'all' || li.dataset.type === filter;
        li.hidden = !show;
        if (show) visible++;
      }
      if (id === 'cat-tendencias') {
        const count = section.querySelector('.row-count');
        if (count) count.textContent = String(visible);
      }
    }
    // El Top 10 y tu historial solo se muestran en «Todo»: al filtrar por
    // tipo dejarían de tener sentido (orden y orden de búsqueda propios).
    for (const id of ['cat-top10', 'cat-recientes', 'cat-milista']) {
      const section = document.getElementById(id);
      const hasCards = Boolean(section?.querySelector('.top10-track > li, .recent-track > li'));
      // Sin tarjetas la fila se queda oculta: su recuento «–» no se publica.
      if (section) section.hidden = filter !== 'all' || !hasCards;
    }
  }

  function sortCatalogRows(mode) {
    const comparators = {
      recent: (a, b) => (Number(b.dataset.year || 0) - Number(a.dataset.year || 0)) || (Number(b.dataset.rating || 0) - Number(a.dataset.rating || 0)),
      top: (a, b) => Number(b.dataset.rating || 0) - Number(a.dataset.rating || 0),
      az: (a, b) => (a.dataset.title || '').localeCompare(b.dataset.title || '', 'es')
    };
    const compare = comparators[mode];
    if (!compare) return;
    for (const track of document.querySelectorAll('.row-track')) {
      // Tu historial conserva su orden de búsqueda: no se ordena con el catálogo.
      if (track.classList.contains('recent-track')) continue;
      const items = [...track.children];
      items.sort(compare);
      for (const li of items) track.appendChild(li);
    }
  }

  function revealCatalogTarget(id) {
    if (!id.startsWith('cat-')) return;
    const target = document.getElementById(id);
    if (!target?.hidden) return;
    const allTab = document.querySelector('.catalog-tab[data-filter="all"]');
    if (allTab && !allTab.classList.contains('is-active')) allTab.click();
  }

  /* La barra inferior no es solo decorativa: indica la sección visible y
     conserva el estado al pulsar un enlace, incluso con scroll suave. */
  function buildMobileNavigation() {
    const nav = document.querySelector('.mobile-nav');
    if (!nav) return () => {};
    const links = [...nav.querySelectorAll('a[href^="#"]')];
    if (!links.length) return () => {};
    const setActive = id => {
      for (const link of links) {
        const active = link.getAttribute('href') === `#${id}`;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
    };
    for (const link of links) {
      link.addEventListener('click', () => {
        const id = link.getAttribute('href').slice(1);
        revealCatalogTarget(id);
        setActive(id);
      });
    }
    const update = () => {
      const scrollY = Number(window.scrollY || window.pageYOffset || 0);
      document.querySelector('.site-header')?.classList.toggle('is-scrolled', scrollY > 24);
      const probe = scrollY + Math.min((Number(window.innerHeight) || 800) * 0.3, 220);
      const candidates = links.map(link => {
        const id = link.getAttribute('href').slice(1);
        const section = document.getElementById(id);
        if (!section || section.hidden || typeof section.getClientRects !== 'function' || !section.getClientRects().length) return null;
        return { id, top: section.getBoundingClientRect().top + scrollY };
      }).filter(Boolean).sort((a, b) => a.top - b.top);
      let active = candidates[0]?.id || 'hero';
      for (const candidate of candidates) {
        if (candidate.top <= probe) active = candidate.id;
      }
      setActive(active);
    };
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    return update;
  }

  function buildCatalogChrome() {
    for (const link of document.querySelectorAll('.home-nav a[href^="#cat-"]')) {
      link.addEventListener('click', () => revealCatalogTarget(link.getAttribute('href').slice(1)));
    }
    for (const tab of document.querySelectorAll('.catalog-tab')) {
      tab.addEventListener('click', () => {
        for (const other of document.querySelectorAll('.catalog-tab')) {
          const active = other === tab;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        applyCatalogFilter(tab.dataset.filter || 'all');
      });
    }
    const sort = document.getElementById('catalog-sort');
    if (sort) sort.addEventListener('change', () => sortCatalogRows(sort.value));
    const form = document.getElementById('catalog-search-form');
    const input = document.getElementById('catalog-search');
    if (form) {
      form.addEventListener('submit', event => {
        event.preventDefault();
        const query = (input?.value || '').replace(/\s+/g, ' ').trim();
        if (!query) { input?.focus(); return; }
        openInSearch({ title: query, type: 'movie', tmdb: '' });
      });
    }
  }

  async function loadCatalog() {
    try {
      if (typeof fetch !== 'function') throw new Error('sin fetch');
      showRowSkeletons();
      const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const sections = data?.sections || {};
      const heroItems = (Array.isArray(data?.hero) ? data.hero : []).map(raw => ({
        title: String(raw.title || 'Sin título'),
        type: raw.type === 'tv' ? 'series' : 'movie',
        rating: Number(raw.rating) || 0,
        year: raw.year || '',
        tmdb: raw.id,
        backdrop: raw.backdropPath || null,
        poster: raw.posterPath || null,
        backdropUrl: raw.backdropUrl || null,
        posterUrl: raw.posterUrl || null,
        date: raw.date || null,
        providers: Array.isArray(raw.providers) ? raw.providers : [],
        logoPath: typeof raw.logoPath === 'string' && raw.logoPath.startsWith('/') ? raw.logoPath : null,
        overview: String(raw.overview || ''),
        genres: Array.isArray(raw.genres)
          ? raw.genres.filter(genre => typeof genre === 'string' && genre.trim()).map(genre => genre.trim()).slice(0, 3)
          : []
      }));
      buildHero(heroItems);
      buildProviderStrip(heroItems);
      buildRows(sections);
      buildTop10(sections.trending);
      applyCatalogFilter(catalogFilter);
      refreshMobileNavigation();
    } catch (error) {
      clearRowSkeletons();
      hideEmptyRows();
      showHeroFallback();
      const container = document.getElementById('catalog-rows');
      if (container && !container.querySelector('.catalog-unavailable')) {
        const status = /HTTP (\d{3})/.exec(String(error?.message || ''))?.[1] || '';
        const detail = status === '503'
          ? 'Falta la credencial de TMDb en el servidor: revísala en los secretos del Worker (TMDB_NOT_CONFIGURED).'
          : status
            ? `El servidor no pudo obtener el catálogo de TMDb (HTTP ${status}): la credencial configurada fue rechazada o TMDB no respondió.`
            : 'El servidor necesita la credencial de TMDb (TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN) y conexión con TMDB.';
        container.appendChild(make('p', 'catalog-unavailable', `El catálogo en directo no está disponible ahora. ${detail} El buscador de abajo sigue funcionando por título.`));
      }
    }
  }

  /* ---------- Buscador de la cabecera ---------- */
  function buildHeaderSearch() {
    if (!isHomeRoute) return;
    const form = document.getElementById('site-search-form');
    const input = document.getElementById('site-search');
    if (!form || !input) return;
    form.addEventListener('submit', event => {
      event.preventDefault();
      const query = input.value.replace(/\s+/g, ' ').trim();
      if (!query) { input.focus(); return; }
      openInSearch({ title: query, type: 'movie', tmdb: '' });
    });
  }

  buildCatalogChrome();
  buildHeaderSearch();
  refreshMobileNavigation = buildMobileNavigation();
  renderRecents();
  renderWatchlist();
  // La ficha puede guardar una obra mientras la portada sigue abierta (o en
  // otra pestaña): la fila se repinta cuando cambia la lista.
  try {
    window.TorrentProWatchlist?.onChange?.(() => renderWatchlist());
    window.addEventListener('storage', event => {
      if (event.key === (window.TorrentProWatchlist?.KEY || 'tp:watchlist')) renderWatchlist();
    });
  } catch { /* sin almacenamiento, la fila sigue vacía */ }
  // La portada conserva sus esqueletos de carga; el resto de rutas no pide el
  // catálogo, así que sus filas de datos no deben quedar vacías a la vista.
  if (!isHomeRoute) hideEmptyRows();
  // El buscador avisa al identificar una obra: la fila se actualiza en vivo.
  try { window.addEventListener('tp:recent', () => renderRecents()); } catch { /* sin historial en vivo */ }
  if (isHomeRoute) loadCatalog();
})();
