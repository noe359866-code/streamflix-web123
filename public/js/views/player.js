import { getMeta, resolveBotStreams } from '../api.js';
import { getProviders, buildUrl, isProviderCompatible } from '../providers.js';
import { getPrefs, saveContinueWatching, getContinueWatching, getFavorites } from '../store.js';
import { esc, emptyHTML, detailHref, yearOf } from '../ui.js';
import { createEmbedController } from '../embed-controller.js';
import { validImdb, validMediaId, parseSpfxId, validEpisode, renderNotFound } from './shared.js';

export function playerHref(type, id, season = 1, episode = 1, server = '') {
  const path = type === 'series'
    ? `#/ver/series/${encodeURIComponent(id)}/${season}/${episode}`
    : `#/ver/movie/${encodeURIComponent(id)}`;
  return path + (server ? `?server=${encodeURIComponent(server)}` : '');
}

function safeHttps(url) {
  return typeof url === 'string' && /^https:\/\//i.test(url) ? url : '';
}

function toBotProvider(option, spinoffUrl = '') {
  const mp4Url = safeHttps(option?.mp4Url);
  const embedUrl = safeHttps(option?.embedUrl);
  const hlsUrl = safeHttps(option?.hlsUrl);
  return {
    id: String(option.id || 'bot-0'),
    name: String(option.name || 'SpinFlix Bot'),
    flag: option.mode === 'mp4' || option.mode === 'hls' ? '🎬' : '⚡',
    spanish: true,
    isBot: true,
    mode: mp4Url ? 'mp4' : embedUrl ? 'embed' : hlsUrl ? 'hls' : '',
    mp4Url,
    embedUrl,
    hlsUrl,
    langs: [option.language || 'Español', option.quality || 'HD'].filter(Boolean),
    quality: option.quality || 'HD',
    spinoffUrl: safeHttps(spinoffUrl)
  };
}

// El bot puede devolver una URL HLS sin iframe, o una alternativa HLS al iframe.
// No garantiza CORS ni que el enlace siga vigente; el usuario decide cargarla.
function expandBotProviders(options, spinoffUrl) {
  return options.flatMap(option => {
    const primary = toBotProvider(option, spinoffUrl);
    const result = primary.mp4Url || primary.embedUrl || primary.hlsUrl ? [primary] : [];
    if (primary.hlsUrl && (primary.mp4Url || primary.embedUrl)) {
      result.push({ ...primary, id: `${primary.id}-hls`, name: `${primary.name} · HLS`, flag: '🎬', mode: 'hls', mp4Url: '', embedUrl: '' });
    }
    return result;
  });
}

function pickPreferredBotProvider(botProviders, subsLang = 'es') {
  if (!botProviders.length) return null;
  const preferSpanish = subsLang === 'es' || subsLang === 'es-MX';
  const match = botProviders.find(p => {
    const langs = (p.langs || []).join(' ').toLowerCase();
    if (preferSpanish) return /latino|castellano|español/.test(langs);
    return /inglés|english|subtitulado/.test(langs);
  });
  return match || botProviders[0];
}

