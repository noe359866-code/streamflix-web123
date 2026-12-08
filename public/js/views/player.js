import { getMeta } from '../api.js';
import { getProviders, buildUrl, isProviderCompatible } from '../providers.js';
import { getPrefs, saveContinueWatching, getContinueWatching, getFavorites } from '../store.js';
import { esc, emptyHTML, detailHref, yearOf } from '../ui.js';
import { createEmbedController } from '../embed-controller.js';
import { validImdb, validEpisode, renderNotFound } from './shared.js';

export function playerHref(type, id, season = 1, episode = 1, server = '') {
  const path = type === 'series'
    ? `#/ver/series/${encodeURIComponent(id)}/${season}/${episode}`
    : `#/ver/movie/${encodeURIComponent(id)}`;
  return path + (server ? `?server=${encodeURIComponent(server)}` : '');
}

export async function renderPlayer(context, type, id, season = 1, episode = 1, serverId = '') {
  const { view, signal, isCurrent, reload } = context;
  if (!['movie', 'series'].includes(type) || !validImdb(id)
    || (type === 'series' && (!validEpisode(season) || !validEpisode(episode)))) return renderNotFound(context);
  document.title = 'Abriendo reproductor — StreamFlix';
  view.innerHTML = '<div class="player"><div class="skeleton player-skel"></div></div>';

  let item = null;
  try { item = await getMeta(type, id, { signal }); }
  catch { signal.throwIfAborted(); }
  if (!isCurrent()) return;

  // Si Cinemeta falla, reutiliza el título ya guardado en el perfil antes de mostrar el ID.
  const saved = [...getContinueWatching(), ...getFavorites()].find((entry) => entry.id === id && entry.type === type);
  const title = item?.name || saved?.name || 'Título sin datos';

  const providers = getProviders().filter(provider => isProviderCompatible(provider, { id, tmdbId: item?.tmdbId }, type));
  if (!providers.length) {
    view.innerHTML = emptyHTML(
      'Sin enlaces compatibles',
      'Falta un identificador o no hay una URL HTTPS válida para este tipo de contenido. Reintenta la ficha o revisa los servidores configurados.',
      `<button class="btn btn-primary" type="button" data-player-retry>Reintentar</button> <a class="btn btn-ghost" href="${detailHref({ type, id })}">Volver a la ficha</a>`
    );
    view.querySelector('[data-player-retry]').addEventListener('click', reload);
    return;
  }
  const prefs = getPrefs();
  const selected = providers.find(provider => provider.id === serverId)
    || providers.find(provider => provider.id === prefs.defaultServer) || providers[0];
  const isSeries = type === 'series';
  const episodes = isSeries ? (item?.videos || []).filter(video => validEpisode(Number(video.season)) && validEpisode(Number(video.episode))) : [];
  const currentEpisode = episodes.find(video => Number(video.season) === season && Number(video.episode) === episode);
  document.title = `${title} · Reproductor — StreamFlix`;

  view.innerHTML = `
    <div class="player">
      <div class="player-top">
        <div class="player-title">
          <a class="back-link" href="${detailHref({ type, id })}">← Volver a la ficha</a>
          <h1>${esc(title)} ${isSeries ? `<span class="muted">· T${season} · E${episode}</span>` : ''}</h1>
          ${currentEpisode ? `<p>${esc(currentEpisode.name || '')}</p>` : ''}
        </div>
        <div class="player-top-actions">
          <button class="btn btn-ghost btn-sm" type="button" id="reload-frame">↻ Recargar</button>
          <a class="btn btn-ghost btn-sm" id="open-external" target="_blank" rel="noopener noreferrer">Abrir fuera ↗</a>
        </div>
      </div>
      ${!item ? '<aside class="catalog-notice" role="status">No se pudo cargar la ficha. Solo se muestran enlaces que funcionan con el ID disponible. <button class="btn btn-ghost btn-sm" data-player-retry>Reintentar ficha</button></aside>' : ''}
      <aside class="catalog-notice" id="privacy-notice">El reproductor externo recibirá tu dirección IP y puede registrar actividad o mostrar publicidad. Al abrirlo fuera, sales de esta aplicación. <button class="btn btn-primary btn-sm" type="button" id="load-provider">Cargar reproductor externo</button></aside>
      <div class="player-frame">
        <div id="frame-host" class="frame-host"></div>
        <div class="frame-tools"><span id="current-server-badge" class="server-badge"></span></div>
      </div>
      <div class="player-recovery">
        <p id="player-status" class="player-status" role="status" aria-live="polite" aria-atomic="true"></p>
        <button id="next-server" class="btn btn-ghost btn-sm" type="button" ${providers.length < 2 ? 'hidden' : ''}>Probar otro servidor →</button>
      </div>
      ${serverPanelHTML(providers)}
      <p id="provider-episode-hint" class="hint" hidden>Este proveedor abre su propia lista de episodios. Elige el capítulo dentro de su reproductor.</p>
      <div id="player-episodes"></div>
    </div>`;

  saveContinueWatching({ id, type, name: title, poster: item?.poster || saved?.poster || '', year: item ? yearOf(item) : (saved?.year || ''), rating: item?.rating || saved?.rating || 0, genres: item?.genres || saved?.genres || [], season, episode });
  bindPlayerControls(context, { type, id, season, episode, item, episodes, providers, selected });
}

