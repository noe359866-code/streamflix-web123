/*
 * Catálogo de portada estilo Youplex: hero en carrusel, filas horizontales
 * de tarjetas anchas (16:9) y de póster (2:3). Al pulsar una tarjeta se
 * rellena el buscador existente (título + ID de TMDb + episodio 1 en
 * series) y se lanza la búsqueda, igual que llevaría a la ficha.
 */
(() => {
  'use strict';

  const TMDB = 'https://image.tmdb.org/t/p/';
  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const img = (size, path) => `${TMDB}${size}/${path}`;

  /* Catálogo en directo: este módulo no incluye datos de demostración;
     las listas llegan de GET /api/catalog (proxy TMDB del servidor). */
  const SECTION_IDS = ['cat-tendencias', 'cat-peliculas', 'cat-series', 'cat-proximos'];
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

  /* Insignia estilo CineHax para próximos estrenos: «Estreno 15 ene». */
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
      upcoming: Boolean(options.upcoming)
    };
  }

  const typeLabel = type => (type === 'series' ? 'Serie' : 'Película');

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

  /* ---------- Abrir una obra en el buscador ---------- */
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

    // Como Youplex al tocar el póster: si la tarjeta trae su ficha (ID de
    // TMDB), el buscador la pinta al instante —sinopsis arriba— y los
    // torrents llegan automáticamente debajo. Sin ficha (búsqueda escrita
    // a mano), se baja al panel como siempre.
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
              backdropPath: item.backdrop || ''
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
    const list = sources.filter(Boolean);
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
  function buildHero(items) {
    const track = document.getElementById('hero-track');
    const dotsBox = document.getElementById('hero-dots');
    const hero = document.getElementById('hero');
    if (!track || !dotsBox || !items?.length) { if (hero) hero.hidden = true; return; }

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
      textBox.appendChild(badges);
      // Logo de la película (Cinejoy/CineHax) cuando TMDB lo trae; el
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

      // Proveedores reales de la ficha (TMDB watch_providers, solo hero):
      // logos w154 en chips de cristal; sin datos, no se pinta nada.
      const providers = (Array.isArray(item.providers) ? item.providers : [])
        .filter(provider => provider && provider.name && typeof provider.logoPath === 'string' && provider.logoPath.startsWith('/'))
        .slice(0, 4);
      if (providers.length) {
        const provBox = make('div', 'hero-providers');
        provBox.setAttribute('aria-label', `Disponible en ${providers.map(provider => provider.name).join(', ')}`);
        provBox.appendChild(make('span', 'hero-providers-label', 'Disponible en'));
        providers.forEach(provider => {
          const chip = make('span', 'hero-provider');
          chip.title = provider.name;
          const logo = make('img');
          logo.src = img('w154', provider.logoPath.replace(/^\//, ''));
          logo.alt = '';
          logo.loading = 'lazy';
          logo.decoding = 'async';
          logo.referrerPolicy = 'no-referrer';
          chip.appendChild(logo);
          provBox.appendChild(chip);
        });
        textBox.appendChild(provBox);
      }

      const actions = make('div', 'hero-actions');
      const cta = make('button', 'hero-cta');
      cta.type = 'button';
      cta.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3v10m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      cta.appendChild(make('span', '', 'Obtener torrents'));
      cta.addEventListener('click', () => openInSearch(item));
      actions.appendChild(cta);
      const more = make('a', 'hero-more', 'Ir al buscador');
      more.href = '#torrent-search';
      actions.appendChild(more);
      textBox.appendChild(actions);

      // Póster visible en cristal junto al texto (CineHax); en móvil se
      // oculta por CSS para que la ficha respire. OpenPosterDB primero.
      const posterWrap = make('div', 'hero-poster-wrap');
      const heroPoster = make('img', 'hero-poster');
      applyImage(heroPoster, [
        item.posterUrl,
        item.poster ? img('w500', item.poster) : null
      ]);
      heroPoster.alt = '';
      heroPoster.loading = 'lazy';
      heroPoster.decoding = 'async';
      heroPoster.referrerPolicy = 'no-referrer';
      posterWrap.appendChild(heroPoster);
      content.appendChild(posterWrap);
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

  /* ---------- Tarjetas y filas ---------- */
  function buildCard(item) {
    const li = make('li', item.wide ? 'is-wide' : 'is-poster');
    li.dataset.type = item.type;
    li.dataset.year = String(item.y);
    li.dataset.rating = item.r == null ? '0' : String(item.r);
    li.dataset.title = item.t.toLowerCase();
    const button = make('button', item.wide ? 'card card--wide' : 'card card--poster');
    button.type = 'button';
    button.setAttribute('aria-label', `${item.t} (${item.y}): obtener torrents`);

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
      badges.appendChild(make('span', 'card-badge card-badge--torrents', 'Torrents'));
      media.appendChild(badges);
      media.appendChild(make('span', 'card-shade'));
      const body = make('span', 'card-body');
      const meta = make('span', 'card-meta');
      meta.appendChild(make('span', 'card-typechip', typeLabel(item.type)));
      meta.appendChild(make('span', 'card-metasep', `• ${item.y} • ${fullDate(item.date)}`));
      body.appendChild(meta);
      body.appendChild(make('span', 'card-title', item.t));
      const cta = make('span', 'card-cta');
      cta.appendChild(make('span', 'card-cta-icon', '↓'));
      cta.appendChild(make('span', '', 'Obtener torrents'));
      body.appendChild(cta);
      media.appendChild(body);
      button.appendChild(media);
    } else {
      media.appendChild(ratingBadge(item.r));
      const release = item.upcoming ? releaseBadgeText(item.date) : null;
      if (release) media.appendChild(make('span', 'card-yearbadge card-releasebadge', release));
      else if (item.y) media.appendChild(make('span', 'card-yearbadge', String(item.y)));
      button.appendChild(media);
      button.appendChild(make('span', 'card-title', item.t));
      const meta = make('span', 'card-meta');
      meta.appendChild(make('span', `card-type card-type--${item.type}`, typeLabel(item.type)));
      meta.appendChild(make('span', 'card-date', shortDate(item.date)));
      button.appendChild(meta);
    }
    button.addEventListener('click', () => openInSearch(item));
    li.appendChild(button);
    return li;
  }

  function buildRows(sections) {
    // Las cabeceras de fila viven en el HTML (anclas válidas sin JS);
    // aquí solo se rellenan las tarjetas y se cablean las flechas.
    const ordered = [
      ['cat-tendencias', sections.trending, 5],
      ['cat-peliculas', sections.popularMovies, 0],
      ['cat-series', sections.topRatedTv, 0],
      ['cat-proximos', sections.upcoming, 0, true]
    ];
    for (const [id, rawItems, skip, upcoming] of ordered) {
      const section = document.getElementById(id);
      const track = section?.querySelector('.row-track');
      if (!section || !track) continue;

      const items = (Array.isArray(rawItems) ? rawItems.slice(skip) : []);
      const count = section.querySelector('.row-count');
      if (count) count.textContent = String(items.length);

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

  /* ---------- Top 10 hoy (Cinejoy): las 10 primeras de tendencias ---------- */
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
      li.appendChild(rank);
      const button = li.querySelector('button');
      if (button) button.setAttribute('aria-label', `Puesto ${index + 1} de ${items.length}: ${cardItem.t} (${cardItem.y}): obtener torrents`);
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
    const button = make('button', 'card card--poster');
    button.type = 'button';
    button.setAttribute('aria-label', year ? `${entry.t} (${year}): obtener torrents` : `${entry.t}: obtener torrents`);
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
    button.appendChild(media);
    button.appendChild(make('span', 'card-title', entry.t));
    const meta = make('span', 'card-meta');
    meta.appendChild(make('span', `card-type card-type--${type}`, typeLabel(type)));
    meta.appendChild(make('span', 'card-date', year ? String(year) : 'Buscado'));
    button.appendChild(meta);
    button.addEventListener('click', () => openInSearch({
      title: entry.t,
      type,
      tmdb: entry.tmdb || '',
      posterUrl: isSafeRecentUrl(entry.poster) ? entry.poster : '',
      poster: ''
    }));
    li.appendChild(button);
    return li;
  }

  function renderRecents() {
    const section = document.getElementById('cat-recientes');
    const track = section?.querySelector('.recent-track');
    if (!section || !track) return;
    const entries = readRecents();
    track.replaceChildren();
    if (!entries.length) {
      section.hidden = true;
      return;
    }
    entries.forEach(entry => track.appendChild(buildRecentCard(entry)));
    const count = section.querySelector('.row-count');
    if (count) count.textContent = String(entries.length);
    section.hidden = catalogFilter !== 'all';
    wireRowArrows(section, track);
  }

  function applyCatalogFilter(filter) {
    catalogFilter = filter;
    for (const id of SECTION_IDS) {
      const section = document.getElementById(id);
      if (!section) continue;
      section.hidden = (filter === 'movie' && id === 'cat-series')
        || (filter === 'series' && (id === 'cat-peliculas' || id === 'cat-proximos'));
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
    for (const id of ['cat-top10', 'cat-recientes']) {
      const section = document.getElementById(id);
      if (section && section.querySelector('.top10-track > li, .recent-track > li')) {
        section.hidden = filter !== 'all';
      }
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

  function buildCatalogChrome() {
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
        overview: String(raw.overview || '')
      }));
      buildHero(heroItems);
      buildRows(sections);
      buildTop10(sections.trending);
    } catch (error) {
      const hero = document.getElementById('hero');
      if (hero) hero.hidden = true;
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
  renderRecents();
  // El buscador avisa al identificar una obra: la fila se actualiza en vivo.
  try { window.addEventListener('tp:recent', () => renderRecents()); } catch { /* sin historial en vivo */ }
  loadCatalog();
})();
