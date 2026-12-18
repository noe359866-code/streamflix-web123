/* Música de fondo común a todas las páginas.
 *
 * Reproduce /audio/toska.mp3 (o .ogg) y, mientras no exista, la demo
 * /audio/background-demo.wav. El audio no se descarga hasta una interacción
 * del usuario; el control permite reproducirlo y recuerda pausas y silencio. */
(() => {
  'use strict';
  const SOURCES = ['/audio/toska.mp3', '/audio/toska.ogg', '/audio/background-demo.wav'];
  const STORAGE_KEY = 'magnetar-background-music';
  const DEFAULT_VOLUME = 0.3;
  const GESTURES = ['pointerdown', 'touchstart', 'keydown', 'click'];

  const state = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return { paused: saved.paused === true, muted: saved.muted === true };
    } catch { return { paused: false, muted: false }; }
  })();
  const save = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* almacenamiento opcional */ }
  };

  const creditFor = (src) => {
    if (/toska\.(mp3|ogg)([?#]|$)/.test(src)) return 'Toska · Molchat Doma';
    if (/background-demo\.wav([?#]|$)/.test(src)) return 'Demo · sube toska.mp3';
    return 'Música de fondo';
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
  // El control no requiere descargar el archivo: permite iniciar la carga
  // explícitamente y también permite reanudar una pausa guardada.
  root.hidden = false;
  root.title = 'Música de fondo';

  const credit = document.createElement('span');
  credit.className = 'bg-music__credit';
  credit.textContent = 'Música de fondo';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'bg-music__button';

  const mute = document.createElement('button');
  mute.type = 'button';
  mute.className = 'bg-music__button';

  root.append(credit, toggle, mute);

  let wanted = !state.paused;
  let playRequested = false;

  const render = () => {
    root.classList.toggle('paused', !wanted);
    root.classList.toggle('muted', state.muted);
    toggle.textContent = wanted ? '⏸' : '▶';
    toggle.title = wanted ? 'Pausar música de fondo' : 'Reproducir música de fondo';
    toggle.setAttribute('aria-label', toggle.title);
    mute.textContent = state.muted ? '🔇' : '🔊';
    mute.title = state.muted ? 'Activar el sonido de la música de fondo' : 'Silenciar la música de fondo';
    mute.setAttribute('aria-label', mute.title);
  };

  const play = () => {
    playRequested = true;
    try {
      const promise = audio.play();
      if (promise && typeof promise.catch === 'function') promise.catch(() => { /* queda el gesto del usuario */ });
    } catch { /* sin reproducción automática */ }
  };

  const gesture = () => {
    if (wanted) play();
    for (const name of GESTURES) window.removeEventListener(name, gesture, true);
  };

  toggle.addEventListener('click', () => {
    wanted = !wanted;
    state.paused = !wanted;
    save();
    render();
    if (wanted) play(); else audio.pause();
  });

  mute.addEventListener('click', () => {
    state.muted = !state.muted;
    audio.muted = state.muted;
    save();
    render();
  });

  audio.addEventListener('canplay', () => {
    const label = creditFor(audio.currentSrc || '');
    credit.textContent = label;
    root.title = `Música de fondo: ${label}`;
    root.hidden = false;
  });

  // El elemento avisa solo cuando ninguna fuente cargó; un <source> caído no lo oculta.
  audio.addEventListener('error', () => { playRequested = false; root.hidden = true; });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (!audio.paused) audio.pause(); }
    else if (wanted && playRequested) play();
  });

  for (const name of GESTURES) window.addEventListener(name, gesture, true);

  render();
  (dock || document.body || document.documentElement).append(audio, root);
})();
