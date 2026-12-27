/* Ficha de una obra en /torrent/(movie|tv)/:id.
   Los metadatos llegan de /api/catalog?type=...&id=...; el buscador existente
   hace después la consulta real de torrents. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const match = /^\/torrent\/(movie|tv)\/(\d{1,10})(?:\/[^/]+)?$/.exec(path);
  if (!match) return;

  const type = match[1];
  // La API devuelve el ID como número; canonicalizar aquí evita que una URL
  // con ceros iniciales parezca una ficha distinta al comparar las respuestas.
  const id = String(Number(match[2]));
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
  if (hero) hero.hidden = false;
  if (breadcrumb) {
    breadcrumb.href = type === 'tv' ? '/tv' : '/movies';
    breadcrumb.textContent = type === 'tv' ? 'Series' : 'Películas';
  }

  const fireSubmit = () => {
    if (!form) return;
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  };
  const setType = () => {
    const normalized = type === 'tv' ? 'series' : 'movie';
    const radio = form?.querySelector(`input[name="ts-type"][value="${normalized}"]`);
    if (radio) {
      radio.checked = true;
      radio.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
  };
  const showError = message => {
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

      // La ficha instantánea ya conoce póster, sinopsis, reparto e IDs;
      // torrent-search.js la completa con la respuesta canónica del motor.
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
          runtimeMinutes: item.runtimeMinutes || null,
          cast: item.cast || []
        }
      }));
      fireSubmit();
    } catch (error) {
      showError(String(error?.message || 'No se pudo cargar la ficha.').slice(0, 300));
    }
  }

  retry?.addEventListener('click', load);
  load();
})();