function serverPanelHTML(providers) {
  return `<section class="server-panel" aria-label="Elegir reproductor externo">
    <div class="server-head"><div><h2>Reproductores externos</h2><p id="selected-server-info" class="muted small"></p></div></div>
    <div class="server-list">
      ${providers.map(provider => `<button class="server-btn" type="button" data-server="${esc(provider.id)}" aria-pressed="false">
        <span class="server-flag">${esc(provider.flag)}</span><span><span class="server-name">${esc(provider.name)}</span><span class="server-sub">${esc((provider.langs || []).join(' · '))}</span></span>
      </button>`).join('')}
    </div>
    <p class="hint">Los enlaces son compatibles con este ID, pero la reproducción no está verificada. El proveedor recibe tu conexión y puede registrar actividad o mostrar publicidad. El contenido y los idiomas dependen de terceros. Si no inicia, prueba otro servidor o usa «Abrir fuera».</p>
  </section>`;
}

export function episodeNavHTML(id, episodes, season, episode, serverId) {
  if (!episodes.length) return '';
  const seasons = [...new Set(episodes.map(video => Number(video.season)))].sort((a, b) => a - b);
  const sorted = [...episodes].sort((a, b) => Number(a.season) - Number(b.season) || Number(a.episode) - Number(b.episode));
  const index = sorted.findIndex(video => Number(video.season) === season && Number(video.episode) === episode);
  const previous = index >= 0 ? sorted[index - 1] : null;
  const next = index >= 0 ? sorted[index + 1] : null;
  const href = video => esc(playerHref('series', id, Number(video.season), Number(video.episode), serverId));
  return `<section class="server-panel" aria-label="Elegir episodio">
    <div class="server-head"><h2>Episodios</h2><label class="select-inline">Temporada <select id="season-select" aria-label="Temporada">
      ${seasons.map(value => `<option value="${value}" ${value === season ? 'selected' : ''}>${value}</option>`).join('')}
    </select></label></div>
    <div class="ep-nav">
      ${previous ? `<a class="btn btn-ghost btn-sm" href="${href(previous)}">← Anterior</a>` : '<span class="btn btn-ghost btn-sm disabled" aria-disabled="true">← Anterior</span>'}
      ${sorted.filter(video => Number(video.season) === season).map(video => `<a class="ep-chip ${Number(video.episode) === episode ? 'active' : ''}" href="${href(video)}" ${Number(video.episode) === episode ? 'aria-current="true"' : ''} title="${esc(video.name || '')}">${String(video.episode).padStart(2, '0')}</a>`).join('')}
      ${next ? `<a class="btn btn-ghost btn-sm" href="${href(next)}">Siguiente →</a>` : '<span class="btn btn-ghost btn-sm disabled" aria-disabled="true">Siguiente →</span>'}
    </div>
  </section>`;
}

