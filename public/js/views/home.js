import { getTopMovies, getTopSeries } from '../api.js';
import { getContinueWatching, isFavorite } from '../store.js';
import { esc, cardHTML, skeletonGrid, emptyHTML, yearOf, typeLabel, detailHref, posterUrl, backdropUrl, bindFavButtons } from '../ui.js';
import { sectionHead, catalogNoticeHTML, bindCatalogNotice } from './shared.js';

export async function renderHome(context) {
  const { view, signal, isCurrent, reload } = context;
  document.title = 'StreamFlix — Películas y series';
  view.innerHTML = `<div class="skeleton hero-skel"></div>${skeletonGrid(10)}`;

  const [movies, series] = await Promise.all([getTopMovies({ signal }), getTopSeries({ signal })]);
  if (!isCurrent()) return;

  const featured = movies.find((item) => item.id === 'tt0816692') || movies.find((item) => item.background) || movies[0] || series[0];
  const all = [...movies, ...series];
  if (!all.length) {
    view.innerHTML = emptyHTML('Catálogo vacío', 'No hay títulos en esta selección. Puedes volver a consultar el catálogo.', '<button class="btn btn-primary" type="button" data-retry-catalog>Reintentar catálogo</button>');
    bindCatalogNotice(view, reload);
    return;
  }
  const topRated = all
    .filter((item) => item.rating)
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 14);
  const recent = all
    .filter((item) => Number(yearOf(item)) >= 2023)
    .sort((a, b) => Number(yearOf(b)) - Number(yearOf(a)))
    .slice(0, 14);

  view.innerHTML = `
    ${catalogNoticeHTML(all)}
    <div class="home-heading"><div><span class="eyebrow">TU PRÓXIMA GRAN HISTORIA</span><h1>Ver ahora</h1></div><span class="home-note">El cine se vive aquí.</span></div>
    <div id="featured-stage">${featured ? heroHTML(featured) : ''}</div>
    <div class="featured-selector" aria-label="Seleccionar destacado">${[featured, ...series.slice(0, 2)].filter(Boolean).map((item, index) => `<button class="feature-dot ${index === 0 ? 'selected' : ''}" data-feature="${index}" aria-label="Ver destacado: ${esc(item.name)}" aria-pressed="${index === 0}"></button>`).join('')}</div>
    ${continueRowHTML()}
    <section class="section platform-section" aria-label="Explorar contenido"><div class="platform-strip">
      <a href="#/plataformas" class="platform-tile platform-apple"><span>Plataformas</span><strong>Todo en un lugar.</strong><small>Explorar canales ↗</small></a>
      <a href="#/peliculas" class="platform-tile"><span class="tile-symbol">◉</span><strong>Películas</strong><small>Una noche de cine</small></a>
      <a href="#/series" class="platform-tile"><span class="tile-symbol">▤</span><strong>Series</strong><small>Un episodio más</small></a>
      <a href="#/anime" class="platform-tile"><span class="tile-symbol">✦</span><strong>Anime</strong><small>Otros universos</small></a>
      <a href="#/mi-lista" class="platform-tile"><span class="tile-symbol">＋</span><strong>Mi lista</strong><small>Tus próximos favoritos</small></a>
    </div></section>
    <section class="section">
      ${sectionHead('Una buena noche empieza aquí', '#/peliculas')}
      <div class="row">${movies.slice(0, 14).map(item => cardHTML(item, { landscape: true })).join('')}</div>
    </section>
    <section class="section">
      ${sectionHead('Series destacadas', '#/series')}
      <div class="row">${series.slice(0, 14).map(item => cardHTML(item, { landscape: true })).join('')}</div>
    </section>
    ${recent.length ? `<section class="section">${sectionHead('Estrenos recientes', '#/peliculas')}<div class="row">${recent.map(cardHTML).join('')}</div></section>` : ''}
    ${topRated.length ? `<section class="section ranked-section"><div class="collection-kicker">LAS FAVORITAS DEL PÚBLICO</div>${sectionHead('Top 10 · Mejor valoradas', '#/peliculas')}<div class="row ranked-row">${topRated.slice(0, 10).map((item, index) => `<div class="ranked-item"><span class="rank-number" aria-hidden="true">${index + 1}</span>${cardHTML(item)}</div>`).join('')}</div></section>` : ''}
    <section class="section discover-section"><div class="collection-kicker">ENCUENTRA TU MOMENTO</div>${sectionHead('¿Qué te apetece ver?', '')}
      <div class="mood-filters" role="group" aria-label="Filtrar recomendaciones por género">
        ${[['all','Para ti'],['action','Acción'],['drama','Drama'],['comedy','Comedia'],['sci-fi','Ciencia ficción'],['thriller','Suspenso']].map(([genre, label], i) => `<button class="mood-chip ${i === 0 ? 'active' : ''}" data-mood="${genre}" aria-pressed="${i === 0}">${label}</button>`).join('')}
      </div><div id="mood-results" aria-live="polite"><div class="row">${all.slice(0, 10).map(item => cardHTML(item, { landscape: true })).join('')}</div></div>
    </section>
    <aside class="cinema-signoff"><span class="signoff-mark">▶</span><h2>Grandes historias.<br><span>En cualquier pantalla.</span></h2><p>Tu espacio para descubrir, guardar y volver a ver.</p><a href="#/mi-lista">Explora tu lista <span aria-hidden="true">↗</span></a></aside>
  `;

  bindCatalogNotice(view, reload);
  bindFavButtons(view);
  view.querySelectorAll('[data-mood]').forEach(button => button.addEventListener('click', () => {
    view.querySelectorAll('[data-mood]').forEach(chip => {
      chip.classList.toggle('active', chip === button);
      chip.setAttribute('aria-pressed', String(chip === button));
    });
    const genre = button.dataset.mood;
    const aliases = { action: ['action', 'acción'], drama: ['drama'], comedy: ['comedy', 'comedia'], 'sci-fi': ['sci-fi', 'science fiction', 'ciencia ficción'], thriller: ['thriller', 'suspenso'] };
    const items = genre === 'all' ? all : all.filter(item => (item.genres || []).some(g => aliases[genre]?.includes(g.toLowerCase())));
    document.getElementById('mood-results').innerHTML = items.length ? `<div class="row">${items.slice(0, 14).map(item => cardHTML(item, { landscape: true })).join('')}</div>` : '<p class="mood-empty">No hay títulos de este género en la selección actual. Prueba otro género o usa la búsqueda.</p>';
    bindFavButtons(view);
  }));
  const highlights = [featured, ...series.slice(0, 2)].filter(Boolean);
  view.querySelectorAll('[data-feature]').forEach(button => button.addEventListener('click', () => {
    document.getElementById('featured-stage').innerHTML = heroHTML(highlights[Number(button.dataset.feature)]);
    view.querySelectorAll('[data-feature]').forEach(dot => {
      const selected = dot === button;
      dot.classList.toggle('selected', selected);
      dot.setAttribute('aria-pressed', String(selected));
    });
    bindFavButtons(view);
  }));
}

