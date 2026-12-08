import { getTopMovies, getTopSeries, getBotCatalog } from '../api.js';
import { getContinueWatching, isFavorite } from '../store.js';
import { esc, cardHTML, skeletonGrid, emptyHTML, yearOf, detailHref, posterUrl, backdropUrl, bindFavButtons } from '../ui.js';
import { catalogNoticeHTML, bindCatalogNotice } from './shared.js';

/* Logotipos oficiales de plataformas (TMDb), como en los catálogos de referencia. */
const PLATFORMS = [
  { name: 'Netflix', logo: 'https://image.tmdb.org/t/p/w154/rK1KljqmbvO9HQa1PBFLILWah72.png' },
  { name: 'Prime Video', logo: 'https://image.tmdb.org/t/p/w154/gMZdpavHmxFNnLpMHwVxfqeux2g.png' },
  { name: 'Disney+', logo: 'https://image.tmdb.org/t/p/w154/5eZ872CghnHFLB1j8grszbrx0dx.png' },
  { name: 'Apple TV+', logo: 'https://image.tmdb.org/t/p/w154/v9SnyvYt0U3KGgBH3Sbh3z4yODe.png' },
  { name: 'Hulu', logo: 'https://image.tmdb.org/t/p/w154/44uAnmSqvA4yBOdbPWN8YgQHjWm.png' },
  { name: 'HBO Max', logo: 'https://image.tmdb.org/t/p/w154/skypuy7SXuugIQeYg0IglmzoKaS.png' },
  { name: 'Paramount+', logo: 'https://image.tmdb.org/t/p/w154/4N4BMd0Mm0kHAmF7RZgL5lW3cwc.png' },
  { name: 'Peacock', logo: 'https://image.tmdb.org/t/p/w154/a1UIdq5BrkcAxnxcUhFsNbXnxeu.png' },
  { name: 'Crunchyroll', logo: 'https://image.tmdb.org/t/p/w154/uFL3c4Cq8M6WoLymlC5Y8bmGytV.png' },
  { name: 'Starz', logo: 'https://image.tmdb.org/t/p/w154/h25xjouKmiSmFiiqw0aDXbxGZo7.png' },
  { name: 'AMC+', logo: 'https://image.tmdb.org/t/p/w154/wsCUflcmL4dCkzBUaGP8cj1cTkh.png' },
  { name: 'MGM+', logo: 'https://image.tmdb.org/t/p/w154/q63Uzpu7JAs566vA2G23Lk7LcID.png' },
  { name: 'MUBI', logo: 'https://image.tmdb.org/t/p/w154/k7iSlvgWzZuO4zU5PcBjhABMuia.png' },
  { name: 'Tubi', logo: 'https://image.tmdb.org/t/p/w154/9dEuvA8wg5TSeFBZlPxSVxFdimJ.png' }
];

const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.1v13.8L19.4 12 8 5.1Z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8Z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 11h18"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12.6 12.6 20a2 2 0 0 1-2.8 0L3 13.2V3h10.2l6.8 6.8a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.4" fill="currentColor" stroke="none"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.2 1.9"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none"/></svg>'
};

// El progreso mostrado es una estimación del webhook, no el saldo oficial de Ko-fi.
const supportNoticeHTML = `
  <aside class="support-notice" aria-labelledby="support-notice-title">
    <div class="support-notice__copy">
      <p class="support-notice__eyebrow">Un mensaje de la comunidad</p>
      <h2 id="support-notice-title">Ayúdanos a mantener el proyecto en línea</h2>
      <p>Nuestra meta es reunir 50 USD para un VPS y mejoras futuras. El uso del servidor se acerca al límite y, si no conseguimos apoyo, el servicio podría quedar fuera de línea durante varios días.</p>
      <p class="support-notice__note">Buscamos cubrir varios meses o más, según los costos. Cada aporte ayuda, pero donar es totalmente opcional. Consulta el progreso en Ko-fi.</p>
      <div class="support-progress" data-kofi-goal hidden>
        <p><span>Progreso estimado desde la activación</span> <strong data-kofi-amount></strong></p>
        <progress max="5000" value="0" aria-label="Progreso estimado de la meta"></progress>
      </div>
    </div>
    <a class="support-notice__button" href="https://ko-fi.com/torrentpro" target="_blank" rel="noopener noreferrer">Ver la meta y apoyar <span aria-hidden="true">↗</span></a>
  </aside>`;

