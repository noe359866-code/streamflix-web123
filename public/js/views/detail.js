import { getMeta, resolveBotStreams } from '../api.js';
import { getProviders, isProviderCompatible } from '../providers.js';
import { isFavorite } from '../store.js';
import { esc, toast, openModal, posterUrl, backdropUrl, skeletonGrid, emptyHTML, yearOf, typeLabel, initials, bindFavButtons } from '../ui.js';
import { validMediaId, validImdb, validEpisode, renderNotFound, sectionHead } from './shared.js';

export async function renderDetail(context, type, id) {
  const { view, signal, isCurrent, reload } = context;
  if (!validMediaId(id)) return renderNotFound(context);
  document.title = 'Cargando… — StreamFlix';
  view.innerHTML = `<div class="skeleton detail-skel"></div><div style="margin-top:24px">${skeletonGrid(4)}</div>`;

  let item;
  try {
    item = await getMeta(type, id, { signal });
  } catch (error) {
    signal.throwIfAborted();
    if (!isCurrent()) return;
    document.title = 'No se pudo cargar — StreamFlix';
    const playerPath = type === 'movie' ? `#/ver/movie/${encodeURIComponent(id)}` : `#/ver/series/${encodeURIComponent(id)}/1/1`;
    const playerFallback = validImdb(id) && ['movie', 'series'].includes(type)
      ? ` <a class="btn btn-ghost" href="${playerPath}">Probar reproductores por IMDb${type === 'series' ? ' · T1 E1' : ''}</a>` : '';
    view.innerHTML = emptyHTML(
      'No se pudo cargar la ficha',
      'El catálogo no devolvió este título. Revisa tu conexión y vuelve a intentarlo.',
      `<button class="btn btn-primary" type="button" data-detail-retry>Reintentar</button>${playerFallback} <a class="btn btn-ghost" href="#/">Volver al inicio</a>`
    );
    view.querySelector('[data-detail-retry]').addEventListener('click', reload);
    return;
  }
  if (!isCurrent()) return;

  document.title = `${item.name} — StreamFlix`;
  const isSeries = type === 'series';
  const episodes = isSeries
    ? (item.videos || []).filter((video) => validEpisode(Number(video.season)) && validEpisode(Number(video.episode)))
      .sort((a, b) => Number(a.season) - Number(b.season) || Number(a.episode) - Number(b.episode))
    : [];
  const seasons = [...new Set(episodes.map((video) => Number(video.season)))].sort((a, b) => a - b);
  const trailer = (item.trailers || []).find((video) => youtubeId(video))
    || (item.trailerStreams || []).find((video) => youtubeId(video));
  const favorite = isFavorite(item.id);
  const firstEpisode = episodes[0];
  const playHref = isSeries
    ? `#/ver/series/${encodeURIComponent(item.id)}/${Number(firstEpisode?.season) || 1}/${Number(firstEpisode?.episode) || 1}`
    : `#/ver/movie/${encodeURIComponent(item.id)}`;

  view.innerHTML = `
    <section class="detail-hero">
      <div class="backdrop">
        ${backdropUrl(item) ? `<img src="${esc(backdropUrl(item))}" alt="" referrerpolicy="no-referrer" data-remove-on-error />` : ''}
      </div>
      <div class="detail-inner">
        <div class="detail-poster">
          <span class="poster-mark" aria-hidden="true">${esc(initials(item.name))}</span>
          ${posterUrl(item) ? `<img src="${esc(posterUrl(item))}" alt="" referrerpolicy="no-referrer" data-remove-on-error />` : ''}
        </div>
        <div class="detail-info">
          <div class="detail-kicker">${typeLabel(item.type)} · StreamFlix</div>
          <h1 class="detail-title">${esc(item.name)}</h1>
          <div class="detail-meta">
            ${item.rating ? `<span class="chip rating">★ ${esc(item.rating.toFixed(1))}</span>` : ''}
            ${yearOf(item) ? `<span class="chip">${esc(yearOf(item))}</span>` : ''}
            ${item.runtime ? `<span class="chip">${esc(item.runtime)}</span>` : ''}
            ${item.country ? `<span class="chip">${esc(item.country)}</span>` : ''}
            ${(item.genres || []).map((genre) => `<span class="chip">${esc(genre)}</span>`).join('')}
          </div>
          <p class="detail-desc">${esc(item.description || 'Sin sinopsis disponible.')}</p>
          <div class="detail-actions">
            <a class="btn-play" href="${playHref}">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.1v13.8L19.4 12 8 5.1Z"/></svg>
              Reproducir
            </a>
            <button class="icon-circle button-icon ${favorite ? 'active' : ''}" type="button" data-fav
              data-id="${esc(item.id)}" data-type="${esc(item.type)}" data-name="${esc(item.name)}"
              data-poster="${esc(posterUrl(item))}" data-year="${esc(yearOf(item))}" data-rating="${item.rating || ''}"
              aria-label="${favorite ? 'Quitar de Mi lista' : 'Agregar a Mi lista'}" aria-pressed="${favorite}" title="Mi lista">
              <span class="icon-plus" aria-hidden="true">+</span><span class="icon-check" aria-hidden="true">✓</span>
            </button>
            ${youtubeId(trailer) ? `<button class="btn btn-ghost" type="button" data-trailer="${esc(youtubeId(trailer))}">Tráiler</button>` : ''}
            <a class="btn btn-ghost" href="#/servidores">Servidores</a>
          </div>
          <div id="bot-availability" class="bot-availability" hidden></div>
          ${item.cast?.length ? `<p class="detail-cast"><strong>Reparto:</strong> ${item.cast.map((actor) => esc(actor)).join(', ')}</p>` : ''}
        </div>
      </div>
    </section>
    ${isSeries ? seasonsHTML(item, episodes, seasons) : movieExtrasHTML(item)}
  `;

  bindFavButtons(view);
  bindTrailer(view);
  if (isSeries) bindSeasonTabs(view, item, episodes, seasons);
  loadBotAvailability({ view, signal, isCurrent, item, type, firstEpisode });
}

