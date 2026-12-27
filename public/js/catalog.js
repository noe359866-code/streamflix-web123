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

  function toCardItem(raw, wide) {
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
      wide: Boolean(wide)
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

    const target = document.getElementById('torrent-search');
    if (target && typeof target.scrollIntoView === 'function') {
      try { target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }); } catch { /* sin scroll */ }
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
      textBox.appendChild(badges);
      textBox.appendChild(make('h2', 'hero-title', item.title));
      textBox.appendChild(make('p', 'hero-overview', item.overview));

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
      if (item.y) media.appendChild(make('span', 'card-yearbadge', String(item.y)));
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
      ['cat-proximos', sections.upcoming, 0]
    ];
    for (const [id, rawItems, skip] of ordered) {
      const section = document.getElementById(id);
      const track = section?.querySelector('.row-track');
      if (!section || !track) continue;

      const items = (Array.isArray(rawItems) ? rawItems.slice(skip) : []);
      const count = section.querySelector('.row-count');
      if (count) count.textContent = String(items.length);

      items.forEach((raw, index) => track.appendChild(buildCard(toCardItem(raw, index < 4))));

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

  function applyCatalogFilter(filter) {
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
        overview: String(raw.overview || '')
      }));
      buildHero(heroItems);
      buildRows(sections);
    } catch {
      const hero = document.getElementById('hero');
      if (hero) hero.hidden = true;
      const container = document.getElementById('catalog-rows');
      if (container && !container.querySelector('.catalog-unavailable')) {
        container.appendChild(make('p', 'catalog-unavailable', 'El catálogo en directo no está disponible ahora. El servidor necesita la credencial de TMDb (TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN) y conexión con TMDB; el buscador de abajo sigue funcionando por título o IMDb.'));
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
  loadCatalog();
})();