export async function renderHome(context) {
  const { view, signal, isCurrent, reload } = context;
  document.title = 'StreamFlix — Películas y series';
  view.innerHTML = `<div class="skeleton hero-skel"></div>${skeletonGrid(10)}`;

  const [movies, series, botMovies, botAnime] = await Promise.all([
    getTopMovies({ signal }),
    getTopSeries({ signal }),
    getBotCatalog('peliculas', 1, { signal }).catch(() => ({ items: [] })),
    getBotCatalog('animes', 1, { signal }).catch(() => ({ items: [] }))
  ]);
  if (!isCurrent()) return;

  const all = [...movies, ...series];
  if (!all.length) {
    view.innerHTML = emptyHTML('Catálogo vacío', 'No hay títulos en esta selección. Puedes volver a consultar el catálogo.', '<button class="btn btn-primary" type="button" data-retry-catalog>Reintentar catálogo</button>') + supportNoticeHTML;
    document.dispatchEvent(new Event('kofi-notice-rendered'));
    bindCatalogNotice(view, reload);
    return;
  }

  const highlights = [...movies.filter((item) => backdropUrl(item) || posterUrl(item)), ...series.filter((item) => backdropUrl(item) || posterUrl(item))]
    .slice(0, 5);
  const featured = highlights.length ? highlights : all.slice(0, 5);
  const topRated = all.filter((item) => Number(item.rating) > 0).sort((a, b) => b.rating - a.rating).slice(0, 10);
  const recent = [...all]
    .filter((item) => Number(yearOf(item)) >= 2022)
    .sort((a, b) => Number(yearOf(b)) - Number(yearOf(a)))
    .slice(0, 16);

  view.innerHTML = `
    <section class="hero-full" id="hero-stage" aria-label="Título destacado" aria-live="off">${heroSlideHTML(featured[0], featured)}</section>

    ${supportNoticeHTML}

    ${catalogNoticeHTML(all)}

    <section class="provider-section" aria-labelledby="provider-title">
      <h2 id="provider-title">Explorar por plataforma</h2>
      <div class="provider-rail">
        ${PLATFORMS.map((platform) => `
          <a class="provider-tile" href="#/plataformas" aria-label="Explorar ${esc(platform.name)}">
            <span class="provider-logo"><span class="provider-mark" aria-hidden="true">${esc(platform.name.slice(0, 1))}</span><img src="${esc(platform.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-remove-on-error /></span>
            <span>${esc(platform.name)}</span>
          </a>`).join('')}
      </div>
    </section>

    <section class="section" aria-labelledby="trending-title">
      <div class="section-head">
        <h2 id="trending-title">Tendencias</h2>
        <div class="media-tabs" role="group" aria-label="Filtrar tendencias">
          <button class="media-tab active" type="button" data-trend="movie" aria-pressed="true">Películas</button>
          <button class="media-tab" type="button" data-trend="series" aria-pressed="false">Series</button>
        </div>
        <a class="link" href="#/peliculas">Ver todo →</a>
      </div>
      <div class="row" id="trending-row">${movies.slice(0, 16).map((item) => cardHTML(item)).join('')}</div>
    </section>

    ${continueRowHTML()}

    <section class="section" aria-labelledby="movies-title">
      ${headHTML('Películas populares', '#/peliculas', 'movies-title')}
      <div class="row">${movies.slice(0, 16).map((item) => cardHTML(item)).join('')}</div>
    </section>

    <section class="section" aria-labelledby="series-title">
      ${headHTML('Series para maratonear', '#/series', 'series-title')}
      <div class="row">${series.slice(0, 16).map((item) => cardHTML(item)).join('')}</div>
    </section>

    ${botMovies.items?.length ? `
    <section class="section" aria-labelledby="bot-movies-title">
      ${headHTML('En español · SpinFlix Bot', '#/peliculas', 'bot-movies-title')}
      <div class="row">${botMovies.items.slice(0, 16).map((item) => cardHTML(item)).join('')}</div>
    </section>` : ''}

    ${botAnime.items?.length ? `
    <section class="section" aria-labelledby="bot-anime-title">
      ${headHTML('Anime · SpinFlix Bot', '#/anime', 'bot-anime-title')}
      <div class="row">${botAnime.items.slice(0, 16).map((item) => cardHTML(item, { badge: 'Anime' })).join('')}</div>
    </section>` : ''}

    ${topRated.length >= 5 ? `
    <section class="section" aria-labelledby="top10-title">
      <div class="section-head">
        <h2 id="top10-title">Top 10 de hoy</h2>
      </div>
      <div class="row ranked-row">
        ${topRated.map((item, index) => `
          <div class="ranked-item">
            <span class="rank-number" aria-hidden="true">${index + 1}</span>
            ${cardHTML(item)}
          </div>`).join('')}
      </div>
    </section>` : ''}

    ${recent.length >= 5 ? `
    <section class="section" aria-labelledby="recent-title">
      ${headHTML('Estrenos recientes', '#/peliculas', 'recent-title')}
      <div class="row">${recent.map((item) => cardHTML(item)).join('')}</div>
    </section>` : ''}

    <section class="section" aria-labelledby="mood-title">
      <div class="section-head">
        <h2 id="mood-title">¿Qué te apetece ver?</h2>
      </div>
      <div class="mood-filters" role="group" aria-label="Filtrar recomendaciones por género">
        ${[['all', 'Para ti'], ['action', 'Acción'], ['drama', 'Drama'], ['comedy', 'Comedia'], ['sci-fi', 'Ciencia ficción'], ['thriller', 'Suspenso'], ['animation', 'Animación']].map(([genre, label], i) => `<button class="mood-chip ${i === 0 ? 'active' : ''}" type="button" data-mood="${genre}" aria-pressed="${i === 0}">${label}</button>`).join('')}
      </div>
      <div id="mood-results" aria-live="polite"><div class="row">${all.slice(0, 14).map((item) => cardHTML(item)).join('')}</div></div>
    </section>

    <aside class="cinema-signoff">
      <span class="signoff-mark" aria-hidden="true">▶</span>
      <h2>Grandes historias.<br><span>En cualquier pantalla.</span></h2>
      <p>Tu espacio para descubrir, guardar y volver a ver. Sin registros, sin ruido.</p>
      <a href="#/mi-lista">Explora tu lista <span aria-hidden="true">↗</span></a>
    </aside>
  `;

  document.dispatchEvent(new Event('kofi-notice-rendered'));
  bindCatalogNotice(view, reload);
  bindFavButtons(view);
  bindHero(view, featured, context);
  bindTrending(view);
  bindMood(view, all);
}