function safeHttps(url) {
  return typeof url === 'string' && /^https:\/\//i.test(url) ? url : '';
}

async function loadBotAvailability({ view, signal, isCurrent, item, type, firstEpisode }) {
  const box = view.querySelector('#bot-availability');
  if (!box) return;
  try {
    const data = await resolveBotStreams({
      type,
      id: item.id,
      kind: item.spfxKind || '',
      slug: item.spfxSlug || '',
      season: Number(firstEpisode?.season) || 1,
      episode: Number(firstEpisode?.episode) || 1,
      title: item.name,
      year: yearOf(item),
      tmdbId: item.tmdbId || ''
    }, { signal });
    if (!isCurrent() || !data?.found || !data.options.length) return;
    const basePlay = type === 'series'
      ? `#/ver/series/${encodeURIComponent(item.id)}/${Number(firstEpisode?.season) || 1}/${Number(firstEpisode?.episode) || 1}`
      : `#/ver/movie/${encodeURIComponent(item.id)}`;
    const spinoffUrl = safeHttps(data.match?.spinoffUrl);
    box.hidden = false;
    box.innerHTML = `
      <div class="bot-availability-head">
        <span class="bot-pill">⚡ SpinFlix Bot</span>
        <span class="muted small">Opciones encontradas${type === 'series' ? ` (T${Number(firstEpisode?.season) || 1}·E${Number(firstEpisode?.episode) || 1})` : ''}</span>
        ${spinoffUrl ? `<a class="link small" href="${esc(spinoffUrl)}" target="_blank" rel="noopener noreferrer">Abrir en SpinFlix ↗</a>` : ''}
      </div>
      <div class="bot-option-chips">
        ${data.options.map(opt => `
          <a class="mini-provider" href="${basePlay}?server=${encodeURIComponent(opt.id)}">
            <span>${opt.mode === 'mp4' ? '🎬' : '▶'}</span>
            <span>${esc(opt.language || 'Español')}</span>
            <span class="muted small">${esc(opt.quality || 'HD')}</span>
          </a>`).join('')}
      </div>`;
  } catch {
    /* Fallo silencioso: los servidores de respaldo siguen disponibles. */
  }
}

function seasonsHTML(item, episodes, seasons) {
  if (!seasons.length) {
    return `
      <section class="section">
        ${sectionHead('Episodios', '#/servidores')}
        <form class="manual-ep" data-manual-ep data-id="${esc(item.id)}">
          <label>Temporada <input type="number" name="season" min="1" max="999" required value="1" /></label>
          <label>Episodio <input type="number" name="episode" min="1" max="999" required value="1" /></label>
          <button class="btn btn-primary btn-sm" type="submit">Reproducir</button>
        </form>
        <p class="hint">El catálogo no devolvió la lista de episodios. Puedes indicar la temporada y el episodio manualmente.</p>
      </section>`;
  }

  const firstSeason = seasons[0];
  return `
    <section class="section">
      <div class="section-head">
        <h2>Episodios</h2>
        <span class="muted small">${episodes.length} episodios</span>
      </div>
      <div class="season-tabs" role="tablist" aria-label="Temporadas">
        ${seasons.map((season, index) => `
          <button class="season-tab ${index === 0 ? 'active' : ''}" type="button" role="tab"
            id="season-tab-${season}" data-season="${season}" aria-selected="${index === 0}"
            aria-controls="episode-list" tabindex="${index === 0 ? '0' : '-1'}">Temporada ${season}</button>`).join('')}
      </div>
      <div id="episode-list" data-active-season="${firstSeason}">
        ${episodesForSeasonHTML(item, episodes, firstSeason)}
      </div>
    </section>`;
}

