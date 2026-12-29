/**
 * Buscador de torrents de la portada: solo Nombre + ID TMDb + ID IMDb
 * (temporada/episodio únicamente cuando el tipo es Serie).
 * Sin tokens, sin claves debrid, sin HTML inyectado y sin re-pedir a las fuentes al filtrar.
 */
(() => {
  const form = document.getElementById('ts-form');
  if (!form) return;

  const $ = id => document.getElementById(id);
  const nameInput = $('ts-name');
  const tmdbInput = $('ts-tmdb');
  const imdbInput = $('ts-imdb');
  const seasonInput = $('ts-season');
  const episodeInput = $('ts-episode');
  const epRow = $('ts-episode-fields');
  const submitBtn = $('ts-submit');
  const clearBtn = $('ts-clear');
  const errorBox = $('ts-form-error');
  const statusEl = $('ts-status');
  const suggestionsEl = $('ts-suggestions');
  const workEl = $('ts-work');
  const workBackdrop = $('ts-work-backdrop');
  const workPoster = $('ts-work-poster');
  const workPlaceholder = $('ts-work-placeholder');
  const workTitle = $('ts-work-title');
  const workMeta = $('ts-work-meta');
  const workGenres = $('ts-work-genres');
  const workTagline = $('ts-work-tagline');
  const workLogo = $('ts-work-logo');
  const workDirector = $('ts-work-director');
  const workCollection = $('ts-work-collection');
  const workDesc = $('ts-work-desc');
  const workScore = $('ts-work-score');
  const workScoreValue = $('ts-work-score-value');
  const workScoreVotes = $('ts-work-score-votes');
  const workFacts = $('ts-work-facts');
  const workCompanies = $('ts-work-companies');
  const workProviders = $('ts-work-providers');
  const workProvidersList = $('ts-work-providers-list');
  const castBox = $('ts-cast');
  const castList = $('ts-cast-list');
  const workIds = $('ts-work-ids');
  const workNote = $('ts-work-note');
  const candidatesEl = $('ts-candidates');
  const candidateList = $('ts-candidate-list');
  const candidatesTitle = $('ts-candidates-title');
  const toolbar = $('ts-toolbar');
  const countEl = $('ts-count');
  const resultsHead = $('ts-results-head');
  const resultsContext = $('ts-results-context');
  const tableHead = document.querySelector('.ts-table-head');
  const tableWrap = $('ts-table');
  const refreshBtn = $('ts-refresh');
  const textFilterInput = $('ts-filter-text');
  const qualitySel = $('ts-filter-quality');
  const languageSel = $('ts-filter-language');
  const languageChipsEl = $('ts-language-chips');
  const seededChk = $('ts-filter-seeded');
  const sortSel = $('ts-sort');
  const resultsEl = $('ts-results');
  const filterEmptyEl = $('ts-filter-empty');
  const pager = $('ts-pager');
  const pagerRange = $('ts-pager-range');
  const pageSizeSel = $('ts-page-size');
  const pagePrev = $('ts-page-prev');
  const pageNext = $('ts-page-next');
  const copyFallback = $('ts-copy-fallback');
  const copyFallbackInput = $('ts-copy-fallback-input');
  const idToggle = $('ts-id-toggle');
  const idFields = [$('ts-field-tmdb'), $('ts-field-imdb')];
  const searchGrid = $('ts-grid');
  const clearFiltersBtn = $('ts-filter-clear');

  const FIELD_INPUTS = { name: nameInput, tmdb: tmdbInput, imdb: imdbInput, season: seasonInput, episode: episodeInput };
  const QUALITY_RANK = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
  const CLIENT_TIMEOUT_MS = 45_000;
  const SUGGEST_DEBOUNCE_MS = 280;

  const state = {
    work: null,
    torrents: [],
    auto: { imdb: false, tmdb: false },
    picking: false,
    suggestions: [],
    activeSuggestion: -1,
    suggestSeq: 0,
    searchSeq: 0,
    suggestCtrl: null,
    searchCtrl: null,
    searchTimer: null,
    suggestTimer: null,
    busy: false,
    preview: null,
    previewFromCard: false,
    // Paginación de la tabla: 10 filas por página, como la referencia.
    page: 1,
    pageSize: 10
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /* Iconos de línea para las acciones de cada fila (copiar y descargar).
     Son decorativos: el nombre accesible lo da el aria-label del botón. */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICON_PATHS = {
    copy: 'M9 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z M5 15H4V4h11v1',
    download: 'M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 19h14'
  };
  function iconNode(kind) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('ts-icon');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICON_PATHS[kind] || ICON_PATHS.copy);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function currentType() {
    return form.querySelector('input[name="ts-type"]:checked')?.value === 'series' ? 'series' : 'movie';
  }

  function setType(type) {
    const radio = form.querySelector(`input[name="ts-type"][value="${type === 'series' ? 'series' : 'movie'}"]`);
    if (radio) radio.checked = true;
    syncTypeFields();
  syncSortHeaders();
  }

  function syncTypeFields() {
    if (epRow) epRow.hidden = currentType() !== 'series';
  }

  /* Los campos de ID vienen ocultos para no abrumar: el botón «Buscar por ID»
     los revela sin lanzar ninguna consulta y sin perder el contexto. */
  function setAdvancedSearch(open) {
    const visible = Boolean(open);
    for (const field of idFields) if (field) field.hidden = !visible;
    if (searchGrid) searchGrid.classList.toggle('is-advanced', visible);
    if (idToggle) {
      idToggle.setAttribute('aria-expanded', String(visible));
      idToggle.classList.toggle('is-open', visible);
    }
    if (visible) {
      try { tmdbInput?.focus(); } catch { /* jsdom / navegador sin foco */ }
    }
  }

  function clearFieldErrors() {
    for (const input of Object.values(FIELD_INPUTS)) input?.removeAttribute('aria-invalid');
    if (errorBox) {
      errorBox.hidden = true;
      errorBox.replaceChildren();
    }
  }

  function showError(message, field, options = {}) {
    if (!errorBox) return;
    errorBox.replaceChildren();
    errorBox.appendChild(document.createTextNode(String(message || 'No se pudo completar la búsqueda.').slice(0, 320)));
    if (options && options.retryable) {
      errorBox.appendChild(document.createTextNode(' '));
      const retryBtn = make('button', 'ts-btn ts-btn--retry', 'Reintentar');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => startSearch());
      errorBox.appendChild(retryBtn);
    }
    errorBox.hidden = false;
    const input = FIELD_INPUTS[field];
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      // Con focus:false (fallo de una búsqueda automática) se marca el campo
      // sin robarle el foco a la ficha, que también desplazaría la vista.
      if (options?.focus !== false) {
        try { input.focus(); } catch { /* jsdom / navegador sin foco */ }
      }
    }
  }

  function setStatus(text, kind = 'info') {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.dataset.kind = kind;
  }

  function setBusy(on) {
    state.busy = Boolean(on);
    form.setAttribute('aria-busy', on ? 'true' : 'false');
    if (submitBtn) {
      submitBtn.disabled = Boolean(on);
      submitBtn.textContent = on ? 'Buscando…' : 'Buscar torrents';
    }
    // «Actualizar» no se puede pulsar dos veces seguidas: la búsqueda en
    // curso lo deja desactivado y anuncia su estado.
    if (refreshBtn) {
      refreshBtn.disabled = Boolean(on);
      refreshBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    }
  }

  function parseImdb(raw) {
    const value = String(raw || '').trim();
    if (!value) return { id: '' };
    const direct = value.match(/^tt(\d{1,14})$/i);
    if (direct) return { id: `tt${direct[1]}` };
    const link = value.match(/^https?:\/\/(?:www\.)?imdb\.com\/title\/(tt\d{1,14})(?:[/?#][^\s]*)?$/i);
    if (link) return { id: link[1].toLowerCase() };
    return { error: 'El ID de IMDb debe tener formato tt0133093 o ser un enlace imdb.com/title/tt…' };
  }

  function parseTmdb(raw) {
    const value = String(raw || '').trim();
    if (!value) return { id: '', hint: null };
    let digits = '';
    let hint = null;
    const direct = value.match(/^(?:(movie|tv|series)[:\s/]+)?(\d{1,10})$/i);
    if (direct) {
      digits = direct[2];
      hint = direct[1] ? (direct[1].toLowerCase() === 'movie' ? 'movie' : 'series') : null;
    } else {
      const link = value.match(/^https?:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/(\d{1,10})(?:[-/?#][^\s]*)?$/i);
      if (!link) return { error: 'El ID de TMDb debe ser numérico (p. ej. 438631) o un enlace themoviedb.org/movie/… o /tv/…' };
      digits = link[2];
      hint = link[1].toLowerCase() === 'movie' ? 'movie' : 'series';
    }
    const id = Number(digits);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) return { error: 'El ID de TMDb debe ser un entero positivo válido.' };
    return { id: String(id), hint };
  }

  function readCriteria() {
    clearFieldErrors();
    const name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (name.length > 120) return { error: 'El nombre no puede superar 120 caracteres.', field: 'name' };
    if (name && !/[\p{L}\p{N}]/u.test(name)) return { error: 'El nombre debe incluir letras o números.', field: 'name' };
    const imdb = parseImdb(imdbInput.value);
    if (imdb.error) return { error: imdb.error, field: 'imdb' };
    const tmdb = parseTmdb(tmdbInput.value);
    if (tmdb.error) return { error: tmdb.error, field: 'tmdb' };
    if (!name && !imdb.id && !tmdb.id) return { error: 'Indica el nombre, el ID de TMDb o el ID de IMDb.', field: 'name' };

    let type = currentType();
    if (tmdb.hint) {
      // Un enlace /tv/… o /movie/… pegado en TMDb fija el tipo coherente con ese ID.
      setType(tmdb.hint);
      type = tmdb.hint;
    }
    const params = new URLSearchParams({ type });
    if (name) params.set('name', name);
    if (tmdb.id) {
      params.set('tmdb', tmdb.id);
      tmdbInput.value = tmdb.id;
    }
    if (imdb.id) {
      params.set('imdb', imdb.id);
      imdbInput.value = imdb.id;
    }
    if (type === 'series') {
      const seasonText = String(seasonInput.value || '1').trim();
      const episodeText = String(episodeInput.value || '1').trim();
      if (!/^\d{1,3}$/.test(seasonText) || Number(seasonText) < 1 || Number(seasonText) > 999) {
        return { error: 'La temporada debe ser un entero entre 1 y 999.', field: 'season' };
      }
      if (!/^\d{1,3}$/.test(episodeText) || Number(episodeText) < 1 || Number(episodeText) > 999) {
        return { error: 'El episodio debe ser un entero entre 1 y 999.', field: 'episode' };
      }
      params.set('season', String(Number(seasonText)));
      params.set('episode', String(Number(episodeText)));
    }
    // Filtros opcionales: solo se envían si el usuario eligió uno.
    const lang = languageSel?.value || 'all';
    if (lang && lang !== 'all') params.set('languages', lang);
    const qual = qualitySel?.value || 'all';
    if (qual && qual !== 'all') params.set('qualities', qual);
    return { params };
  }

  function safePoster(raw) {
    if (typeof raw !== 'string' || raw.length > 400) return '';
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (url.hostname === 'images.metahub.space') return url.href;
      if (url.hostname === 'image.tmdb.org' && /^\/t\/p\/(?:w92|w154|w185|w342|w500|w780|w1280|original)\//.test(url.pathname)) return url.href;
      if (url.hostname === 'openposterdb.com' && /^\/[^/]+\/(?:imdb|tmdb)\/(?:poster|backdrop)-default\//.test(url.pathname)) return url.href;
      return '';
    } catch { return ''; }
  }

  function safeMagnet(raw, infoHash) {
    if (typeof raw !== 'string' || raw.length > 8192 || /[\s<>"']/.test(raw)) return '';
    if (!/^[a-f\d]{40}$/i.test(String(infoHash || ''))) return '';
    try {
      const url = new URL(raw);
      if (url.protocol !== 'magnet:') return '';
      const matchesHash = url.searchParams.getAll('xt').some(xt => xt.toLowerCase() === `urn:btih:${String(infoHash).toLowerCase()}`);
      return matchesHash ? raw : '';
    } catch { return ''; }
  }

  function formatBytes(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return '';
    if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
    if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  const MONTHS_ES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  /* Duración de la ficha: 136 → «2h 16m»; menos de una hora, «52m». */
  function formatRuntime(minutes) {
    if (!Number.isInteger(minutes) || minutes <= 0) return '';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours ? `${hours}h ${rest}m` : `${rest}m`;
  }

  /* Votos compactos de la ficha: 5200 → «5 mil», 271000 → «271 mil». */
  function formatVoteCount(count) {
    if (!Number.isSafeInteger(count) || count <= 0) return '';
    if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace('.', ',')} M`;
    if (count >= 1_000) return `${Math.round(count / 1000)} mil`;
    return String(count);
  }

  /* Presupuesto e ingresos tal como los publica TMDb: $400,383,733. */
  function formatMoney(amount) {
    return Number.isSafeInteger(amount) && amount > 0 ? `$${amount.toLocaleString('en-US')}` : '';
  }

  /* Estado de emisión de TMDb en castellano («Returning Series» → «En
     emisión»), compartido por la cabecera de la ficha y su tabla técnica. */
  const STATUS_LABELS = {
    Released: 'Estrenada', 'Returning Series': 'En emisión', Ended: 'Finalizada',
    'In Production': 'En producción', 'Post Production': 'Postproducción',
    Canceled: 'Cancelada', Planned: 'Planeada', Pilot: 'Piloto', Rumored: 'Rumoreada'
  };

  /* Fecha de estreno de la ficha: «2026-12-25» → «25 dic 2026». */
  function formatReleaseDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!match) return '';
    const month = MONTHS_ES_SHORT[Number(match[2]) - 1];
    return month ? `${Number(match[3])} ${month} ${match[1]}` : '';
  }

  function validSeeders(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  // Fecha de publicación real tal como la entrega el servidor (ISO con hora
  // cuando la fuente la publica, o solo fecha normalizada). Cualquier otro
  // valor se descarta y la celda enseña «Sin dato».
  function validPublishedAt(value) {
    const match = typeof value === 'string'
      ? value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/)
      : null;
    if (!match) return null;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return null;
    const date = new Date(time);
    const year = date.getUTCFullYear();
    if (year < 1990 || year > 2100) return null;
    // Date.parse rueda las fechas imposibles (31 de febrero → 3 de marzo):
    // con «Z» o sin hora los componentes UTC deben ser los publicados.
    if (!value.includes('T') || value.endsWith('Z')) {
      if (date.getUTCFullYear() !== Number(match[1])
        || date.getUTCMonth() + 1 !== Number(match[2])
        || date.getUTCDate() !== Number(match[3])
        || (match[4] && (date.getUTCHours() !== Number(match[4]) || date.getUTCMinutes() !== Number(match[5])))) return null;
    }
    // Una «publicación» a más de 48 h en el futuro (margen para zonas y
    // relojes desviados) es un dato dudoso: se trata como sin fecha, para
    // que tampoco ordene primera en «Más recientes».
    if (time > Date.now() + 172_800_000) return null;
    return date.toISOString();
  }

  // Edad relativa en español desde la fecha publicada por la fuente. Con hora
  // real llega a «hace 3 horas» (como la referencia); las fechas a medianoche
  // exacta —las que solo traen día— no inventan la hora y van por días.
  function relativeAgeEs(publishedAt) {
    const time = Date.parse(publishedAt);
    if (!Number.isFinite(time)) return '';
    const diffMs = Date.now() - time;
    // Una fecha más de un día en el futuro es un dato dudoso de la fuente,
    // no «hoy»: sin edad que afirmar, la celda enseña «Sin dato».
    if (diffMs < -86_400_000) return '';
    const midnightExact = String(publishedAt).endsWith('T00:00:00.000Z');
    if (!midnightExact && diffMs >= 0) {
      if (diffMs < 60_000) return 'ahora mismo';
      const minutes = Math.floor(diffMs / 60_000);
      if (minutes < 60) return `hace ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
      const hours = Math.floor(diffMs / 3_600_000);
      if (hours < 24) return `hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
    }
    const days = Math.floor(diffMs / 86_400_000);
    if (days <= 0) return 'hoy';
    if (days === 1) return 'ayer';
    if (days < 7) return `hace ${days} días`;
    if (days < 30) {
      const weeks = Math.floor(days / 7);
      return `hace ${weeks} ${weeks === 1 ? 'semana' : 'semanas'}`;
    }
    if (days < 365) {
      const months = Math.floor(days / 30);
      return `hace ${months} ${months === 1 ? 'mes' : 'meses'}`;
    }
    const years = Math.floor(days / 365);
    return `hace ${years} ${years === 1 ? 'año' : 'años'}`;
  }

  // Edad relativa literal de la fuente («6 months ago»); solo formas «… ago».
  function validAgeText(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim().replace(/\s+/g, ' ').slice(0, 40);
    return text && /\b(?:minute|hour|day|week|month|year)s?\s+ago\b/i.test(text) ? text : null;
  }

  function showCopyFallback(text) {
    if (!copyFallback || !copyFallbackInput) return;
    copyFallbackInput.value = text;
    copyFallback.hidden = false;
    try { copyFallbackInput.focus(); copyFallbackInput.select(); } catch { /* selección manual */ }
  }

  async function copyText(text, button) {
    let copied = false;
    try {
      if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch { copied = false; }
    if (!copied) {
      let area = null;
      try {
        area = document.createElement('textarea');
        area.value = text;
        area.readOnly = true;
        area.style.position = 'fixed';
        area.style.left = '-9999px';
        document.body.appendChild(area);
        area.select();
        copied = typeof document.execCommand === 'function' && document.execCommand('copy') === true;
      } catch { copied = false; }
      finally { area?.remove(); }
    }
    if (!copied) {
      showCopyFallback(text);
      setStatus('No se pudo copiar automáticamente: el enlace queda seleccionado abajo para copiarlo con Ctrl+C o Cmd+C.');
      return;
    }
    if (button) {
      // Los botones con icono no cambian de texto: se marcan con ✓ y se
      // anuncian por el estado, sin perder el icono al restaurar.
      const label = button.querySelector('.ts-btn-label');
      if (button.classList.contains('ts-btn--icon')) {
        button.classList.add('is-copied');
        setStatus('Magnet copiado al portapapeles.');
        window.setTimeout(() => {
          if (button.isConnected) button.classList.remove('is-copied');
        }, 1800);
      } else {
        const target = label || button;
        const original = button.dataset.label || target.textContent;
        button.dataset.label = original;
        target.textContent = 'Copiado ✓';
        window.setTimeout(() => {
          if (button.isConnected) target.textContent = original;
        }, 1800);
      }
    }
  }

  function clearOutput() {
    state.work = null;
    state.torrents = [];
    if (workEl) {
      workEl.hidden = true;
      workEl.classList.remove('has-logo', 'has-backdrop');
    }
    if (workLogo) { workLogo.hidden = true; workLogo.removeAttribute('src'); }
    if (workDirector) { workDirector.hidden = true; workDirector.replaceChildren(); }
    if (workTagline) { workTagline.hidden = true; workTagline.textContent = ''; }
    if (workFacts) { workFacts.hidden = true; workFacts.replaceChildren(); }
    if (workCompanies) { workCompanies.hidden = true; workCompanies.replaceChildren(); }
    if (workProviders) workProviders.hidden = true;
    if (workScore) {
      workScore.hidden = true;
      workScore.removeAttribute('aria-label');
      workScore.style.removeProperty('--score');
    }
    if (workScoreValue) workScoreValue.textContent = '';
    if (workScoreVotes) workScoreVotes.textContent = '';
    if (workProvidersList) workProvidersList.replaceChildren();
    if (languageChipsEl) { languageChipsEl.hidden = true; languageChipsEl.replaceChildren(); }
    if (candidatesEl) candidatesEl.hidden = true;
    if (toolbar) toolbar.hidden = true;
    if (resultsEl) resultsEl.replaceChildren();
    if (countEl) countEl.textContent = '';
    if (resultsHead) resultsHead.hidden = true;
    if (tableHead) tableHead.hidden = true;
    if (tableWrap) tableWrap.hidden = true;
    const resultsTitle = document.getElementById('ts-results-title');
    if (resultsTitle) resultsTitle.hidden = true;
    const recommended = document.getElementById('ts-recommended');
    if (recommended) recommended.hidden = true;
    if (filterEmptyEl) filterEmptyEl.hidden = true;
    if (copyFallback) copyFallback.hidden = true;
    try { window.dispatchEvent(new window.CustomEvent('tp:work-rendered', { detail: { work: null } })); } catch { /* sin eventos: flujo manual */ }
  }

  /*
   * «Seguir explorando»: guarda la obra identificada en este dispositivo
   * (localStorage, misma clave que lee catalog.js) para reabrirla con un
   * clic. Solo URLs ya validadas por safePoster; si el almacenamiento no
   * está disponible, la búsqueda sigue igual y no se guarda nada.
   */
  const RECENT_KEY = 'tp-recent-works-v1';

  function rememberWork(work) {
    try {
      const title = String(work?.name || '').trim().slice(0, 200);
      if (!title) return;
      const poster = safePoster(work.poster);
      const fallback = safePoster(work.posterFallback);
      const entry = {
        t: title,
        type: work.type === 'series' ? 'series' : 'movie',
        y: Number.isInteger(work.year) ? work.year : '',
        tmdb: Number.isSafeInteger(work.tmdbId) && work.tmdbId > 0 ? work.tmdbId : '',
        imdb: /^tt\d{1,14}$/.test(work.imdbId || '') ? work.imdbId : '',
        poster: poster || fallback,
        posterFallback: poster && fallback !== poster ? fallback : '',
        ts: Date.now()
      };
      let list = [];
      try {
        const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
        if (Array.isArray(parsed)) list = parsed;
      } catch { list = []; }
      const keyOf = item => item?.tmdb ? `tmdb:${item.type}:${item.tmdb}` : item?.imdb ? `imdb:${item.imdb}` : `name:${String(item?.t || '').toLowerCase()}`;
      list = list.filter(item => item && typeof item === 'object' && keyOf(item) !== keyOf(entry));
      list.unshift(entry);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 12)));
      try { window.dispatchEvent(new window.CustomEvent('tp:recent', { detail: entry })); } catch { /* sin aviso en vivo */ }
    } catch { /* el historial es opcional */ }
  }

  /*
   * Vista previa de metadatos solicitada expresamente desde un control de
   * búsqueda o desde la página de ficha. Se pinta con los datos disponibles —
   * póster, fondo y sinopsis— sin esperar al servidor. La apertura de una
   * ficha limpia usa `scroll: false`; `detail.js` puede enviar el formulario
   * cuando la tarjeta añade `auto=1`. Cuando el servidor responde con su
   * ficha, manda la suya, pero si viene sin sinopsis o sin imágenes se
   * conserva lo que la tarjeta ya mostraba.
   */
  function showPreviewWork(detail) {
    if (!detail || typeof detail.title !== 'string' || !detail.title.trim()) return;
    const type = detail.type === 'series' ? 'series' : 'movie';
    const tmdbImage = (size, path) => {
      if (typeof path !== 'string' || !path.startsWith('/')) return '';
      const clean = path.replace(/^\/+/, '');
      return clean ? `https://image.tmdb.org/t/p/${size}/${clean}` : '';
    };
    const tmdbPoster = tmdbImage('w500', detail.posterPath);
    const tmdbBackdrop = tmdbImage('w1280', detail.backdropPath);
    const work = {
      name: detail.title.trim().slice(0, 200),
      type,
      year: Number.isInteger(detail.year) ? detail.year : (Number.isInteger(Number(detail.year)) && Number(detail.year) > 0 ? Number(detail.year) : undefined),
      tmdbId: Number.isSafeInteger(detail.tmdb) && detail.tmdb > 0 ? detail.tmdb : undefined,
      imdbId: /^tt\d{1,14}$/i.test(String(detail.imdbId || '')) ? String(detail.imdbId).toLowerCase() : undefined,
      poster: detail.posterUrl || tmdbPoster,
      posterFallback: tmdbPoster,
      posterFallbacks: tmdbPoster ? [tmdbPoster] : [],
      backdrop: detail.backdropUrl || tmdbBackdrop,
      backdropFallback: detail.backdropFallbackUrl || tmdbBackdrop,
      backdropFallbacks: [detail.backdropFallbackUrl, tmdbBackdrop].filter(Boolean),
      genres: Array.isArray(detail.genres) ? detail.genres.filter(genre => typeof genre === 'string').slice(0, 8) : [],
      genreIds: Array.isArray(detail.genreIds)
        ? detail.genreIds.slice(0, 8).map(id => (Number.isSafeInteger(id) && id > 0 ? id : null))
        : [],
      tagline: typeof detail.tagline === 'string' ? detail.tagline.trim().replace(/\s+/g, ' ').slice(0, 200) : '',
      status: typeof detail.status === 'string' ? detail.status.trim().slice(0, 40) : '',
      seasonsCount: Number.isSafeInteger(detail.seasonsCount) && detail.seasonsCount > 0 ? detail.seasonsCount : null,
      description: String(detail.overview || '').trim().slice(0, 1200),
      releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(String(detail.date || '')) ? String(detail.date).slice(0, 10) : undefined,
      runtimeMinutes: Number.isSafeInteger(detail.runtimeMinutes) && detail.runtimeMinutes > 0 ? detail.runtimeMinutes : undefined,
      rating: Number.isFinite(Number(detail.rating)) && Number(detail.rating) > 0 ? Number(detail.rating) : undefined,
      // Ficha estilo referencia: logo, dirección, clasificación, votos,
      // presupuesto/ingresos y logos de producción, sólo si vienen reales.
      logo: detail.logoUrl || tmdbImage('w500', detail.logoPath),
      director: typeof detail.director === 'string' ? detail.director.trim().slice(0, 160) : '',
      certification: /^[A-Za-z0-9 .+-]{1,12}$/.test(String(detail.certification || '').trim()) ? String(detail.certification).trim() : '',
      voteCount: Number.isSafeInteger(detail.voteCount) && detail.voteCount > 0 ? detail.voteCount : null,
      budget: Number.isSafeInteger(detail.budget) && detail.budget > 0 ? detail.budget : null,
      revenue: Number.isSafeInteger(detail.revenue) && detail.revenue > 0 ? detail.revenue : null,
      companies: (Array.isArray(detail.companies) ? detail.companies : [])
        .filter(company => company && typeof company.name === 'string' && company.name.trim())
        .slice(0, 5)
        .map(company => ({ name: company.name.trim().slice(0, 80), logo: company.logoUrl || tmdbImage('w154', company.logoPath) }))
        .filter(company => company.logo),
      providers: (Array.isArray(detail.providers) ? detail.providers : [])
        .filter(provider => provider && Number.isSafeInteger(provider.id) && provider.id > 0 && typeof provider.name === 'string' && provider.name.trim())
        .slice(0, 6)
        .map(provider => ({ id: provider.id, name: provider.name.trim().slice(0, 80), logo: provider.logoUrl || tmdbImage('w92', provider.logoPath) }))
        .filter(provider => provider.logo),
      // Saga de TMDb: sólo la referencia; las películas viven en /collection/:id.
      collection: detail.collection && Number.isSafeInteger(Number(detail.collection.id)) && Number(detail.collection.id) > 0
        && typeof detail.collection.name === 'string' && detail.collection.name.trim()
        ? { id: Number(detail.collection.id), name: detail.collection.name.trim().slice(0, 120) }
        : null,
      languages: Array.isArray(detail.languages) ? detail.languages.filter(language => typeof language === 'string' && language.trim()).slice(0, 3) : [],
      cast: Array.isArray(detail.cast) ? detail.cast.slice(0, 12) : [],
      preview: true
    };
    if (type === 'series') { work.season = 1; work.episode = 1; }
    state.preview = work;
    // La ficha limpia usa la misma vista de metadatos y no baja por sí sola.
    // `detail.js` dispara la consulta sólo cuando la tarjeta añadió `auto=1`.
    const scrollToWork = detail.scroll !== false;
    // En una ficha limpia el preview debe sobrevivir a la consulta auto=1,
    // aunque no se desplace la página hasta la tarjeta de origen. Una búsqueda
    // manual conserva su comportamiento original y sí lleva a los resultados.
    state.previewFromCard = scrollToWork || detail.auto === true;
    renderWork(work);
    if (scrollToWork) {
      scrollToOutcome(workEl);
    } else {
      const resultsTitle = document.getElementById('ts-results-title');
      if (resultsTitle) resultsTitle.hidden = true;
    }
  }

  function renderWork(work) {
    if (!workEl || !work || typeof work.name !== 'string') return;
    state.work = work;
    rememberWork(work);
    // Respaldo de la ficha de tarjeta: si el servidor identifica la MISMA
    // obra pero sin sinopsis/imágenes, no se pierde lo ya mostrado.
    const preview = state.preview;
    if (preview && preview !== work) {
      const sameWork = (preview.tmdbId && work.tmdbId)
        ? preview.tmdbId === work.tmdbId
        : preview.name.toLowerCase() === String(work.name).trim().toLowerCase();
      if (sameWork) {
        if (!String(work.description || '').trim() && preview.description) work.description = preview.description;
        if ((!Array.isArray(work.genres) || !work.genres.length) && Array.isArray(preview.genres)) work.genres = preview.genres;
        if ((!Array.isArray(work.genreIds) || !work.genreIds.length) && Array.isArray(preview.genreIds)) work.genreIds = preview.genreIds;
        if (!String(work.tagline || '').trim() && preview.tagline) work.tagline = preview.tagline;
        if (!String(work.status || '').trim() && preview.status) work.status = preview.status;
        if (!work.seasonsCount && preview.seasonsCount) work.seasonsCount = preview.seasonsCount;
        if ((!Array.isArray(work.cast) || !work.cast.length) && Array.isArray(preview.cast)) work.cast = preview.cast;
        if (!work.runtimeMinutes && preview.runtimeMinutes) work.runtimeMinutes = preview.runtimeMinutes;
        if (!work.rating && preview.rating) work.rating = preview.rating;
        if ((!Array.isArray(work.languages) || !work.languages.length) && Array.isArray(preview.languages)) work.languages = preview.languages;
        if (!String(work.director || '').trim() && preview.director) work.director = preview.director;
        if (!work.budget && preview.budget) work.budget = preview.budget;
        if (!work.revenue && preview.revenue) work.revenue = preview.revenue;
        if (!work.voteCount && preview.voteCount) work.voteCount = preview.voteCount;
        if (!String(work.certification || '').trim() && preview.certification) work.certification = preview.certification;
        if ((!Array.isArray(work.companies) || !work.companies.length) && Array.isArray(preview.companies)) work.companies = preview.companies;
        if ((!Array.isArray(work.providers) || !work.providers.length) && Array.isArray(preview.providers)) work.providers = preview.providers;
        if (!safePoster(work.logo) && preview.logo) work.logo = preview.logo;
        if (!work.imdbId && preview.imdbId) work.imdbId = preview.imdbId;
        if (!safePoster(work.poster) && !safePoster(work.posterFallback) && preview.poster) {
          work.poster = preview.poster;
          work.posterFallback = preview.posterFallback;
          work.posterFallbacks = preview.posterFallbacks;
        }
        if (!safePoster(work.backdrop) && !safePoster(work.backdropFallback) && preview.backdrop) {
          work.backdrop = preview.backdrop;
          work.backdropFallback = preview.backdropFallback;
          work.backdropFallbacks = preview.backdropFallbacks;
        }
      }
    }
    workTitle.textContent = work.name.slice(0, 200);
    const parts = [];
    if (Number.isInteger(work.year)) parts.push({ text: String(work.year) });
    parts.push({ text: work.type === 'series' ? 'Serie' : 'Película' });
    const releaseText = formatReleaseDate(work.releaseDate);
    if (releaseText) parts.push({ text: releaseText });
    const runtimeText = formatRuntime(work.runtimeMinutes);
    if (runtimeText) parts.push({ text: runtimeText });
    // Recuadro de clasificación por edades, como el «R» de la referencia.
    const certification = /^[A-Za-z0-9 .+-]{1,12}$/.test(String(work.certification || '').trim()) ? String(work.certification).trim() : '';
    if (certification) parts.push({ text: certification, kind: 'cert' });
    const rating = Number(work.rating);
    if (Number.isFinite(rating) && rating > 0) {
      const votesText = formatVoteCount(work.voteCount);
      parts.push({ text: `★ ${rating.toFixed(1)}/10${votesText ? ` · ${votesText} votos` : ''}`, kind: 'rating' });
    }
    if (Array.isArray(work.languages) && work.languages.length) parts.push({ text: work.languages.join(' · ') });
    // Series y anime: estado de emisión y temporadas publicadas, los dos
    // datos que la referencia muestra bajo el título. Se omiten si TMDb no
    // los tiene; nunca se inventan.
    if (work.type === 'series') {
      const statusText = STATUS_LABELS[String(work.status || '').trim()];
      if (statusText) parts.push({ text: statusText });
      if (Number.isSafeInteger(work.seasonsCount) && work.seasonsCount > 0) {
        parts.push({ text: `${work.seasonsCount} ${work.seasonsCount === 1 ? 'temporada' : 'temporadas'}` });
      }
    } else {
      // Películas: sólo se anuncia el estado cuando aporta algo. «Estrenada»
      // ya lo dice la fecha de estreno y sólo añadiría ruido a la línea.
      const rawStatus = String(work.status || '').trim();
      const statusText = rawStatus && rawStatus !== 'Released' ? STATUS_LABELS[rawStatus] : '';
      if (statusText) parts.push({ text: statusText, kind: 'status' });
    }
    if (work.type === 'series' && Number.isInteger(work.season) && Number.isInteger(work.episode)) {
      parts.push({ text: `T${work.season} · E${work.episode} (S${String(work.season).padStart(2, '0')}E${String(work.episode).padStart(2, '0')})` });
    }
    workMeta.replaceChildren();
    parts.forEach((part, index) => {
      if (index > 0) workMeta.appendChild(document.createTextNode(' · '));
      const kindClass = part.kind === 'rating' ? ' ts-meta-chip--rating'
        : part.kind === 'cert' ? ' ts-meta-chip--cert'
          : part.kind === 'status' ? ' ts-meta-chip--status' : '';
      workMeta.appendChild(make('span', `ts-meta-chip${kindClass}`, part.text));
    });
    // Anillo de puntuación de TMDb (nota + votos reales). Sin nota, se oculta.
    if (workScore) {
      const votesText = formatVoteCount(work.voteCount);
      if (Number.isFinite(rating) && rating > 0) {
        workScore.hidden = false;
        workScore.style.setProperty('--score', `${Math.max(0, Math.min(100, rating * 10)).toFixed(1)}%`);
        if (workScoreValue) workScoreValue.textContent = rating.toFixed(1);
        if (workScoreVotes) workScoreVotes.textContent = votesText ? `${votesText} votos` : 'Sin votos';
        workScore.setAttribute('aria-label', `Puntuación de TMDb: ${rating.toFixed(1)} de 10${votesText ? `, ${votesText} votos` : ''}`);
      } else {
        workScore.hidden = true;
        workScore.removeAttribute('aria-label');
        workScore.style.removeProperty('--score');
        if (workScoreValue) workScoreValue.textContent = '';
        if (workScoreVotes) workScoreVotes.textContent = '';
      }
    }

    const resultsTitle = document.getElementById('ts-results-title');
    if (resultsTitle) {
      // En series/anime el encabezado lleva el código del episodio consultado
      // («Torrents para X · S01E01»), como en la ficha de referencia.
      const episodeCode = work.type === 'series' && Number.isInteger(work.season) && Number.isInteger(work.episode)
        ? ` · S${String(work.season).padStart(2, '0')}E${String(work.episode).padStart(2, '0')}`
        : '';
      resultsTitle.textContent = `Torrents para ${work.name.slice(0, 160)}${episodeCode}`;
      resultsTitle.hidden = false;
    }

    // Fondo tipo Netflix: Cinemeta (MetaHub) o TMDB si hay; nunca se inventa.
    // La cadena de fallbacks se prueba en orden en el manejador `error`, así
    // que un 404 en la primera fuente no deja la ficha sin póster ni sin fondo.
    const imageChain = (primary, fallback, fallbacks) => [...new Set(
      [primary, fallback, ...(Array.isArray(fallbacks) ? fallbacks : [])]
        .map(value => safePoster(value)).filter(Boolean)
    )];
    const backdropChain = imageChain(work.backdrop, work.backdropFallback, work.backdropFallbacks);
    const backdrop = backdropChain[0] || '';
    if (workBackdrop) {
      if (backdropChain.length > 1) {
        workBackdrop.dataset.fallback = backdropChain[1];
        workBackdrop.dataset.fallbacks = JSON.stringify(backdropChain.slice(1));
      } else {
        delete workBackdrop.dataset.fallback;
        delete workBackdrop.dataset.fallbacks;
      }
      if (backdrop) {
        workBackdrop.src = backdrop;
        workBackdrop.alt = '';
        workBackdrop.hidden = false;
      } else {
        workBackdrop.hidden = true;
        workBackdrop.removeAttribute('src');
      }
    }

    workEl.classList.toggle('has-backdrop', backdropChain.length > 0);

    // Logo del título: en las fichas sustituye visualmente al h2 (que queda
    // como nombre accesible), igual que en la referencia.
    const logo = safePoster(work.logo);
    if (workLogo) {
      if (logo) {
        workLogo.src = logo;
        workLogo.alt = '';
        workLogo.hidden = false;
      } else {
        workLogo.hidden = true;
        workLogo.removeAttribute('src');
        workLogo.alt = '';
      }
    }
    workEl.classList.toggle('has-logo', Boolean(logo));

    const posterChain = imageChain(work.poster, work.posterFallback, work.posterFallbacks);
    const poster = posterChain[0] || '';
    if (workPoster) {
      if (posterChain.length > 1) {
        workPoster.dataset.fallback = posterChain[1];
        workPoster.dataset.fallbacks = JSON.stringify(posterChain.slice(1));
      } else {
        delete workPoster.dataset.fallback;
        delete workPoster.dataset.fallbacks;
      }
    }
    if (poster && workPoster) {
      workPoster.src = poster;
      workPoster.alt = `Póster de ${work.name.slice(0, 120)}`;
      workPoster.hidden = false;
      if (workPlaceholder) workPlaceholder.hidden = true;
    } else {
      if (workPoster) { workPoster.hidden = true; workPoster.removeAttribute('src'); workPoster.alt = ''; }
      if (workPlaceholder) {
        workPlaceholder.hidden = false;
        workPlaceholder.textContent = (work.name.trim()[0] || 'T').toUpperCase();
      }
    }

    // Géneros: enlazan a su categoría filtrada cuando traen el ID de TMDb.
    if (workGenres) {
      const genres = Array.isArray(work.genres) ? work.genres : [];
      const genreIds = Array.isArray(work.genreIds) ? work.genreIds : [];
      const genreBase = work.type === 'series' ? '/tv' : '/movies';
      workGenres.replaceChildren();
      genres.forEach((genre, index) => {
        const genreId = genreIds[index];
        if (Number.isSafeInteger(genreId) && genreId > 0) {
          const link = make('a', 'ts-genre-chip', genre);
          link.href = `${genreBase}?genre=${genreId}`;
          workGenres.appendChild(link);
        } else {
          workGenres.appendChild(make('span', 'ts-genre-chip', genre));
        }
      });
      workGenres.hidden = genres.length === 0;
    }

    // Tagline publicado por TMDb para la obra, si lo hay.
    if (workTagline) {
      const tagline = typeof work.tagline === 'string' ? work.tagline.trim() : '';
      workTagline.textContent = tagline;
      workTagline.hidden = !tagline;
    }

    // Dirección o creación, como la línea «Director:» de la referencia.
    if (workDirector) {
      const directorText = typeof work.director === 'string' ? work.director.trim().slice(0, 160) : '';
      workDirector.replaceChildren();
      if (directorText) {
        workDirector.appendChild(document.createTextNode(work.type === 'series' ? 'Creación: ' : 'Dirección: '));
        workDirector.appendChild(make('strong', '', directorText));
        workDirector.hidden = false;
      } else {
        workDirector.hidden = true;
      }
    }

    // Saga: sólo cuando TMDb publica `belongs_to_collection`. Enlaza a la
    // página propia con las películas en orden de estreno.
    if (workCollection) {
      const saga = work.collection && Number.isSafeInteger(Number(work.collection.id)) && String(work.collection.name || '').trim()
        ? { id: Number(work.collection.id), name: String(work.collection.name).trim().slice(0, 120) }
        : null;
      if (saga) {
        workCollection.href = `/collection/${saga.id}`;
        workCollection.setAttribute('aria-label', `Ver la saga completa de ${saga.name}`);
        workCollection.replaceChildren(
          make('span', 'ts-work-collection-label', 'Saga'),
          make('strong', 'ts-work-collection-name', saga.name)
        );
        workCollection.hidden = false;
      } else {
        workCollection.hidden = true;
        workCollection.removeAttribute('href');
        workCollection.replaceChildren();
      }
    }

    // Descripción.
    if (workDesc) {
      const desc = String(work.description || '').trim();
      workDesc.textContent = desc;
      workDesc.hidden = !desc;
    }

    // Datos de la ficha (duración, idioma, estreno, presupuesto y
    // recaudación) y logos de producción: sólo valores reales de TMDb.
    if (workFacts) {
      const facts = [];
      const factRuntime = formatRuntime(work.runtimeMinutes);
      if (factRuntime) facts.push(['Duración', factRuntime]);
      if (Array.isArray(work.languages) && work.languages.length) facts.push(['Idioma', work.languages.join(' · ')]);
      const factRelease = formatReleaseDate(work.releaseDate);
      if (factRelease) facts.push(['Estreno', factRelease]);
      // Estado y temporadas como en la meta de la referencia, solo si TMDb los publica.
      if (typeof work.status === 'string' && work.status.trim()) {
        facts.push(['Estado', STATUS_LABELS[work.status.trim()] || work.status.trim().slice(0, 40)]);
      }
      if (Number.isSafeInteger(work.seasonsCount) && work.seasonsCount > 0) {
        facts.push(['Temporadas', String(work.seasonsCount)]);
      }
      const budgetText = formatMoney(work.budget);
      if (budgetText) facts.push(['Presupuesto', budgetText]);
      const revenueText = formatMoney(work.revenue);
      if (revenueText) facts.push(['Recaudación', revenueText]);
      workFacts.replaceChildren(...facts.flatMap(([label, value]) => [
        make('dt', '', label),
        make('dd', '', value)
      ]));
      workFacts.hidden = facts.length === 0;
    }
    if (workCompanies) {
      workCompanies.replaceChildren();
      const companies = Array.isArray(work.companies) ? work.companies : [];
      for (const company of companies.slice(0, 5)) {
        const src = safePoster(company?.logo);
        if (!src || typeof company.name !== 'string' || !company.name.trim()) continue;
        const img = make('img', 'ts-work-company-logo');
        img.src = src;
        img.alt = company.name.trim().slice(0, 80);
        img.title = img.alt;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        // Un logo que no carga (o un nombre raro) no deja un hueco vacío:
        // se retira y, si no queda ninguno, se oculta la fila entera.
        img.addEventListener('error', () => {
          img.remove();
          workCompanies.hidden = workCompanies.children.length === 0;
        });
        workCompanies.appendChild(img);
      }
      workCompanies.hidden = workCompanies.children.length === 0;
    }

    // Plataformas de streaming que publica TMDb: logos reales o nada.
    if (workProviders && workProvidersList) {
      workProvidersList.replaceChildren();
      const providers = Array.isArray(work.providers) ? work.providers : [];
      for (const provider of providers.slice(0, 6)) {
        const src = safePoster(provider?.logo);
        if (!src || typeof provider.name !== 'string' || !provider.name.trim()) continue;
        const li = make('li', 'ts-work-provider');
        const img = make('img', 'ts-work-provider-logo');
        img.src = src;
        img.alt = provider.name.trim().slice(0, 80);
        img.title = img.alt;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          li.hidden = true;
          // «Disponible en» sin plataformas visibles no se publica: el rótulo
          // y la lista viven en el mismo contenedor y se ocultan juntos.
          workProviders.hidden = workProvidersList.querySelectorAll('li:not([hidden])').length === 0;
        });
        li.appendChild(img);
        workProvidersList.appendChild(li);
      }
      const visibleNames = providers
        .filter(provider => typeof provider?.name === 'string' && provider.name.trim())
        .map(provider => provider.name.trim().slice(0, 80));
      if (visibleNames.length) {
        workProviders.setAttribute('aria-label', `Disponible en ${visibleNames.join(', ')}`);
      } else {
        workProviders.removeAttribute('aria-label');
      }
      workProviders.hidden = workProvidersList.querySelectorAll('li:not([hidden])').length === 0;
    }

    // Reparto principal cuando TMDb lo publica:
    // foto TMDB validada o inicial, nombre y personaje. Sin datos, oculto.
    if (castBox && castList) {
      const cast = Array.isArray(work.cast) ? work.cast : [];
      castList.replaceChildren();
      cast.slice(0, 12).forEach(person => {
        if (!person || typeof person.name !== 'string' || !person.name.trim()) return;
        const li = make('li', 'ts-cast-item');
        const photo = safePoster(person.photo);
        if (photo) {
          const img = make('img', 'ts-cast-photo');
          img.src = photo;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          li.appendChild(img);
        } else {
          li.appendChild(make('span', 'ts-cast-photo ts-cast-photo--initials', person.name.trim()[0].toUpperCase()));
        }
        const hasPersonId = Number.isSafeInteger(person.personId) && person.personId > 0;
        const nameNode = make(hasPersonId ? 'a' : 'span', 'ts-cast-name', person.name.trim().slice(0, 80));
        if (hasPersonId) {
          nameNode.href = `/person/${person.personId}`;
        }
        li.appendChild(nameNode);
        if (typeof person.character === 'string' && person.character.trim()) {
          li.appendChild(make('span', 'ts-cast-character', person.character.trim().slice(0, 80)));
        }
        castList.appendChild(li);
      });
      castBox.hidden = castList.children.length === 0;
    }

    workIds.replaceChildren();
    if (/^tt\d{1,14}$/.test(work.imdbId || '')) {
      const imdbBtn = make('button', 'ts-id-chip', `IMDb ${work.imdbId} ⧉`);
      imdbBtn.type = 'button';
      imdbBtn.title = 'Copiar ID de IMDb';
      imdbBtn.addEventListener('click', () => copyText(work.imdbId, imdbBtn));
      workIds.appendChild(imdbBtn);
    }
    if (Number.isSafeInteger(work.tmdbId) && work.tmdbId > 0) {
      const tmdbBtn = make('button', 'ts-id-chip', `TMDb ${work.tmdbId} ⧉`);
      tmdbBtn.type = 'button';
      tmdbBtn.title = 'Copiar ID de TMDb';
      tmdbBtn.addEventListener('click', () => copyText(String(work.tmdbId), tmdbBtn));
      workIds.appendChild(tmdbBtn);
    } else {
      workIds.appendChild(make('span', 'ts-badge ts-badge--muted', 'TMDb no consta en la ficha pública'));
    }
    if (work.type === 'series' && Number.isInteger(work.season) && Number.isInteger(work.episode)) {
      if (work.episode > 1) {
        const prevBtn = make('button', 'ts-id-chip ts-id-chip--action', `← Ep. ${work.episode - 1}`);
        prevBtn.type = 'button';
        prevBtn.addEventListener('click', () => {
          episodeInput.value = String(work.episode - 1);
          startSearch();
        });
        workIds.appendChild(prevBtn);
      }
      if (work.episode < 999) {
        const nextBtn = make('button', 'ts-id-chip ts-id-chip--action', `Ep. ${work.episode + 1} →`);
        nextBtn.type = 'button';
        nextBtn.addEventListener('click', () => {
          episodeInput.value = String(work.episode + 1);
          startSearch();
        });
        workIds.appendChild(nextBtn);
      }
    }

    const notes = [];
    if (work.nameMatch === 'id-authoritative' && nameInput.value.trim()) {
      notes.push('Se buscó por el ID indicado; el nombre escrito difiere del título canónico (puede ser una traducción).');
    }
    if (typeof work.yearNote === 'string' && work.yearNote) notes.push(work.yearNote.slice(0, 180));
    workNote.textContent = notes.join(' ');
    workEl.hidden = false;
    try { window.dispatchEvent(new window.CustomEvent('tp:work-rendered', { detail: { work } })); } catch { /* sin eventos: flujo manual */ }
  }

  function applyCandidate(candidate) {
    if (!candidate || !/^tt\d{1,14}$/.test(candidate.imdbId || '')) return;
    state.picking = true;
    state.suggestSeq++;
    state.suggestCtrl?.abort();
    if (state.suggestTimer) window.clearTimeout(state.suggestTimer);
    try {
      nameInput.value = String(candidate.name || '').slice(0, 120);
      imdbInput.value = candidate.imdbId;
      state.auto.imdb = true;
      if (Number.isSafeInteger(candidate.tmdbId) && candidate.tmdbId > 0) {
        tmdbInput.value = String(candidate.tmdbId);
        state.auto.tmdb = true;
      } else {
        tmdbInput.value = '';
        state.auto.tmdb = false;
      }
      setType(candidate.type === 'series' ? 'series' : 'movie');
      closeSuggestions();
    } finally {
      state.picking = false;
    }
    startSearch();
  }

  function renderCandidates(list, heading) {
    if (!candidatesEl || !candidateList) return;
    candidateList.replaceChildren();
    const seen = new Set();
    let count = 0;
    for (const raw of Array.isArray(list) ? list : []) {
      if (!raw || typeof raw.name !== 'string' || !/^tt\d{1,14}$/.test(raw.imdbId || '')) continue;
      const key = `${raw.type}:${raw.imdbId}`;
      if (seen.has(key) || count >= 8) continue;
      seen.add(key);
      count++;
      const li = make('li');
      const btn = make('button', 'ts-candidate-btn');
      btn.type = 'button';
      btn.appendChild(make('span', 'ts-candidate-name', raw.name.slice(0, 160)));
      const meta = [raw.type === 'series' ? 'Serie' : 'Película', Number.isInteger(raw.year) ? raw.year : 'Año sin dato'].join(' · ');
      btn.appendChild(make('span', 'ts-candidate-meta', meta));
      const ids = [`IMDb ${raw.imdbId}`, Number.isSafeInteger(raw.tmdbId) && raw.tmdbId > 0 ? `TMDb ${raw.tmdbId}` : ''].filter(Boolean).join(' · ');
      btn.appendChild(make('span', 'ts-candidate-ids', ids));
      btn.addEventListener('click', () => applyCandidate(raw));
      li.appendChild(btn);
      candidateList.appendChild(li);
    }
    if (candidatesTitle) candidatesTitle.textContent = heading;
    candidatesEl.hidden = count === 0;
  }

  function normalizeTorrent(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const infoHash = String(raw.infoHash || '').toLowerCase();
    if (!/^[a-f\d]{40}$/.test(infoHash)) return null;
    const name = String(raw.name || '').trim().slice(0, 300);
    // Magnet ausente: se construye desde el infohash ya validado y el
    // torrent no se pierde. Magnet presente pero ajeno (xt de otra obra):
    // se rechaza, como hasta ahora, porque la fuente miente sobre el enlace.
    const rawMagnet = typeof raw.magnet === 'string' ? raw.magnet.trim() : '';
    const safeMagnetValue = safeMagnet(rawMagnet, infoHash);
    if (!name || (rawMagnet && !safeMagnetValue)) return null;
    const magnet = safeMagnetValue || `magnet:?xt=urn:btih:${infoHash}`;
    const quality = ['2160p', '1080p', '720p', 'other'].includes(raw.quality) ? raw.quality : 'other';
    const sizeBytes = Number.isSafeInteger(raw.sizeBytes) && raw.sizeBytes > 0 ? raw.sizeBytes : null;
    const totalSizeBytes = Number.isSafeInteger(raw.totalSizeBytes) && raw.totalSizeBytes > 0 ? raw.totalSizeBytes : null;
    const languages = (Array.isArray(raw.languages) ? raw.languages : []).slice(0, 8)
      .filter(l => l && typeof l.id === 'string' && typeof l.label === 'string')
      .map(l => ({ id: l.id.slice(0, 24).toLowerCase(), label: l.label.slice(0, 40) }));
    const subtitles = (Array.isArray(raw.subtitles) ? raw.subtitles : []).slice(0, 6)
      .filter(s => s && typeof s.id === 'string' && typeof s.label === 'string')
      .map(s => ({ id: s.id.slice(0, 32), label: s.label.slice(0, 44) }));
    const specs = (Array.isArray(raw.specs) ? raw.specs : []).slice(0, 8)
      .filter(s => typeof s === 'string' && s.trim())
      .map(s => s.trim().slice(0, 24));
    const sources = (Array.isArray(raw.sources) ? raw.sources : []).slice(0, 12)
      .filter(s => typeof s === 'string' && s.trim())
      .map(s => s.trim().slice(0, 48));
    const searchBlob = [
      name,
      quality,
      ...specs,
      ...languages.map(l => l.label),
      ...subtitles.map(s => s.label),
      typeof raw.source === 'string' ? raw.source : '',
      ...sources
    ].join(' ').toLowerCase();
    return {
      infoHash,
      name,
      magnet,
      quality,
      specs,
      searchBlob,
      sizeBytes,
      totalSizeBytes,
      seeders: validSeeders(raw.seeders),
      leechers: validSeeders(raw.leechers),
      publishedAt: validPublishedAt(raw.publishedAt),
      ageText: validAgeText(raw.ageText),
      languages,
      subtitles,
      source: typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim().slice(0, 80) : null,
      sources,
      fileIdx: Number.isSafeInteger(raw.fileIdx) && raw.fileIdx >= 0 ? raw.fileIdx : null
    };
  }

  function populateLanguageFilter() {
    if (!languageSel) return;
    const previous = languageSel.value || 'all';
    const options = new Map();
    for (const t of state.torrents) {
      for (const l of t.languages) {
        if (!options.has(l.id)) options.set(l.id, l.label);
      }
      for (const s of t.subtitles) if (!options.has(s.id)) options.set(s.id, `💬 ${s.label}`);
    }
    languageSel.replaceChildren();
    const all = make('option', '', 'Todos los resultados');
    all.value = 'all';
    languageSel.appendChild(all);
    for (const [id, label] of options) {
      const opt = make('option', '', label);
      opt.value = id;
      languageSel.appendChild(opt);
    }
    languageSel.value = options.has(previous) ? previous : 'all';
    renderLanguageChips(options);
  }

  // Selector de idiomas en chips, como los filtros de calidad de la
  // referencia: refleja sólo las lenguas presentes en los resultados y
  // comparte estado con el desplegable «Audio / subtítulos».
  function renderLanguageChips(options) {
    if (!languageChipsEl) return;
    languageChipsEl.replaceChildren();
    if (!options || options.size === 0) {
      languageChipsEl.hidden = true;
      return;
    }
    const current = languageSel?.value || 'all';
    const entries = [['all', 'Todos los idiomas'], ...options.entries()];
    for (const [id, label] of entries) {
      const chip = make('button', `ts-language-chip${id === current ? ' is-active' : ''}`, label);
      chip.type = 'button';
      chip.dataset.language = id;
      chip.setAttribute('aria-pressed', id === current ? 'true' : 'false');
      chip.addEventListener('click', () => {
        if (!languageSel || languageSel.value === id) return;
        languageSel.value = id;
        languageSel.dispatchEvent(new window.Event('change', { bubbles: true }));
      });
      languageChipsEl.appendChild(chip);
    }
    languageChipsEl.hidden = false;
  }

  function syncLanguageChips() {
    if (!languageChipsEl) return;
    const current = languageSel?.value || 'all';
    for (const chip of languageChipsEl.querySelectorAll('.ts-language-chip')) {
      const active = chip.dataset.language === current;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function filteredTorrents() {
    const q = qualitySel?.value || 'all';
    const lang = languageSel?.value || 'all';
    const onlySeeded = Boolean(seededChk?.checked);
    const sort = sortSel?.value || 'default';
    const textTokens = String(textFilterInput?.value || '')
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6);
    const list = state.torrents
      .map((t, index) => ({ t, index }))
      .filter(({ t }) => (q === 'all' || t.quality === q)
        && (!onlySeeded || t.seeders !== null)
        && (lang === 'all' || t.languages.some(l => l.id === lang) || t.subtitles.some(s => s.id === lang))
        && (!textTokens.length || textTokens.every(tok => t.searchBlob.includes(tok))));
    if (sort === 'seeders') list.sort((a, b) => (b.t.seeders ?? -1) - (a.t.seeders ?? -1) || a.index - b.index);
    else if (sort === 'size') list.sort((a, b) => (b.t.sizeBytes ?? -1) - (a.t.sizeBytes ?? -1) || a.index - b.index);
    else if (sort === 'size-asc') {
      list.sort((a, b) => (a.t.sizeBytes ?? Number.MAX_SAFE_INTEGER) - (b.t.sizeBytes ?? Number.MAX_SAFE_INTEGER) || a.index - b.index);
    } else if (sort === 'quality') {
      list.sort((a, b) => (QUALITY_RANK[b.t.quality] - QUALITY_RANK[a.t.quality]) || (b.t.seeders ?? -1) - (a.t.seeders ?? -1) || a.index - b.index);
    } else if (sort === 'recent') {
      // Solo fechas reales publicadas; las filas sin fecha quedan al final.
      list.sort((a, b) => (b.t.publishedAt || '').localeCompare(a.t.publishedAt || '') || a.index - b.index);
    }
    return list.map(entry => entry.t);
  }

  /* Acciones de la fila, como en la referencia: copiar el magnet (icono),
     descargar (botón principal con icono) y, sólo en las tarjetas grandes,
     la etiqueta completa. Los iconos no rompen el nombre accesible. */
  function makeMagnetActions(t, extraClass = '') {
    const actions = make('div', `ts-magnet-actions${extraClass ? ` ${extraClass}` : ''}`);
    const copy = make('button', 'ts-btn ts-btn--sm ts-btn--icon ts-btn--copy');
    copy.type = 'button';
    copy.setAttribute('aria-label', `Copiar magnet de ${t.name}`);
    copy.title = 'Copiar magnet';
    copy.appendChild(iconNode('copy'));
    copy.addEventListener('click', () => copyText(t.magnet, copy));
    const open = make('a', 'ts-btn ts-btn--sm ts-btn--magnet');
    open.href = t.magnet;
    open.rel = 'noopener noreferrer';
    open.setAttribute('aria-label', `Abrir el magnet de ${t.name} para descargarlo`);
    open.appendChild(iconNode('download'));
    const openLabel = make('span', 'ts-btn-label', 'Descargar');
    open.appendChild(openLabel);
    actions.appendChild(copy);
    actions.appendChild(open);
    return actions;
  }

  function renderTorrent(t) {
    const li = make('li', 'ts-torrent');
    li.dataset.infohash = t.infoHash;

    const main = make('div', 'ts-torrent-main');
    const nameNode = make('p', 'ts-torrent-name', t.name);
    nameNode.title = t.name;
    main.appendChild(nameNode);
    const badges = make('div', 'ts-badges');
    const qualityBadge = make('span', 'ts-badge ts-badge--quality', t.quality === 'other' ? 'Otra calidad' : t.quality);
    qualityBadge.dataset.quality = t.quality;
    badges.appendChild(qualityBadge);
    for (const spec of t.specs || []) {
      const cls = spec === 'CAM/TS' ? 'ts-badge ts-badge--warn' : 'ts-badge ts-badge--spec';
      badges.appendChild(make('span', cls, spec));
    }
    const size = formatBytes(t.sizeBytes);
    if (t.totalSizeBytes && (!t.sizeBytes || t.totalSizeBytes > t.sizeBytes * 1.05)) {
      badges.appendChild(make('span', 'ts-badge ts-badge--muted', `Pack ${formatBytes(t.totalSizeBytes)}`));
    }
    for (const l of t.languages) {
      badges.appendChild(make('span', l.id === 'unknown' ? 'ts-badge ts-badge--muted' : 'ts-badge', l.id === 'unknown' ? 'Audio sin etiqueta' : l.label));
    }
    for (const s of t.subtitles) badges.appendChild(make('span', 'ts-badge ts-badge--sub', `💬 ${s.label}`));
    if (t.fileIdx !== null) badges.appendChild(make('span', 'ts-badge ts-badge--muted', `Archivo #${t.fileIdx} verificado`));
    main.appendChild(badges);
    li.appendChild(main);

    // Columna de tamaño: el dato real de la fuente, sin abrir el detalle.
    const sizeCell = make('div', 'ts-torrent-cell ts-torrent-cell--size');
    const sizeStat = make('span', 'ts-stat');
    sizeStat.appendChild(make('span', 'ts-stat-label sr-only', 'Tamaño'));
    sizeStat.appendChild(make('strong', 'ts-stat-value', size || 'Sin dato'));
    if (!size) sizeStat.title = 'La fuente no publica el tamaño de este release.';
    const sizeWrap = make('span', 'ts-torrent-stats');
    sizeWrap.appendChild(sizeStat);
    sizeCell.appendChild(sizeWrap);
    li.appendChild(sizeCell);

    // Columna de seeders con salud del enjambre: la fuente manda y, si no
    // publica el número, no se estima.
    const seedCell = make('div', 'ts-torrent-cell ts-torrent-cell--seeders');
    const seedStat = make('span', 'ts-stat ts-stat--seeders');
    seedStat.dataset.health = t.seeders === null
      ? 'unknown'
      : t.seeders >= 25 ? 'high' : t.seeders >= 5 ? 'mid' : t.seeders >= 1 ? 'low' : 'zero';
    seedStat.appendChild(make('span', 'ts-stat-label sr-only', 'Seeders'));
    seedStat.appendChild(make('strong', 'ts-stat-value', t.seeders === null
      ? 'Sin dato'
      : `${t.seeders.toLocaleString('es')} ${t.seeders === 1 ? 'seeder' : 'seeders'}`));
    if (t.seeders === null) {
      seedStat.title = 'La fuente no publica un número real de seeders; no se estima.';
      seedStat.dataset.missing = 'true';
    }
    seedCell.appendChild(seedStat);
    li.appendChild(seedCell);

    // Leechers: el número real que publica la fuente si lo hay; nunca estimado.
    const leechCell = make('div', 'ts-torrent-cell ts-torrent-cell--leechers');
    const leechStat = make('span', 'ts-stat');
    leechStat.appendChild(make('span', 'ts-stat-label sr-only', 'Leechers'));
    leechStat.appendChild(make('strong', 'ts-stat-value', t.leechers === null || t.leechers === undefined ? 'Sin dato' : `${Number(t.leechers).toLocaleString('es')}`));
    if (t.leechers === null || t.leechers === undefined) {
      leechStat.title = 'La fuente no publica el número de leechers para este release.';
      leechStat.dataset.missing = 'true';
    }
    leechCell.appendChild(leechStat);
    li.appendChild(leechCell);

    const sourceCell = make('div', 'ts-torrent-cell ts-torrent-cell--source');
    // La API ya resume la fusión («Knaben +2»); aquí no se repite el primer
    // nombre junto a ese resumen, que ocupaba dos líneas en la celda.
    const sourceNames = [...new Set((t.sources || []).filter(Boolean))];
    const sourceLabel = sourceNames.length > 1
      ? `${sourceNames[0]} +${sourceNames.length - 1}`
      : (sourceNames[0] || t.source || '');
    if (sourceLabel) {
      const sourceNode = make('span', 'ts-torrent-source', `Fuente: ${sourceLabel}`);
      sourceNode.title = sourceNames.length > 1 ? `Fuentes fusionadas: ${sourceNames.join(' · ')}` : sourceLabel;
      sourceCell.appendChild(sourceNode);
    } else {
      const sourceNode = make('span', 'ts-torrent-source ts-torrent-source--empty', 'Sin dato');
      sourceNode.title = 'La fuente no identifica el indexador de este release.';
      sourceCell.appendChild(sourceNode);
    }
    li.appendChild(sourceCell);

    const ageCell = make('div', 'ts-torrent-cell ts-torrent-cell--age');
    const ageStat = make('span', 'ts-stat');
    ageStat.appendChild(make('span', 'ts-stat-label sr-only', 'Edad'));
    // Edad: fecha real de publicación convertida a texto relativo; si la
    // fuente solo publica su edad relativa («6 months ago»), se muestra tal
    // cual. Sin ningún dato, «Sin dato» — nunca una fecha inventada.
    if (t.publishedAt) {
      ageStat.appendChild(make('strong', 'ts-stat-value', relativeAgeEs(t.publishedAt) || 'Sin dato'));
      const published = new Date(t.publishedAt);
      ageStat.title = Number.isFinite(published.getTime())
        ? `Publicado el ${published.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`
        : 'Fecha de publicación publicada por la fuente.';
    } else if (t.ageText) {
      ageStat.appendChild(make('strong', 'ts-stat-value', t.ageText));
      ageStat.title = 'Edad publicada por la fuente.';
    } else {
      ageStat.appendChild(make('strong', 'ts-stat-value', 'Sin dato'));
      ageStat.title = 'La fuente no publica la fecha de publicación de este release.';
    }
    ageCell.appendChild(ageStat);
    li.appendChild(ageCell);

    li.appendChild(makeMagnetActions(t, 'ts-torrent-actions'));

    // El magnet completo y el info hash quedan en un desplegable para que
    // la lista no se llene de cadenas largas.
    const detail = make('details', 'ts-torrent-detail');
    const summary = make('summary', 'ts-torrent-toggle', 'Ver magnet y info hash');
    detail.appendChild(summary);
    const detailBody = make('div', 'ts-torrent-detail-body');

    const hashRow = make('div', 'ts-detail-row');
    hashRow.appendChild(make('span', 'ts-detail-label', 'Info hash'));
    const hashCode = make('code', 'ts-hash ts-hash--full', t.infoHash);
    hashCode.title = 'Info hash BTIH';
    hashRow.appendChild(hashCode);
    const copyHashBtn = make('button', 'ts-btn ts-btn--sm', 'Copiar');
    copyHashBtn.type = 'button';
    copyHashBtn.addEventListener('click', () => copyText(t.infoHash, copyHashBtn));
    hashRow.appendChild(copyHashBtn);
    detailBody.appendChild(hashRow);

    const magnetRow = make('div', 'ts-detail-row');
    magnetRow.appendChild(make('span', 'ts-detail-label', 'Enlace magnético'));
    const magnetInput = make('input', 'ts-magnet-input');
    magnetInput.type = 'text';
    magnetInput.readOnly = true;
    magnetInput.value = t.magnet;
    magnetInput.setAttribute('aria-label', 'Enlace magnético del torrent');
    magnetRow.appendChild(magnetInput);
    const magnetLink = make('a', 'ts-btn ts-btn--magnet ts-btn--sm', 'Abrir');
    magnetLink.href = t.magnet;
    magnetLink.rel = 'noopener noreferrer';
    magnetLink.addEventListener('click', () => { detail.open = true; });
    magnetRow.appendChild(magnetLink);
    const copyMagnetBtn = make('button', 'ts-btn ts-btn--sm', 'Copiar');
    copyMagnetBtn.type = 'button';
    copyMagnetBtn.addEventListener('click', () => copyText(t.magnet, copyMagnetBtn));
    magnetRow.appendChild(copyMagnetBtn);
    detailBody.appendChild(magnetRow);
    detail.appendChild(detailBody);
    li.appendChild(detail);
    return li;
  }

  function renderRecommended() {
    const box = document.getElementById('ts-recommended');
    const list = document.getElementById('ts-recommended-list');
    if (!box || !list) return;
    const seedValue = torrent => (torrent.seeders == null ? -1 : torrent.seeders);
    const pick = quality => state.torrents
      .filter(torrent => torrent.quality === quality)
      .sort((a, b) => seedValue(b) - seedValue(a))[0];
    const picks = [
      { label: 'Mejor 1080p', item: pick('1080p') },
      { label: 'Mejor 4K UHD', item: pick('2160p') }
    ].filter(entry => entry.item);
    list.replaceChildren();
    for (const { label, item } of picks) {
      const li = make('li', 'ts-rec-card');
      li.appendChild(make('span', 'ts-rec-label', label));
      const metaParts = [];
      const size = formatBytes(item.sizeBytes);
      if (size) metaParts.push(size);
      metaParts.push(item.seeders == null ? 'Seeders sin dato' : `${item.seeders.toLocaleString('es')} seeds`);
      li.appendChild(make('span', 'ts-rec-meta', metaParts.join(' · ')));
      li.appendChild(make('span', 'ts-rec-name', item.name));
      li.appendChild(makeMagnetActions(item, 'ts-rec-actions'));
      list.appendChild(li);
    }
    box.hidden = picks.length === 0;
  }

  /* La cabecera de resultados muestra el episodio consultado y su duración
     real cuando la ficha la conoce (detail.js la envía con cada cambio). */
  let episodeContext = null;
  function renderEpisodeContext() {
    if (!resultsContext) return;
    if (!episodeContext) {
      resultsContext.textContent = '';
      resultsContext.hidden = true;
      return;
    }
    const parts = [`T${episodeContext.season} · E${episodeContext.episode}`];
    if (Number.isInteger(episodeContext.runtimeMinutes) && episodeContext.runtimeMinutes > 0) {
      parts.push(`${episodeContext.runtimeMinutes} min`);
    }
    resultsContext.textContent = parts.join(' · ');
    resultsContext.hidden = false;
  }
  window.addEventListener('tp:episode-context', event => {
    const detail = event.detail || {};
    episodeContext = Number.isInteger(detail.season) && Number.isInteger(detail.episode)
      ? {
        season: detail.season,
        episode: detail.episode,
        runtimeMinutes: Number.isInteger(detail.runtimeMinutes) ? detail.runtimeMinutes : null
      }
      : null;
    renderEpisodeContext();
  });

  /* Orden por columnas: la cabecera actúa sobre el mismo desplegable de la
     barra de filtros, así hay un único estado de orden y se puede deshacer. */
  const SORT_HEADERS = {
    default: { key: 'title', direction: 'none' },
    seeders: { key: 'seeders', direction: 'descending' },
    recent: { key: 'age', direction: 'descending' },
    size: { key: 'size', direction: 'descending' },
    'size-asc': { key: 'size', direction: 'ascending' }
  };
  function syncSortHeaders() {
    const active = SORT_HEADERS[sortSel?.value] || null;
    for (const btn of document.querySelectorAll('.ts-th-btn')) {
      const cell = btn.parentElement;
      const isActive = Boolean(active) && btn.dataset.sort === active.key;
      // Los encabezados no son una tabla real: el estado del orden se anuncia
      // en la etiqueta del botón (ascendente/descendente) y con aria-pressed.
      if (!btn.dataset.label) btn.dataset.label = btn.textContent.trim();
      const direction = isActive && active.direction ? active.direction : '';
      cell.classList.toggle('is-sorted', isActive);
      if (direction) cell.dataset.direction = direction === 'ascending' ? 'ascending' : 'descending';
      else delete cell.dataset.direction;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.setAttribute('aria-label', direction === 'ascending'
        ? `Ordenar por ${btn.dataset.label} (ascendente)`
        : direction === 'descending'
          ? `Ordenar por ${btn.dataset.label} (descendente)`
          : `Ordenar por ${btn.dataset.label}`);
    }
  }
  function headerSort(key) {
    if (!sortSel) return;
    const current = sortSel.value;
    let next;
    if (key === 'size') next = current === 'size' ? 'size-asc' : 'size';
    else if (key === 'seeders') next = current === 'seeders' ? 'default' : 'seeders';
    else if (key === 'age') next = current === 'recent' ? 'default' : 'recent';
    else next = 'default';
    sortSel.value = next;
    sortSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    syncSortHeaders();
  }

  function renderResults() {
    if (!resultsEl || !toolbar) return;
    renderRecommended();
    const total = state.torrents.length;
    if (!total) {
      toolbar.hidden = true;
      resultsEl.replaceChildren();
      if (countEl) countEl.textContent = '';
      if (resultsHead) resultsHead.hidden = true;
      if (tableHead) tableHead.hidden = true;
      if (tableWrap) tableWrap.hidden = true;
      if (pager) pager.hidden = true;
      return;
    }
    const shown = filteredTorrents();
    // Al filtrar o reordenar se vuelve a la primera página: el conjunto
    // visible cambia y la página anterior podía quedar fuera de rango.
    const pageCount = Math.max(1, Math.ceil(shown.length / state.pageSize));
    if (state.page > pageCount) state.page = pageCount;
    const start = (state.page - 1) * state.pageSize;
    const pageItems = shown.slice(start, start + state.pageSize);
    resultsEl.replaceChildren(...pageItems.map(renderTorrent));
    if (countEl) countEl.textContent = shown.length === total ? `${total} ${total === 1 ? 'torrent' : 'torrents'}` : `Mostrando ${shown.length} de ${total} torrents`;
    // La franja de cabecera acompaña a la tabla (título, recuento y
    // herramientas) y desaparece sola cuando no hay filas.
    // Con filas visibles se muestra la superficie de la tabla; si los filtros
    // dejan la lista vacía, queda sólo el aviso de «sin coincidencias».
    const hasRows = shown.length > 0;
    if (resultsHead) resultsHead.hidden = false;
    if (tableHead) tableHead.hidden = !hasRows;
    if (tableWrap) tableWrap.hidden = !hasRows;
    renderEpisodeContext();
    syncSortHeaders();
    if (filterEmptyEl) filterEmptyEl.hidden = shown.length > 0;
    toolbar.hidden = false;
    renderPager(shown.length, start, pageItems.length, pageCount);
  }

  /** Paginación de la tabla (10 filas por página, con 20 y 50 opcionales). */
  function renderPager(total, start, count, pageCount) {
    if (!pager) return;
    if (!total || state.pageSize >= total) {
      pager.hidden = true;
      return;
    }
    pager.hidden = false;
    if (pagerRange) pagerRange.textContent = `${start + 1}–${start + count} de ${total}`;
    if (pagePrev) {
      pagePrev.disabled = state.page <= 1;
      pagePrev.setAttribute('aria-disabled', pagePrev.disabled ? 'true' : 'false');
    }
    if (pageNext) {
      pageNext.disabled = state.page >= pageCount;
      pageNext.setAttribute('aria-disabled', pageNext.disabled ? 'true' : 'false');
    }
  }

  function goToPage(next) {
    const shown = filteredTorrents();
    const pageCount = Math.max(1, Math.ceil(shown.length / state.pageSize));
    const clamped = Math.min(pageCount, Math.max(1, next));
    if (clamped === state.page) return;
    state.page = clamped;
    renderResults();
    const first = resultsEl?.firstElementChild;
    if (first && typeof first.scrollIntoView === 'function') {
      try { first.scrollIntoView({ block: 'nearest' }); } catch { /* sin scroll en el entorno */ }
    }
  }

  function closeSuggestions() {
    state.suggestions = [];
    state.activeSuggestion = -1;
    if (suggestionsEl) {
      suggestionsEl.hidden = true;
      suggestionsEl.replaceChildren();
    }
    nameInput.setAttribute('aria-expanded', 'false');
    nameInput.removeAttribute('aria-activedescendant');
  }

  function hideSuggestionsSoon() {
    window.setTimeout(() => closeSuggestions(), 140);
  }

  function setActiveSuggestion(index) {
    if (!state.suggestions.length || !suggestionsEl) return;
    const max = state.suggestions.length - 1;
    const next = index < 0 ? max : index > max ? 0 : index;
    state.activeSuggestion = next;
    const buttons = suggestionsEl.querySelectorAll('.ts-suggestion-btn');
    buttons.forEach((btn, i) => {
      const active = i === next;
      btn.dataset.active = active ? 'true' : 'false';
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) nameInput.setAttribute('aria-activedescendant', btn.id);
    });
  }

  function renderSuggestions(titles) {
    if (!suggestionsEl) return;
    const clean = (Array.isArray(titles) ? titles : []).filter(t => t && typeof t.name === 'string' && /^tt\d{1,14}$/.test(t.imdbId || '')).slice(0, 8);
    if (!clean.length || document.activeElement !== nameInput) { closeSuggestions(); return; }
    state.suggestions = clean;
    state.activeSuggestion = -1;
    suggestionsEl.replaceChildren();
    clean.forEach((item, index) => {
      const li = make('li');
      li.setAttribute('role', 'presentation');
      const btn = make('button', 'ts-suggestion-btn');
      btn.type = 'button';
      btn.id = `ts-suggestion-${index}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');
      btn.addEventListener('mousedown', event => event.preventDefault());
      btn.addEventListener('click', () => applyCandidate(item));
      btn.appendChild(make('span', 'ts-suggestion-title', item.name.slice(0, 120)));
      const right = [item.type === 'series' ? 'Serie' : 'Película', Number.isInteger(item.year) ? item.year : ''].filter(Boolean).join(' · ');
      btn.appendChild(make('span', 'ts-suggestion-meta', right));
      li.appendChild(btn);
      suggestionsEl.appendChild(li);
    });
    suggestionsEl.hidden = false;
    nameInput.setAttribute('aria-expanded', 'true');
  }

  function scheduleSuggestions() {
    if (state.suggestTimer) window.clearTimeout(state.suggestTimer);
    state.suggestCtrl?.abort();
    const query = nameInput.value.trim();
    if (query.length < 2 || state.picking) { closeSuggestions(); return; }
    state.suggestTimer = window.setTimeout(async () => {
      const seq = ++state.suggestSeq;
      const ctrl = new AbortController();
      state.suggestCtrl = ctrl;
      try {
        const params = new URLSearchParams({ q: query.slice(0, 100), type: currentType() });
        const response = await fetch(`/api/torrent-search/titles?${params.toString()}`, {
          headers: { Accept: 'application/json' }, signal: ctrl.signal, cache: 'no-store'
        });
        if (seq !== state.suggestSeq || ctrl.signal.aborted) return;
        if (!response.ok) { closeSuggestions(); return; }
        const data = await response.json();
        if (seq !== state.suggestSeq || ctrl.signal.aborted) return;
        renderSuggestions(data?.titles);
      } catch { /* red o cancelación: las sugerencias son opcionales */ }
    }, SUGGEST_DEBOUNCE_MS);
  }

  function scrollToOutcome(target) {
    try {
      if (!target || typeof target.scrollIntoView !== 'function') return;
      let behavior = 'smooth';
      try {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'auto';
      } catch { /* sin matchMedia: desplazamiento estándar */ }
      target.scrollIntoView({ behavior, block: 'start' });
    } catch { /* ventana cerrada o sin scroll */ }
  }

  function scrollToPanel() {
    try {
      scrollToOutcome(candidatesEl && !candidatesEl.hidden ? candidatesEl : $('torrent-search'));
    } catch { /* ventana cerrada */ }
  }

  function scrollToResults() {
    try {
      const title = $('ts-results-title');
      if (title && !title.hidden) return scrollToOutcome(title);
      if (candidatesEl && !candidatesEl.hidden) return scrollToOutcome(candidatesEl);
      scrollToOutcome(title || candidatesEl || $('torrent-search'));
    } catch { /* ventana cerrada */ }
  }

  async function startSearch() {
    closeSuggestions();
    const criteria = readCriteria();
    if (criteria.error) {
      showError(criteria.error, criteria.field);
      return;
    }
    state.searchCtrl?.abort();
    if (state.searchTimer) window.clearTimeout(state.searchTimer);
    state.suggestCtrl?.abort();
    // Ficha de tarjeta en curso: se conserva visible mientras los torrents
    // llegan (sinopsis arriba, «Buscando torrents…» justo debajo).
    const previewWork = state.previewFromCard ? state.preview : null;
    // Al terminar la búsqueda NO se desplaza la vista cuando venía lanzada
    // sola (póster pulsado o auto=1 en la ficha): la persona está leyendo la
    // ficha y un salto automático a los resultados la desorienta. Esto vale
    // también si la consulta falla o pide elegir entre coincidencias. La
    // búsqueda escrita a mano sí lleva a los resultados, como hasta ahora.
    const shouldScrollToResults = !previewWork;
    state.previewFromCard = false;
    clearOutput();
    if (previewWork) {
      state.preview = previewWork;
      renderWork(previewWork);
    }
    // Estado de carga con forma de tabla: el aviso para lectores de pantalla
    // más tres filas esqueleto que se sustituyen por los torrents reales.
    if (resultsEl) {
      const loading = make('li', 'ts-loading', 'Buscando torrents…');
      const skeletons = [];
      for (let index = 0; index < 3; index += 1) {
        const row = make('li', 'ts-skeleton-row');
        row.setAttribute('aria-hidden', 'true');
        row.append(make('span', 'ts-skeleton-bar'), make('span', 'ts-skeleton-bar is-short'), make('span', 'ts-skeleton-bar is-tiny'));
        skeletons.push(row);
      }
      resultsEl.append(loading, ...skeletons);
      if (tableWrap) {
        tableWrap.hidden = false;
        tableWrap.setAttribute('aria-busy', 'true');
      }
    }
    clearFieldErrors();

    const seq = ++state.searchSeq;
    const ctrl = new AbortController();
    state.searchCtrl = ctrl;
    let timedOut = false;
    state.searchTimer = window.setTimeout(() => { timedOut = true; ctrl.abort(); }, CLIENT_TIMEOUT_MS);
    setBusy(true);
    setStatus('Resolviendo la obra y consultando las fuentes de torrents. Puede tardar unos segundos…', 'busy');

    try {
      const response = await fetch(`/api/torrent-search?${criteria.params.toString()}`, {
        headers: { Accept: 'application/json' }, signal: ctrl.signal, cache: 'no-store'
      });
      if (seq !== state.searchSeq) return;
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (seq !== state.searchSeq) return;

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        let message = typeof data?.error === 'string' && data.error.trim()
          ? data.error.slice(0, 300)
          : response.status === 429
            ? 'Demasiadas búsquedas seguidas. Espera unos segundos antes de reintentar.'
            : 'No se pudo completar la búsqueda. Inténtalo de nuevo en unos segundos.';
        if (response.status === 429 || response.status === 503 || response.status === 504) {
          const retry = Number(response.headers?.get?.('Retry-After'));
          if (Number.isFinite(retry) && retry > 0) message += ` Reintenta en unos ${Math.ceil(retry)} s.`;
        }
        if (data?.work) renderWork(data.work);
        if (Array.isArray(data?.candidates) && data.candidates.length) {
          renderCandidates(data.candidates, 'Coincidencias y sugerencias');
        }
        showError(message, data?.field, { retryable, focus: shouldScrollToResults });
        setStatus(response.status >= 500 ? 'La búsqueda no terminó por un fallo de las fuentes; no es un resultado vacío.' : 'Revisa los datos de búsqueda.', 'error');
        if (shouldScrollToResults) scrollToPanel();
        return;
      }

      if (data?.tmdbLookup === false && tmdbInput.value.trim() && !imdbInput.value.trim() && !nameInput.value.trim()) {
        // Defensa adicional: el servidor ya responde 400 en este caso.
        showError('Para buscar solo con TMDb hace falta credencial en el servidor; añade el nombre o el ID de IMDb.', 'tmdb');
      }

      if (data?.status === 'choose') {
        renderCandidates(data.candidates, 'Varias obras tienen ese nombre exacto: elige una');
        setStatus('No se consultaron torrents todavía para no mezclar películas o series distintas del mismo nombre.');
        if (shouldScrollToResults) scrollToOutcome(candidatesEl);
        return;
      }

      if (data?.work) renderWork(data.work);
      const torrents = (Array.isArray(data?.torrents) ? data.torrents : []).map(normalizeTorrent).filter(Boolean);
      state.torrents = torrents;
      // Una búsqueda nueva siempre arranca en la primera página.
      state.page = 1;
      if (qualitySel) qualitySel.value = 'all';
      if (languageSel) languageSel.value = 'all';
      if (textFilterInput) textFilterInput.value = '';
      populateLanguageFilter();
      renderResults();

      const degradedNote = data?.stats?.degraded ? ' Resultados parciales: alguna fuente no respondió.' : '';
      if (data?.status === 'empty' || !torrents.length) {
        setStatus(`Sin torrents encontrados para «${data?.work?.name || 'esta obra'}». Prueba a cambiar el idioma o la calidad del filtro.${degradedNote}`);
      } else {
        setStatus(`${torrents.length} ${torrents.length === 1 ? 'torrent encontrado' : 'torrents encontrados'} para «${data?.work?.name || 'la obra'}». Puedes filtrar por idioma o calidad sin volver a consultar.${degradedNote}`, 'done');
      }
      // Solo la búsqueda manual baja la vista a los resultados (ver arriba).
      if (shouldScrollToResults) scrollToResults();
    } catch (error) {
      if (seq !== state.searchSeq) return;
      if (ctrl.signal.aborted && timedOut) {
        showError('La búsqueda tardó demasiado y se canceló en el navegador. Inténtalo de nuevo en unos segundos.', undefined, { retryable: true });
        setStatus('Tiempo de espera agotado.', 'error');
      } else if (!ctrl.signal.aborted) {
        showError('No se pudo contactar con el servidor de búsqueda. Comprueba tu conexión e inténtalo otra vez.', undefined, { retryable: true });
        setStatus('Error de conexión.', 'error');
      }
      if (shouldScrollToResults) scrollToPanel();
    } finally {
      if (state.searchTimer) { window.clearTimeout(state.searchTimer); state.searchTimer = null; }
      if (seq === state.searchSeq) {
        setBusy(false);
        // El «Buscando torrents…» de la ficha instantánea no debe quedar
        // huérfano si hubo candidatos o error en vez de resultados.
        try {
          resultsEl?.querySelectorAll('.ts-loading').forEach(node => node.remove());
          // Si no se pintaron filas reales, los esqueletos también se van y la
          // tabla vuelve a ocultarse.
          if (resultsEl && !resultsEl.querySelector('.ts-torrent')) {
            resultsEl.querySelectorAll('.ts-skeleton-row').forEach(node => node.remove());
            if (tableWrap && !resultsEl.children.length) tableWrap.hidden = true;
          }
          tableWrap?.removeAttribute('aria-busy');
        } catch { /* sin limpieza */ }
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    startSearch();
  });

  // Ficha instantánea desde las tarjetas del catálogo (ver showPreviewWork).
  try {
    window.addEventListener('tp:preview-work', event => {
      try { showPreviewWork(event.detail); } catch { /* la búsqueda sigue sin ficha */ }
    });
  } catch { /* sin eventos: flujo manual de siempre */ }

  clearBtn?.addEventListener('click', () => {
    state.searchSeq++;
    state.suggestSeq++;
    state.searchCtrl?.abort();
    state.suggestCtrl?.abort();
    if (state.searchTimer) window.clearTimeout(state.searchTimer);
    if (state.suggestTimer) window.clearTimeout(state.suggestTimer);
    state.auto.imdb = false;
    state.auto.tmdb = false;
    form.reset();
    syncTypeFields();
    clearFieldErrors();
    clearOutput();
    closeSuggestions();
    setBusy(false);
    setStatus('');
    nameInput.focus();
  });

  for (const radio of form.querySelectorAll('input[name="ts-type"]')) {
    radio.addEventListener('change', syncTypeFields);
  }

  idToggle?.addEventListener('click', () => {
    setAdvancedSearch(idToggle.getAttribute('aria-expanded') !== 'true');
  });

  clearFiltersBtn?.addEventListener('click', () => {
    if (qualitySel) qualitySel.value = 'all';
    if (languageSel) languageSel.value = 'all';
    if (textFilterInput) textFilterInput.value = '';
    if (seededChk) seededChk.checked = false;
    if (sortSel) sortSel.value = 'default';
    for (const chip of document.querySelectorAll('.ts-filter-chip')) {
      chip.classList.toggle('is-active', chip.dataset.chip === 'all');
    }
    syncSortHeaders();
    syncLanguageChips();
    state.page = 1;
    renderResults();
    setStatus('Filtros restaurados: se vuelven a mostrar todos los resultados de la última búsqueda.');
  });

  nameInput.addEventListener('input', () => {
    clearFieldErrors();
    if (state.picking) return;
    // Si los IDs venían de una sugerencia anterior y el usuario cambia el título,
    // no se arrastran los IDs de la obra anterior a la nueva búsqueda.
    if (state.auto.imdb) { imdbInput.value = ''; state.auto.imdb = false; }
    if (state.auto.tmdb) { tmdbInput.value = ''; state.auto.tmdb = false; }
    scheduleSuggestions();
  });

  imdbInput.addEventListener('input', () => {
    clearFieldErrors();
    state.auto.imdb = false;
    if (state.auto.tmdb) { tmdbInput.value = ''; state.auto.tmdb = false; }
  });

  tmdbInput.addEventListener('input', () => {
    clearFieldErrors();
    state.auto.tmdb = false;
    if (state.auto.imdb) { imdbInput.value = ''; state.auto.imdb = false; }
    const parsed = parseTmdb(tmdbInput.value);
    if (parsed.hint) setType(parsed.hint);
  });

  nameInput.addEventListener('keydown', event => {
    const open = suggestionsEl && !suggestionsEl.hidden && state.suggestions.length > 0;
    if (event.key === 'ArrowDown' && open) {
      event.preventDefault();
      setActiveSuggestion(state.activeSuggestion + 1);
    } else if (event.key === 'ArrowUp' && open) {
      event.preventDefault();
      setActiveSuggestion(state.activeSuggestion - 1);
    } else if (event.key === 'Enter' && open && state.activeSuggestion >= 0) {
      event.preventDefault();
      applyCandidate(state.suggestions[state.activeSuggestion]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      closeSuggestions();
    }
  });

  nameInput.addEventListener('blur', hideSuggestionsSoon);
  // Si la imagen principal (OpenPosterDB en el póster, Cinemeta/TMDB en el
  // fondo) no carga, se prueban en orden los fallbacks reales (MetaHub y
  // TMDB) antes de ocultar/abandonar la carátula. Sin cadena, se conserva el
  // comportamiento de un único reintento vía `dataset.fallback`.
  function applyImageError(img) {
    if (!img) return false;
    let fallbacks = [];
    try {
      const parsed = JSON.parse(img.dataset?.fallbacks || '[]');
      if (Array.isArray(parsed)) fallbacks = parsed;
    } catch { fallbacks = []; }
    if (!fallbacks.length && img.dataset?.fallback) fallbacks = [img.dataset.fallback];
    const next = safePoster(fallbacks[0] || '');
    if (next && img.src !== next) {
      const rest = fallbacks.slice(1).map(value => safePoster(value)).filter(Boolean);
      if (rest.length) {
        img.dataset.fallback = rest[0];
        img.dataset.fallbacks = JSON.stringify(rest);
      } else {
        delete img.dataset.fallback;
        delete img.dataset.fallbacks;
      }
      img.src = next;
      return true;
    }
    delete img.dataset?.fallback;
    delete img.dataset?.fallbacks;
    return false;
  }
  workPoster?.addEventListener('error', () => {
    if (applyImageError(workPoster)) return;
    workPoster.hidden = true;
    workPoster.removeAttribute('src');
    if (workPlaceholder) workPlaceholder.hidden = false;
  });
  workBackdrop?.addEventListener('error', () => {
    if (applyImageError(workBackdrop)) return;
    workBackdrop.hidden = true;
    workBackdrop.removeAttribute('src');
    // Sin fondo tampoco hay banner: se retira la clase para no dejar el
    // hueco vacío reservado por --detail-banner y vuelve la cabecera póster.
    workEl?.classList.remove('has-backdrop');
  });

  for (const control of [qualitySel, languageSel, seededChk, sortSel]) {
    control?.addEventListener('change', () => {
      state.page = 1;
      syncLanguageChips();
      renderResults();
    });
  }
  textFilterInput?.addEventListener('input', () => {
    state.page = 1;
    renderResults();
  });

  // «Actualizar» repite la búsqueda actual (misma obra, temporada y
  // episodio) sin recargar la página ni perder la ficha: sirve para pedir
  // listados frescos cuando las fuentes van cambiando.
  refreshBtn?.addEventListener('click', () => {
    if (state.busy) return;
    startSearch();
  });

  pagePrev?.addEventListener('click', () => goToPage(state.page - 1));
  pageNext?.addEventListener('click', () => goToPage(state.page + 1));
  pageSizeSel?.addEventListener('change', () => {
    const size = Number(pageSizeSel.value);
    state.pageSize = Number.isInteger(size) && size > 0 ? size : 10;
    state.page = 1;
    renderResults();
  });

  // Cabeceras ordenables de la tabla: actúan sobre el desplegable de orden.
  for (const btn of document.querySelectorAll('.ts-th-btn')) {
    btn.addEventListener('click', () => headerSort(btn.dataset.sort));
  }

  for (const chip of document.querySelectorAll('.ts-filter-chip')) {
    chip.addEventListener('click', () => {
      for (const other of document.querySelectorAll('.ts-filter-chip')) {
        other.classList.toggle('is-active', other === chip);
      }
      const kind = chip.dataset.chip || 'all';
      if (qualitySel) {
        qualitySel.value = kind === '2160p' || kind === '1080p' || kind === '720p' ? kind : 'all';
        qualitySel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (textFilterInput) {
        textFilterInput.value = kind === 'x265' ? 'x265' : '';
        textFilterInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (seededChk) {
        seededChk.checked = kind === 'healthy';
        seededChk.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !document.activeElement?.isContentEditable) {
        event.preventDefault();
        nameInput.focus();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    state.searchCtrl?.abort();
    state.suggestCtrl?.abort();
    if (state.searchTimer) window.clearTimeout(state.searchTimer);
    if (state.suggestTimer) window.clearTimeout(state.suggestTimer);
  });

  window.addEventListener('pageshow', event => {
    if (event.persisted && state.busy) {
      state.searchSeq++;
      setBusy(false);
      setStatus('Página restaurada: pulsa «Buscar torrents» para actualizar los resultados.');
    }
  });

  syncTypeFields();
  // Una URL con IDs hace visible el campo que se está usando, sin lanzar nada.
  try {
    window.addEventListener('tp:ids-loaded', () => {
      if (tmdbInput?.value || imdbInput?.value) setAdvancedSearch(true);
    });
  } catch { /* sin eventos: el botón «Buscar por ID» sigue funcionando */ }
})();