function continueRowHTML() {
  const entries = getContinueWatching();
  if (!entries.length) return '';

  return `
    <section class="section">
      ${sectionHead('Abiertos recientemente', '')}
      <div class="row">
        ${entries.map((entry) => {
          const isSeries = entry.type === 'series';
          const href = isSeries
            ? `#/ver/series/${encodeURIComponent(entry.id)}/${Number(entry.season) || 1}/${Number(entry.episode) || 1}`
            : `#/ver/movie/${encodeURIComponent(entry.id)}`;
          return cardHTML(entry, {
            href,
            badge: isSeries ? `T${entry.season || 1} · E${entry.episode || 1}` : 'Película'
          });
        }).join('')}
      </div>
    </section>`;
}

function heroHTML(item) {
  const isSeries = item.type === 'series';
  const href = detailHref(item);
  const favorite = isFavorite(item.id);
  const continued = getContinueWatching().find(entry => entry.id === item.id && entry.type === item.type);
  const playHref = isSeries
    ? `#/ver/series/${encodeURIComponent(item.id)}/${Number(continued?.season) || 1}/${Number(continued?.episode) || 1}`
    : `#/ver/movie/${encodeURIComponent(item.id)}`;
  const image = backdropUrl(item);
  const genres = (item.genres || []).slice(0, 3);

  return `
    <section class="hero">
      <div class="hero-bg">
        ${image ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer" data-remove-on-error />` : ''}
      </div>
      <div class="hero-content">
        <span class="hero-kicker"><span class="dot"></span> SELECCIÓN STREAMFLIX · ${typeLabel(item.type)}</span>
        <h1 class="hero-title">${esc(item.name)}</h1>
        <div class="hero-meta">
          ${yearOf(item) ? `<span class="chip">${esc(yearOf(item))}</span>` : ''}
          ${item.rating ? `<span class="chip rating">★ ${esc(item.rating.toFixed(1))}</span>` : ''}
          ${genres.map((genre) => `<span class="chip">${esc(genre)}</span>`).join('')}
          ${item.runtime ? `<span class="chip">${esc(item.runtime)}</span>` : ''}
        </div>
        <p class="hero-desc">${esc(item.description || 'Sin sinopsis disponible.')}</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="${playHref}">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13L19 12z"/></svg>
            Ver ahora
          </a>
          <a class="btn btn-ghost" href="${href}">Más información</a>
          <button class="btn btn-ghost ${favorite ? 'active' : ''}" type="button" data-fav
            data-id="${esc(item.id)}" data-type="${esc(item.type)}" data-name="${esc(item.name)}"
            data-poster="${esc(posterUrl(item))}" data-year="${esc(yearOf(item))}" data-rating="${item.rating || ''}"
            aria-pressed="${favorite}">
            ♥ ${favorite ? 'En Mi lista' : 'Mi lista'}
          </button>
        </div>
      </div>
    </section>`;
}
