/* Ficha de una obra en /torrent/(movie|tv)/:id.
   Los metadatos llegan de /api/catalog?type=...&id=.... Las tarjetas añaden
   `auto=1` para iniciar la consulta al abrir la ficha; una ruta directa sin
   esa marca conserva la búsqueda manual. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const match = /^\/torrent\/(movie|tv)\/(\d{1,10})(?:\/[^/]+)?$/.exec(path);
  if (!match) return;

  const type = match[1];
  // La API devuelve el ID como número; canonicalizar aquí evita que una URL
  // con ceros iniciales parezca una ficha distinta al comparar las respuestas.
  const id = String(Number(match[2]));
  const autoSearch = new URLSearchParams(window.location.search).get('auto') === '1';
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
  let currentItem = null;

  if (hero) hero.hidden = false;
  if (breadcrumb) {
    breadcrumb.href = type === 'tv' ? '/tv' : '/movies';
    breadcrumb.textContent = type === 'tv' ? 'Series' : 'Películas';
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
      const poster = safeImage(raw.posterUrl) || tmdbImage('w342', raw.posterPath);
      const rating = Number(raw.rating);
      const year = Number.isInteger(raw.year) ? raw.year : (/^\d{4}/.test(String(raw.date || '')) ? Number(String(raw.date).slice(0, 4)) : null);

      const li = document.createElement('li');
      const card = document.createElement('a');
      card.className = 'detail-rec-card';
      card.href = `/torrent/${recType}/${numericId}`;
      const media = document.createElement('span');
      media.className = 'detail-rec-media';
      if (poster) {
        const image = document.createElement('img');
        image.src = poster;
        image.alt = `Póster de ${titleText}`;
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

  async function load() {
    if (errorBox) errorBox.hidden = true;
    if (retry) retry.hidden = true;
    try {
      const response = await fetch(`/api/catalog?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`, {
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
          rating: item.rating || 0,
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
      if (autoSearch && form) {
        // La pulsación de una tarjeta es la acción que autoriza esta consulta;
        // una apertura directa sin `auto=1` no la dispara.
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      }
    } catch (error) {
      showError(String(error?.message || 'No se pudo cargar la ficha.').slice(0, 300));
    }
  }

  retry?.addEventListener('click', load);
  load();
})();
