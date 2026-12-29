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
  const pickerCurrent = document.getElementById('detail-episode-current');
  const episodesBox = document.getElementById('ts-episodes');
  const episodesTitle = document.getElementById('ts-episodes-title');
  const episodesList = document.getElementById('ts-episodes-list');
  const seasonChips = document.getElementById('detail-season-chips');
  const seasonPanel = document.getElementById('detail-season-panel');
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
    if (pickerEpisode) pickerEpisode.value = String(episodeNumber);
    if (pickerCurrent) {
      pickerCurrent.textContent = episodeCaption(seasonNumber, episodeNumber);
    }
    syncSeasonChips(seasonNumber);
    episodePicker.hidden = false;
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

  function renderSeasonChips(item) {
    if (!seasonChips) return;
    const total = Number(item?.seasonsCount);
    seasonChips.replaceChildren();
    if (type !== 'tv' || !Number.isSafeInteger(total) || total < 2) {
      seasonChips.hidden = true;
      return;
    }
    const current = pickerValue(pickerSeason?.value, 1);
    // Un tope de 40 temporadas evita franjas interminables en series eternas;
    // el campo numérico del selector sigue aceptando cualquier temporada.
    for (let number = 1; number <= Math.min(total, 40); number++) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'detail-season-chip';
      chip.dataset.season = String(number);
      chip.textContent = `T${number}`;
      chip.setAttribute('aria-label', `Ver los episodios de la temporada ${number}`);
      chip.setAttribute('aria-pressed', 'false');
      chip.addEventListener('click', () => {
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
      const button = document.createElement('button');
      button.type = 'button';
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
      button.addEventListener('click', () => {
        if (pickerSeason) pickerSeason.value = String(seasonNumber);
        if (pickerEpisode) pickerEpisode.value = String(number);
        episodesList.querySelectorAll('.ts-episode-row.is-current').forEach(node => {
          node.classList.remove('is-current');
          node.removeAttribute('aria-current');
        });
        button.classList.add('is-current');
        button.setAttribute('aria-current', 'true');
        episodePicker?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      });
      li.appendChild(button);
      episodesList.appendChild(li);
    }
    const rendered = episodesList.children.length;
    if (episodesTitle) {
      episodesTitle.textContent = `Episodios · Temporada ${seasonNumber} · ${rendered} ${rendered === 1 ? 'episodio' : 'episodios'}`;
    }
    episodesBox.hidden = rendered === 0;
    // Con los episodios ya cargados, el pie del selector puede nombrar el actual.
    syncEpisodePicker(pickerSeason?.value, pickerEpisode?.value);
  }

  // Recarga solo los episodios de otra temporada, sin tocar el resto de la ficha.
  async function loadEpisodes(seasonNumber) {
    if (!currentItem || type !== 'tv') return;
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
      if (description) description.textContent = String(item.overview || 'TMDb no ha publicado una sinopsis para esta obra.').slice(0, 1200);
      setType();
      if (name) name.value = workTitle.slice(0, 120);
      if (tmdb) tmdb.value = String(item.id);
      if (imdb) imdb.value = item.imdbId || '';
      const params = new URLSearchParams(window.location.search);
      if (season && /^\d{1,3}$/.test(params.get('season') || '')) season.value = params.get('season');
      if (episode && /^\d{1,3}$/.test(params.get('episode') || '')) episode.value = params.get('episode');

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

  retry?.addEventListener('click', load);
  load();
})();
