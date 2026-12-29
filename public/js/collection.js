/* Saga de una obra: /collection/<id de TMDb>.
   Pinta las películas reales de la colección (TMDb) en orden de estreno; cada
   tarjeta abre la ficha existente, que a su vez usa el buscador de torrents.
   Sin datos inventados: lo que TMDb no publica se omite. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const pathMatch = /^\/collection\/(\d{1,10})$/.exec(path);
  const queryId = new URLSearchParams(window.location.search).get('id') || '';
  const collectionId = pathMatch ? pathMatch[1] : (/^\d{1,10}$/.test(queryId) ? queryId : '');
  if (!/^\d{1,10}$/.test(collectionId) || Number(collectionId) < 1) return;
  // La plantilla también es accesible como asset directo (/collection.html?id=…).
  if (!pathMatch && path !== '/collection.html') return;

  const nameEl = document.getElementById('collection-name');
  const leadEl = document.getElementById('collection-lead');
  const breadcrumbEl = document.getElementById('collection-breadcrumb');
  const partsEl = document.getElementById('collection-parts');
  const statusEl = document.getElementById('collection-status');
  const titleEl = document.getElementById('collection-parts-title');
  const descriptionEl = document.getElementById('collection-parts-description');
  if (!nameEl || !partsEl) return;

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // Sólo se aceptan rutas de imagen de TMDb (misma política que person.js).
  const tmdbImage = (size, filePath) => (typeof filePath === 'string'
    && /^\/[\w./-]+$/.test(filePath)
    && !filePath.includes('..')
    ? `https://image.tmdb.org/t/p/${size}${filePath}`
    : '');

  const safeRemote = raw => {
    if (typeof raw !== 'string' || raw.length > 800) return '';
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (url.hostname === 'openposterdb.com') return url.href;
      if (url.hostname === 'image.tmdb.org' && /^\/t\/p\/(?:w154|w185|w342|w500|w780|original)\//.test(url.pathname)) return url.href;
      return '';
    } catch { return ''; }
  };

  const applyImage = (img, sources) => {
    const list = sources.map(safeRemote).filter(Boolean);
    if (!list.length) { img.hidden = true; return; }
    let index = 0;
    img.addEventListener('error', () => {
      index += 1;
      if (index >= list.length) { img.hidden = true; return; }
      img.src = list[index];
    });
    img.src = list[0];
  };

  const card = part => {
    const anchor = make('a', 'media-card');
    anchor.href = `/torrent/movie/${part.id}?auto=1`;
    anchor.dataset.title = String(part.title || '').toLocaleLowerCase('es');
    anchor.dataset.year = String(part.year || 0);
    anchor.dataset.rating = String(part.rating || 0);
    anchor.setAttribute('aria-label', `Ver ficha de ${part.title}${part.year ? ` (${part.year})` : ''} y buscar torrents`);

    const media = make('span', 'media-card-image');
    const image = make('img');
    image.alt = `Póster de ${part.title}`;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    applyImage(image, [part.posterUrl, tmdbImage('w342', part.posterPath)]);
    media.appendChild(image);
    if (Number(part.rating) > 0) media.appendChild(make('span', 'media-card-rating', `★ ${Number(part.rating).toFixed(1)}`));
    media.appendChild(make('span', 'media-card-type', 'Película'));
    anchor.appendChild(media);

    const body = make('span', 'media-card-body');
    const facts = make('span', 'media-card-facts');
    if (part.year) facts.appendChild(make('span', 'is-year', String(part.year)));
    if (Number(part.rating) > 0) facts.appendChild(make('span', 'is-rating', Number(part.rating).toFixed(1)));
    body.appendChild(facts);
    body.appendChild(make('span', 'media-card-title', String(part.title || '')));
    if (part.date) body.appendChild(make('span', 'media-card-meta', String(part.date).slice(0, 10)));
    body.appendChild(make('span', 'media-card-cta', 'Ver ficha y torrents'));
    anchor.appendChild(body);
    return anchor;
  };

  const showStatus = message => {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.hidden = !message;
  };

  const render = collection => {
    const name = String(collection?.name || '').trim();
    if (!name) throw new Error('La saga no incluye nombre.');
    nameEl.textContent = name;
    document.title = `${name} · Saga · Torrent Pro`;
    if (breadcrumbEl) breadcrumbEl.textContent = name;
    if (leadEl) {
      const overview = String(collection.overview || '').trim();
      leadEl.textContent = overview;
      leadEl.hidden = !overview;
    }
    const parts = Array.isArray(collection.parts) ? collection.parts : [];
    partsEl.replaceChildren();
    if (titleEl) titleEl.textContent = `${parts.length} ${parts.length === 1 ? 'película' : 'películas'} de la saga`;
    if (descriptionEl) {
      descriptionEl.textContent = parts.length
        ? 'En orden de estreno. Cada tarjeta abre su ficha y su búsqueda de torrents.'
        : 'TMDb no publica las películas de esta saga.';
    }
    if (!parts.length) {
      partsEl.appendChild(make('p', 'catalog-unavailable', 'TMDb no publica las películas de esta saga.'));
      return;
    }
    const grid = make('div', 'media-grid');
    for (const part of parts) grid.appendChild(card(part));
    partsEl.appendChild(grid);
  };

  (async () => {
    try {
      const response = await fetch(`/api/catalog?collection=${encodeURIComponent(collectionId)}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        throw new Error(data?.error || (response.status === 503
          ? 'Falta la credencial de TMDb en el servidor o el servicio no está configurado.'
          : 'TMDb no está disponible ahora. Inténtalo de nuevo en unos segundos.'));
      }
      const collection = data?.collection;
      if (!collection || String(collection.id) !== String(collectionId)) {
        throw new Error('La respuesta no contiene la saga esperada.');
      }
      render(collection);
      showStatus('');
    } catch (error) {
      partsEl.replaceChildren();
      if (titleEl) titleEl.textContent = 'No se pudo abrir la saga';
      if (leadEl) leadEl.hidden = true;
      showStatus(String(error?.message || 'No se pudo consultar la saga en TMDb.'));
    }
  })();
})();
