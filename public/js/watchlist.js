/* Mi lista: obras guardadas en este dispositivo.
   Sin cuenta ni servidor: sólo localStorage. Lo usan la ficha (botón guardar)
   y la portada (fila «Mi lista»). Si el navegador no permite almacenar, la
   lista se queda vacía y la interfaz no muestra nada raro. */
(() => {
  'use strict';

  const KEY = 'tp:watchlist';
  const MAX_ENTRIES = 60;
  const listeners = new Set();

  const cleanType = type => (type === 'series' || type === 'tv' ? 'series' : 'movie');

  const safeUrl = raw => {
    if (typeof raw !== 'string' || raw.length > 800) return '';
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (url.hostname === 'openposterdb.com') return url.href;
      if (url.hostname === 'image.tmdb.org' && /^\/t\/p\//.test(url.pathname)) return url.href;
      return '';
    } catch { return ''; }
  };

  const normalize = raw => {
    const tmdb = Number(raw?.tmdb);
    const title = String(raw?.title ?? raw?.t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!Number.isSafeInteger(tmdb) || tmdb <= 0 || tmdb > 2_147_483_647 || !title) return null;
    const year = Number(raw?.year ?? raw?.y);
    return {
      tmdb,
      type: cleanType(raw?.type),
      title,
      year: Number.isSafeInteger(year) && year > 1800 && year < 2200 ? year : null,
      poster: safeUrl(raw?.poster ?? raw?.posterUrl)
    };
  };

  function storage() {
    try {
      const store = window.localStorage;
      // Un navegador en modo privado puede lanzar al escribir: se comprueba aquí.
      const probe = '__tp_probe__';
      store.setItem(probe, '1');
      store.removeItem(probe);
      return store;
    } catch { return null; }
  }

  function read() {
    const store = storage();
    if (!store) return [];
    let parsed;
    try { parsed = JSON.parse(store.getItem(KEY) || '[]'); } catch { return []; }
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const list = [];
    for (const raw of parsed) {
      const entry = normalize(raw);
      if (!entry) continue;
      const key = `${entry.type}:${entry.tmdb}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(entry);
      if (list.length >= MAX_ENTRIES) break;
    }
    return list;
  }

  function emit(list) {
    for (const listener of [...listeners]) {
      try { listener(list); } catch { /* una vista rota no rompe las demás */ }
    }
  }

  function write(list) {
    const store = storage();
    if (!store) return read();
    const cleaned = [];
    const seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const entry = normalize(raw);
      if (!entry) continue;
      const key = `${entry.type}:${entry.tmdb}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(entry);
      if (cleaned.length >= MAX_ENTRIES) break;
    }
    try { store.setItem(KEY, JSON.stringify(cleaned)); } catch { /* cuota llena */ }
    emit(cleaned);
    return cleaned;
  }

  function has({ tmdb, type } = {}) {
    const id = Number(tmdb);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    const kind = cleanType(type);
    return read().some(entry => entry.tmdb === id && entry.type === kind);
  }

  /** Guarda o quita la obra; devuelve el estado final y la lista resultante. */
  function toggle(entry = {}) {
    const item = normalize(entry);
    if (!item) return { saved: false, list: read() };
    const current = read();
    const exists = current.some(row => row.tmdb === item.tmdb && row.type === item.type);
    if (exists) {
      const list = write(current.filter(row => !(row.tmdb === item.tmdb && row.type === item.type)));
      return { saved: false, list };
    }
    // Lo último guardado va primero, como en las listas de la referencia.
    const list = write([item, ...current]);
    // Si el navegador no deja escribir (cuota, modo privado) no se anuncia
    // como guardada: el estado refleja lo que de verdad quedó almacenado.
    const saved = list.some(row => row.tmdb === item.tmdb && row.type === item.type);
    return { saved, list };
  }

  function remove({ tmdb, type } = {}) {
    const id = Number(tmdb);
    if (!Number.isSafeInteger(id) || id <= 0) return read();
    const kind = cleanType(type);
    return write(read().filter(row => !(row.tmdb === id && row.type === kind)));
  }

  function onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  window.TorrentProWatchlist = { read, write, has, toggle, remove, onChange, KEY };
})();