/* ---------------- Héroe con diapositivas ---------------- */

function heroSlideHTML(item, highlights, activeIndex = 0) {
  if (!item) return '';
  const isSeries = item.type === 'series';
  const continued = getContinueWatching().find((entry) => entry.id === item.id && entry.type === item.type);
  const playHref = isSeries
    ? `#/ver/series/${encodeURIComponent(item.id)}/${Number(continued?.season) || 1}/${Number(continued?.episode) || 1}`
    : `#/ver/movie/${encodeURIComponent(item.id)}`;
  const favorite = isFavorite(item.id);
  const image = backdropUrl(item) || posterUrl(item);
  const genre = (item.genres || [])[0] || '';
  const rating = Number(item.rating);

  return `
    <div class="hero-bg" aria-hidden="true">
      ${image ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer" data-remove-on-error />` : ''}
    </div>
    <div class="hero-inner">
      <span class="hero-kicker">${isSeries ? 'Serie destacada' : 'Película destacada'}</span>
      <h1 class="hero-title">${esc(item.name)}</h1>
      <div class="hero-meta">
        ${rating > 0 ? `<span class="hm rating">${ICON.star}${rating.toFixed(1)}/10</span>` : ''}
        ${yearOf(item) ? `<span class="hm">${ICON.calendar}${esc(yearOf(item))}</span>` : ''}
        ${genre ? `<span class="hm">${ICON.tag}${esc(genre)}</span>` : ''}
        ${item.runtime ? `<span class="hm runtime">${ICON.clock}${esc(item.runtime)}</span>` : ''}
      </div>
      <p class="hero-desc">${esc(item.description || 'Sin sinopsis disponible.')}</p>
      <div class="hero-actions">
        <a class="btn-play" href="${playHref}">${ICON.play}Reproducir</a>
        <button class="icon-circle ${favorite ? 'active' : ''}" type="button" data-fav
          data-id="${esc(item.id)}" data-type="${esc(item.type)}" data-name="${esc(item.name)}"
          data-poster="${esc(posterUrl(item))}" data-year="${esc(yearOf(item))}" data-rating="${rating || ''}"
          aria-label="${favorite ? 'Quitar de Mi lista' : 'Agregar a Mi lista'}" aria-pressed="${favorite}" title="Mi lista">
          <span class="icon-plus" aria-hidden="true">+</span><span class="icon-check" aria-hidden="true">✓</span>
        </button>
        <a class="icon-circle" href="${detailHref(item)}" aria-label="Más información" title="Más información">${ICON.info}</a>
      </div>
    </div>
    ${highlights.length > 1 ? `<div class="hero-dots" aria-label="Destacados">
      ${highlights.map((entry, index) => `<button class="hero-dot ${index === activeIndex ? 'selected' : ''}" type="button" data-hero="${index}" aria-label="Ver ${esc(entry.name)}" aria-current="${index === activeIndex ? 'true' : 'false'}"></button>`).join('')}
    </div>` : ''}`;
}

function bindHero(view, highlights, context) {
  const stage = view.querySelector('#hero-stage');
  if (!stage) return;
  let index = 0;
  let timer = null;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const paint = (next) => {
    index = next;
    stage.innerHTML = heroSlideHTML(highlights[index], highlights, index);
    stage.classList.remove('hero-fade');
    void stage.offsetWidth;
    stage.classList.add('hero-fade');
    bindFavButtons(stage);
    stage.querySelectorAll('[data-hero]').forEach((dot) => {
      dot.addEventListener('click', () => {
        paint(Number(dot.dataset.hero));
        stage.querySelectorAll('[data-hero]')[index]?.focus({ preventScroll: true });
        restart();
      });
    });
  };

  const start = () => {
    if (reduced || highlights.length < 2 || timer) return;
    // No avanzar mientras el foco de teclado está dentro del héroe.
    if (stage.contains(document.activeElement)) return;
    timer = setInterval(() => paint((index + 1) % highlights.length), 9000);
  };
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const restart = () => {
    stop();
    start();
  };

  stage.querySelectorAll('[data-hero]').forEach((dot) => {
    dot.addEventListener('click', () => {
      paint(Number(dot.dataset.hero));
      restart();
    });
  });
  stage.addEventListener('pointerenter', stop);
  stage.addEventListener('pointerleave', start);
  stage.addEventListener('focusin', stop);
  stage.addEventListener('focusout', (event) => {
    if (!stage.contains(event.relatedTarget)) start();
  });
  context.onCleanup(stop);
  start();
}

/* ---------------- Tendencias ---------------- */

function bindTrending(view) {
  const row = view.querySelector('#trending-row');
  if (!row) return;
  const cache = new Map();
  view.querySelectorAll('[data-trend]').forEach((button) => {
    button.addEventListener('click', async () => {
      const type = button.dataset.trend;
      view.querySelectorAll('[data-trend]').forEach((tab) => {
        const active = tab === button;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-pressed', String(active));
      });
      const link = view.querySelector('#trending-title')?.parentElement?.querySelector('.link');
      if (link) {
        link.href = type === 'movie' ? '#/peliculas' : '#/series';
        link.textContent = 'Ver todo →';
      }
      row.scrollLeft = 0;
      if (cache.has(type)) {
        row.innerHTML = cache.get(type);
        bindFavButtons(row);
        return;
      }
      row.innerHTML = '<div class="skeleton skel-poster"></div>'.repeat(6);
      try {
        const items = type === 'movie' ? await getTopMovies() : await getTopSeries();
        if (!row.isConnected) return;
        const html = items.slice(0, 16).map((item) => cardHTML(item)).join('');
        cache.set(type, html);
        row.innerHTML = html || '<p class="mood-empty">No hay títulos disponibles ahora mismo.</p>';
        bindFavButtons(row);
      } catch {
        if (!row.isConnected) return;
        row.innerHTML = '<p class="mood-empty">No se pudieron cargar las tendencias. Inténtalo de nuevo.</p>';
      }
    });
  });
}

/* ---------------- Filas auxiliares ---------------- */

function headHTML(title, href, id) {
  return `<div class="section-head"><h2 id="${esc(id)}">${esc(title)}</h2>${href ? `<a class="link" href="${href}">Ver todo →</a>` : ''}</div>`;
}

function continueRowHTML() {
  const entries = getContinueWatching();
  if (!entries.length) return '';

  return `
    <section class="section" aria-labelledby="continue-title">
      ${headHTML('Seguir viendo', '', 'continue-title')}
      <div class="row">
        ${entries.map((entry) => {
          const isSeries = entry.type === 'series';
          const href = isSeries
            ? `#/ver/series/${encodeURIComponent(entry.id)}/${Number(entry.season) || 1}/${Number(entry.episode) || 1}`
            : `#/ver/movie/${encodeURIComponent(entry.id)}`;
          return cardHTML(entry, {
            href,
            landscape: true,
            badge: isSeries ? `T${entry.season || 1} · E${entry.episode || 1}` : 'Película',
            showType: true
          });
        }).join('')}
      </div>
    </section>`;
}

function bindMood(view, all) {
  const results = view.querySelector('#mood-results');
  if (!results) return;
  view.querySelectorAll('[data-mood]').forEach((button) => {
    button.addEventListener('click', () => {
      view.querySelectorAll('[data-mood]').forEach((chip) => {
        const active = chip === button;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
      const genre = button.dataset.mood;
      const aliases = {
        action: ['action', 'acción'],
        drama: ['drama'],
        comedy: ['comedy', 'comedia'],
        'sci-fi': ['sci-fi', 'science fiction', 'ciencia ficción'],
        thriller: ['thriller', 'suspenso'],
        animation: ['animation', 'animación', 'anime']
      };
      const items = genre === 'all' ? all : all.filter((item) => (item.genres || []).some((value) => aliases[genre]?.includes(String(value).toLowerCase())));
      results.innerHTML = items.length
        ? `<div class="row">${items.slice(0, 14).map((item) => cardHTML(item)).join('')}</div>`
        : '<p class="mood-empty">No hay títulos de este género en la selección actual. Prueba otro género o usa la búsqueda.</p>';
      bindFavButtons(results);
    });
  });
}