function bindPlayerControls(context, { type, id, season, episode, item, episodes, providers, selected }) {
  const { view, isCurrent, onCleanup, reload } = context;
  const browser = view.ownerDocument.defaultView;
  const status = view.querySelector('#player-status');
  let current = selected;
  let frameState = 'awaiting-consent';
  let allowedProvider = null;
  const messages = {
    'awaiting-consent': 'Elige cargar el reproductor externo para continuar.',
    loading: 'Cargando la página del proveedor…',
    'loaded-unverified': 'El marco terminó de cargar. No podemos confirmar que el vídeo esté disponible. Si no inicia, prueba otro servidor.',
    timeout: 'El proveedor está tardando demasiado. Puedes recargar, probar otro servidor o abrirlo fuera.',
    error: 'No se pudo cargar el reproductor externo. Prueba otro servidor o ábrelo fuera.'
  };
  const drawStatus = () => {
    if (!isCurrent()) return;
    const offline = browser.navigator.onLine === false;
    status.dataset.state = offline ? 'offline' : frameState;
    status.textContent = offline ? 'Sin conexión. Revisa tu red y pulsa Recargar cuando vuelva.' : `${current.name}: ${messages[frameState]}`;
  };
  const controller = createEmbedController({
    host: view.querySelector('#frame-host'),
    onState(state) { frameState = state; drawStatus(); }
  });
  onCleanup(() => controller.dispose());
  browser.addEventListener('online', drawStatus);
  browser.addEventListener('offline', drawStatus);
  onCleanup(() => {
    browser.removeEventListener('online', drawStatus);
    browser.removeEventListener('offline', drawStatus);
  });

  const update = provider => {
    if (!isCurrent()) return;
    const url = buildUrl(provider, { type, imdb: id, tmdb: item?.tmdbId, season, episode, lang: getPrefs().subsLang });
    if (!url) {
      current = provider;
      frameState = 'error';
      drawStatus();
      return;
    }
    current = provider;
    view.querySelector('#open-external').href = url;
    view.querySelector('#current-server-badge').textContent = `${provider.flag || ''} ${provider.name}`;
    view.querySelector('#selected-server-info').textContent = `${provider.name} · ${(provider.langs || []).join(', ')} · Sin comprobar en vivo`;
    view.querySelector('#provider-episode-hint').hidden = !(type === 'series' && provider.id === 'playlatinsrc');
    view.querySelectorAll('[data-server]').forEach(button => {
      const active = button.dataset.server === provider.id;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    view.querySelector('#player-episodes').innerHTML = episodeNavHTML(id, episodes, season, episode, provider.id);
    view.querySelector('#season-select')?.addEventListener('change', event => {
      const chosenSeason = Number(event.target.value);
      const first = episodes.filter(video => Number(video.season) === chosenSeason).sort((a, b) => Number(a.episode) - Number(b.episode))[0];
      browser.location.hash = playerHref('series', id, chosenSeason, Number(first?.episode) || 1, current.id);
    });
    browser.history.replaceState(null, '', playerHref(type, id, season, episode, provider.id));
    if (allowedProvider === provider.id) {
      controller.load(url, `${item?.name || id} — ${provider.name}`);
    } else {
      controller.clear();
      frameState = 'awaiting-consent';
      drawStatus();
    }
    view.querySelector('#load-provider').hidden = allowedProvider === provider.id;
  };

  view.querySelector('#load-provider').addEventListener('click', () => { allowedProvider = current.id; update(current); });
  view.querySelectorAll('[data-server]').forEach(button => button.addEventListener('click', () => {
    const provider = providers.find(entry => entry.id === button.dataset.server);
    if (provider) update(provider);
  }));
  view.querySelector('#next-server').addEventListener('click', () => update(providers[(providers.indexOf(current) + 1) % providers.length]));
  view.querySelector('#reload-frame').addEventListener('click', () => update(current));
  view.querySelector('[data-player-retry]')?.addEventListener('click', reload);
  update(selected);
}
