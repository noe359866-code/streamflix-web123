/* Buscadores de metadatos/portadas de las categorías no torrent.
   No se ejecuta una consulta al cargar: el usuario escribe y envía el formulario.
   Las tarjetas abren la ficha externa del proveedor, nunca el buscador de torrents. */
(() => {
  'use strict';

  const category = document.body.dataset.mediaCategory;
  const configs = {
    games: {
      label: 'juegos', source: 'Steam', hosts: ['steampowered.com', 'steamstatic.com', 'akamaihd.net'],
      placeholder: 'Ej.: Portal, Zelda, Minecraft…', empty: 'No hay juegos con portada para esa búsqueda.'
    },
    music: {
      label: 'álbumes', source: 'Apple Music', hosts: ['apple.com', 'mzstatic.com'],
      placeholder: 'Ej.: Daft Punk, Bad Bunny…', empty: 'No hay álbumes con portada para esa búsqueda.'
    },
    audio: {
      label: 'pódcasts y audiolibros', source: 'Apple Podcasts / Books', hosts: ['apple.com', 'mzstatic.com'],
      placeholder: 'Ej.: pódcast de tecnología, audiolibro…', empty: 'No hay pódcasts o audiolibros con portada para esa búsqueda.'
    },
    books: {
      label: 'libros', source: 'Open Library', hosts: ['openlibrary.org'],
      placeholder: 'Ej.: Cien años de soledad, ISBN…', empty: 'No hay libros con portada para esa búsqueda.'
    }
  };
  const config = configs[category];
  const form = document.getElementById('media-search-form');
  const input = document.getElementById('media-search-input');
  const button = form?.querySelector('button[type="submit"]');
  const results = document.getElementById('media-results');
  const resultsHead = document.getElementById('media-results-head');
  const resultsTitle = document.getElementById('media-results-title');
  const resultsCount = document.getElementById('media-results-count');
  const status = document.getElementById('media-status');
  if (!config || !form || !input || !results || !status) return;

  let activeController = null;
  const make = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  };
  const clean = (value, max = 240) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const safeUrl = (value, hosts) => {
    if (typeof value !== 'string' || value.length > 1200) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      const hostname = url.hostname.toLowerCase();
      if (!hosts.some(host => hostname === host || hostname.endsWith(`.${host}`))) return '';
      if (/[?&](?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|refresh[-_]?token|token|secret|passkey|password|signature|sig|key)=/i.test(url.search)) return '';
      return url.href;
    } catch {
      return '';
    }
  };
  const setStatus = (message, { loading = false, error = false } = {}) => {
    status.textContent = message;
    status.className = error ? 'catalog-unavailable explorer-error' : loading ? 'catalog-unavailable explorer-loading' : 'catalog-unavailable';
    status.hidden = !message;
  };
  const clearResults = () => {
    results.replaceChildren();
    if (resultsHead) resultsHead.hidden = true;
  };

  function buildCard(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    const title = clean(raw.title, 200);
    const url = safeUrl(raw.url, config.hosts);
    if (!title || !url) return null;
    const source = clean(raw.source, 100) || config.source;
    const card = make('a', 'media-card');
    card.href = url;
    card.target = '_blank';
    card.rel = 'noopener noreferrer nofollow';
    card.dataset.index = String(index);
    card.setAttribute('aria-label', `Abrir ${title} en ${source} (nueva ventana)`);

    const media = make('span', 'media-card-image');
    const fallback = make('span', 'media-card-cover-fallback', 'Sin portada');
    fallback.hidden = true;
    const covers = [raw.coverUrl, raw.coverFallbackUrl]
      .map(value => safeUrl(value, config.hosts))
      .filter((value, index, all) => value && all.indexOf(value) === index);
    if (covers.length) {
      const image = make('img');
      let coverIndex = 0;
      image.alt = `Portada de ${title}`;
      image.loading = 'lazy';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.onerror = () => {
        coverIndex += 1;
        if (coverIndex < covers.length) {
          image.src = covers[coverIndex];
          return;
        }
        image.onerror = null;
        image.hidden = true;
        image.removeAttribute('src');
        fallback.hidden = false;
      };
      image.src = covers[0];
      media.appendChild(image);
    } else {
      fallback.hidden = false;
    }
    media.appendChild(fallback);
    const kind = clean(raw.kind, 40) || config.label;
    media.appendChild(make('span', 'media-card-type', kind));
    const rating = Number(raw.rating);
    if (Number.isFinite(rating) && rating > 0) media.appendChild(make('span', 'media-card-rating', `★ ${rating}`));
    card.appendChild(media);

    const body = make('span', 'media-card-body');
    body.appendChild(make('span', 'media-card-title', title));
    const subtitle = clean(raw.subtitle, 160);
    const year = Number(raw.year);
    const meta = clean(raw.meta, 180);
    const details = [subtitle, Number.isSafeInteger(year) && year > 0 ? String(year) : '', meta]
      .filter((value, index, all) => value && all.indexOf(value) === index)
      .join(' · ');
    body.appendChild(make('span', 'media-card-meta', details || 'Ver información en la fuente'));
    body.appendChild(make('span', 'media-card-cta', `Abrir en ${config.source} →`));
    card.appendChild(body);
    return card;
  }

  function render(data) {
    clearResults();
    const items = Array.isArray(data?.items) ? data.items : [];
    const cards = items.map(buildCard).filter(Boolean);
    if (resultsTitle) resultsTitle.textContent = `Resultados para “${clean(data?.query, 120)}”`;
    if (resultsCount) resultsCount.textContent = `${cards.length} ${cards.length === 1 ? 'resultado' : 'resultados'}`;
    if (resultsHead) resultsHead.hidden = false;
    cards.forEach(card => results.appendChild(card));
    if (!cards.length) {
      setStatus(config.empty);
      return;
    }
    if (data?.partial) setStatus('Se muestran los resultados disponibles; una de las fuentes de audio no respondió.');
    else setStatus('');
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const query = clean(input.value, 121);
    if (!query || query.length > 120) {
      setStatus('Escribe una búsqueda de entre 1 y 120 caracteres.', { error: true });
      input.focus();
      return;
    }
    activeController?.abort();
    activeController = new AbortController();
    const controller = activeController;
    clearResults();
    if (button) button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    setStatus(`Consultando ${config.source}…`, { loading: true });
    try {
      const response = await window.fetch(`/api/media-search?category=${encodeURIComponent(category)}&q=${encodeURIComponent(query)}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (controller.signal.aborted) return;
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || `No se pudo consultar la fuente (HTTP ${response.status}).`);
      }
      render(data);
    } catch (error) {
      if (controller.signal.aborted) return;
      clearResults();
      setStatus(String(error?.message || 'No se pudo consultar la fuente.').slice(0, 400), { error: true });
    } finally {
      if (activeController === controller) {
        activeController = null;
        if (button) button.disabled = false;
        form.removeAttribute('aria-busy');
      }
    }
  });
})();
