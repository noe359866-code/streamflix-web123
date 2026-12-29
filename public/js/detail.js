/* Ficha de una obra en /torrent/(movie|tv|anime)/:id.
   Los metadatos llegan de /api/catalog?type=...&id=.... Las tarjetas añaden
   `auto=1` para iniciar la consulta al abrir la ficha; una ruta directa sin
   esa marca conserva la búsqueda manual. Además del ID en la ruta se acepta
   el formato con slug de la referencia (/torrent/tv/fantstico?id=19538),
   con `season`/`episode` en la consulta para las fichas de serie y anime. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const routeMatch = /^\/torrent\/(movie|tv|anime)\/([^/]+)(?:\/[^/]+)?$/.exec(path);
  if (!routeMatch) return;

  const queryParams = new URLSearchParams(window.location.search);
  const rawId = /^\d{1,10}$/.test(routeMatch[2]) ? routeMatch[2] : (queryParams.get('id') || '');
  if (!/^\d{1,10}$/.test(rawId) || Number(rawId) < 1) return;
  // El anime es tv en TMDb: comparte ficha, buscador y tabla de episodio.
  const isAnime = routeMatch[1] === 'anime';
  const type = routeMatch[1] === 'movie' ? 'movie' : 'tv';
  // La API devuelve el ID como número; canonicalizar aquí evita que una URL
  // con ceros iniciales parezca una ficha distinta al comparar las respuestas.
  const id = String(Number(rawId));
  const autoSearch = queryParams.get('auto') === '1';
  document.body.classList.add('is-detail-page');
  const hero = document.getElementById('detail-page-hero');
  const title = document.getElementById('detail-page-title');
  const description = document.getElementById('detail-page-description');
  const errorBox = document.getElementById('detail-page-error');
  const retry = document.getElementById('detail-retry');
  const breadcrumb = document.getElementById('detail-breadcrumb-category');
  const form = document.getElementById('ts-form');
  const name = document.getElementById('ts-name');
  const tmdb = document.getElementById('ts-tmdb');
  const imdb = document.getElementById('ts-imdb');
  const season = document.getElementById('ts-season');
  const episode = document.getElementById('ts-episode');
  const workHost = document.getElementById('detail-hero-work');
  const workEl = document.getElementById('ts-work');
  const recommendationsBox = document.getElementById('detail-recommendations');
  const recommendationsList = document.getElementById('detail-recommendations-list');
  const episodePicker = document.getElementById('detail-episode-picker');
  const pickerSeason = document.getElementById('detail-season');
  const pickerEpisode = document.getElementById('detail-episode');
  const pickerSeasonSelect = document.getElementById('detail-season-select');
  const pickerEpisodeSelect = document.getElementById('detail-episode-select');
  const pickerEpisodeSelectField = document.getElementById('detail-episode-field-select');
  const pickerEpisodeField = document.getElementById('detail-episode-field');
  const pickerSeasonSelectField = document.getElementById('detail-season-field-select');
  const pickerSeasonField = document.getElementById('detail-season-field');
  const pickerCurrent = document.getElementById('detail-episode-current');
  const episodesBox = document.getElementById('ts-episodes');
  const episodesTitle = document.getElementById('ts-episodes-title');
  const episodesList = document.getElementById('ts-episodes-list');
  const seasonChips = document.getElementById('detail-season-chips');
  const seasonPanel = document.getElementById('detail-season-panel');
  const episodesTools = document.getElementById('ts-episodes-tools');
  const episodesSearch = document.getElementById('ts-episodes-search');
  const episodesCount = document.getElementById('ts-episodes-count');
  const episodesEmpty = document.getElementById('ts-episodes-empty');
  const episodeJump = document.getElementById('ts-episode-jump');
  const episodeJumpGrid = document.getElementById('ts-episode-jump-grid');
  const episodesRange = document.getElementById('ts-episodes-range');
  const episodesRangeLabel = document.getElementById('ts-episodes-range-label');
  const episodesRangePrev = document.getElementById('ts-episodes-prev');
  const episodesRangeNext = document.getElementById('ts-episodes-next');
  const episodesNote = document.getElementById('detail-episodes-note');
  const copyLinkBtn = document.getElementById('detail-copy-link');
  const heroEpisodesLink = document.getElementById('ts-work-cta-episodes');
  const copyStatus = document.getElementById('detail-copy-status');
  const watchlistBtn = document.getElementById('ts-work-watchlist');
  let currentItem = null;
  let currentEpisodes = [];
  let currentEpisodesSeason = null;

  const pickerValue = (value, fallback = 1) => (/^\d{1,3}$/.test(String(value ?? '')) && Number(value) >= 1
    ? Number(value) : fallback);
  const episodeCode = (seasonNumber, episodeNumber) => `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;

  // Selector de episodio del hero (series y anime): se revela con la ficha
  // cargada y se mantiene sincronizado con la búsqueda y con la URL.
  // Pie del selector: como la referencia, con el título y la fecha reales del
  // episodio cuando la temporada cargada los publica («EP 1: Cycle One…»).
  function episodeCaption(seasonNumber, episodeNumber) {
    // El recuento de torrents ya lo da la cabecera de resultados; aquí basta
    // con identificar temporada, episodio y título, como en el selector.
    const base = `Temporada ${seasonNumber} · episodio ${episodeNumber} (${episodeCode(seasonNumber, episodeNumber)})`;
    const episode = currentEpisodesSeason === seasonNumber
      ? currentEpisodes.find(item => Number(item?.number) === episodeNumber)
      : null;
    const title = String(episode?.title || '').trim().slice(0, 120);
    if (!title) return `${base}.`;
    let dateText = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(episode?.airDate || '')) {
      const date = new Date(`${episode.airDate}T00:00:00Z`);
      // Una fecha imposible (31 de febrero) rodaría a otro día: sin fecha en el pie.
      if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === episode.airDate) {
        dateText = ` (${date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })})`;
      }
    }
    return `${base} — «${title}»${dateText}`;
  }

  function syncEpisodePicker(seasonValue, episodeValue) {
    if (!episodePicker || type !== 'tv') return;
    const seasonNumber = pickerValue(seasonValue);
    const episodeNumber = pickerValue(episodeValue);
    if (pickerSeason) pickerSeason.value = String(seasonNumber);
    if (pickerSeasonSelect && !pickerSeasonSelectField?.hidden) pickerSeasonSelect.value = String(seasonNumber);
    if (pickerEpisode) pickerEpisode.value = String(episodeNumber);
    if (pickerEpisodeSelect && !pickerEpisodeSelectField?.hidden && pickerEpisodeSelect.querySelector(`option[value="${episodeNumber}"]`)) {
      pickerEpisodeSelect.value = String(episodeNumber);
    }
    if (pickerCurrent) {
      pickerCurrent.textContent = episodeCaption(seasonNumber, episodeNumber);
    }
    syncSeasonChips(seasonNumber);
    episodePicker.hidden = false;
    if (copyLinkBtn) copyLinkBtn.hidden = false;
    // Acción secundaria del escenario: baja al panel de temporadas.
    if (heroEpisodesLink) heroEpisodesLink.hidden = false;
    // La cabecera de resultados muestra el episodio y su duración real: se
    // avisa con un evento para no acoplar los dos módulos.
    try {
      const episodeData = currentEpisodesSeason === seasonNumber
        ? currentEpisodes.find(entry => Number(entry?.number) === episodeNumber)
        : null;
      const runtimeMinutes = Number(episodeData?.runtimeMinutes);
      window.dispatchEvent(new window.CustomEvent('tp:episode-context', {
        detail: {
          season: seasonNumber,
          episode: episodeNumber,
          runtimeMinutes: Number.isInteger(runtimeMinutes) && runtimeMinutes > 0 ? runtimeMinutes : null
        }
      }));
    } catch { /* sin evento, la cabecera mantiene su título */ }
    // El panel que envuelve selector y episodios se muestra desde aquí, no
    // por CSS: así depende del estado real (series y anime) y no de que el
    // navegador soporte selectores avanzados como `:has`.
    if (seasonPanel) seasonPanel.hidden = false;
  }

  /* Píldoras de temporada: una por temporada publicada, con la activa
     marcada. Se pintan sólo cuando TMDb conoce el total y hay más de una. */
  function syncSeasonChips(seasonNumber) {
    if (!seasonChips) return;
    for (const chip of seasonChips.querySelectorAll('.detail-season-chip')) {
      const active = Number(chip.dataset.season) === seasonNumber;
      chip.classList.toggle('is-current', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  /* Episodios como desplegable con su título y fecha («EP 3: Título (28 dic
     2026)»), igual que la referencia. Si la temporada no trae episodios se
     mantiene el campo numérico libre. */
  function renderEpisodeSelect(episodes, current) {
    if (!pickerEpisodeSelect || !pickerEpisodeSelectField || !pickerEpisodeField) return;
    const list = Array.isArray(episodes) ? episodes : [];
    if (!list.length) {
      pickerEpisodeSelectField.hidden = true;
      pickerEpisodeField.hidden = false;
      return;
    }
    pickerEpisodeSelect.replaceChildren();
    for (const raw of list) {
      const number = Number(raw?.number);
      if (!Number.isSafeInteger(number) || number <= 0) continue;
      const title = String(raw?.title || '').trim().slice(0, 60);
      const dateText = formatEpisodeDate(raw?.airDate);
      const label = [`EP ${number}`, title ? `: ${title}` : '', dateText ? ` (${dateText})` : ''].join('');
      const option = document.createElement('option');
      option.value = String(number);
      option.textContent = label;
      pickerEpisodeSelect.appendChild(option);
    }
    if (!pickerEpisodeSelect.options.length) {
      pickerEpisodeSelectField.hidden = true;
      pickerEpisodeField.hidden = false;
      return;
    }
    pickerEpisodeSelect.value = String(current);
    if (!pickerEpisodeSelect.value) pickerEpisodeSelect.selectedIndex = 0;
    pickerEpisodeSelectField.hidden = false;
    pickerEpisodeField.hidden = true;
  }

  /* Fecha corta del episodio; una fecha imposible se omite, no se rueda. */
  function formatEpisodeDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
    const date = new Date(`${iso}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return '';
    return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  /* Temporadas como desplegable «Temporada N», igual que la referencia.
     Si TMDb no publica el número de temporadas se mantiene el campo libre. */
  function renderSeasonSelect(total, current) {
    if (!pickerSeasonSelect || !pickerSeasonSelectField || !pickerSeasonField) return;
    if (!Number.isSafeInteger(total) || total < 1) {
      pickerSeasonSelectField.hidden = true;
      pickerSeasonField.hidden = false;
      return;
    }
    pickerSeasonSelect.replaceChildren();
    for (let number = 1; number <= Math.min(total, 40); number++) {
      const option = document.createElement('option');
      option.value = String(number);
      option.textContent = `Temporada ${number}`;
      pickerSeasonSelect.appendChild(option);
    }
    pickerSeasonSelect.value = String(Math.min(Math.max(1, current), Math.min(total, 40)));
    pickerSeasonSelectField.hidden = false;
    pickerSeasonField.hidden = true;
  }

  function renderSeasonChips(item) {
    if (!seasonChips) return;
    const total = Number(item?.seasonsCount);
    seasonChips.replaceChildren();
    if (type !== 'tv' || !Number.isSafeInteger(total) || total < 2) {
      seasonChips.hidden = true;
      return;
    }
    const current = pickerValue(pickerSeason?.value, 1);
    renderSeasonSelect(total, current);
    // Un tope de 40 temporadas evita franjas interminables en series eternas;
    // el campo numérico del selector sigue aceptando cualquier temporada.
    for (let number = 1; number <= Math.min(total, 40); number++) {
      // Píldora enlazada: apunta al primer episodio de esa temporada, así se
      // puede abrir en otra pestaña o guardar como favorita.
      const chip = document.createElement('a');
      chip.className = 'detail-season-chip';
      chip.href = `/torrent/${type}/${id}?auto=1&season=${number}&episode=1`;
      chip.dataset.season = String(number);
      chip.textContent = `T${number}`;
      chip.setAttribute('aria-label', `Ver los episodios de la temporada ${number}`);
      chip.setAttribute('aria-pressed', 'false');
      chip.addEventListener('click', event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) event.preventDefault();
        // Se reutiliza el selector real: el episodio vuelve al 1 de la
        // temporada elegida y el formulario relanza su tabla.
        if (pickerEpisode) pickerEpisode.value = '1';
        if (pickerSeason) {
          pickerSeason.value = String(number);
          pickerSeason.dispatchEvent(new window.Event('change', { bubbles: true }));
        } else {
          loadEpisodes(number);
        }
        syncSeasonChips(number);
        episodePicker?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      });
      seasonChips.appendChild(chip);
    }
    seasonChips.hidden = false;
    syncSeasonChips(current);
  }

  if (hero) hero.hidden = false;
  if (breadcrumb) {
    breadcrumb.href = isAnime ? '/anime' : type === 'tv' ? '/tv' : '/movies';
    breadcrumb.textContent = isAnime ? 'Anime' : type === 'tv' ? 'Series' : 'Películas';
  }

  // La ficha es un único nodo. torrent-search.js guarda referencias a sus
  // elementos al iniciarse; moverlo aquí no rompe el buscador ni duplica IDs.
  if (workEl && workHost) workHost.appendChild(workEl);

  const safeImage = value => {
    if (typeof value !== 'string' || value.length > 400) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return ['image.tmdb.org', 'openposterdb.com'].includes(url.hostname) ? url.href : '';
    } catch { return ''; }
  };
  const tmdbImage = (size, value) => {
    if (typeof value !== 'string' || !value.startsWith('/')) return '';
    const clean = value.replace(/^\/+/, '').slice(0, 200);
    return clean && !clean.includes('..') ? `https://image.tmdb.org/t/p/${size}/${clean}` : '';
  };

  function renderRecommendations(items) {
    if (!recommendationsBox || !recommendationsList) return;
    const cards = [];
    const seen = new Set();
    for (const raw of Array.isArray(items) ? items : []) {
      const numericId = Number(raw?.id);
      const rawType = raw?.type;
      const titleText = String(raw?.title || '').trim().slice(0, 200);
      if (!Number.isSafeInteger(numericId) || numericId <= 0 || numericId === Number(currentItem?.id)
        || !['movie', 'tv', 'series'].includes(rawType) || !titleText || seen.has(`${rawType}:${numericId}`)) continue;
      seen.add(`${rawType}:${numericId}`);
      const recType = rawType === 'movie' ? 'movie' : 'tv';
      // Las recomendaciones de serie abren directamente su tabla del primer
      // episodio, igual que las tarjetas del catálogo.
      const recHref = recType === 'tv'
        ? `/torrent/tv/${numericId}?auto=1&season=1&episode=1`
        : `/torrent/movie/${numericId}`;
      // Tarjeta ancha como la referencia: fondo 16:9 primero (TMDB en las
      // listas) y póster OpenPosterDB/TMDB de respaldo si no hay fondo. La
      // cadena se prueba en orden ante cada error de carga.
      const imageSources = [...new Set([
        safeImage(raw.backdropUrl),
        tmdbImage('w780', raw.backdropPath),
        safeImage(raw.posterUrl),
        tmdbImage('w342', raw.posterPath)
      ].filter(Boolean))];
      const backdrop = imageSources[0] || '';
      const rating = Number(raw.rating);
      const year = Number.isInteger(raw.year) ? raw.year : (/^\d{4}/.test(String(raw.date || '')) ? Number(String(raw.date).slice(0, 4)) : null);

      const li = document.createElement('li');
      const card = document.createElement('a');
      card.className = 'detail-rec-card';
      card.href = recHref;
      const media = document.createElement('span');
      media.className = 'detail-rec-media';
      if (imageSources.length) {
        const image = document.createElement('img');
        let sourceIndex = 0;
        image.onerror = () => {
          sourceIndex += 1;
          if (sourceIndex < imageSources.length) {
            image.src = imageSources[sourceIndex];
          } else {
            image.onerror = null;
            image.hidden = true;
            image.removeAttribute('src');
          }
        };
        image.src = imageSources[0];
        image.alt = backdrop ? `Fondo de ${titleText}` : `Póster de ${titleText}`;
        image.loading = 'lazy';
        image.decoding = 'async';
        image.referrerPolicy = 'no-referrer';
        media.appendChild(image);
      } else {
        media.classList.add('detail-rec-media--empty');
        media.textContent = titleText.trim()[0]?.toUpperCase() || 'T';
      }
      const body = document.createElement('span');
      body.className = 'detail-rec-body';
      const recTitle = document.createElement('span');
      recTitle.className = 'detail-rec-title';
      recTitle.textContent = titleText;
      body.appendChild(recTitle);
      const meta = [year, recType === 'tv' ? 'Serie' : 'Película'];
      if (Number.isFinite(rating) && rating > 0) meta.push(`★ ${rating.toFixed(1)}`);
      const metaNode = document.createElement('span');
      metaNode.className = 'detail-rec-meta';
      metaNode.textContent = meta.filter(Boolean).join(' · ');
      body.appendChild(metaNode);
      card.append(media, body);
      li.appendChild(card);
      cards.push(li);
      if (cards.length >= 12) break;
    }
    recommendationsList.replaceChildren(...cards);
    recommendationsBox.hidden = cards.length === 0;
  }

  function syncWork(work) {
    const hasWork = Boolean(work && typeof work.name === 'string' && work.name.trim());
    hero?.classList.toggle('has-work', hasWork);
    if (!hasWork) {
      if (recommendationsBox) recommendationsBox.hidden = true;
      recommendationsList?.replaceChildren();
      return;
    }
    const sameCurrent = currentItem && Number(work.tmdbId || work.id) === Number(currentItem.id);
    renderRecommendations(sameCurrent ? currentItem.recommendations : work.recommendations);
    // La vista previa de la ficha llega siempre con S01E01: no debe pisar el
    // episodio ya elegido en la URL (p. ej. ?season=2&episode=5) si el
    // selector ya está visible. El resultado real de la búsqueda sí manda.
    if (work.type === 'series' && Number.isInteger(work.season) && Number.isInteger(work.episode)
      && (work.preview !== true || !episodePicker || episodePicker.hidden)) {
      syncEpisodePicker(work.season, work.episode);
    }
  }

  // renderWork y clearOutput emiten este evento para que el hero y las
  // recomendaciones acompañen siempre al mismo trabajo, incluso con auto=1.
  window.addEventListener('tp:work-rendered', event => {
    try { syncWork(event.detail?.work); } catch { /* la búsqueda sigue activa */ }
  });

  const setType = () => {
    const normalized = type === 'tv' ? 'series' : 'movie';
    const radio = form?.querySelector(`input[name="ts-type"][value="${normalized}"]`);
    if (radio) {
      radio.checked = true;
      radio.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
  };
  const showError = message => {
    currentItem = null;
    hero?.classList.remove('has-work');
    if (workEl) workEl.hidden = true;
    if (recommendationsBox) recommendationsBox.hidden = true;
    if (episodesBox) episodesBox.hidden = true;
    if (watchlistBtn) watchlistBtn.hidden = true;
    if (title) title.textContent = 'No se pudo abrir la ficha';
    if (description) description.textContent = 'Puedes reintentar o usar el buscador por título. No se ha sustituido la ficha por datos de ejemplo.';
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }
    if (retry) retry.hidden = false;
    const status = document.getElementById('ts-status');
    if (status) status.textContent = 'La ficha no está disponible temporalmente; el buscador manual sigue activo.';
  };

  // Sección de episodios (series y anime): still, número y título, sinopsis
  // y datos de la temporada en curso, solo si TMDb los publica. Pulsar un
  // episodio lo carga en el selector y relanza la tabla de ese episodio.
  /* Navegación con teclado en la cuadrícula de episodios: un solo tabulador
     entra en la lista y las flechas recorren las tarjetas visibles. */
  function visibleEpisodeRows() {
    if (!episodesList) return [];
    return [...episodesList.querySelectorAll('.ts-episode-row')].filter(row => !row.parentElement?.hidden);
  }

  function syncEpisodeTabindex() {
    const rows = visibleEpisodeRows();
    if (!rows.length) return;
    // El episodio en curso (si está visible) recibe el primer tabulador.
    const target = rows.find(row => row.classList.contains('is-current')) || rows[0];
    for (const row of rows) row.tabIndex = row === target ? 0 : -1;
  }

  /* Buscador de episodios de la temporada: filtra por número o por título sin
     pedir nada al servidor. Sólo se muestra cuando la temporada es larga. */
  /* Temporadas largas: se sirven por bloques de 50 tarjetas. Con 12 episodios
     el bloque cubre la temporada entera y no aparece ningún control extra. */
  const EPISODE_RANGE_SIZE = 50;
  let episodeRangeStart = 0;

  function episodeRows() {
    return episodesList ? [...episodesList.children] : [];
  }

  /* Marca el episodio en curso a la vez en la lista rica y en la rejilla de
     números, para que las dos vistas no se contradigan. */
  function markCurrentEpisode(number) {
    episodesList?.querySelectorAll('.ts-episode-row.is-current').forEach(node => {
      node.classList.remove('is-current');
      node.removeAttribute('aria-current');
    });
    episodeJumpGrid?.querySelectorAll('.ts-episode-pick.is-current').forEach(node => {
      node.classList.remove('is-current');
      node.removeAttribute('aria-current');
    });
    const row = episodesList?.querySelector(`.ts-episode-row[data-number="${number}"]`);
    if (row) {
      row.classList.add('is-current');
      row.setAttribute('aria-current', 'true');
    }
    const pick = episodeJumpGrid?.querySelector(`.ts-episode-pick[data-number="${number}"]`);
    if (pick) {
      pick.classList.add('is-current');
      pick.setAttribute('aria-current', 'true');
    }
  }

  /* Elige un episodio: actualiza los selectores y relanza la tabla sin recargar. */
  function chooseEpisode(number) {
    if (pickerSeason) pickerSeason.value = String(pickerSeason.value || 1);
    if (pickerEpisode) pickerEpisode.value = String(number);
    markCurrentEpisode(String(number));
    episodePicker?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  }

  /* Rejilla de números de la temporada: un botón por episodio, como la
     referencia. Respeta el bloque abierto cuando la temporada es larga. */
  function renderEpisodeJump(episodes) {
    if (!episodeJump || !episodeJumpGrid) return;
    episodeJumpGrid.replaceChildren();
    const numbers = episodes.map(raw => Number(raw?.number)).filter(n => Number.isSafeInteger(n) && n > 0);
    if (!type || type !== 'tv' || !numbers.length) {
      episodeJump.hidden = true;
      return;
    }
    episodeJump.hidden = false;
    const current = pickerValue(pickerEpisode?.value, 0);
    for (const number of numbers) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ts-episode-pick' + (number === current ? ' is-current' : '');
      button.dataset.number = String(number);
      button.textContent = String(number);
      button.setAttribute('aria-label', `Elegir episodio ${number}`);
      if (number === current) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => chooseEpisode(number));
      episodeJumpGrid.appendChild(button);
    }
  }

  function renderEpisodeRange(total) {
    if (!episodesRange) return;
    if (total <= EPISODE_RANGE_SIZE) {
      episodesRange.hidden = true;
      return;
    }
    episodesRange.hidden = false;
    const end = Math.min(total, episodeRangeStart + EPISODE_RANGE_SIZE);
    if (episodesRangeLabel) episodesRangeLabel.textContent = `Episodios ${episodeRangeStart + 1}–${end} de ${total}`;
    if (episodesRangePrev) episodesRangePrev.disabled = episodeRangeStart <= 0;
    if (episodesRangeNext) episodesRangeNext.disabled = end >= total;
  }

  function moveEpisodeRange(direction) {
    const total = episodeRows().length;
    if (!total) return;
    const step = direction * EPISODE_RANGE_SIZE;
    episodeRangeStart = Math.max(0, Math.min(Math.floor((total - 1) / EPISODE_RANGE_SIZE) * EPISODE_RANGE_SIZE, episodeRangeStart + step));
    applyEpisodeFilter();
  }

  /* Una sola decisión de visibilidad: si hay búsqueda manda la búsqueda (en
     toda la temporada, no solo en el bloque visible); si no, manda el bloque. */
  function applyEpisodeFilter() {
    if (!episodesList) return;
    const query = String(episodesSearch?.value || '').trim().toLowerCase();
    const digits = query.replace(/\D+/g, '');
    const items = episodeRows();
    let shown = 0;
    items.forEach((li, index) => {
      const row = li.querySelector('.ts-episode-row');
      let matches;
      if (!query) {
        const inRange = index >= episodeRangeStart && index < episodeRangeStart + EPISODE_RANGE_SIZE;
        matches = items.length <= EPISODE_RANGE_SIZE ? true : inRange;
      } else {
        const name = String(row?.querySelector('.ts-episode-name')?.textContent || '').toLowerCase();
        const number = String(row?.dataset.number || '');
        matches = name.includes(query) || (digits.length > 0 && number === digits);
      }
      li.hidden = !matches;
      if (matches) shown += 1;
    });
    if (episodesCount) episodesCount.textContent = query ? `Mostrando ${shown} de ${items.length}` : '';
    if (episodesEmpty) episodesEmpty.hidden = !query || shown > 0;
    if (!query) renderEpisodeRange(items.length);
    // La rejilla de números sigue el mismo bloque y se retira al buscar: el
    // buscador ya muestra los episodios que coinciden.
    if (episodeJumpGrid) {
      const picks = [...episodeJumpGrid.children];
      picks.forEach((button, index) => {
        button.hidden = items.length > EPISODE_RANGE_SIZE && !query
          ? (index < episodeRangeStart || index >= episodeRangeStart + EPISODE_RANGE_SIZE)
          : false;
      });
      if (episodeJump) episodeJump.hidden = Boolean(query) || !picks.length;
    }
    syncEpisodeTabindex();
  }

  /* Esqueletos mientras llegan los episodios de otra temporada: evita que el
     panel parezca vacío durante la consulta a TMDb. */
  function renderEpisodeSkeletons() {
    if (!episodesList || !episodesBox) return;
    const total = Math.min(6, Math.max(3, currentEpisodes.length || 3));
    episodesList.replaceChildren(...Array.from({ length: total }, () => {
      const li = document.createElement('li');
      li.className = 'ts-episode-skeleton';
      li.setAttribute('aria-hidden', 'true');
      return li;
    }));
    if (episodesEmpty) episodesEmpty.hidden = true;
    episodesBox.hidden = false;
  }

  function renderEpisodes(item) {
    if (!episodesBox || !episodesList) return;
    const episodes = Array.isArray(item?.episodes) ? item.episodes : [];
    currentEpisodes = episodes;
    currentEpisodesSeason = Number.isSafeInteger(Number(item?.seasonNumber)) ? Number(item.seasonNumber) : null;
    episodesList.replaceChildren();
    if (type !== 'tv' || !episodes.length) {
      episodesBox.hidden = true;
      return;
    }
    const seasonNumber = pickerValue(item?.seasonNumber ?? pickerSeason?.value, 1);
    const currentEpisode = pickerValue(pickerEpisode?.value, 0);
    for (const raw of episodes) {
      const number = Number(raw?.number);
      if (!Number.isSafeInteger(number) || number <= 0) continue;
      const titleText = String(raw?.title || '').trim().slice(0, 200) || `Episodio ${number}`;
      const li = document.createElement('li');
      // Enlace real: la tarjeta se puede abrir en otra pestaña o copiar como
      // URL, y sigue relanzando la tabla del episodio sin recargar.
      const button = document.createElement('a');
      button.href = `/torrent/${type}/${id}?auto=1&season=${seasonNumber}&episode=${number}`;
      button.className = 'ts-episode-row' + (number === currentEpisode ? ' is-current' : '');
      // El número va también como dato del botón: la cuadrícula de episodios
      // lo pinta como píldora «EP n» sin duplicar texto en el nodo.
      button.dataset.number = String(number);
      button.setAttribute('aria-label', `Ver torrents del episodio ${number}: ${titleText}`);
      if (number === currentEpisode) button.setAttribute('aria-current', 'true');
      const stillUrl = tmdbImage('w300', raw?.stillPath);
      // Sin miniatura la tarjeta reserva el hueco de la píldora «EP n»: la
      // clase la pone el propio JS para no depender de `:has` en el CSS.
      if (!stillUrl) button.classList.add('ts-episode-row--text');
      if (stillUrl) {
        const still = document.createElement('img');
        still.className = 'ts-episode-still';
        still.src = stillUrl;
        still.alt = '';
        still.loading = 'lazy';
        still.decoding = 'async';
        still.referrerPolicy = 'no-referrer';
        still.addEventListener('error', () => {
          still.hidden = true;
          button.classList.add('ts-episode-row--text');
        });
        button.appendChild(still);
      }
      const body = document.createElement('span');
      body.className = 'ts-episode-body';
      const heading = document.createElement('strong');
      heading.className = 'ts-episode-name';
      heading.textContent = `${number}. ${titleText}`;
      body.appendChild(heading);
      const metaParts = [];
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw?.airDate || '')) metaParts.push(raw.airDate);
      if (Number.isSafeInteger(raw?.runtimeMinutes) && raw.runtimeMinutes > 0) metaParts.push(`${raw.runtimeMinutes} min`);
      if (Number.isFinite(raw?.voteAverage) && raw.voteAverage > 0) metaParts.push(`★ ${raw.voteAverage}`);
      if (metaParts.length) {
        const meta = document.createElement('span');
        meta.className = 'ts-episode-meta';
        meta.textContent = metaParts.join(' · ');
        body.appendChild(meta);
      }
      const overview = String(raw?.overview || '').trim();
      if (overview) {
        const text = document.createElement('span');
        text.className = 'ts-episode-overview';
        text.textContent = overview.slice(0, 600);
        body.appendChild(text);
      }
      button.appendChild(body);
      button.addEventListener('click', event => {
        // Un clic normal no navega: actualiza el selector y relanza la tabla.
        // Ctrl/cmd/clic central siguen abriendo el enlace en otra pestaña.
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) event.preventDefault();
        if (pickerSeason) pickerSeason.value = String(seasonNumber);
        chooseEpisode(number);
      });
      li.appendChild(button);
      episodesList.appendChild(li);
    }
    const rendered = episodesList.children.length;
    if (episodesTitle) {
      episodesTitle.textContent = `Episodios · Temporada ${seasonNumber} · ${rendered} ${rendered === 1 ? 'episodio' : 'episodios'}`;
    }
    // Buscador de episodios sólo cuando la temporada es larga; al cambiar de
    // temporada se parte de una lista completa.
    renderEpisodeJump(episodes);
    renderEpisodeSelect(episodes, pickerValue(pickerEpisode?.value, currentEpisode || 1));
    if (episodesTools) episodesTools.hidden = rendered <= 6;
    if (episodesSearch) episodesSearch.value = '';
    if (episodesCount) episodesCount.textContent = '';
    if (episodesEmpty) episodesEmpty.hidden = true;
    if (episodesNote) episodesNote.hidden = true;
    // El bloque se abre donde está el episodio en curso; si no, en el primero.
    const currentIndex = [...episodesList.children].findIndex(li => li.querySelector('.ts-episode-row.is-current'));
    episodeRangeStart = currentIndex > 0 ? Math.floor(currentIndex / EPISODE_RANGE_SIZE) * EPISODE_RANGE_SIZE : 0;
    applyEpisodeFilter();
    syncEpisodeTabindex();
    episodesBox.hidden = rendered === 0;
    // Con los episodios ya cargados, el pie del selector puede nombrar el actual.
    syncEpisodePicker(pickerSeason?.value, pickerEpisode?.value);
  }

  // Recarga solo los episodios de otra temporada, sin tocar el resto de la ficha.
  async function loadEpisodes(seasonNumber) {
    if (!currentItem || type !== 'tv') return;
    renderEpisodeSkeletons();
    try {
      const response = await fetch(`/api/catalog?type=tv&id=${encodeURIComponent(id)}&season=${seasonNumber}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('episodes');
      const data = await response.json().catch(() => null);
      if (data?.item && String(data.item.id) === String(id)) renderEpisodes(data.item);
    } catch {
      if (episodesBox) episodesBox.hidden = true;
      if (episodesNote) {
        episodesNote.textContent = 'No pudimos cargar los episodios de esta temporada. Vuelve a intentarlo en unos segundos.';
        episodesNote.hidden = false;
      }
    }
  }

  async function load() {
    if (errorBox) errorBox.hidden = true;
    if (retry) retry.hidden = true;
    try {
      // En series se pide también la temporada inicial (la de la URL o la 1)
      // para pintar la sección de episodios con datos reales de TMDb.
      const startSeason = type === 'tv'
        ? (/^\d{1,3}$/.test(queryParams.get('season') || '') ? Number(queryParams.get('season')) : 1)
        : null;
      const catalogUrl = `/api/catalog?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`
        + (startSeason !== null ? `&season=${startSeason}` : '');
      const response = await fetch(catalogUrl, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        const message = data?.error || (response.status === 503
          ? 'Falta la credencial de TMDb en el servidor o el servicio no está configurado.'
          : 'TMDb no está disponible ahora. Inténtalo de nuevo en unos segundos.');
        throw new Error(message);
      }
      const item = data?.item;
      if (!item || String(item.id) !== String(id)) throw new Error('La ficha no contiene los datos esperados.');
      const workType = item.type === 'tv' ? 'series' : 'movie';
      const workTitle = String(item.title || '').trim().slice(0, 200);
      if (!workTitle) throw new Error('La ficha de TMDb no incluye un título.');
      currentItem = item;

      document.title = `${workTitle} · Torrent Pro`;
      if (title) title.textContent = workTitle;
      // La sinopsis completa se publica una sola vez, en el bloque de datos
      // (#ts-work-desc). El gancho del hero resume qué hay en la ficha: antes
      // repetía el mismo párrafo y el texto salía dos veces.
      syncWatchlistButton(item);
      if (description) {
        description.textContent = type === 'tv'
          ? 'Sinopsis, reparto, temporadas y torrents de esta serie.'
          : 'Sinopsis, reparto, datos de taquilla y torrents de esta película.';
      }
      setType();
      if (name) name.value = workTitle.slice(0, 120);
      if (tmdb) tmdb.value = String(item.id);
      if (imdb) imdb.value = item.imdbId || '';
      const params = new URLSearchParams(window.location.search);
      if (season && /^\d{1,3}$/.test(params.get('season') || '')) season.value = params.get('season');
      if (episode && /^\d{1,3}$/.test(params.get('episode') || '')) episode.value = params.get('episode');
      // El selector del hero arranca con la temporada y el episodio de la URL,
      // no con los valores por defecto: así la ficha, el enlace compartible y
      // la tabla hablan del mismo episodio desde el primer momento, aunque la
      // consulta automática no devuelva el código del episodio.
      if (type === 'tv') syncEpisodePicker(season?.value || 1, episode?.value || 1);

      // La ficha instantánea ya conoce póster, sinopsis, reparto e IDs.
      // Se pinta primero para que la consulta automática conserve los metadatos.
      window.dispatchEvent(new window.CustomEvent('tp:preview-work', {
        detail: {
          title: workTitle,
          type: workType,
          tmdb: item.id,
          imdbId: item.imdbId || '',
          year: item.year || '',
          date: item.date || '',
          overview: item.overview || '',
          posterUrl: item.posterUrl || '',
          posterPath: item.posterPath || '',
          backdropUrl: item.backdropUrl || '',
          backdropPath: item.backdropPath || '',
          genres: item.genres || [],
          genreIds: Array.isArray(item.genreIds) ? item.genreIds : [],
          tagline: item.tagline || '',
          status: item.status || '',
          seasonsCount: item.seasonsCount || null,
          rating: item.rating || 0,
          // Ficha estilo referencia: logo, dirección, clasificación, votos,
          // presupuesto/ingresos y productoras cuando TMDb los publica.
          logoPath: item.logoPath || '',
          director: item.director || '',
          certification: item.certification || '',
          voteCount: item.voteCount || 0,
          budget: item.budget || null,
          revenue: item.revenue || null,
          companies: item.companies || [],
          collection: item.collection || null,
          providers: Array.isArray(item.providers) ? item.providers : [],
          languages: item.languages || [],
          runtimeMinutes: item.runtimeMinutes || null,
          cast: item.cast || [],
          scroll: false,
          auto: autoSearch
        }
      }));
      // Si torrent-search.js está disponible, renderWork ya marcó la ficha
      // visible. Sin él conservamos el texto de la intro en lugar de un hero vacío.
      if (hero && workEl && !workEl.hidden) hero.classList.add('has-work');
      if (!workEl || workEl.hidden) renderRecommendations(item.recommendations || []);
      renderSeasonChips(item);
      renderEpisodes(item);
      if (autoSearch && form) {
        // La pulsación de una tarjeta es la acción que autoriza esta consulta;
        // una apertura directa sin `auto=1` no la dispara.
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      }
    } catch (error) {
      showError(String(error?.message || 'No se pudo cargar la ficha.').slice(0, 300));
    }
  }

  // Cambiar la temporada en el selector recarga la lista de episodios de
  // esa temporada sin tocar el resto de la ficha.
  pickerSeason?.addEventListener('change', () => {
    loadEpisodes(pickerValue(pickerSeason.value, 1));
  });
  // Desplegable de episodios: elige el capítulo y relanza su tabla.
  pickerEpisodeSelect?.addEventListener('change', () => {
    const episodeNumber = pickerValue(pickerEpisodeSelect.value, 1);
    if (pickerEpisode) pickerEpisode.value = String(episodeNumber);
    chooseEpisode(episodeNumber);
  });
  // Desplegable de temporadas: cambia el campo real, recarga los episodios y
  // vuelve al episodio 1 de esa temporada, como el selector de la referencia.
  pickerSeasonSelect?.addEventListener('change', () => {
    const seasonNumber = pickerValue(pickerSeasonSelect.value, 1);
    if (pickerSeason) {
      pickerSeason.value = String(seasonNumber);
      pickerSeason.dispatchEvent(new window.Event('change', { bubbles: true }));
    } else {
      loadEpisodes(seasonNumber);
    }
    if (pickerEpisode) pickerEpisode.value = '1';
    syncSeasonChips(seasonNumber);
    if (pickerCurrent) pickerCurrent.textContent = episodeCaption(seasonNumber, 1);
    episodePicker?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });

  // Filtro local de episodios y navegación con flechas por la cuadrícula.
  episodesRangePrev?.addEventListener('click', () => moveEpisodeRange(-1));
  episodesRangeNext?.addEventListener('click', () => moveEpisodeRange(1));
  episodesSearch?.addEventListener('input', applyEpisodeFilter);
  episodesSearch?.addEventListener('keydown', event => {
    if (event.key === 'Escape' && episodesSearch.value) {
      event.preventDefault();
      episodesSearch.value = '';
      applyEpisodeFilter();
    }
  });
  episodesList?.addEventListener('keydown', event => {
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const rows = visibleEpisodeRows();
    if (!rows.length) return;
    const active = rows.indexOf(document.activeElement);
    if (active === -1) return;
    let next = active;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = rows.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(rows.length - 1, active + 1);
    else next = Math.max(0, active - 1);
    event.preventDefault();
    rows.forEach((row, index) => { row.tabIndex = index === next ? 0 : -1; });
    rows[next].focus();
  });

  // «Copiar enlace del episodio»: la URL compartible de la ficha con la
  // temporada y el episodio elegidos, sin depender de seleccionar el texto.
  copyLinkBtn?.addEventListener('click', async () => {
    const seasonNumber = pickerValue(pickerSeason?.value, 1);
    const episodeNumber = pickerValue(pickerEpisode?.value, 1);
    const url = `${window.location.origin}/torrent/${type}/${id}?auto=1&season=${seasonNumber}&episode=${episodeNumber}`;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch { copied = false; }
    if (!copied) {
      // Respaldo para navegadores sin Clipboard API o sin permiso.
      try {
        const area = document.createElement('textarea');
        area.value = url;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand?.('copy') === true;
        area.remove();
      } catch { copied = false; }
    }
    if (copyStatus) {
      copyStatus.textContent = copied
        ? 'Enlace del episodio copiado al portapapeles.'
        : 'No se pudo copiar el enlace. Puedes copiarlo desde la barra de direcciones.';
    }
    if (copyLinkBtn) {
      copyLinkBtn.textContent = copied ? 'Enlace copiado' : 'Copiar enlace del episodio';
      window.setTimeout(() => {
        if (copyLinkBtn) copyLinkBtn.textContent = 'Copiar enlace del episodio';
      }, 2400);
    }
  });

  /* Mi lista: guarda la obra abierta en este dispositivo (sin cuenta).
     El botón sólo aparece con la ficha cargada y almacenamiento disponible. */
  function watchlistStore() {
    const store = window.TorrentProWatchlist;
    return store && typeof store.toggle === 'function' ? store : null;
  }

  function syncWatchlistButton(item) {
    if (!watchlistBtn) return;
    const store = watchlistStore();
    if (!store || !item || !Number.isSafeInteger(Number(item.id))) {
      watchlistBtn.hidden = true;
      return;
    }
    const saved = typeof store.has === 'function' && store.has({ tmdb: item.id, type: item.type });
    watchlistBtn.hidden = false;
    watchlistBtn.textContent = saved ? '✓ En Mi lista' : '+ Mi lista';
    watchlistBtn.classList.toggle('is-saved', saved);
    watchlistBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
    watchlistBtn.setAttribute('aria-label', saved ? 'Quitar de Mi lista' : 'Guardar en Mi lista');
  }

  watchlistBtn?.addEventListener('click', () => {
    const store = watchlistStore();
    if (!store || !currentItem) return;
    const result = store.toggle({
      tmdb: currentItem.id,
      type: currentItem.type,
      title: currentItem.title,
      year: currentItem.year,
      poster: currentItem.posterUrl
    });
    syncWatchlistButton(currentItem);
    if (copyStatus) {
      copyStatus.textContent = result.saved
        ? 'Guardada en Mi lista. La verás en la portada de este dispositivo.'
        : 'Quitada de Mi lista.';
    }
  });

  // Si la lista cambia en otra vista o pestaña, el botón acompaña.
  try {
    window.TorrentProWatchlist?.onChange?.(() => syncWatchlistButton(currentItem));
  } catch { /* sin almacenamiento no hay nada que sincronizar */ }

  // Cambiar de episodio desde el hero: se sincronizan los campos del
  // buscador, la URL compartible y se relanza la consulta de esa tabla.
  episodePicker?.addEventListener('submit', event => {
    event.preventDefault();
    const seasonNumber = Number(pickerSeason?.value);
    const episodeNumber = Number(pickerEpisode?.value);
    if (!Number.isInteger(seasonNumber) || seasonNumber < 1 || seasonNumber > 999
      || !Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 999) {
      if (pickerCurrent) pickerCurrent.textContent = 'Escribe una temporada y un episodio válidos (entre 1 y 999).';
      return;
    }
    if (season) season.value = String(seasonNumber);
    if (episode) episode.value = String(episodeNumber);
    syncEpisodePicker(seasonNumber, episodeNumber);
    try {
      window.history.replaceState(null, '', `/torrent/${type}/${id}?auto=1&season=${seasonNumber}&episode=${episodeNumber}`);
    } catch { /* la búsqueda sigue con la URL anterior */ }
    if (form) form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });

  // Póster en 3D: paralaje suave siguiendo el puntero. Se activa sólo con
  // ratón fino y sin movimiento reducido; en táctil queda la inclinación base.
  function setupPosterTilt() {
    const card = document.getElementById('ts-work-media-card');
    const host = document.getElementById('ts-work');
    if (!card || !host || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let tiltX = 0;
    let tiltY = 0;
    const apply = () => {
      frame = 0;
      card.style.setProperty('--tilt-x', tiltX.toFixed(2));
      card.style.setProperty('--tilt-y', tiltY.toFixed(2));
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(apply); };
    host.addEventListener('pointermove', event => {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = (event.clientX - (rect.left + rect.width / 2)) / rect.width;
      const dy = (event.clientY - (rect.top + rect.height / 2)) / rect.height;
      // ±4° en vertical y ±8° en horizontal: se nota sin marear.
      tiltX = Math.max(-1, Math.min(1, dy)) * -4;
      tiltY = Math.max(-1, Math.min(1, dx)) * 8;
      schedule();
    }, { passive: true });
    host.addEventListener('pointerleave', () => {
      tiltX = 0;
      tiltY = 0;
      schedule();
    });
  }

  retry?.addEventListener('click', load);
  setupPosterTilt();
  load();
})();