function episodesForSeasonHTML(item, episodes, season) {
  const list = episodes
    .filter((video) => Number(video.season) === Number(season))
    .sort((a, b) => Number(a.episode) - Number(b.episode));

  if (!list.length) return emptyHTML('Sin episodios', 'No hay episodios listados para esta temporada.');

  return `<div class="episode-list">
    ${list.map((episode) => `
      <a class="episode" href="#/ver/series/${encodeURIComponent(item.id)}/${Number(episode.season)}/${Number(episode.episode)}">
        <span class="episode-num">${esc(String(Number(episode.episode)).padStart(2, '0'))}</span>
        <div>
          <h4>${esc(episode.name || `Episodio ${episode.episode}`)}</h4>
          ${episode.overview ? `<p>${esc(episode.overview)}</p>` : ''}
        </div>
      </a>`).join('')}
  </div>`;
}

function bindSeasonTabs(root, item, episodes, seasons) {
  const manual = root.querySelector('[data-manual-ep]');
  if (manual) {
    manual.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(manual);
      const season = Number(data.get('season'));
      const episode = Number(data.get('episode'));
      if (!validEpisode(season) || !validEpisode(episode)) return;
      location.hash = `#/ver/series/${encodeURIComponent(manual.dataset.id)}/${season}/${episode}`;
    });
  }

  const list = root.querySelector('#episode-list');
  if (!list) return;
  const tabs = [...root.querySelectorAll('[role="tab"]')];

  const activate = (button) => {
    tabs.forEach((other) => {
      const active = other === button;
      other.classList.toggle('active', active);
      other.setAttribute('aria-selected', String(active));
      other.tabIndex = active ? 0 : -1;
    });
    const season = Number(button.dataset.season);
    list.dataset.activeSeason = season;
    list.innerHTML = episodesForSeasonHTML(item, episodes, season);
  };

  tabs.forEach((button) => {
    button.addEventListener('click', () => activate(button));
  });
  root.querySelector('.season-tabs')?.addEventListener('keydown', (event) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : (index - 1 + tabs.length) % tabs.length;
    tabs[nextIndex].focus();
    activate(tabs[nextIndex]);
  });
}

function movieExtrasHTML(item) {
  const providers = getProviders().filter(
    (provider) => provider.spanish && isProviderCompatible(provider, item)
  );
  return `
    <section class="section">
      <div class="section-head">
        <h2>Opciones externas</h2>
        <a class="link" href="#/servidores">Ver todos los servidores</a>
      </div>
      <p class="hint">Compatibilidad de enlace, no disponibilidad confirmada. El contenido depende de cada proveedor.</p>
      <div class="provider-row">
        ${providers.map((provider) => `
          <a class="mini-provider" href="#/ver/movie/${encodeURIComponent(item.id)}?server=${encodeURIComponent(provider.id)}">
            <span>${esc(provider.flag)}</span>${esc(provider.name)}
          </a>`).join('')}
      </div>
    </section>`;
}

function youtubeId(video) {
  if (!video) return '';
  const fromUrl = String(video.url || '').match(/(?:youtu\.be\/|[?&]v=|embed\/)([\w-]{11})(?:[^\w-]|$)/);
  const candidate = fromUrl?.[1] || video.ytId || (!video.url && (video.source || video.id)) || '';
  return /^[\w-]{11}$/.test(candidate) ? candidate : '';
}

function bindTrailer(root) {
  root.querySelectorAll('[data-trailer]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.trailer;
      if (!id) {
        toast('No hay tráiler disponible', 'error');
        return;
      }
      openModal({
        title: 'Tráiler',
        body: `<div class="trailer-frame">
          <iframe src="https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1"
            title="Tráiler" sandbox="allow-scripts allow-presentation"
            referrerpolicy="no-referrer" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
        </div>`
      });
    });
  });
}
