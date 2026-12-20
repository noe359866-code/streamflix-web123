    const form = document.querySelector('#config');
    const status = document.querySelector('#status');
    const display = document.querySelector('#url');
    const install = document.querySelector('#install');
    const copy = document.querySelector('#copy');
    let loadError = '';
    let localImportError = '';
    const regionSelect = document.querySelector('#region');
    const regionCodes = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/);
    function translateRegions() {
      const savedRegion = regionSelect.value;
      try {
        const { locale } = window.configI18n;
        const names = new Intl.DisplayNames([locale], { type: 'region' });
        const options = regionCodes.map(code => new Option(`${names.of(code)} (${code})`, code));
        options.sort((a, b) => a.text.localeCompare(b.text, locale));
        regionSelect.replaceChildren(...options);
        regionSelect.value = savedRegion;
      } catch { /* Conserva las opciones actuales si no hay Intl.DisplayNames. */ }
    }
    translateRegions();
    const languages = [...form.querySelectorAll('[name="languages"]')].map(input => input.value);
    const languagePresets = {
      all: languages,
      spanish: ['latino', 'castellano', 'espanol'],
      'es-en': ['latino', 'castellano', 'espanol', 'ingles'],
      ...Object.fromEntries(languages.map(value => [value, [value]]))
    };
    const validStreamStyles = [...document.querySelector('#stream-style').options].map(option => option.value);
    const validLinkModes = ['both', 'torrents', 'hls'];
    const linkModeLabels = {
      both: 'Torrents + HLS de FanPelis',
      torrents: 'Solo torrents',
      hls: 'Solo enlaces directos'
    };
    const TMDB_KEY_RE = /^[A-Za-z0-9._-]{16,512}$/;
    const RPDB_KEY_RE = /^[A-Za-z0-9_-]{4,128}$/;
    const MDBLIST_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;
    const MAX_TMDB_PROVIDERS = 12;
    const DEFAULT_RATING_SOURCES = [
      'imdb', 'tomatoes', 'popcorn', 'metacritic', 'metacriticuser',
      'letterboxd', 'trakt', 'tmdb', 'filmaffinity', 'rogerebert', 'mal', 'mdblist'
    ];
    const OPEN_POSTERDB_SOURCE_IDS = ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'trakt', 'tmdb', 'rogerebert', 'mal', 'mdblist'];
    const RATING_SAMPLE_SCORES = {
      imdb: { label: 'IMDb 8.4', score: '8.4' },
      tomatoes: { label: 'RT 92%', score: '92%' },
      popcorn: { label: 'Popcorn 89%', score: '89%' },
      metacritic: { label: 'MC 81', score: '81' },
      metacriticuser: { label: 'MC User 8.2', score: '8.2' },
      letterboxd: { label: 'LB 4.1/5', score: '4.1/5' },
      trakt: { label: 'Trakt 84%', score: '84%' },
      tmdb: { label: 'TMDb 8.3', score: '8.3' },
      filmaffinity: { label: 'FA 7.9', score: '7.9' },
      rogerebert: { label: 'Ebert 3.5/4', score: '3.5/4' },
      mal: { label: 'MAL 8.7', score: '8.7' },
      mdblist: { label: 'MDB 85%', score: '85%' }
    };
    const MAX_LOCAL_RATINGS = 24;
    const MAX_LOCAL_RATINGS_BYTES = 4000;
    const MAX_CONFIG_TOKEN_LENGTH = 8192;
    const LOCAL_RATING_SCALES = {
      imdb: 10, tomatoes: 100, popcorn: 100, metacritic: 100, metacriticuser: 10,
      letterboxd: 5, trakt: 100, tmdb: 10, filmaffinity: 10, rogerebert: 4, mal: 10, mdblist: 100
    };
    const LOCAL_ENTRY_KEYS = new Set(['id', 'type', 'name', 'description', 'certification', 'urls', 'seasons', ...DEFAULT_RATING_SOURCES]);
    const LOCAL_EPISODE_KEYS = new Set(['e', 'episode', 'r', 'rating', 'value', 'v', 'votes', 'source']);
    const LOCAL_LINK_HOSTS = new Set([
      'www.imdb.com', 'imdb.com', 'www.rottentomatoes.com', 'rottentomatoes.com',
      'www.metacritic.com', 'metacritic.com', 'letterboxd.com', 'www.letterboxd.com',
      'trakt.tv', 'www.trakt.tv', 'www.themoviedb.org', 'themoviedb.org',
      'www.filmaffinity.com', 'filmaffinity.com', 'www.rogerebert.com', 'rogerebert.com',
      'myanimelist.net', 'www.myanimelist.net', 'mdblist.com', 'www.mdblist.com'
    ]);
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const tmdbKeyInput = document.querySelector('#tmdb-key');
    const rpdbKeyInput = document.querySelector('#rpdb-key');
    const mdblistKeyInput = document.querySelector('#mdblist-key');
    const posterProviderSelect = document.querySelector('#poster-provider');
    const posterRatingSourceSelect = document.querySelector('#poster-rating-source');
    const posterRatingSourceWrap = document.querySelector('#poster-rating-source-wrap');
    const betterPostersHint = document.querySelector('#betterposters-hint');
    const rpdbKeyWrap = document.querySelector('#rpdb-key-wrap');
    const posterPreviewLabel = document.querySelector('#poster-preview-label');
    const ratingsOfflineInput = document.querySelector('#ratings-offline');
    const ratingsEnabledInput = document.querySelector('#ratings-enabled');
    const ratingsIncludeMetaInput = document.querySelector('#ratings-include-meta');
    const ratingsEpisodesInput = document.querySelector('#ratings-episodes');
    const ratingsPublicLookupInput = document.querySelector('#ratings-public-lookup');
    const ratingsPublicAggregatorInput = document.querySelector('#ratings-public-aggregator');
    const ratingsAggregatorHint = document.querySelector('#ratings-aggregator-hint');
    const ratingsLocalWrap = document.querySelector('#ratings-local-wrap');
    const ratingsLocalDataInput = document.querySelector('#ratings-local-data');
    const ratingsLocalFileInput = document.querySelector('#ratings-local-file');
    const ratingsLocalClearBtn = document.querySelector('#ratings-local-clear');
    const ratingsLocalStatus = document.querySelector('#ratings-local-status');
    const mdblistKeyRow = document.querySelector('#mdblist-key-row');
    const ratingsCard = document.querySelector('#ratings-card');
    const ratingsBadge = document.querySelector('#ratings-badge');
    const mdblistBadge = document.querySelector('#mdblist-badge');
    const ratingsPreviewChips = document.querySelector('#ratings-preview-chips');
    const ratingsPreviewLine = document.querySelector('#ratings-preview-line');
    const ratingsPreviewMap = document.querySelector('#ratings-preview-map');
    const tmdbKeyCard = document.querySelector('#tmdb-key-card');
    const rpdbKeyCard = document.querySelector('#rpdb-key-card');
    const catalogImdbInput = document.querySelector('#catalog-imdb');
    const catalogNuvioInput = document.querySelector('#catalog-nuvio');
    const catalogTmdbInput = document.querySelector('#catalog-tmdb');
    const tmdbProvidersWrap = document.querySelector('#tmdb-providers-wrap');
    const tmdbProvidersList = document.querySelector('#tmdb-providers-list');
    const tmdbProvidersStatus = document.querySelector('#tmdb-providers-status');
    const tmdbLoadProvidersBtn = document.querySelector('#tmdb-load-providers');
    let selectedTmdbProviders = [];
    let loadedProvidersRegion = '';
    let tmdbProvidersStatusKey = 'Si no eliges ninguna, se mostrarán las 5 principales de tu región.';
    let tmdbProvidersStatusCount = 0;

    // Solo indica si hay configuración del operador, no si el proveedor funciona.
    let directSourceState = null;
    function serverHasTmdb() {
      if (!directSourceState) return null;
      if (typeof directSourceState.tmdb?.configured === 'boolean') return directSourceState.tmdb.configured;
      if (typeof directSourceState.youplex?.imdbLookupConfigured === 'boolean') return directSourceState.youplex.imdbLookupConfigured;
      return null;
    }
    function renderDirectSourceState() {
      const telegram = document.querySelector('#direct-source-telegram');
      const youplex = document.querySelector('#direct-source-youplex');
      const tmdbServer = document.querySelector('#tmdb-server-status');
      const tr = text => { const translated = window.configI18n?.t ? window.configI18n.t(text) : text; return translated === text ? (window.magnetarPosterStudio?.t(text) || translated) : translated; };
      const ratingsOffline = Boolean(ratingsOfflineInput?.checked);
      if (ratingsLocalWrap) ratingsLocalWrap.hidden = !ratingsOffline;
      if (ratingsPublicLookupInput) ratingsPublicLookupInput.disabled = ratingsOffline;
      if (ratingsPublicAggregatorInput) ratingsPublicAggregatorInput.disabled = ratingsOffline;
      if (ratingsAggregatorHint) ratingsAggregatorHint.hidden = ratingsOffline || !ratingsPublicAggregatorInput?.checked;
      if (mdblistKeyInput) mdblistKeyInput.disabled = ratingsOffline;
      if (mdblistKeyRow) mdblistKeyRow.hidden = ratingsOffline;
      const mdblistToggle = document.querySelector('[data-toggle-target="mdblist-key"]');
      if (mdblistToggle) mdblistToggle.disabled = ratingsOffline;
      const unavailable = 'No se pudo consultar la configuración';
      const absent = 'No configurada en el servidor';
      const ready = 'Configurada · reproducción sin comprobar';
      if (telegram) telegram.textContent = `Telegram · ${tr(directSourceState ? (directSourceState.telegram?.configured === true ? ready : absent) : unavailable)}`;
      if (youplex) {
        const statusText = !directSourceState ? unavailable : directSourceState.youplex?.configured !== true ? absent
          : directSourceState.youplex?.imdbLookupConfigured === true ? ready : 'Configurada para TMDb · falta TMDb para buscar con IMDb';
        youplex.textContent = `Youplex · ${tr(statusText)}`;
      }
      if (tmdbServer) {
        const hasTmdb = serverHasTmdb();
        const ownKey = (tmdbKeyInput?.value || '').trim();
        const ownValid = Boolean(ownKey) && TMDB_KEY_RE.test(ownKey);
        if (ownValid) {
          tmdbServer.textContent = tr('Usando tu clave');
          tmdbServer.className = 'status-pill status-pill--ready';
        } else if (hasTmdb === true) {
          tmdbServer.textContent = tr('Configurada en el servidor');
          tmdbServer.className = 'status-pill status-pill--ready';
        } else if (hasTmdb === false) {
          tmdbServer.textContent = tr('Sin TMDb en el servidor');
          tmdbServer.className = 'status-pill status-pill--warn';
        } else {
          tmdbServer.textContent = tr('Comprobando…');
          tmdbServer.className = 'status-pill';
        }
      }
      if (typeof renderCatalogBadges === 'function') renderCatalogBadges();
    }
    function renderCatalogBadges() {
      const tr = text => { const translated = window.configI18n?.t ? window.configI18n.t(text) : text; return translated === text ? (window.magnetarPosterStudio?.t(text) || translated) : translated; };
      const ratingsOffline = Boolean(ratingsOfflineInput?.checked);
      const imdbBadge = document.querySelector('#catalog-imdb-badge');
      const nuvioBadge = document.querySelector('#catalog-nuvio-badge');
      const tmdbBadge = document.querySelector('#catalog-tmdb-badge');
      const rpdbBadge = document.querySelector('#catalog-rpdb-badge');
      if (imdbBadge && catalogImdbInput) {
        imdbBadge.textContent = tr(catalogImdbInput.checked ? 'Sin clave' : 'Desactivado');
        imdbBadge.className = catalogImdbInput.checked ? 'status-pill status-pill--ready' : 'status-pill';
      }
      if (nuvioBadge && catalogNuvioInput) {
        nuvioBadge.textContent = tr(catalogNuvioInput.checked ? 'Sin clave' : 'Desactivado');
        nuvioBadge.className = catalogNuvioInput.checked ? 'status-pill status-pill--ready' : 'status-pill';
      }
      if (tmdbBadge && catalogTmdbInput) {
        const ownKey = (tmdbKeyInput?.value || '').trim();
        const hasCreds = (Boolean(ownKey) && TMDB_KEY_RE.test(ownKey)) || serverHasTmdb() === true;
        if (!catalogTmdbInput.checked) {
          tmdbBadge.textContent = tr('Opcional');
          tmdbBadge.className = 'status-pill';
        } else if (hasCreds) {
          tmdbBadge.textContent = tr(ownKey && TMDB_KEY_RE.test(ownKey) ? 'Usando tu clave' : 'Activo');
          tmdbBadge.className = 'status-pill status-pill--ready';
        } else {
          tmdbBadge.textContent = tr('Requiere clave');
          tmdbBadge.className = 'status-pill status-pill--warn';
        }
      }
      if (rpdbBadge && rpdbKeyInput) {
        const posterProvider = posterProviderSelect?.value || 'none';
        const posterActive = document.querySelector('#display-poster')?.checked ?? true;
        const key = rpdbKeyInput.value.trim();
        const validRpdb = Boolean(key) && RPDB_KEY_RE.test(key);
        if (posterActive && posterProvider === 'betterposters') {
          rpdbBadge.textContent = tr('Sin clave');
          rpdbBadge.className = 'status-pill status-pill--ready';
        } else if (posterActive && posterProvider === 'openposterdb') {
          rpdbBadge.textContent = tr('Clave pública');
          rpdbBadge.className = 'status-pill status-pill--ready';
        } else if (posterActive && validRpdb) {
          rpdbBadge.textContent = tr('Activo');
          rpdbBadge.className = 'status-pill status-pill--ready';
        } else {
          rpdbBadge.textContent = tr('Opcional');
          rpdbBadge.className = 'status-pill';
        }
      }
      if (posterPreviewLabel) {
        const posterProvider = posterProviderSelect?.value || 'none';
        posterPreviewLabel.textContent = tr(posterProvider === 'betterposters' ? 'BetterPosters' : 'Con RPDB');
      }
      if (mdblistBadge && mdblistKeyInput) {
        const key = mdblistKeyInput.value.trim();
        const valid = Boolean(key) && MDBLIST_KEY_RE.test(key);
        mdblistBadge.textContent = tr(ratingsOffline ? 'No se usa en modo local' : valid ? 'Usando tu clave' : 'Opcional');
        mdblistBadge.className = !ratingsOffline && valid ? 'status-pill status-pill--ready' : 'status-pill';
      }
      if (ratingsBadge) {
        const presentation = window.magnetarPosterStudio?.getConfig();
        const active = presentation?.managed
          ? presentation.infoEnabled
          : Boolean(
            ratingsOfflineInput?.checked
            || ratingsEnabledInput?.checked
            || ratingsIncludeMetaInput?.checked
            || ratingsEpisodesInput?.checked
            || ratingsPublicLookupInput?.checked
            || ratingsPublicAggregatorInput?.checked
          );
        ratingsBadge.textContent = tr(active ? 'Activo' : 'Opcional');
        ratingsBadge.className = active ? 'status-pill status-pill--ready' : 'status-pill';
      }
      if (ratingsPreviewChips || ratingsPreviewLine) {
        const chosenSources = [...form.querySelectorAll('[name="ratingSources"]:checked')].map(el => el.value);
        if (ratingsPreviewLine) {
          const tokens = chosenSources.map(src => RATING_SAMPLE_SCORES[src]?.label).filter(Boolean);
          ratingsPreviewLine.textContent = tokens.length ? tokens.join('  ·  ') : tr('Elige al menos una plataforma');
        }
        if (ratingsPreviewChips) {
          const pills = [];
          for (const src of chosenSources) {
            const sample = RATING_SAMPLE_SCORES[src];
            if (!sample) continue;
            const pill = document.createElement('span');
            pill.className = 'rating-pill';
            pill.dataset.ratingSource = src;
            const svg = document.createElementNS(SVG_NS, 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('aria-hidden', 'true');
            const use = document.createElementNS(SVG_NS, 'use');
            use.setAttribute('href', `#logo-${src}`);
            svg.append(use);
            const score = document.createElement('strong');
            score.textContent = sample.score;
            pill.append(svg, score);
            pills.push(pill);
          }
          if (pills.length) {
            ratingsPreviewChips.replaceChildren(...pills);
          } else {
            const empty = document.createElement('span');
            empty.className = 'rating-pill__empty';
            empty.textContent = tr('Elige al menos una plataforma');
            ratingsPreviewChips.replaceChildren(empty);
          }
        }
      }
      if (ratingsPreviewMap) {
        ratingsPreviewMap.hidden = ratingsEpisodesInput ? !ratingsEpisodesInput.checked && Boolean(ratingsEnabledInput?.checked) : false;
        const mapLabel = document.createElement('span');
        mapLabel.className = 'ratings-preview__map-label';
        mapLabel.textContent = tr('Mapa T1');
        const epNodes = [mapLabel];
        for (const [label, current] of [['E1 8.4', false], ['E2 7.7', false], ['E3 8.6', true], ['E4 8.9', false]]) {
          const chip = document.createElement('span');
          chip.className = current ? 'episode-pill episode-pill--current' : 'episode-pill';
          chip.textContent = label;
          epNodes.push(chip);
        }
        ratingsPreviewMap.replaceChildren(...epNodes);
      }
      if (tmdbProvidersStatus) {
        const template = tr(tmdbProvidersStatusKey);
        tmdbProvidersStatus.textContent = tmdbProvidersStatusKey.includes('{n}')
          ? template.replace('{n}', String(tmdbProvidersStatusCount))
          : template;
      }
      document.querySelectorAll('.metadata-visibility-toggle').forEach(btn => {
        const input = document.getElementById(btn.dataset.toggleTarget);
        const revealed = input?.type === 'text';
        btn.setAttribute('aria-pressed', String(revealed));
        btn.textContent = tr(revealed ? 'Ocultar' : 'Mostrar');
      });
    }
    window.addEventListener('config-locale-change', renderDirectSourceState);
    if (typeof fetch === 'function') {
      fetch('/api/direct-sources', { headers: { Accept: 'application/json' }, cache: 'no-store' })
        .then(response => { if (!response.ok) throw new Error('status'); return response.json(); })
        .then(data => { if (typeof data?.telegram?.configured === 'boolean' && typeof data?.youplex?.configured === 'boolean' && typeof data?.youplex?.imdbLookupConfigured === 'boolean') directSourceState = data; })
        .catch(() => {})
        .finally(renderDirectSourceState);
    } else renderDirectSourceState();

    const debridServices = [
      { id: 'realdebrid', name: 'Real-Debrid', credential: 'apiKey', probe: false },
      { id: 'alldebrid', name: 'AllDebrid', credential: 'apiKey', probe: false },
      { id: 'premiumize', name: 'Premiumize', credential: 'apiKey', probe: true },
      { id: 'torbox', name: 'TorBox', credential: 'apiKey', probe: true },
      { id: 'debridlink', name: 'Debrid-Link', credential: 'apiKey', probe: false },
      { id: 'offcloud', name: 'OffCloud', credential: 'apiKey', probe: true },
      { id: 'easydebrid', name: 'EasyDebrid', credential: 'apiKey', probe: true },
      { id: 'debrider', name: 'Debrider', credential: 'apiKey', probe: true },
      { id: 'torrin', name: 'Torrin', credential: 'apiKey', probe: true },
      { id: 'putio', name: 'Put.io', credential: 'oauthToken', probe: false, experimental: true },
      { id: 'seedr', name: 'Seedr', credential: 'emailPassword', probe: false, experimental: true },
      { id: 'pikpak', name: 'PikPak', credential: 'usernamePassword', probe: false, experimental: true }
    ];
    const debridCredentialLabels = {
      apiKey: 'Clave API', oauthToken: 'Token OAuth',
      emailPassword: 'Correo: contraseña', usernamePassword: 'Usuario: contraseña'
    };
    const t = text => {
      const translated = window.configI18n?.t ? window.configI18n.t(text) : text;
      return translated === text ? (window.magnetarPosterStudio?.t(text) || translated) : translated;
    };

    // Base64URL sobre UTF-8: para ASCII produce exactamente los mismos bytes que
    // btoa(JSON.stringify(config)), y con claves con acentos o «€» no lanza
    // InvalidCharacterError ni genera Latin-1 que el servidor leería corrupto.
    const bytesToBinary = bytes => {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return binary;
    };
    function encodeConfigToken(config) {
      const json = JSON.stringify(config);
      const base64 = typeof TextEncoder === 'function'
        ? btoa(bytesToBinary(new TextEncoder().encode(json)))
        : btoa(unescape(encodeURIComponent(json)));
      return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function decodeConfigToken(raw) {
      const token = String(raw).replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(token + '='.repeat((4 - token.length % 4) % 4));
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      const json = typeof TextDecoder === 'function'
        ? new TextDecoder('utf-8').decode(bytes)
        : decodeURIComponent(escape(binary));
      return JSON.parse(json);
    }
    function localJsonBytes(value) {
      const json = JSON.stringify(value);
      return typeof TextEncoder === 'function'
        ? new TextEncoder().encode(json).length
        : unescape(encodeURIComponent(json)).length;
    }
    function validLocalUrl(raw) {
      if (typeof raw !== 'string') return false;
      try {
        const url = new URL(raw);
        return url.protocol === 'https:' && !url.username && !url.password && LOCAL_LINK_HOSTS.has(url.hostname.toLowerCase());
      } catch { return false; }
    }
    function parseLocalRatingsForConfig(raw) {
      if (localImportError) return { entries: [], error: localImportError };
      const text = String(raw || '').trim();
      if (!text) return { entries: [], error: '' };
      const invalid = () => ({ entries: [], error: 'Revisa el JSON local: IDs, escalas, enlaces o episodios no válidos.' });
      let parsed;
      try { parsed = JSON.parse(text); } catch {
        return { entries: [], error: 'El JSON local no tiene una sintaxis válida.' };
      }
      const entries = Array.isArray(parsed) ? parsed : parsed?.titles;
      if (!Array.isArray(entries)) return { entries: [], error: 'El JSON local debe ser un array de títulos o un objeto con «titles».' };
      if (entries.length > MAX_LOCAL_RATINGS || localJsonBytes(entries) > MAX_LOCAL_RATINGS_BYTES) {
        return { entries: [], error: 'El JSON local admite como máximo 24 títulos y 4 KB dentro del enlace.' };
      }
      const numeric = value => ['number', 'string'].includes(typeof value) && String(value).trim() ? Number(value) : NaN;
      const seenTitles = new Set();
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return invalid();
        for (const key of Object.keys(entry)) if (!LOCAL_ENTRY_KEYS.has(key)) return invalid();
        if (typeof entry.id !== 'string') return invalid();
        const id = entry.id.trim().toLowerCase();
        const isImdb = /^tt\d{5,12}$/.test(id);
        const isTmdb = /^tmdb:[1-9]\d{0,11}$/.test(id);
        if (!isImdb && !isTmdb) return invalid();
        if (entry.type !== undefined && !['movie', 'series'].includes(entry.type)) return invalid();
        if (isTmdb && !entry.type) return invalid();
        const titleKey = isTmdb ? `${entry.type}:${Number(id.slice(5))}` : id;
        if (seenTitles.has(titleKey)) return invalid();
        seenTitles.add(titleKey);
        if (entry.name !== undefined && (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim().length > 200)) return invalid();
        if (entry.description !== undefined && (typeof entry.description !== 'string' || entry.description.trim().length > 2000)) return invalid();
        if (entry.certification !== undefined && (typeof entry.certification !== 'string' || !entry.certification.trim() || entry.certification.trim().length > 16)) return invalid();
        let hasContent = Boolean(entry.name?.trim() || entry.certification?.trim());
        for (const source of DEFAULT_RATING_SOURCES) {
          if (entry[source] === undefined) continue;
          const value = numeric(entry[source]);
          if (!Number.isFinite(value) || value <= 0 || value > LOCAL_RATING_SCALES[source]) return invalid();
          hasContent = true;
        }
        if (entry.urls !== undefined) {
          if (!entry.urls || typeof entry.urls !== 'object' || Array.isArray(entry.urls)) return invalid();
          for (const [source, url] of Object.entries(entry.urls)) {
            if (!DEFAULT_RATING_SOURCES.includes(source) || !validLocalUrl(url)) return invalid();
          }
        }
        if (entry.seasons !== undefined) {
          if (!entry.seasons || typeof entry.seasons !== 'object' || Array.isArray(entry.seasons)) return invalid();
          const seasonEntries = Object.entries(entry.seasons);
          if (seasonEntries.length > 100) return invalid();
          const seenEpisodes = new Set();
          let totalEpisodes = 0;
          for (const [season, rows] of seasonEntries) {
            if (!/^\d{1,4}$/.test(season) || !Array.isArray(rows) || rows.length > 1000) return invalid();
            if (rows.length) hasContent = true;
            for (const row of rows) {
              if (!row || typeof row !== 'object' || Array.isArray(row)) return invalid();
              for (const key of Object.keys(row)) if (!LOCAL_EPISODE_KEYS.has(key)) return invalid();
              const episode = numeric(row.e ?? row.episode);
              const rating = numeric(row.r ?? row.rating ?? row.value);
              const source = row.source === undefined ? 'imdb' : row.source;
              const votes = row.v ?? row.votes;
              const episodeKey = `${Number(season)}:${episode}`;
              if (!Number.isInteger(episode) || episode < 1 || episode > 99999
                || !Number.isFinite(rating) || rating <= 0 || rating > 10
                || !['imdb', 'tmdb'].includes(source) || seenEpisodes.has(episodeKey)) return invalid();
              const numericVotes = votes == null ? null : numeric(votes);
              if (numericVotes != null && (!Number.isFinite(numericVotes) || !Number.isInteger(numericVotes) || numericVotes < 0 || numericVotes > 1000000000000)) return invalid();
              if (votes != null && numericVotes == null) return invalid();
              seenEpisodes.add(episodeKey);
              totalEpisodes++;
              if (totalEpisodes > 5000) return invalid();
            }
          }
        }
        if (!hasContent) return invalid();
      }
      return { entries, error: '' };
    }
    // Misma regla que isValidDebridCredential en addon/debrid.js: mejor avisar aquí
    // que generar un enlace cuyo manifiesto el servidor rechazará con 400.
    function validDebridCredential(service, raw) {
      const value = raw.trim();
      if (!value || value.length > 512 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
      if (service.credential === 'emailPassword' || service.credential === 'usernamePassword') {
        const separator = value.indexOf(':');
        return separator > 0 && separator < value.length - 1;
      }
      return true;
    }
    const debridContainer = document.querySelector('#debrid-services');
    for (const service of debridServices) {
      const box = document.createElement('div');
      box.className = 'debrid-service';
      const choice = document.createElement('label');
      choice.className = 'choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'debrid-enabled';
      checkbox.value = service.id;
      const copy = document.createElement('span');
      copy.className = 'choice-copy';
      const title = document.createElement('strong');
      title.textContent = service.name;
      const hint = document.createElement('small');
      copy.append(title, hint);
      choice.append(checkbox, copy);
      const keyLabel = document.createElement('label');
      keyLabel.className = 'debrid-key-label';
      const keyText = document.createTextNode('');
      keyLabel.append(keyText);
      const keyRow = document.createElement('div');
      keyRow.className = 'debrid-key-row';
      const keyInput = document.createElement('input');
      keyInput.type = 'password';
      keyInput.name = 'debrid-key';
      keyInput.dataset.service = service.id;
      keyInput.autocomplete = 'off';
      keyInput.spellcheck = false;
      keyInput.maxLength = 600; // permite pegar y ver el aviso si supera el máximo de 512
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'debrid-visibility-toggle';
      toggleBtn.setAttribute('aria-pressed', 'false');
      toggleBtn.addEventListener('click', () => {
        const reveal = keyInput.type === 'password';
        keyInput.type = reveal ? 'text' : 'password';
        toggleBtn.setAttribute('aria-pressed', String(reveal));
        toggleBtn.textContent = t(reveal ? 'Ocultar' : 'Mostrar');
      });
      keyRow.append(keyInput, toggleBtn);
      keyLabel.append(keyRow);
      box.append(choice, keyLabel);
      box.dataset.credential = service.credential;
      service.ui = { box, hint, keyText, keyInput, checkbox, toggleBtn };
      debridContainer.append(box);
    }
    function translateDebridCards() {
      for (const service of debridServices) {
        const { hint, keyText, keyInput, toggleBtn } = service.ui;
        hint.textContent = t(`${service.probe ? 'Comprueba la caché antes de resolver' : 'Sin sonda de caché: solo enlaces inmediatos'}${service.experimental ? ' · experimental' : ''}`);
        keyText.textContent = t(debridCredentialLabels[service.credential]);
        keyInput.setAttribute('aria-label', `${service.name} — ${t(debridCredentialLabels[service.credential])}`);
        keyInput.setAttribute('data-original-aria-label', `${service.name} — ${debridCredentialLabels[service.credential]}`);
        if (toggleBtn) toggleBtn.textContent = t(keyInput.type === 'text' ? 'Ocultar' : 'Mostrar');
      }
    }
    function selectedDebrid() {
      const entries = [];
      for (const service of debridServices) {
        const { box, checkbox, keyInput } = service.ui;
        const apiKey = keyInput.value.trim();
        const selected = checkbox.checked && apiKey !== '';
        const invalid = selected && !validDebridCredential(service, apiKey);
        box.toggleAttribute('data-credential-invalid', invalid);
        if (selected) entries.push({ service: service.id, apiKey, name: service.name, invalid });
      }
      return entries;
    }
    function applyDecodedConfig(config) {
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Configuración inválida');
      document.querySelector('#stream-style').value = validStreamStyles.includes(config.streamStyle) ? config.streamStyle : 'classic';
      const linkMode = validLinkModes.includes(config.linkMode) ? config.linkMode : 'both';
      form.querySelectorAll('[name="linkMode"]').forEach(input => input.checked = input.value === linkMode);
      if (regionCodes.includes(config.region)) regionSelect.value = config.region;
      const savedLanguages = config.languages;
      const restoredLanguages = config.languageVersion === undefined && Array.isArray(savedLanguages) && savedLanguages.includes('portugues') && !savedLanguages.includes('portugues-br')
        ? [...savedLanguages, 'portugues-br'] : savedLanguages;
      for (const name of ['qualities', 'languages']) {
        const values = name === 'languages' ? restoredLanguages : config[name];
        if (Array.isArray(values)) form.querySelectorAll(`[name="${name}"]`).forEach(el => el.checked = values.includes(el.value));
      }
      for (const service of debridServices) {
        service.ui.checkbox.checked = false;
        service.ui.keyInput.value = '';
        service.ui.keyInput.type = 'password';
        service.ui.toggleBtn?.setAttribute('aria-pressed', 'false');
      }
      if (Array.isArray(config.debrid)) {
        for (const entry of config.debrid) {
          if (!entry || typeof entry !== 'object') continue;
          const service = debridServices.find(service => service.id === entry.s);
          if (!service || typeof entry.k !== 'string') continue;
          service.ui.keyInput.value = entry.k;
          service.ui.checkbox.checked = true;
        }
      }
      if (['seeders', 'quality'].includes(config.sort)) document.querySelector('#sort').value = config.sort;
      if (catalogImdbInput && catalogNuvioInput && catalogTmdbInput) {
        if (config.catalogs && typeof config.catalogs === 'object' && !Array.isArray(config.catalogs)) {
          catalogImdbInput.checked = config.catalogs.imdb !== false;
          catalogNuvioInput.checked = config.catalogs.nuvio !== false;
          catalogTmdbInput.checked = config.catalogs.tmdb === true;
        } else {
          catalogImdbInput.checked = true;
          catalogNuvioInput.checked = true;
          catalogTmdbInput.checked = false;
        }
      }
      if (tmdbKeyInput) {
        tmdbKeyInput.value = typeof config.tmdbKey === 'string' ? config.tmdbKey : '';
        tmdbKeyInput.type = 'password';
      }
      if (rpdbKeyInput) {
        rpdbKeyInput.value = typeof config.rpdbKey === 'string' ? config.rpdbKey : '';
        rpdbKeyInput.type = 'password';
      }
      if (posterProviderSelect) {
        const allowedPoster = ['none', 'betterposters', 'rpdb', 'openposterdb'];
        posterProviderSelect.value = allowedPoster.includes(config.posterProvider)
          ? config.posterProvider
          : (typeof config.rpdbKey === 'string' && config.rpdbKey.trim() ? 'rpdb' : 'none');
      }
      if (posterRatingSourceSelect) {
        const allowedRs = ['avg', 'IM', 'TM', 'RT', 'MC', 'TR', 'LB', 'RE'];
        posterRatingSourceSelect.value = allowedRs.includes(config.posterRatingSource) ? config.posterRatingSource : 'avg';
      }
      if (mdblistKeyInput) {
        mdblistKeyInput.value = typeof config.mdblistKey === 'string' ? config.mdblistKey : '';
        mdblistKeyInput.type = 'password';
      }
      if (ratingsOfflineInput) ratingsOfflineInput.checked = config.ratings?.offline === true;
      if (ratingsEnabledInput) ratingsEnabledInput.checked = config.ratings?.enabled === true;
      if (ratingsIncludeMetaInput) ratingsIncludeMetaInput.checked = config.ratings?.includeMeta === true;
      if (ratingsEpisodesInput) ratingsEpisodesInput.checked = config.ratings?.episodes === true;
      if (ratingsPublicLookupInput) ratingsPublicLookupInput.checked = config.ratings?.publicLookup === true;
      if (ratingsPublicAggregatorInput) {
        ratingsPublicAggregatorInput.checked = config.ratings?.publicAggregator === true;
        // La resolución automática está pensada para la ficha; la tarjeta de streams sigue siendo opcional.
        if (ratingsPublicAggregatorInput.checked && ratingsIncludeMetaInput) ratingsIncludeMetaInput.checked = true;
      }
      if (ratingsLocalDataInput) {
        ratingsLocalDataInput.value = Array.isArray(config.ratings?.local)
          ? JSON.stringify(config.ratings.local, null, 2)
          : '';
      }
      if (ratingsLocalFileInput) ratingsLocalFileInput.value = '';
      localImportError = '';
      const savedRatingSources = Array.isArray(config.ratings?.sources) ? config.ratings.sources : DEFAULT_RATING_SOURCES;
      form.querySelectorAll('[name="ratingSources"]').forEach(el => {
        el.checked = savedRatingSources.includes(el.value);
      });
      document.querySelectorAll('.metadata-visibility-toggle').forEach(btn => {
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = t('Mostrar');
      });
      selectedTmdbProviders = Array.isArray(config.tmdbProviders)
        ? [...new Set(config.tmdbProviders.filter(id => Number.isSafeInteger(id) && id >= 1 && id <= 999999))].slice(0, MAX_TMDB_PROVIDERS)
        : [];
      tmdbProvidersList?.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.checked = selectedTmdbProviders.includes(Number(cb.value));
      });
      if (Number.isInteger(config.limit) && config.limit >= 1 && config.limit <= 100) {
        const limit = document.querySelector('#limit');
        if (![...limit.options].some(option => Number(option.value) === config.limit)) limit.add(new Option(String(config.limit), String(config.limit)));
        limit.value = String(config.limit);
      }
      window.magnetarPosterStudio?.applyConfig(config);
    }

    function extractTokenFromInput(raw) {
      const value = String(raw || '').trim();
      if (!value) return '';
      if (/^[A-Za-z0-9_-]{8,8192}$/.test(value)) return value;
      const normalized = value.replace(/^stremio:\/\//i, 'https://');
      try {
        const parsed = new URL(normalized);
        const segs = parsed.pathname.split('/').filter(Boolean);
        if (segs.length >= 2 && (segs[1] === 'manifest.json' || segs[1] === 'configure') && /^[A-Za-z0-9_-]+$/.test(segs[0])) {
          return segs[0];
        }
      } catch { /* no es URL válida */ }
      return '';
    }

    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length === 2 && parts[1] === 'configure') {
      try {
        const config = decodeConfigToken(parts[0]);
        applyDecodedConfig(config);
        window.torrentProRestoredConfiguration = true;
        // Con claves privadas restauradas, el token sale de la barra de direcciones:
        // la página conserva los valores en los campos y el enlace generado, pero las
        // claves dejan de quedar en historial, capturas y referrers.
        const hasPrivateDebrid = Array.isArray(config.debrid) && config.debrid.some(entry => entry && typeof entry.k === 'string' && entry.k.trim());
        const hasPrivateCatalog = (typeof config.tmdbKey === 'string' && config.tmdbKey.trim() !== '')
          || (typeof config.rpdbKey === 'string' && config.rpdbKey.trim() !== '')
          || (typeof config.mdblistKey === 'string' && config.mdblistKey.trim() !== '');
        if (hasPrivateDebrid || hasPrivateCatalog) {
          try { history.replaceState(null, '', '/configure'); } catch { /* sin History API usable */ }
        }
      } catch {
        loadError = 'No se pudo leer la configuración anterior; se muestran los valores predeterminados.';
      }
    }
    function selected(name) {
      return [...form.querySelectorAll(`[name="${name}"]:checked`)].map(el => el.value);
    }
    function updatePresetState(languages) {
      const selectedLanguages = new Set(languages);
      const presetName = Object.keys(languagePresets).find(name => {
        const preset = languagePresets[name];
        return preset.length === selectedLanguages.size && preset.every(value => selectedLanguages.has(value));
      });
      document.querySelector('#language-preset').value = presetName || 'custom';
    }
    function update() {
      const config = {
        region: regionSelect.value,
        linkMode: selected('linkMode')[0] || 'both',
        qualities: selected('qualities'),
        languages: selected('languages'),
        languageVersion: 2,
        sort: document.querySelector('#sort').value,
        limit: Number(document.querySelector('#limit').value)
      };
      const studioState = window.magnetarPosterStudio?.getConfig() || null;
      const displayMode = studioState?.displayMode;
      if (displayMode) config.displayMode = displayMode;
      const catalogState = {
        imdb: catalogImdbInput ? catalogImdbInput.checked : true,
        nuvio: catalogNuvioInput ? catalogNuvioInput.checked : true,
        tmdb: catalogTmdbInput ? catalogTmdbInput.checked : false
      };
      const catalogsAreDefault = catalogState.imdb && catalogState.nuvio && !catalogState.tmdb;
      if (!catalogsAreDefault) config.catalogs = catalogState;
      const tmdbKey = (tmdbKeyInput?.value || '').trim();
      const tmdbKeyValid = !tmdbKey || TMDB_KEY_RE.test(tmdbKey);
      tmdbKeyCard?.toggleAttribute('data-credential-invalid', !tmdbKeyValid);
      if (tmdbKey && tmdbKeyValid) config.tmdbKey = tmdbKey;
      const rpdbKey = (rpdbKeyInput?.value || '').trim();
      const posterProvider = posterProviderSelect?.value || 'none';
      const posterRatingSource = posterRatingSourceSelect?.value || 'avg';
      const posterEnabled = studioState ? studioState.posterEnabled : Boolean(document.querySelector('#display-poster')?.checked);
      const managedPresentation = Boolean(studioState?.managed);
      const isBetterPosters = posterEnabled && posterProvider === 'betterposters';
      const isOpenPosterDb = posterEnabled && posterProvider === 'openposterdb';
      const isRpdb = posterEnabled && posterProvider === 'rpdb';
      let rpdbKeyValid;
      if (isBetterPosters || isOpenPosterDb) rpdbKeyValid = true;
      else if (managedPresentation) rpdbKeyValid = !isRpdb || Boolean(rpdbKey && RPDB_KEY_RE.test(rpdbKey));
      else rpdbKeyValid = !isRpdb || !rpdbKey || RPDB_KEY_RE.test(rpdbKey);
      if (posterRatingSourceWrap) posterRatingSourceWrap.hidden = !isBetterPosters;
      if (betterPostersHint) betterPostersHint.hidden = !isBetterPosters;
      if (rpdbKeyWrap) rpdbKeyWrap.hidden = !isRpdb;
      rpdbKeyCard?.toggleAttribute('data-credential-invalid', isRpdb && !rpdbKeyValid);
      if (isBetterPosters) {
        config.posterProvider = 'betterposters';
        if (posterRatingSource !== 'avg') config.posterRatingSource = posterRatingSource;
      } else if (isOpenPosterDb) {
        config.posterProvider = 'openposterdb';
        const posterOptions = studioState?.posterOptions || {};
        if (Object.keys(posterOptions).length) config.posterOptions = posterOptions;
      } else if (isRpdb) {
        if (managedPresentation) config.posterProvider = 'rpdb';
        if (rpdbKey && rpdbKeyValid) config.rpdbKey = rpdbKey;
      } else if (!managedPresentation && rpdbKey && rpdbKeyValid) {
        config.rpdbKey = rpdbKey;
      }
      const ratingsOffline = Boolean(ratingsOfflineInput?.checked);
      const mdblistKey = ratingsOffline ? '' : (mdblistKeyInput?.value || '').trim();
      const mdblistKeyValid = !mdblistKey || MDBLIST_KEY_RE.test(mdblistKey);
      const localResult = ratingsOffline
        ? parseLocalRatingsForConfig(ratingsLocalDataInput?.value || '')
        : { entries: [], error: '' };
      const localRatingsValid = !localResult.error;
      ratingsCard?.toggleAttribute('data-credential-invalid', !mdblistKeyValid || (ratingsOffline && !localRatingsValid));
      ratingsLocalWrap?.toggleAttribute('data-invalid', ratingsOffline && !localRatingsValid);
      if (ratingsLocalStatus) {
        ratingsLocalStatus.textContent = !ratingsOffline
          ? t('JSON local')
          : localResult.error
            ? t('JSON no válido')
            : localResult.entries.length
              ? localResult.entries.length === 1
                ? t('1 título local')
                : t('{n} títulos locales').replace('{n}', localResult.entries.length)
              : t('Archivo del servidor');
        ratingsLocalStatus.title = localResult.error ? t(localResult.error) : '';
        ratingsLocalStatus.className = localResult.error ? 'status-pill status-pill--warn' : 'status-pill';
      }
      if (mdblistKey && mdblistKeyValid) config.mdblistKey = mdblistKey;
      const chosenRatingSources = selected('ratingSources');
      const ratingsActive = Boolean(
        ratingsOffline
        || (!managedPresentation && (ratingsEnabledInput?.checked || ratingsIncludeMetaInput?.checked))
        || ratingsEpisodesInput?.checked
        || ratingsPublicLookupInput?.checked
        || ratingsPublicAggregatorInput?.checked
      );
      const informationActive = studioState
        ? (displayMode ? displayMode !== 'poster' : ratingsActive)
        : ratingsActive;
      const allDefaultSources = chosenRatingSources.length === DEFAULT_RATING_SOURCES.length
        && DEFAULT_RATING_SOURCES.every(src => chosenRatingSources.includes(src));
      const ratingsHaveOptions = ratingsActive
        || Boolean(ratingsEnabledInput?.checked || ratingsIncludeMetaInput?.checked)
        || (managedPresentation && informationActive && !allDefaultSources)
        // En sólo póster no hay tarjeta JSON, pero los badges sí deben conservar
        // el orden y las exclusiones elegidos en vez de volver a los defaults.
        || (isOpenPosterDb && chosenRatingSources.length > 0 && !allDefaultSources);
      if (ratingsHaveOptions) {
        config.ratings = {
          enabled: Boolean(ratingsEnabledInput?.checked),
          includeMeta: Boolean(ratingsIncludeMetaInput?.checked),
          episodes: Boolean(ratingsEpisodesInput?.checked),
          publicLookup: Boolean(!ratingsOffline && ratingsPublicLookupInput?.checked),
          publicAggregator: Boolean(!ratingsOffline && ratingsPublicAggregatorInput?.checked),
          ...(ratingsOffline ? { offline: true } : {}),
          ...(ratingsOffline && localResult.entries.length ? { local: localResult.entries } : {}),
          ...(chosenRatingSources.length && !allDefaultSources ? { sources: chosenRatingSources } : {})
        };
      }
      const openPosterLimit = studioState?.posterOptions?.ratingsLimit ?? 4;
      const openPosterSourcesValid = !isOpenPosterDb || openPosterLimit === 0
        || chosenRatingSources.some(source => OPEN_POSTERDB_SOURCE_IDS.includes(source));
      const ratingSourcesValid = (!(managedPresentation ? informationActive : ratingsActive) || chosenRatingSources.length > 0)
        && openPosterSourcesValid;
      const tmdbProvidersValid = selectedTmdbProviders.length <= MAX_TMDB_PROVIDERS;
      if (catalogState.tmdb && selectedTmdbProviders.length && tmdbProvidersValid) {
        config.tmdbProviders = selectedTmdbProviders.slice(0, MAX_TMDB_PROVIDERS);
      }
      if (tmdbProvidersWrap) tmdbProvidersWrap.hidden = !catalogState.tmdb;
      if (loadedProvidersRegion && loadedProvidersRegion !== config.region && tmdbProvidersList && tmdbProvidersStatus) {
        tmdbProvidersList.replaceChildren();
        loadedProvidersRegion = '';
        tmdbProvidersStatusKey = 'Región cambiada · Pulsa «Cargar plataformas» para actualizar.';
        tmdbProvidersStatusCount = 0;
      }
      window.magnetarPosterStudio?.render({ sources: chosenRatingSources, offline: ratingsOffline });
      renderDirectSourceState();
      const style = document.querySelector('#stream-style').value;
      if (style !== 'classic' && validStreamStyles.includes(style)) config.streamStyle = style;
      const debrid = selectedDebrid();
      const debridWithinLimit = debrid.length <= 3;
      const debridFormatValid = !debrid.some(entry => entry.invalid);
      const debridValid = debridWithinLimit && debridFormatValid;
      if (debrid.length) config.debrid = debrid.map(entry => ({ s: entry.service, k: entry.apiKey }));
      for (const card of document.querySelectorAll('[data-style-pick]')) {
        card.setAttribute('aria-pressed', String(card.dataset.stylePick === style));
      }
      if (typeof window.renderPlatformStreamPreview === 'function') window.renderPlatformStreamPreview(style, config);
      else {
        document.querySelector('#stream-preview-name').textContent = style === 'signature' ? 'Magnetar · ✦ Signature · 1080p' : 'Magnetar';
        document.querySelector('#stream-preview-description').textContent = style === 'signature'
          ? 'Sintel (2010) 1080p\n🔊 🇲🇽 Latino\n💾 2.40 GiB  ·  🌱 125 seeders\n↳ Demo · P2P'
          : 'Sintel (2010) 1080p\n🔊 🇲🇽 Latino  |  ⚡ Demo  |  👤 125  |  💾 2.40 GB';
      }
      const studioOptionsValid = studioState?.optionsValid !== false;
      const valid = config.qualities.length && config.languages.length && debridValid && tmdbKeyValid && rpdbKeyValid && studioOptionsValid && mdblistKeyValid && localRatingsValid && ratingSourcesValid && tmdbProvidersValid;
      let validationMessage = valid ? loadError : 'Elige al menos una calidad y un idioma.';
      if (!tmdbKeyValid) validationMessage = 'Revisa la clave de TMDb: entre 16 y 512 caracteres (letras, números, «.», «_» o «-»), sin espacios.';
      else if (!rpdbKeyValid) validationMessage = managedPresentation && isRpdb && !rpdbKey
        ? 'Añade una clave API de RPDB para usar este proveedor.'
        : 'Revisa la clave de RPDB: entre 4 y 128 caracteres (letras, números, «_» o «-»), sin espacios.';
      else if (!studioOptionsValid) validationMessage = 'Revisa el límite de notas: debe ser un entero entre 0 y 10.';
      else if (!mdblistKeyValid) validationMessage = 'Revisa la clave de MDBList: entre 8 y 128 caracteres (letras, números, «_» o «-»), sin espacios.';
      else if (!localRatingsValid) validationMessage = localResult.error;
      else if (!openPosterSourcesValid) validationMessage = 'Para OpenPosterDB elige al menos una fuente compatible, o pon el límite de notas en 0.';
      else if (!ratingSourcesValid) validationMessage = 'Elige al menos una plataforma para la tarjeta de puntuaciones.';
      else if (!tmdbProvidersValid) validationMessage = 'Elige como máximo 12 plataformas de TMDb.';
      else if (!debridWithinLimit) validationMessage = 'Elige como máximo 3 servicios debrid.';
      else if (!debridFormatValid) validationMessage = 'Revisa la credencial debrid: máximo 512 caracteres, sin espacios; en Seedr y PikPak usa usuario:contraseña.';
      status.textContent = t(validationMessage);
      copy.disabled = !valid;
      install.setAttribute('aria-disabled', String(!valid));
      updatePresetState(config.languages);
      for (const button of document.querySelectorAll('[data-audio-preset]')) {
        const preset = languagePresets[button.dataset.audioPreset];
        button.setAttribute('aria-pressed', String(preset.length === config.languages.length && preset.every(value => config.languages.includes(value))));
      }
      const ratingPresets = {
        all: DEFAULT_RATING_SOURCES,
        core: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'tmdb'],
        keyless: ['imdb', 'tmdb'],
        anime: ['imdb', 'mal', 'tmdb', 'trakt', 'letterboxd'],
        none: []
      };
      for (const button of document.querySelectorAll('[data-rating-preset]')) {
        const preset = ratingPresets[button.dataset.ratingPreset];
        if (!preset) continue;
        button.setAttribute('aria-pressed', String(preset.length === chosenRatingSources.length && preset.every(value => chosenRatingSources.includes(value))));
      }
      const ratingsCount = document.querySelector('#ratings-count');
      if (ratingsCount) {
        ratingsCount.textContent = chosenRatingSources.length
          ? t('{n} seleccionadas').replace('{n}', chosenRatingSources.length)
          : t('Ninguna seleccionada');
      }
      const summaryRatings = document.querySelector('#summary-ratings');
      if (summaryRatings) {
        if (managedPresentation && !informationActive) {
          summaryRatings.textContent = `${chosenRatingSources.length} ${t('plat.')} · ${t('Información desactivada')}`;
        } else if (!ratingsActive && !informationActive) {
          summaryRatings.textContent = `${chosenRatingSources.length} ${t('plat.')} · ${t('Opcional')}`;
        } else {
          const flags = [];
          if (managedPresentation ? informationActive : ratingsEnabledInput?.checked) flags.push(t('tarjeta'));
          if (managedPresentation ? informationActive : ratingsIncludeMetaInput?.checked) flags.push('meta');
          if (ratingsEpisodesInput?.checked) flags.push(t('mapa'));
          if (ratingsOffline) flags.push(t('local'));
          else {
            if (ratingsPublicAggregatorInput?.checked) flags.push(t('agregador'));
            if (ratingsPublicLookupInput?.checked) flags.push(t('pública'));
          }
          summaryRatings.textContent = `${chosenRatingSources.length} ${t('plat.')}${flags.length ? ` · ${flags.join(' · ')}` : ''}`;
        }
      }
      const activeCatalogNames = [];
      if (catalogState.imdb) activeCatalogNames.push('IMDb');
      if (catalogState.nuvio) activeCatalogNames.push('Nuvio');
      if (catalogState.tmdb) activeCatalogNames.push('TMDb');
      const summaryCatalogs = document.querySelector('#summary-catalogs');
      if (summaryCatalogs) {
        summaryCatalogs.textContent = activeCatalogNames.length
          ? activeCatalogNames.join(' · ')
          : t('Solo streams (sin catálogos)');
      }
      const summaryPosters = document.querySelector('#summary-posters');
      if (summaryPosters) {
        summaryPosters.textContent = isBetterPosters
          ? t('BetterPosters (sin clave)')
          : isOpenPosterDb
            ? t('OpenPosterDB (clave pública)')
            : (isRpdb && rpdbKey && rpdbKeyValid)
              ? t('RPDB (con calificaciones)')
              : posterEnabled && posterProvider === 'none'
                ? t('Póster original')
                : !posterEnabled && displayMode && studioState?.infoEnabled
                  ? t('Información · póster original')
                  : t(catalogState.tmdb ? 'TMDb / MetaHub' : 'MetaHub / Cinemeta');
      }
      document.querySelector('#summary-region').textContent = regionSelect.selectedOptions[0]?.textContent || config.region;
      document.querySelector('#summary-quality').textContent = config.qualities.map(q => q === 'other' ? window.configI18n.t('Otra') : q === '2160p' ? '4K' : q).join(' · ') || window.configI18n.t('Sin seleccionar');
      document.querySelector('#summary-language').textContent = config.languages.length ? window.configI18n.t('{n} idiomas seleccionados').replace('{n}', config.languages.length) : window.configI18n.t('Sin seleccionar');
      document.querySelector('#summary-link-mode').textContent = t(linkModeLabels[config.linkMode] || linkModeLabels.both);
      document.querySelector('#summary-results').textContent = `${config.limit} ${window.configI18n.t('máx.')} · ${window.configI18n.t(config.sort === 'seeders' ? 'Más seeders' : 'Mayor calidad')}`;
      document.querySelector('#summary-debrid').textContent = debrid.length ? debrid.map(entry => entry.name).join(' · ') : window.configI18n.t('Ninguno');
      document.querySelector('#language-count').textContent = window.configI18n.t('{n} seleccionados').replace('{n}', config.languages.length);

      if (!valid) {
        display.textContent = '';
        install.removeAttribute('href');
        return;
      }
      const token = encodeConfigToken(config);
      if (token.length > MAX_CONFIG_TOKEN_LENGTH) {
        display.textContent = '';
        install.removeAttribute('href');
        install.setAttribute('aria-disabled', 'true');
        copy.disabled = true;
        status.textContent = t('El enlace supera 8192 caracteres: reduce el JSON local, los idiomas o los servicios debrid.');
        return;
      }
      const url = new URL(`/${token}/manifest.json`, location.origin).href;
      display.textContent = url;
      install.href = url.replace(/^https?:/, 'stremio:');
    }
    ratingsPublicAggregatorInput?.addEventListener('change', () => {
      // Al resolver automáticamente queremos mostrar el resultado en la información.
      if (ratingsPublicAggregatorInput.checked && ratingsIncludeMetaInput) ratingsIncludeMetaInput.checked = true;
    });
    form.addEventListener('change', () => { loadError = ''; update(); });
    debridContainer.addEventListener('input', () => { loadError = ''; update(); });
    tmdbKeyInput?.addEventListener('input', () => { loadError = ''; update(); });
    rpdbKeyInput?.addEventListener('input', () => { loadError = ''; update(); });
    document.querySelector('#openposterdb-ratings-limit')?.addEventListener('input', () => { loadError = ''; update(); });
    mdblistKeyInput?.addEventListener('input', () => { loadError = ''; update(); });
    ratingsLocalDataInput?.addEventListener('input', () => {
      localImportError = '';
      loadError = '';
      update();
    });
    ratingsLocalFileInput?.addEventListener('change', async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      localImportError = '';
      if (file.size > 1_000_000) {
        localImportError = 'El archivo JSON supera 1 MB; usa RATINGS_LOCAL_FILE en el servidor.';
        if (ratingsLocalDataInput) ratingsLocalDataInput.value = '';
      } else {
        try {
          const text = typeof file.text === 'function'
            ? await file.text()
            : await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.addEventListener('load', () => resolve(String(reader.result || '')));
              reader.addEventListener('error', () => reject(new Error('read')));
              reader.readAsText(file);
            });
          if (ratingsLocalDataInput) ratingsLocalDataInput.value = text;
        } catch {
          localImportError = 'No se pudo leer el archivo JSON.';
        }
      }
      if (ratingsOfflineInput) ratingsOfflineInput.checked = true;
      loadError = '';
      update();
      event.target.value = '';
    });
    ratingsLocalClearBtn?.addEventListener('click', () => {
      if (ratingsLocalDataInput) ratingsLocalDataInput.value = '';
      if (ratingsLocalFileInput) ratingsLocalFileInput.value = '';
      localImportError = '';
      loadError = '';
      update();
      ratingsLocalDataInput?.focus();
    });
    document.querySelectorAll('.metadata-visibility-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.toggleTarget);
        if (!input) return;
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(reveal));
        btn.textContent = t(reveal ? 'Ocultar' : 'Mostrar');
      });
    });
    tmdbLoadProvidersBtn?.addEventListener('click', async () => {
      if (!tmdbProvidersList || !tmdbProvidersStatus || typeof fetch !== 'function') return;
      if (serverHasTmdb() === false) {
        tmdbProvidersStatusKey = 'No hay TMDb en el servidor; añade tu clave o deja la selección automática.';
        tmdbProvidersStatusCount = 0;
        renderCatalogBadges();
        return;
      }
      const region = regionSelect.value;
      tmdbLoadProvidersBtn.disabled = true;
      tmdbProvidersStatusKey = 'Cargando plataformas…';
      tmdbProvidersStatusCount = 0;
      renderCatalogBadges();
      try {
        const response = await fetch(`/api/platforms?region=${encodeURIComponent(region)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (!response.ok) throw new Error('status');
        const data = await response.json();
        const rawCatalogs = Array.isArray(data?.catalogs) ? data.catalogs : [];
        const unique = new Map();
        for (const cat of rawCatalogs) {
          const match = String(cat?.id || '').match(/^watch_(?:movie|series)_(\d+)$/);
          if (!match) continue;
          const id = Number(match[1]);
          if (unique.has(id)) continue;
          const name = String(cat.name || '').replace(/\s*·\s*(Películas|Series)$/i, '').trim();
          if (name) unique.set(id, name);
        }
        const nodes = [];
        for (const [id, name] of unique) {
          const label = document.createElement('label');
          label.className = 'choice';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.value = String(id);
          cb.checked = selectedTmdbProviders.includes(id);
          cb.addEventListener('change', () => {
            if (cb.checked) {
              if (!selectedTmdbProviders.includes(id)) selectedTmdbProviders.push(id);
            } else {
              selectedTmdbProviders = selectedTmdbProviders.filter(item => item !== id);
            }
            loadError = '';
            update();
          });
          const copySpan = document.createElement('span');
          copySpan.className = 'choice-copy';
          const titleEl = document.createElement('strong');
          titleEl.textContent = name;
          copySpan.append(titleEl);
          label.append(cb, copySpan);
          nodes.push(label);
        }
        tmdbProvidersList.replaceChildren(...nodes);
        loadedProvidersRegion = region;
        tmdbProvidersStatusKey = '{n} plataformas cargadas · máximo 12 seleccionables.';
        tmdbProvidersStatusCount = nodes.length;
        renderCatalogBadges();
      } catch {
        tmdbProvidersStatusKey = serverHasTmdb() === false
          ? 'No hay TMDb en el servidor; añade tu clave o deja la selección automática.'
          : 'No se pudieron cargar las plataformas de esta región.';
        tmdbProvidersStatusCount = 0;
        renderCatalogBadges();
      } finally {
        tmdbLoadProvidersBtn.disabled = false;
      }
    });
    form.addEventListener('submit', event => event.preventDefault());
    document.querySelector('#language-preset').addEventListener('change', event => {
      const preset = languagePresets[event.currentTarget.value];
      if (!preset) return;
      for (const input of form.querySelectorAll('[name="languages"]')) input.checked = preset.includes(input.value);
      loadError = '';
      update();
    });
    function selectGeneratedLink() {
      try {
        const selection = window.getSelection?.();
        if (!selection || typeof document.createRange !== 'function' || !display.textContent) return;
        const range = document.createRange();
        range.selectNodeContents(display);
        selection.removeAllRanges();
        selection.addRange(range);
      } catch { /* selección opcional */ }
    }
    function legacyCopy(text) {
      if (typeof document.execCommand !== 'function' || !document.body) return false;
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
      document.body.append(field);
      field.select();
      field.setSelectionRange(0, field.value.length);
      try { return document.execCommand('copy') === true; }
      catch { return false; }
      finally { field.remove(); }
    }
    copy.addEventListener('click', async () => {
      const value = display.textContent;
      if (!value || copy.disabled) return;
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard API no disponible');
        await navigator.clipboard.writeText(value);
        status.textContent = t('Enlace copiado.');
        return;
      } catch { /* contexto no seguro o permiso denegado: probar respaldo local */ }
      if (legacyCopy(value)) {
        status.textContent = t('Enlace copiado.');
        return;
      }
      selectGeneratedLink();
      status.textContent = t('No se pudo copiar; selecciona el enlace y cópialo manualmente.');
    });
    for (const button of document.querySelectorAll('[data-audio-preset]')) button.addEventListener('click', () => {
      const preset = document.querySelector('#language-preset');
      preset.value = button.dataset.audioPreset;
      preset.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const ratingPresetMap = {
      all: DEFAULT_RATING_SOURCES,
      core: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'tmdb'],
      keyless: ['imdb', 'tmdb'],
      anime: ['imdb', 'mal', 'tmdb', 'trakt', 'letterboxd'],
      none: []
    };
    for (const button of document.querySelectorAll('[data-rating-preset]')) button.addEventListener('click', () => {
      const preset = ratingPresetMap[button.dataset.ratingPreset];
      if (!preset) return;
      const set = new Set(preset);
      form.querySelectorAll('[name="ratingSources"]').forEach(el => {
        el.checked = set.has(el.value);
      });
      loadError = '';
      update();
    });
    for (const card of document.querySelectorAll('[data-style-pick]')) card.addEventListener('click', () => {
      const select = document.querySelector('#stream-style');
      select.value = card.dataset.stylePick;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const importInput = document.querySelector('#import-url-input');
    const importApply = document.querySelector('#import-url-apply');
    const importDetails = document.querySelector('#import-url-details');
    const resetBtn = document.querySelector('#reset-config');
    function handleImportUrl() {
      if (!importInput) return;
      const token = extractTokenFromInput(importInput.value);
      if (!token) {
        status.textContent = t('No se pudo reconocer ese enlace de configuración.');
        return;
      }
      try {
        applyDecodedConfig(decodeConfigToken(token));
        translateDebridCards();
        loadError = '';
        importInput.value = '';
        if (importDetails) importDetails.open = false;
        update();
        status.textContent = t('Ajustes importados desde el enlace.');
      } catch {
        status.textContent = t('No se pudo reconocer ese enlace de configuración.');
      }
    }
    importApply?.addEventListener('click', handleImportUrl);
    importInput?.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleImportUrl();
      }
    });
    resetBtn?.addEventListener('click', () => {
      form.reset();
      document.querySelector('#stream-style').value = 'classic';
      regionSelect.value = 'NI';
      selectedTmdbProviders = [];
      loadedProvidersRegion = '';
      tmdbProvidersStatusKey = 'Si no eliges ninguna, se mostrarán las 5 principales de tu región.';
      tmdbProvidersStatusCount = 0;
      if (tmdbProvidersList) tmdbProvidersList.replaceChildren();
      if (catalogImdbInput) catalogImdbInput.checked = true;
      if (catalogNuvioInput) catalogNuvioInput.checked = true;
      if (catalogTmdbInput) catalogTmdbInput.checked = false;
      if (tmdbKeyInput) { tmdbKeyInput.value = ''; tmdbKeyInput.type = 'password'; }
      if (rpdbKeyInput) { rpdbKeyInput.value = ''; rpdbKeyInput.type = 'password'; }
      if (mdblistKeyInput) { mdblistKeyInput.value = ''; mdblistKeyInput.type = 'password'; }
      if (posterProviderSelect) posterProviderSelect.value = 'none';
      if (posterRatingSourceSelect) posterRatingSourceSelect.value = 'avg';
      window.magnetarPosterStudio?.reset();
      if (ratingsOfflineInput) ratingsOfflineInput.checked = false;
      if (ratingsEnabledInput) ratingsEnabledInput.checked = false;
      if (ratingsIncludeMetaInput) ratingsIncludeMetaInput.checked = false;
      if (ratingsEpisodesInput) ratingsEpisodesInput.checked = false;
      if (ratingsPublicLookupInput) ratingsPublicLookupInput.checked = false;
      if (ratingsPublicAggregatorInput) ratingsPublicAggregatorInput.checked = false;
      if (ratingsLocalDataInput) ratingsLocalDataInput.value = '';
      if (ratingsLocalFileInput) ratingsLocalFileInput.value = '';
      localImportError = '';
      form.querySelectorAll('[name="ratingSources"]').forEach(el => {
        el.checked = DEFAULT_RATING_SOURCES.includes(el.value);
      });
      document.querySelectorAll('.metadata-visibility-toggle').forEach(btn => {
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = t('Mostrar');
      });
      for (const service of debridServices) {
        service.ui.checkbox.checked = false;
        service.ui.keyInput.value = '';
        service.ui.keyInput.type = 'password';
        service.ui.toggleBtn?.setAttribute('aria-pressed', 'false');
      }
      translateDebridCards();
      loadError = '';
      update();
      status.textContent = t('Valores restablecidos.');
    });

    const languageSearch = document.querySelector('#language-search');
    languageSearch.addEventListener('input', () => {
      const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const query = normalize(languageSearch.value);
      if (query) document.querySelector('#manual-languages').open = true;
      let visible = 0;
      for (const choice of document.querySelectorAll('.language-grid .choice')) {
        choice.hidden = !normalize(choice.textContent).includes(query);
        if (!choice.hidden) visible++;
      }
      document.querySelector('#language-empty').hidden = visible > 0;
    });
    window.addEventListener('config-locale-change', () => {
      translateRegions();
      translateDebridCards();
      update();
      languageSearch.dispatchEvent(new Event('input'));
    });
    // Al volver con Atrás/Adelante desde bfcache los campos conservan su estado,
    // pero puede haber cambiado el idioma o quedar un aviso/URL desincronizado.
    window.addEventListener('pageshow', event => { if (event.persisted) update(); });
    translateDebridCards();
    update();