export async function renderPlayer(context, type, id, season = 1, episode = 1, serverId = '') {
  const { view, signal, isCurrent, reload } = context;
  if (!['movie', 'series'].includes(type) || !validMediaId(id)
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
  const spfx = parseSpfxId(id);
  const effectiveImdb = validImdb(id) ? id : (validImdb(item?.imdbId) ? item.imdbId : '');

  const fallbackProviders = effectiveImdb
    ? getProviders().filter(provider => isProviderCompatible(provider, { id: effectiveImdb, tmdbId: item?.tmdbId }, type))
    : [];

  let initialBotData = null;
  if (spfx || !fallbackProviders.length) {
    try {
      initialBotData = await resolveBotStreams({
        type,
        id,
        kind: spfx?.kind || item?.spfxKind || '',
        slug: spfx?.slug || item?.spfxSlug || '',
        season,
        episode,
        title: item?.name || saved?.name || '',
        year: item ? yearOf(item) : (saved?.year || ''),
        tmdbId: item?.tmdbId || ''
      }, { signal });
    } catch {
      signal.throwIfAborted();
    }
    if (!isCurrent()) return;
  }

  const initialBotProviders = expandBotProviders(initialBotData?.found ? initialBotData.options : [], initialBotData?.match?.spinoffUrl);

  const providers = [...initialBotProviders, ...fallbackProviders];
  if (!providers.length) {
    view.innerHTML = emptyHTML(
      'Sin enlaces compatibles',
      'No se encontraron enlaces en SpinFlix Bot ni en los servidores por plantilla para este título. Reintenta o prueba otro título.',
      `<button class="btn btn-primary" type="button" data-player-retry>Reintentar</button> <a class="btn btn-ghost" href="${detailHref({ type, id })}">Volver a la ficha</a>`
    );
    view.querySelector('[data-player-retry]').addEventListener('click', reload);
    return;
  }

  const prefs = getPrefs();
  const selected = providers.find(provider => provider.id === serverId)
    || (prefs.defaultServer === 'spinflix-bot' && initialBotProviders.length
      ? pickPreferredBotProvider(initialBotProviders, prefs.subsLang)
      : providers.find(provider => provider.id === prefs.defaultServer))
    || providers[0];

  const isSeries = type === 'series';
  const episodes = isSeries ? (item?.videos || []).filter(video => validEpisode(Number(video.season)) && validEpisode(Number(video.episode))) : [];
  const currentEpisode = episodes.find(video => Number(video.season) === season && Number(video.episode) === episode);
  const initialSpinoffUrl = safeHttps(initialBotData?.match?.spinoffUrl || item?.spinoffUrl);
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
          <a class="btn btn-ghost btn-sm" id="open-spinoff" target="_blank" rel="noopener noreferrer" ${initialSpinoffUrl ? `href="${esc(initialSpinoffUrl)}"` : 'hidden'}>SpinFlix ↗</a>
          <a class="btn btn-ghost btn-sm" id="open-external" target="_blank" rel="noopener noreferrer">Abrir fuera ↗</a>
        </div>
      </div>
      ${!item ? '<aside class="catalog-notice" role="status">No se pudo cargar la ficha. Solo se muestran enlaces que funcionan con el ID disponible. <button class="btn btn-ghost btn-sm" data-player-retry>Reintentar ficha</button></aside>' : ''}
      <aside class="catalog-notice" id="privacy-notice">El reproductor externo recibirá tu dirección IP y puede registrar actividad o mostrar publicidad. Al abrirlo fuera, sales de esta aplicación.</aside>
      <div class="player-frame">
        <div id="frame-host" class="frame-host"></div>
        <div class="player-gate" id="player-gate">
          <p>Elige cuándo conectar con el reproductor externo.</p>
          <button class="btn btn-primary" type="button" id="load-provider">▶ Cargar reproductor externo</button>
        </div>
        <div class="frame-tools"><span id="current-server-badge" class="server-badge"></span></div>
      </div>
      <div class="player-recovery">
        <p id="player-status" class="player-status" role="status" aria-live="polite" aria-atomic="true"></p>
        <button id="next-server" class="btn btn-ghost btn-sm" type="button" ${providers.length < 2 ? 'hidden' : ''}>Probar otro servidor →</button>
      </div>
      <div id="compatibility-options" class="player-compatibility" hidden>
        <p>¿No carga? El modo compatible permite almacenamiento del proveedor y comparte el dominio de esta web; ofrece menos aislamiento. Puede mostrar publicidad y no garantiza la reproducción.</p>
        <button id="compatibility-mode" class="btn btn-ghost btn-sm" type="button">Probar modo compatible</button>
      </div>
      ${serverPanelHTML(providers)}
      <p id="provider-episode-hint" class="hint" hidden>Este proveedor abre su propia lista de episodios. Elige el capítulo dentro de su reproductor.</p>
      <div id="player-episodes"></div>
    </div>`;

  saveContinueWatching({
    id,
    type,
    name: title,
    poster: item?.poster || saved?.poster || '',
    year: item ? yearOf(item) : (saved?.year || ''),
    rating: item?.rating || saved?.rating || 0,
    genres: item?.genres || saved?.genres || [],
    season,
    episode
  });

  bindPlayerControls(context, {
    type, id, effectiveImdb, season, episode, item, saved, episodes, providers, selected, serverId,
    skipBackgroundBot: Boolean(spfx || initialBotData)
  });
}

function serverButtonsHTML(providers) {
  return providers.map(provider => `<button class="server-btn ${provider.isBot ? 'server-btn-bot' : ''}" type="button" data-server="${esc(provider.id)}" aria-pressed="false">
    <span class="server-flag">${esc(provider.flag)}</span><span><span class="server-name">${esc(provider.name)}</span><span class="server-sub">${esc((provider.langs || []).join(' · '))}</span></span>
  </button>`).join('');
}

function serverPanelHTML(providers) {
  return `<section class="server-panel" aria-label="Elegir reproductor externo">
    <div class="server-head">
      <div><h2>Reproductores disponibles</h2><p id="selected-server-info" class="muted small"></p></div>
      <span id="bot-resolve-status" class="muted small"></span>
    </div>
    <div class="server-list" id="server-list">
      ${serverButtonsHTML(providers)}
    </div>
    <p class="hint">SpinFlix Bot consulta el título e idioma en LaMovieBot; los demás enlaces son plantillas de respaldo por ID. Los proveedores reciben tu conexión y su disponibilidad depende de terceros. Si no inicia, prueba otro servidor o usa «Abrir fuera».</p>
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

function bindPlayerControls(context, { type, id, effectiveImdb, season, episode, item, saved, episodes, providers, selected, serverId, skipBackgroundBot }) {
  const { view, signal, isCurrent, onCleanup, reload } = context;
  const browser = view.ownerDocument.defaultView;
  const status = view.querySelector('#player-status');
  const frameHost = view.querySelector('#frame-host');
  let current = selected;
  let frameState = 'awaiting-consent';
  let allowedProvider = null;
  let compatibilityProvider = null;
  let userSelectedProvider = false;
  let disposeVideo = () => {};
  const messages = {
    'awaiting-consent': 'Elige cargar el reproductor externo para continuar.',
    loading: 'Cargando la página del proveedor…',
    'loaded-unverified': 'El marco terminó de cargar. No podemos confirmar que el vídeo esté disponible. Si no inicia, prueba otro servidor.',
    'loaded-mp4': 'Vídeo directo listo.',
    'hls-unsupported': 'Este navegador no admite HLS de forma nativa. Prueba otro servidor o abre el enlace fuera.',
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
    host: frameHost,
    onState(state) { frameState = state; drawStatus(); }
  });
  const clearVideo = () => {
    disposeVideo();
    disposeVideo = () => {};
  };
  onCleanup(() => {
    clearVideo();
    controller.dispose();
  });
  browser.addEventListener('online', drawStatus);
  browser.addEventListener('offline', drawStatus);
  onCleanup(() => {
    browser.removeEventListener('online', drawStatus);
    browser.removeEventListener('offline', drawStatus);
  });

  const loadVideo = (url, title, mode) => {
    clearVideo();
    controller.clear();
    const video = frameHost.ownerDocument.createElement('video');
    video.id = 'player-video';
    video.className = 'player-video';
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.setAttribute('referrerpolicy', 'no-referrer');
    video.title = title;
    let active = true;
    const onReady = () => { if (active && isCurrent()) { frameState = 'loaded-mp4'; drawStatus(); } };
    const onError = () => { if (active && isCurrent()) { frameState = 'error'; drawStatus(); } };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    disposeVideo = () => {
      active = false;
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      try { video.pause(); } catch { /* noop */ }
      video.removeAttribute('src');
      video.remove();
    };
    frameHost.replaceChildren(video);
    if (mode === 'hls' && !video.canPlayType('application/vnd.apple.mpegurl')) {
      frameState = 'hls-unsupported';
      drawStatus();
      return;
    }
    frameState = 'loading';
    drawStatus();
    video.src = url;
  };

  const resolveUrlFor = provider => {
    if (provider.isBot) return provider.mode === 'mp4' ? provider.mp4Url : provider.mode === 'hls' ? provider.hlsUrl : provider.embedUrl;
    return buildUrl(provider, { type, imdb: effectiveImdb || id, tmdb: item?.tmdbId, season, episode, lang: getPrefs().subsLang });
  };

  const update = provider => {
    if (!isCurrent()) return;
    const url = resolveUrlFor(provider);
    if (!url) {
      current = provider;
      frameState = 'error';
      drawStatus();
      return;
    }
    if (current.id !== provider.id) compatibilityProvider = null;
    current = provider;
    view.querySelector('#open-external').href = url;
    view.querySelector('#current-server-badge').textContent = `${provider.flag || ''} ${provider.name}`;
    view.querySelector('#selected-server-info').textContent = `${provider.name} · ${(provider.langs || []).join(', ')}${provider.isBot ? ' · Resuelto por SpinFlix Bot' : ' · Sin comprobar en vivo'}`;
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
      if (provider.isBot && (provider.mode === 'mp4' || provider.mode === 'hls')) {
        loadVideo(url, `${item?.name || id} — ${provider.name}`, provider.mode);
      } else {
        clearVideo();
        controller.load(url, `${item?.name || id} — ${provider.name}`, { compatibility: compatibilityProvider === provider.id });
      }
    } else {
      clearVideo();
      controller.clear();
      frameState = 'awaiting-consent';
      drawStatus();
    }
    view.querySelector('#player-gate').hidden = allowedProvider === provider.id;
    let compatibleOrigin = false;
    try { const target = new URL(url); compatibleOrigin = target.protocol === 'https:' && target.origin !== browser.location.origin; } catch { /* URL inválida */ }
    view.querySelector('#compatibility-options').hidden = allowedProvider !== provider.id || (provider.isBot && (provider.mode === 'mp4' || provider.mode === 'hls')) || !compatibleOrigin;
    const compatibilityButton = view.querySelector('#compatibility-mode');
    compatibilityButton.disabled = compatibilityProvider === provider.id;
    compatibilityButton.textContent = compatibilityProvider === provider.id ? 'Modo compatible activado' : 'Probar modo compatible';
  };

  const bindServerButtons = () => {
    view.querySelectorAll('[data-server]').forEach(button => button.addEventListener('click', () => {
      const provider = providers.find(entry => entry.id === button.dataset.server);
      if (provider) { userSelectedProvider = true; update(provider); }
    }));
  };

  view.querySelector('#load-provider').addEventListener('click', () => { allowedProvider = current.id; update(current); });
  view.querySelector('#compatibility-mode').addEventListener('click', () => {
    if (allowedProvider !== current.id) return;
    compatibilityProvider = current.id;
    update(current);
  });
  bindServerButtons();
  view.querySelector('#next-server').addEventListener('click', () => { userSelectedProvider = true; update(providers[(providers.indexOf(current) + 1) % providers.length]); });
  view.querySelector('#reload-frame').addEventListener('click', () => update(current));
  view.querySelector('[data-player-retry]')?.addEventListener('click', reload);
  update(selected);

  if (!skipBackgroundBot) {
    const botStatus = view.querySelector('#bot-resolve-status');
    if (botStatus) botStatus.textContent = 'Buscando en SpinFlix Bot…';
    resolveBotStreams({
      type,
      id,
      season,
      episode,
      title: item?.name || saved?.name || '',
      year: item ? yearOf(item) : (saved?.year || ''),
      tmdbId: item?.tmdbId || ''
    }, { signal }).then(botData => {
      if (!isCurrent()) return;
      if (!botData?.found || !botData.options.length) {
        if (botStatus) botStatus.textContent = '';
        return;
      }
      const botProviders = expandBotProviders(botData.options, botData.match?.spinoffUrl);
      if (!botProviders.length) {
        if (botStatus) botStatus.textContent = '';
        return;
      }
      providers.splice(0, providers.length, ...botProviders, ...providers.filter(p => !p.isBot));
      const listEl = view.querySelector('#server-list');
      if (listEl) {
        listEl.innerHTML = serverButtonsHTML(providers);
        bindServerButtons();
      }
      const nextBtn = view.querySelector('#next-server');
      if (nextBtn) nextBtn.hidden = providers.length < 2;
      const spinoffLink = view.querySelector('#open-spinoff');
      const spinoffUrl = safeHttps(botData.match?.spinoffUrl);
      if (spinoffLink && spinoffUrl) {
        spinoffLink.href = spinoffUrl;
        spinoffLink.hidden = false;
      }
      if (botStatus) botStatus.textContent = `⚡ ${botProviders.length} opción(es) en SpinFlix Bot`;

      const prefs = getPrefs();
      const requestedBot = serverId ? botProviders.find(p => p.id === serverId) : null;
      const shouldAutoSwitch = !userSelectedProvider && !allowedProvider && (requestedBot || (!serverId && prefs.defaultServer === 'spinflix-bot'));
      const nextSelected = shouldAutoSwitch ? (requestedBot || pickPreferredBotProvider(botProviders, prefs.subsLang)) : current;
      if (nextSelected !== current) {
        update(nextSelected);
      } else {
        // Actualizar solo los botones: recargar el frame detendría un vídeo en curso.
        view.querySelectorAll('[data-server]').forEach(button => {
          const active = button.dataset.server === current.id;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        });
      }
    }).catch(() => {
      if (isCurrent() && botStatus) botStatus.textContent = '';
    });
  }
}
