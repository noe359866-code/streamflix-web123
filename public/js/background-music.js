/* Música opcional de la portada.
 *
 * No se reproduce ni se descarga con los clics del buscador: sólo el control
 * específico inicia la reproducción. La preferencia queda en localStorage y
 * nunca se envía al servidor. El audio se sirve desde el mismo origen. */
(() => {
  'use strict';
  const SOURCES = ['/audio/toska.mp3', '/audio/toska.ogg', '/audio/background-demo.wav'];
  const STORAGE_KEY = 'torrent-pro-background-music';
  const DEFAULT_VOLUME = 0.3;

  const state = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      // La reproducción siempre exige un clic en cada carga; sólo se recuerda mute.
      return { muted: saved.muted === true };
    } catch { return { muted: false }; }
  })();
  const save = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ muted: state.muted })); } catch { /* almacenamiento opcional */ }
  };

  const creditFor = (src) => {
    if (/toska\.(mp3|ogg)([?#]|$)/.test(src)) return 'Toska · Molchat Doma';
    if (/background-demo\.wav([?#]|$)/.test(src)) return 'Demo local';
    return 'Música opcional';
  };

  const audio = document.createElement('audio');
  audio.loop = true;
  audio.preload = 'none';
  audio.volume = DEFAULT_VOLUME;
  audio.muted = state.muted;
  audio.setAttribute('aria-hidden', 'true');
  for (const src of SOURCES) {
    const source = document.createElement('source');
    source.src = src;
    source.type = src.endsWith('.ogg') ? 'audio/ogg' : src.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg';
    audio.appendChild(source);
  }

  const dock = document.querySelector('#soundtrack');
  const root = document.createElement('div');
  root.className = 'bg-music';
  root.title = 'Música opcional: desactivada';

  const credit = document.createElement('span');
  credit.className = 'bg-music__credit';
  credit.textContent = 'Música opcional';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'bg-music__button';

  const mute = document.createElement('button');
  mute.type = 'button';
  mute.className = 'bg-music__button';

  root.append(credit, toggle, mute);

  let wanted = false;
  let playRequested = false;

  const render = () => {
    root.classList.toggle('paused', !wanted);
    root.classList.toggle('muted', state.muted);
    root.title = wanted ? 'Música opcional: activada' : 'Música opcional: desactivada';
    toggle.textContent = wanted ? '⏸' : '▶';
    toggle.title = wanted ? 'Pausar música de fondo' : 'Activar música de fondo';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(wanted));
    mute.textContent = state.muted ? '🔇' : '🔊';
    mute.title = state.muted ? 'Activar el sonido de la música de fondo' : 'Silenciar la música de fondo';
    mute.setAttribute('aria-label', mute.title);
    mute.disabled = !wanted;
  };

  const play = () => {
    playRequested = true;
    try {
      const promise = audio.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          playRequested = false;
          wanted = false;
          render();
        });
      }
    } catch {
      playRequested = false;
      wanted = false;
      render();
    }
  };

  toggle.addEventListener('click', () => {
    wanted = !wanted;
    render();
    if (wanted) play(); else { playRequested = false; audio.pause(); }
  });

  mute.addEventListener('click', () => {
    if (!wanted) return;
    state.muted = !state.muted;
    audio.muted = state.muted;
    save();
    render();
  });

  audio.addEventListener('canplay', () => {
    const label = creditFor(audio.currentSrc || '');
    credit.textContent = label;
    root.title = `Música opcional: ${label}`;
  });

  audio.addEventListener('error', () => {
    playRequested = false;
    wanted = false;
    render();
    root.hidden = true;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (!audio.paused) audio.pause(); }
    else if (wanted && playRequested) play();
  });

  render();
  (dock || document.body || document.documentElement).append(audio, root);
})();
