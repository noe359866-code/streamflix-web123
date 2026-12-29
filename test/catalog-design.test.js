import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const htmlPromise = readFile(new URL('../public/index.html', import.meta.url), 'utf8');

function catalogFixture() {
  const item = (id, title, type, rating, date) => ({
    id, title, type, rating, year: Number(date.slice(0, 4)), date,
    posterPath: `/poster-${id}.jpg`, backdropPath: `/backdrop-${id}.jpg`,
    posterUrl: `https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/${type === 'tv' ? 'series' : 'movie'}-${id}.jpg`,
    backdropUrl: `https://openposterdb.com/t0-free-rpdb/tmdb/backdrop-default/${type === 'tv' ? 'series' : 'movie'}-${id}.jpg`,
    logoPath: id === 1579433 ? '/mission-cross-logo.jpg' : null,
    providers: id === 1579433 ? [
      { id: 8, name: 'Netflix', logoPath: '/netflix-logo.png' },
      { id: 9, name: 'Prime Video', logoPath: '/prime-logo.png' }
    ] : [],
    genres: id === 1579433 ? ['Acción', 'Ciencia ficción'] : [],
    overview: `Sinopsis de ${title}`
  });
  const trending = Array.from({ length: 20 }, (_, i) => item(1000 + i, `Tendencia ${i + 1}`, i === 1 ? 'tv' : 'movie', 7.5, '2026-12-25'));
  trending[0] = item(1579433, 'Mission: Cross 2', 'movie', 7.1, '2026-12-25');
  const popularMovies = [
    item(1, 'Película Uno', 'movie', 6.1, '2026-01-15'),
    item(2, 'Película Dos', 'movie', 6.2, '2026-02-15'),
    item(3, 'Película Tres', 'movie', 6.3, '2026-03-15'),
    item(4, 'Película Cuatro', 'movie', 6.4, '2026-04-15'),
    item(693134, 'Dune: Part Two', 'movie', 8.1, '2024-02-27'),
    ...Array.from({ length: 15 }, (_, i) => item(2000 + i, `Popular ${i + 6}`, 'movie', 7, '2025-06-15'))
  ];
  const topRatedTv = [
    item(11, 'Serie Uno', 'tv', 8, '2026-01-15'),
    item(12, 'Serie Dos', 'tv', 8.1, '2026-02-15'),
    item(13, 'Serie Tres', 'tv', 8.2, '2026-03-15'),
    item(14, 'Serie Cuatro', 'tv', 8.3, '2026-04-15'),
    item(1396, 'Breaking Bad', 'tv', 9, '2008-01-20'),
    ...Array.from({ length: 15 }, (_, i) => item(3000 + i, `Serie ${i + 6}`, 'tv', 7.5, '2025-06-15'))
  ];
  const upcoming = Array.from({ length: 20 }, (_, i) => item(4000 + i, `Próxima ${i + 1}`, 'movie', 7, '2027-01-15'));
  const popularAnime = Array.from({ length: 20 }, (_, i) => item(5000 + i, `Anime ${i + 1}`, 'tv', 8.4, '2026-03-15'));
  const airingNow = [
    { ...item(21, 'Serie al día Uno', 'tv', 8.1, '2020-01-01'), lastEpisode: { season: 2, episode: 3, airDate: '2026-12-28' } },
    { ...item(22, 'Serie al día Dos', 'tv', 7.4, '2021-05-05'), lastEpisode: { season: 1, episode: 12, airDate: '2026-12-27' } }
  ];
  const nowPlaying = Array.from({ length: 4 }, (_, i) => item(6000 + i, `En cartelera ${i + 1}`, 'movie', 7.2, '2026-12-20'));
  const topRatedMovies = Array.from({ length: 4 }, (_, i) => item(7000 + i, `Aclamada ${i + 1}`, 'movie', 8.6, '2025-05-10'));
  const sections = { trending, popularMovies, topRatedTv, upcoming, popularAnime, airingNow, nowPlaying, topRatedMovies };
  return { ok: true, source: 'tmdb', hero: trending.slice(0, 5), sections };
}

async function boot(t) {
  const [html, searchScript, watchlistScript, catalogScript] = await Promise.all([
    htmlPromise,
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/watchlist.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/catalog.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    const payload = url.pathname === '/api/catalog'
      ? catalogFixture()
      : {
          ok: true,
          status: 'results',
          work: { type: 'movie', name: 'Dune: Part Two', year: 2024, imdbId: 'tt15239678', tmdbId: 693134 },
          torrents: [],
          stats: { total: 0, succeeded: 1, failed: 0, skipped: 0, degraded: false, failures: [] }
        };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => payload
    };
  };
  dom.window.eval(searchScript);
  dom.window.eval(watchlistScript);
  dom.window.eval(catalogScript);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });
  const waitFor = async (predicate, message = 'condición del catálogo') => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail(`No se cumplió: ${message}`);
  };
  return { doc: dom.window.document, calls, waitFor };
}

// jsdom no navega de verdad: se cancela únicamente la navegación del propio
// enlace después de observar si otro manejador ya la había cancelado.
function clickWithoutNavigation(element) {
  let preventedByHandler = null;
  element.addEventListener('click', event => {
    preventedByHandler = event.defaultPrevented;
    event.preventDefault();
  }, { once: true });
  element.click();
  return preventedByHandler;
}

function observeSearchActivity(doc) {
  const activity = { submits: 0, previews: 0 };
  doc.getElementById('ts-form').addEventListener('submit', () => { activity.submits++; });
  doc.defaultView.addEventListener('tp:preview-work', () => { activity.previews++; });
  return activity;
}

async function assertNoTorrentSearch(calls, activity) {
  await delay(30);
  assert.equal(calls.filter(call => call.pathname === '/api/torrent-search').length, 0);
  assert.equal(activity.submits, 0, 'el clic no envía el formulario');
  assert.equal(activity.previews, 0, 'el clic no pinta una vista previa del buscador');
}

test('la portada conserva el DOM compatible con el catálogo y el buscador', async () => {
  const html = await htmlPromise;
  const doc = new JSDOM(html).window.document;
  assert.ok(doc.querySelector('link[href="/css/catalog.css"]'));
  assert.ok(doc.querySelector('script[src="/js/catalog.js"]'));
  assert.ok(doc.querySelector('.site-header'), 'cabecera flotante');
  assert.ok(doc.querySelector('.mobile-nav'), 'navegación inferior para móvil');
  assert.ok(doc.querySelector('link[href="/css/combined.css"]'), 'capa visual combinada');
  assert.ok(doc.getElementById('site-search-form'), 'buscador en cabecera');
  assert.ok(doc.getElementById('hero-track'), 'hero en carrusel');
  assert.ok(doc.querySelector('.ts-table-head'), 'cabecera de tabla de resultados');
  assert.ok(doc.querySelector('.catalog-tabs'), 'filtros de catálogo');
  assert.ok(doc.getElementById('catalog-sort'), 'orden del catálogo');
  assert.ok(doc.getElementById('catalog-search-form'), 'buscador de la barra de destacados');
  assert.ok(doc.getElementById('ts-recommended'), 'recomendados de la ficha');
  assert.equal(doc.querySelectorAll('.ts-filter-chip').length, 6, 'chips de filtro rápido');
  const catalogJs = await readFile(new URL('../public/js/catalog.js', import.meta.url), 'utf8');
  assert.match(catalogJs, /\/api\/catalog/, 'el catálogo se pide a la API');
  assert.doesNotMatch(catalogJs, /Mission: Cross 2|Aakasamlo|Åre Murders/, 'sin catálogo demo fijo en el cliente');
  for (const id of ['cat-tendencias', 'cat-peliculas', 'cat-series', 'cat-proximos']) {
    assert.ok(doc.getElementById(id), id);
  }
});

test('el catálogo pinta las secciones y tarjetas devueltas por la API', async t => {
  const { doc, waitFor } = await boot(t);
  assert.ok(doc.body.classList.contains('is-home-page'), 'la clase de portada se aplica sólo en Inicio');

  await waitFor(() => doc.querySelectorAll('#hero-track .hero-slide').length === 5, 'hero desde la API');
  await waitFor(() => doc.querySelectorAll('#cat-tendencias .card').length === 15, 'filas desde la API');

  assert.match(doc.querySelector('#hero-track .hero-bg')?.getAttribute('src') || '', /^https:\/\/openposterdb\.com\//, 'hero: OpenPosterDB primero (TMDB de respaldo)');
  assert.match(doc.querySelector('#cat-peliculas .card--poster img')?.getAttribute('src') || '', /^https:\/\/openposterdb\.com\//, 'tarjeta póster: OpenPosterDB primero (TMDB de respaldo)');

  const slides = doc.querySelectorAll('#hero-track .hero-slide');
  assert.equal(slides.length, 5);
  assert.ok(slides[0].classList.contains('is-active'));
  assert.equal(doc.querySelectorAll('#hero-dots .hero-dot').length, 5);
  assert.match(slides[0].querySelector('.hero-title').textContent, /Mission: Cross 2/);

  doc.getElementById('hero-next').click();
  assert.ok(slides[1].classList.contains('is-active'), 'la flecha avanza el carrusel');
  assert.equal(slides[0].getAttribute('aria-hidden'), 'true');

  const expected = [['cat-tendencias', 15], ['cat-peliculas', 20], ['cat-series', 20], ['cat-proximos', 20]];
  for (const [id, count] of expected) {
    const row = doc.getElementById(id);
    assert.equal(row.querySelectorAll('.row-track .card').length, count, id);
    assert.equal(row.querySelectorAll('.card--wide').length, 4, `${id}: 4 anchas`);
    assert.equal(row.querySelector('.row-count').textContent, String(count), `${id}: conteo visible`);
  }

  const movieTab = doc.querySelector('.catalog-tab[data-filter="movie"]');
  movieTab.click();
  assert.equal(doc.getElementById('cat-series').hidden, true, 'la pestaña Películas oculta series');
  assert.equal(doc.getElementById('cat-peliculas').hidden, false);
  doc.querySelector('.catalog-tab[data-filter="all"]').click();
  assert.equal(doc.getElementById('cat-series').hidden, false, 'la pestaña Todo restaura las secciones');

  assert.equal(doc.getElementById('cat-anime').querySelectorAll('.row-track .card').length, 20, 'cat-anime');
  assert.equal(doc.getElementById('cat-anime').querySelector('.row-count').textContent, '20', 'cat-anime: conteo');
  doc.querySelector('.catalog-tab[data-filter="movie"]').click();
  assert.equal(doc.getElementById('cat-anime').hidden, true, 'la pestaña Películas oculta el anime');
  doc.querySelector('.catalog-tab[data-filter="series"]').click();
  assert.equal(doc.getElementById('cat-anime').hidden, false, 'la pestaña Series muestra el anime');

  const poster = doc.querySelector('#cat-tendencias .card--poster img');
  assert.match(poster.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/poster-default\//, 'póster: OpenPosterDB primero, TMDB w500 de respaldo');
  const wide = doc.querySelector('#cat-tendencias .card--wide img');
  assert.match(wide.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/backdrop-default\//, 'ancha: OpenPosterDB primero, TMDB w780 de respaldo');
});

test('las tarjetas de película enlazan a la ficha con búsqueda automática', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-peliculas .card')].some(b => b.getAttribute('aria-label')?.includes('Dune: Part Two')), 'tarjeta Dune desde la API');
  const card = [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two'));
  assert.ok(card, 'tarjeta Dune: Part Two');
  assert.equal(card.tagName, 'A');
  assert.equal(card.getAttribute('href'), '/torrent/movie/693134?auto=1');
  assert.match(card.getAttribute('aria-label'), /buscar torrents/);
  const activity = observeSearchActivity(doc);
  // jsdom no navega: la consulta automática se comprueba al abrir la ficha.
  assert.equal(doc.defaultView.location.pathname, '/', 'no se reescribe la URL con replaceState');
  assert.equal(doc.getElementById('ts-work').hidden, true, 'la ficha se abre mediante su enlace');

  const heroMore = doc.querySelector('#hero-track .hero-more');
  assert.equal(heroMore.getAttribute('href'), '/torrent/movie/1579433');
  assert.equal(clickWithoutNavigation(heroMore), false, '«Ver ficha» del hero conserva su enlace');
  await assertNoTorrentSearch(calls, activity);
});

test('las tarjetas de serie enlazan a la ficha con búsqueda automática', async t => {
  const { doc, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-series .card')].some(b => b.getAttribute('aria-label')?.includes('Breaking Bad')), 'tarjeta Breaking Bad desde la API');
  const card = [...doc.querySelectorAll('#cat-series .card')].find(b => b.getAttribute('aria-label').includes('Breaking Bad'));
  assert.ok(card, 'tarjeta Breaking Bad');
  assert.equal(card.tagName, 'A');
  assert.equal(card.getAttribute('href'), '/torrent/tv/1396?auto=1&season=1&episode=1');
  assert.match(card.getAttribute('aria-label'), /buscar torrents/);
});

test('el buscador de la cabecera busca solo por título', async t => {
  const { doc, calls, waitFor } = await boot(t);
  const input = doc.getElementById('site-search');
  input.value = 'La matriz';
  doc.getElementById('site-search-form').dispatchEvent(new doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda desde cabecera');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('name'), 'La matriz');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('tmdb'), null);
  assert.equal(doc.getElementById('ts-name').value, 'La matriz');
});

test('los datos reales alimentan proveedores, estrenos y seguir explorando', async t => {
  const { doc, waitFor } = await boot(t);
  await waitFor(() => doc.querySelectorAll('#cat-top10 .top10-rank').length === 10, 'Top 10 desde tendencias');

  assert.deepEqual(
    [...doc.querySelectorAll('#cat-top10 .top10-rank')].map(node => node.textContent),
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    'puestos del Top 10 en orden'
  );
  assert.equal(doc.getElementById('cat-top10').hidden, false, 'el Top 10 se muestra con datos');
  assert.equal(doc.querySelectorAll('#cat-top10 .card').length, 10);
  assert.ok(doc.querySelector('#cat-top10 .top10-rank')?.parentElement?.classList.contains('card-media'), 'el numeral queda dentro del póster, no sobre el título');
  assert.match(doc.querySelectorAll('#cat-top10 .card')[0].getAttribute('aria-label') || '', /Puesto 1 de 10/);
  assert.match(doc.querySelector('#cat-proximos .card-release')?.textContent || '', /^Estreno 15 ene$/, 'próximos estrenos: el estreno va en la línea de datos');
  assert.equal(doc.querySelectorAll('#catalog-rows .card--poster .card-badge').length, 0, 'la carátula va limpia, sin insignias encima');
  assert.match(doc.querySelector('#cat-peliculas .card--poster .card-meta')?.textContent || '', /★ \d\.\d · \d{4} · (Película|Serie)/, 'la nota, el año y el tipo van bajo el título');
  assert.ok(doc.querySelector('#hero-track .hero-bg'), 'hero con backdrop a sangre completa');
  assert.equal(doc.querySelector('#hero-track .hero-poster'), null, 'el póster no reduce el hero');
  assert.equal(doc.querySelectorAll('#hero-track .hero-provider').length, 0, 'los proveedores no se duplican en el hero');
  assert.equal(doc.querySelectorAll('#provider-track .provider-tile').length, 2, 'fila compacta de proveedores');
  assert.match(doc.querySelector('#provider-track .provider-logo')?.getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w154\/netflix-logo\.png/, 'logo TMDB del proveedor');
  assert.match(doc.querySelector('#hero-track .hero-logo')?.getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w500\/mission-cross-logo\.jpg/, 'logo del título en el hero cuando TMDB lo trae');
  assert.ok(doc.querySelector('#hero-track .hero-title')?.classList.contains('sr-only'), 'el título de texto queda para lectores cuando hay logo');

  // Seguir explorando conserva la identidad TMDb y usa la misma acción de
  // abrir la ficha con búsqueda automática.
  doc.defaultView.localStorage.setItem('tp-recent-works-v1', JSON.stringify([{
    t: 'Dune: Part Two', type: 'movie', y: 2024, tmdb: 693134,
    poster: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-693134.jpg'
  }]));
  doc.defaultView.dispatchEvent(new doc.defaultView.CustomEvent('tp:recent'));
  await waitFor(() => doc.getElementById('cat-recientes').hidden === false
    && (doc.querySelector('#cat-recientes .card-title')?.textContent || '').includes('Dune: Part Two'), 'historial local');
  const recent = doc.querySelector('#cat-recientes .card');
  assert.equal(recent.tagName, 'A');
  assert.equal(recent.getAttribute('href'), '/torrent/movie/693134?auto=1');
  assert.match(recent.getAttribute('aria-label'), /buscar torrents/);
});

test('una tarjeta sin ID TMDb no inicia búsqueda ni desplazamiento al pulsar el póster', async t => {
  const { doc, calls, waitFor } = await boot(t);
  doc.defaultView.localStorage.setItem('tp-recent-works-v1', JSON.stringify([{
    t: 'Obra sin ID', type: 'movie', y: 2024
  }]));
  doc.defaultView.dispatchEvent(new doc.defaultView.CustomEvent('tp:recent'));
  await waitFor(() => doc.getElementById('cat-recientes').hidden === false
    && doc.querySelector('#cat-recientes .card-title')?.textContent === 'Obra sin ID', 'historial sin identidad');
  const card = doc.querySelector('#cat-recientes .card');
  assert.equal(card.tagName, 'BUTTON');
  assert.equal(card.disabled, true, 'sin ficha no hay una acción automática');
  assert.ok(card.classList.contains('card--unavailable'));
  const activity = observeSearchActivity(doc);
  let scrolls = 0;
  doc.defaultView.HTMLElement.prototype.scrollIntoView = () => { scrolls += 1; };
  card.click();
  await delay(30);
  assert.equal(calls.filter(call => call.pathname === '/api/torrent-search').length, 0);
  assert.equal(activity.submits, 0);
  assert.equal(activity.previews, 0);
  assert.equal(scrolls, 0);
});

test('la navegación heredada marca la sección seleccionada', async t => {
  const { doc } = await boot(t);
  const link = doc.querySelector('.mobile-nav a[href="#cat-series"]');
  link.dispatchEvent(new doc.defaultView.Event('click', { bubbles: true, cancelable: true }));
  assert.ok(link.classList.contains('is-active'));
  assert.equal(link.getAttribute('aria-current'), 'location');
  assert.equal(doc.querySelector('.mobile-nav a[href="#hero"]').classList.contains('is-active'), false);

  doc.querySelector('.catalog-tab[data-filter="movie"]').click();
  assert.equal(doc.getElementById('cat-series').hidden, true, 'el filtro oculta series');
  link.dispatchEvent(new doc.defaultView.Event('click', { bubbles: true, cancelable: true }));
  assert.equal(doc.getElementById('cat-series').hidden, false, 'el menú restaura Todo para mostrar el destino');
  assert.equal(doc.querySelector('.catalog-tab[data-filter="all"]').getAttribute('aria-pressed'), 'true');
});

test('el CTA Buscar torrents del hero sigue iniciando una búsqueda explícita', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => doc.querySelectorAll('#hero-track .hero-slide').length === 5, 'hero desde la API');
  const cta = doc.querySelector('#hero-track .hero-slide .hero-cta');
  assert.match(cta.textContent, /Buscar torrents/);
  cta.click();
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda explícita desde el CTA');
  const url = calls.find(call => call.pathname === '/api/torrent-search');
  assert.equal(url.searchParams.get('tmdb'), '1579433');
  assert.equal(url.searchParams.get('type'), 'movie');
});

test('/movies, /tv y /anime se distinguen en el HTML, no solo con JavaScript', async t => {
  const movie = { id: 693134, type: 'movie', title: 'Dune: Part Two', rating: 8.1, date: '2024-02-27', posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg' };
  const series = { id: 1396, type: 'tv', title: 'Breaking Bad', rating: 9, date: '2008-01-20', posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg' };
  const [moviesHtml, tvHtml, animeHtml] = await Promise.all([
    readFile(new URL('../public/movies.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/tv.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/anime.html', import.meta.url), 'utf8')
  ]);
  const movies = new JSDOM(moviesHtml).window.document;
  const tv = new JSDOM(tvHtml).window.document;
  const anime = new JSDOM(animeHtml).window.document;
  assert.match(movies.title, /^Películas · Torrent Pro$/);
  assert.match(tv.title, /^Series · Torrent Pro$/);
  assert.match(anime.title, /^Anime · Torrent Pro$/);
  assert.equal(movies.querySelector('#catalog-title').textContent, 'Películas');
  assert.equal(tv.querySelector('#catalog-title').textContent, 'Series');
  assert.equal(anime.querySelector('#catalog-title').textContent, 'Anime');
  assert.equal(movies.body.dataset.mediaCategory, 'movies');
  assert.equal(tv.body.dataset.mediaCategory, 'tv');
  assert.equal(anime.body.dataset.mediaCategory, 'anime');
  assert.match(movies.querySelector('meta[name="description"]')?.getAttribute('content') || '', /películas/i);
  assert.match(tv.querySelector('meta[name="description"]')?.getAttribute('content') || '', /series/i);
  assert.match(anime.querySelector('meta[name="description"]')?.getAttribute('content') || '', /anime|animación/i);
  assert.equal(movies.querySelector('.category-tab.is-active')?.getAttribute('href'), '/movies');
  assert.equal(tv.querySelector('.category-tab.is-active')?.getAttribute('href'), '/tv');
  assert.equal(anime.querySelector('.category-tab.is-active')?.getAttribute('href'), '/anime');
  assert.match(movies.querySelector('#catalog-lead')?.textContent || '', /populares, próximos estrenos/);
  assert.match(tv.querySelector('#catalog-lead')?.textContent || '', /mejor valoradas/);
  assert.match(anime.querySelector('#catalog-lead')?.textContent || '', /animación/);
  assert.ok(anime.querySelector('link[href="/css/catalog-pages.css"]'), 'la hoja de las páginas de catálogo está enlazada');
  // Las tres rutas comparten la misma estructura: mismos IDs y mismas tarjetas.
  const ids = html => [...new JSDOM(html).window.document.querySelectorAll('[id]')].map(node => node.id).sort();
  assert.deepEqual(ids(moviesHtml), ids(tvHtml), 'mismos IDs en películas y series');
  assert.deepEqual(ids(moviesHtml), ids(animeHtml), 'mismos IDs en películas y anime');

  const [catalogJs, siteJs] = await Promise.all([
    readFile(new URL('../public/js/category-catalog.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/site.js', import.meta.url), 'utf8')
  ]);
  const shape = [];
  for (const [file, route, type, href, heroId] of [
    ['movies.html', '/movies', 'movie', '/torrent/movie/693134?auto=1', 693134],
    ['tv.html', '/tv', 'tv', '/torrent/tv/1396?auto=1&season=1&episode=1', 1396],
    ['anime.html', '/anime', 'tv', '/torrent/tv/1396?auto=1&season=1&episode=1', 1396]
  ]) {
    const html = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const dom = new JSDOM(html, { url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true });
    dom.window.fetch = async () => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => ({
        ok: true,
        sections: {
          popularMovies: type === 'movie' ? [movie] : [],
          popularTv: type === 'tv' ? [series] : [],
          popularAnime: type === 'tv' ? [series] : [],
          topRatedTv: type === 'tv' ? [series] : [],
          trending: [],
          trendingTv: []
        }
      })
    });
    dom.window.eval(siteJs);
    dom.window.eval(catalogJs);
    await new Promise(resolve => {
      const timer = setInterval(() => {
        if (dom.window.document.querySelector('.media-card')) { clearInterval(timer); resolve(); }
      }, 10);
      setTimeout(() => { clearInterval(timer); resolve(); }, 2000);
    });
    const doc = dom.window.document;
    const card = doc.querySelector('.media-card');
    assert.ok(card, `${route}: tarjeta pintada desde el HTML propio`);
    assert.equal(card.getAttribute('href'), href, `${route}: ficha limpia de su tipo`);
    // Destacado con fondo, como la portada de la referencia.
    assert.equal(doc.getElementById('catalog-hero').hidden, false, `${route}: destacado visible`);
    assert.match(doc.querySelector('.catalog-hero-title')?.textContent || '', type === 'movie' ? /Dune: Part Two/ : /Breaking Bad/);
    assert.ok(doc.querySelector('.catalog-hero-media img')?.getAttribute('src'), `${route}: fondo del destacado`);
    assert.equal(doc.querySelector('.catalog-hero-actions a')?.getAttribute('href'), href);
    assert.ok(doc.querySelector('.media-card-facts'), `${route}: año y valoración visibles en la tarjeta`);
    shape.push([card.className, [...card.querySelectorAll('span')].map(node => node.className).join(','), card.getAttribute('aria-label')?.replace(/^\w+/, 'Ver')]);
    assert.equal(doc.title, `${type === 'movie' ? 'Películas' : route === '/tv' ? 'Series' : 'Anime'} · Torrent Pro`);
    dom.window.close();
  }
  assert.equal(shape[0][0], shape[1][0], 'la misma clase de tarjeta en las tres rutas');
  assert.equal(shape[0][1], shape[1][1], 'la misma estructura interna de tarjeta');
  assert.equal(shape[2][1], shape[1][1], 'anime comparte la estructura de tarjeta de series');
});

test('movies?provider=8 pinta el catálogo de la plataforma pedido', async t => {
  const [html, catalogJs] = await Promise.all([
    readFile(new URL('../public/movies.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/category-catalog.js', import.meta.url), 'utf8')
  ]);
  const calls = [];
  const dom = new JSDOM(html, { url: 'https://app.example/movies?provider=8', runScripts: 'outside-only', pretendToBeVisual: true });
  const item = {
    id: 693134, type: 'movie', title: 'Dune: Part Two', rating: 8.1, year: 2024,
    date: '2024-03-01', overview: 'Paul Atreides se une a los Fremen.', posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg'
  };
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, type: 'movie', provider: 8, items: [item] }) };
  };
  dom.window.eval(catalogJs);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  for (let i = 0; i < 150 && !doc.querySelector('.media-card'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(doc.querySelector('.media-card'), 'tarjeta de la plataforma pintada');
  const catalogCall = calls.find(call => call.pathname === '/api/catalog');
  assert.equal(catalogCall.searchParams.get('provider'), '8');
  assert.equal(catalogCall.searchParams.get('type'), 'movie');
  assert.equal(doc.title, 'Netflix · Películas · Torrent Pro');
  assert.equal(doc.getElementById('catalog-title').textContent, 'Netflix en Películas');
  assert.match(doc.querySelector('.catalog-section h2')?.textContent || '', /Películas en Netflix/);
});

test('movies?genre=28 pinta el género pedido y las pastillas de género', async t => {
  const [html, catalogJs] = await Promise.all([
    readFile(new URL('../public/movies.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/category-catalog.js', import.meta.url), 'utf8')
  ]);
  const calls = [];
  const dom = new JSDOM(html, { url: 'https://app.example/movies?genre=28', runScripts: 'outside-only', pretendToBeVisual: true });
  const item = {
    id: 603, type: 'movie', title: 'The Matrix', rating: 8.3, year: 1999,
    date: '1999-03-31', overview: 'Neo descubre la verdad.', posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg'
  };
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, type: 'movie', genre: 28, items: [item] }) };
  };
  dom.window.eval(catalogJs);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  for (let i = 0; i < 150 && !doc.querySelector('.media-card'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(doc.querySelector('.media-card'), 'tarjeta del género pintada');
  const catalogCall = calls.find(call => call.pathname === '/api/catalog');
  assert.equal(catalogCall.searchParams.get('genre'), '28');
  assert.equal(doc.title, 'Acción · Películas · Torrent Pro');
  assert.equal(doc.getElementById('catalog-title').textContent, 'Acción en Películas');
  const pills = [...doc.querySelectorAll('#catalog-genres .catalog-genre-pill')];
  assert.ok(pills.length > 5, 'pastillas de géneros visibles');
  assert.equal(doc.getElementById('catalog-genres').hidden, false);
  const active = pills.find(pill => pill.classList.contains('is-active'));
  assert.equal(active?.textContent, 'Acción');
  assert.equal(active?.getAttribute('href'), '?genre=28');
});

test('la página de persona pinta biografía y créditos con enlaces a fichas', async t => {
  const [html, personJs] = await Promise.all([
    readFile(new URL('../public/person.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/person.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, { url: 'https://app.example/person/6384', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.fetch = async () => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => ({
      ok: true,
      person: {
        id: 6384, name: 'Keanu Reeves', profilePath: '/keanu.jpg', biography: 'Actor canadiense.',
        // Fallecimiento imposible a propósito: no debe rodar a marzo ni mostrarse.
        birthday: '1964-09-02', deathday: '2026-02-31', placeOfBirth: 'Beirut, Líbano', knownForDepartment: 'Acting',
        credits: [
          { id: 603, type: 'movie', title: 'The Matrix', year: 1999, date: '1999-03-31', posterPath: '/matrix.jpg', character: 'Neo' },
          { id: 1396, type: 'tv', title: 'Serie derivada', year: 2020, date: '2020-01-01', posterPath: null, character: null }
        ]
      }
    })
  });
  dom.window.eval(personJs);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  for (let i = 0; i < 150 && !doc.querySelector('.media-card'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(doc.title, 'Keanu Reeves · Torrent Pro');
  assert.equal(doc.getElementById('person-name').textContent, 'Keanu Reeves');
  assert.match(doc.querySelector('.person-photo')?.getAttribute('src') || '', /\/t\/p\/w500\/keanu\.jpg/);
  assert.match(doc.querySelector('.person-facts')?.textContent || '', /Beirut, Líbano/);
  assert.match(doc.querySelector('.person-facts')?.textContent || '', /Actuación/);
  assert.doesNotMatch(doc.querySelector('.person-facts')?.textContent || '', /Fallecimiento/, 'la fecha imposible se omite entera, no se rueda a marzo');
  assert.equal(doc.getElementById('person-bio').hidden, false);
  const cards = [...doc.querySelectorAll('#person-credits .media-card')];
  assert.equal(cards.length, 2);
  assert.equal(cards[0].getAttribute('href'), '/torrent/movie/603?auto=1');
  assert.equal(cards[1].getAttribute('href'), '/torrent/tv/1396?auto=1&season=1&episode=1');
  assert.match(cards[0].textContent, /Neo/);
});

test('la portada enlaza las plataformas con sus catálogos por servicio', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  const section = doc.getElementById('cat-plataformas');
  assert.ok(section, 'la sección Plataformas existe en la portada');
  const links = [...section.querySelectorAll('a.platform-chip')].map(link => [link.getAttribute('href'), link.textContent.trim()]);
  assert.deepEqual(links[0], ['/movies?provider=8', 'Netflix']);
  assert.ok(links.some(([href]) => href === '/movies?provider=337'), 'Disney+ enlaza a su catálogo');
  assert.ok(links.some(([href]) => href === '/movies?provider=9'), 'Prime Video enlaza a su catálogo');
  assert.ok(links.some(([href, text]) => href === '/anime' && /Crunchyroll/.test(text)), 'Crunchyroll enlaza al anime');
});

test('la portada tiene filas Popular en Netflix y Disney+ con Ver todo a su catálogo', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  for (const [id, href, title] of [
    ['cat-netflix', '/movies?provider=8', 'Popular en Netflix'],
    ['cat-disneyplus', '/movies?provider=337', 'Popular en Disney+']
  ]) {
    const section = doc.getElementById(id);
    assert.ok(section, `${id} existe`);
    assert.equal(doc.getElementById(`${id}-title`)?.textContent, title);
    assert.equal(section.querySelector('.row-seeall')?.getAttribute('href'), href, `${id}: Ver todo al catálogo de la plataforma`);
    assert.ok(section.querySelector('.row-track'), `${id}: tiene pista de tarjetas`);
  }
});

test('el respaldo TMDB no duplica la barra antes del archivo de imagen', async t => {
  const { doc, waitFor } = await boot(t);
  await waitFor(() => doc.querySelector('#hero-track .hero-bg')?.getAttribute('src'), 'backdrop del hero');
  const image = doc.querySelector('#hero-track .hero-bg');
  image.onerror();
  assert.equal(
    image.getAttribute('src'),
    'https://image.tmdb.org/t/p/w1280/backdrop-1579433.jpg',
    'la ruta de TMDB ya trae su propia barra inicial'
  );
});

test('la portada es un escaparate: tendencias primero y cada fila con su Ver todo', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;

  // Orden editorial: primero lo que se está viendo, después el resto.
  const order = [...doc.querySelectorAll('#catalog-rows > .catalog-row')].map(section => section.id);
  assert.deepEqual(order, [
    'cat-tendencias', 'cat-peliculas', 'cat-series', 'cat-anime', 'cat-proximos',
    'cat-cines', 'cat-emision', 'cat-aclamadas',
    'cat-top10', 'cat-plataformas', 'cat-netflix', 'cat-disneyplus', 'cat-milista', 'cat-recientes'
  ]);
  assert.equal(doc.querySelectorAll('#catalog-rows > .catalog-row').length, 14, 'ninguna fila se pierde en el reordenado');

  // Cada fila editorial enlaza a un catálogo que existe y lo dice igual.
  for (const [id, href] of [
    ['cat-tendencias', '/catalog'],
    ['cat-peliculas', '/movies'],
    ['cat-series', '/tv'],
    ['cat-anime', '/anime'],
    ['cat-proximos', '/movies'],
    ['cat-cines', '/movies'],
    ['cat-emision', '/tv'],
    ['cat-aclamadas', '/movies']
  ]) {
    const section = doc.getElementById(id);
    const link = section.querySelector('.row-head .row-seeall');
    assert.ok(link, `${id}: Ver todo en la cabecera`);
    assert.equal(link.textContent.trim(), 'Ver todo');
    assert.equal(link.getAttribute('href'), href, `${id}: destino real`);
    assert.equal(section.querySelector('.row-head .row-count') !== null, true, `${id}: conserva el recuento`);
  }
});

test('las tarjetas anchas muestran su acción sin pasar el ratón', async () => {
  const catalogCss = await readFile(new URL('../public/css/catalog.css', import.meta.url), 'utf8');
  const cta = /\n\.card-cta \{[^}]*\}/s.exec(catalogCss)?.[0] || '';
  assert.match(cta, /opacity:\s*1;/, 'la acción se ve en reposo');
  assert.doesNotMatch(cta, /transform:\s*translateY/, 'ya no espera al hover para aparecer');
  assert.match(catalogCss, /\.card:hover \.card-cta,[\s\S]*?\.card:focus-visible \.card-cta \{ color: #fff; \}/, 'el hover sólo refuerza');
  const seeall = /\n\.row-seeall \{[^}]*\}/s.exec(catalogCss)?.[0] || '';
  assert.match(seeall, /border-radius:\s*999px;/, 'Ver todo es una píldora');
  assert.match(catalogCss, /\.row-seeall::after \{ content: "→";/, 'con flecha, sin imágenes');
  assert.match(catalogCss, /@media \(hover: none\) \{\s*\.row-seeall \{ min-height: 40px;/, 'objetivo táctil cómodo');
});

test('Series al día: la tarjeta enseña el último episodio y enlaza a él', async t => {
  const { doc, waitFor } = await boot(t);
  await waitFor(() => doc.querySelectorAll('#cat-emision .card').length === 2, 'fila Series al día');

  const [first, second] = [...doc.querySelectorAll('#cat-emision .card')];
  assert.match(first.textContent, /T2 E3/, 'código de temporada y episodio');
  assert.match(first.textContent, /28 dic 2026/, 'fecha de emisión del episodio');
  assert.doesNotMatch(first.textContent, /En cartelera/, 'la tarjeta del episodio no arrastra la fila de cines');
  assert.equal(
    first.getAttribute('href'),
    '/torrent/tv/21?auto=1&season=2&episode=3',
    'el enlace abre ese episodio, no el primero de la temporada'
  );
  assert.equal(second.getAttribute('href'), '/torrent/tv/22?auto=1&season=1&episode=12');
  assert.equal(doc.querySelector('#cat-emision .row-count').textContent, '2');
});

test('En cartelera usa la lista de TMDb de cines y aclamadas la de mejor valoradas', async t => {
  const { doc, waitFor } = await boot(t);
  await waitFor(() => doc.querySelectorAll('#cat-cines .card').length === 4, 'fila En cines');
  assert.equal(doc.querySelectorAll('#cat-aclamadas .card').length, 4, 'fila Aclamadas');
  assert.equal(doc.querySelector('#cat-cines .row-count').textContent, '4');
  assert.match(doc.querySelector('#cat-cines .card').textContent, /En cartelera/);
  assert.match(doc.querySelector('#cat-aclamadas .card').textContent, /Aclamada/);
});

test('una fila sin tarjetas no se revela al filtrar: nunca asoma la cabecera con «–»', async t => {
  const [html, searchScript, catalogScript] = await Promise.all([
    htmlPromise,
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/catalog.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  // Catálogo caído: ninguna fila llega a tener tarjetas.
  dom.window.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) });
  dom.window.eval(searchScript);
  dom.window.eval(catalogScript);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });
  const doc = dom.window.document;
  // Se espera al fallo real del catálogo: hasta entonces las filas muestran
  // esqueletos de carga, que sí deben verse.
  for (let i = 0; i < 100 && !doc.querySelector('.catalog-unavailable'); i++) await delay(10);
  assert.ok(doc.querySelector('.catalog-unavailable'), 'el catálogo avisa del fallo');
  // Las filas estáticas (Plataformas) no tienen pista y no dependen del catálogo.
  const rows = [...doc.querySelectorAll('.catalog-row')]
    .filter(row => row.querySelector('.row-track, .top10-track, .recent-track'));
  assert.ok(rows.length > 0, 'la portada declara sus filas');
  for (const filter of ['movie', 'series', 'all']) {
    doc.querySelector(`.catalog-tab[data-filter="${filter}"]`).click();
    for (const row of rows) {
      assert.equal(row.hidden, true, `${row.id} sigue oculta con el filtro «${filter}»`);
    }
  }
});

test('la ficha no publica filas de catálogo vacías: allí el catálogo ni se carga', async t => {
  const [html, searchScript, catalogScript] = await Promise.all([
    htmlPromise,
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/catalog.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, {
    url: 'https://app.example/torrent/movie/693134',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url.pathname);
    return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
  };
  dom.window.eval(searchScript);
  dom.window.eval(catalogScript);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });
  const doc = dom.window.document;
  assert.equal(calls.includes('/api/catalog'), false, 'la portada no pide el catálogo desde la ficha');
  for (const row of doc.querySelectorAll('.catalog-row')) {
    if (!row.querySelector('.row-track, .top10-track, .recent-track')) continue;
    assert.equal(row.hidden, true, `${row.id} no asoma vacía en la ficha`);
  }
  // Las filas estáticas (Plataformas) siguen a la vista: no dependen del catálogo.
  assert.equal(doc.getElementById('cat-plataformas').hidden, false);
});

test('la X del historial quita un título y la fila se queda coherente', async t => {
  const { doc, waitFor } = await boot(t);
  const store = doc.defaultView.localStorage;
  store.setItem('tp-recent-works-v1', JSON.stringify([
    { t: 'Dune: Part Two', type: 'movie', y: 2024, tmdb: 693134, poster: 'https://openposterdb.com/x/tmdb/poster-default/movie-693134.jpg' },
    { t: 'Breaking Bad', type: 'series', y: 2008, tmdb: 1396 }
  ]));
  doc.defaultView.dispatchEvent(new doc.defaultView.CustomEvent('tp:recent'));
  const section = doc.getElementById('cat-recientes');
  await waitFor(() => section.hidden === false && section.querySelectorAll('.card').length === 2, 'historial con dos obras');

  const rows = [...section.querySelectorAll('.row-track > li')];
  const remove = rows[0].querySelector('.card-remove');
  assert.ok(remove, 'cada tarjeta del historial lleva su X');
  assert.equal(remove.tagName, 'BUTTON');
  assert.equal(remove.getAttribute('aria-label'), 'Quitar Dune: Part Two del historial');
  assert.equal(remove.title, 'Quitar Dune: Part Two del historial');
  // La X es hermana del enlace, nunca un control dentro de otro control.
  assert.equal(rows[0].querySelector('a .card-remove'), null);
  assert.equal(rows[0].querySelector('a')?.getAttribute('href'), '/torrent/movie/693134?auto=1');

  remove.click();
  await waitFor(() => section.querySelectorAll('.card').length === 1, 'queda una obra');
  assert.equal(section.querySelector('.row-count').textContent, '1');
  assert.equal(section.querySelector('.card-title').textContent, 'Breaking Bad');
  assert.deepEqual(JSON.parse(store.getItem('tp-recent-works-v1')).map(entry => entry.tmdb), [1396]);
  // El foco no se pierde con el botón: cae en la tarjeta que ocupó el hueco.
  assert.equal(doc.activeElement, section.querySelector('.card'), 'el foco sigue en la fila');

  section.querySelector('.card-remove').click();
  await waitFor(() => section.hidden === true, 'sin historial la fila se oculta');
  assert.equal(section.querySelector('.row-count').textContent, '–');
  assert.deepEqual(JSON.parse(store.getItem('tp-recent-works-v1')), []);
});

test('la X de Mi lista quita la obra guardada sin abrir la ficha', async t => {
  const { doc, waitFor } = await boot(t);
  const store = doc.defaultView.localStorage;
  store.setItem('tp:watchlist', JSON.stringify([
    { tmdb: 603, type: 'movie', title: 'The Matrix', year: 1999, poster: '' },
    { tmdb: 1396, type: 'series', title: 'Breaking Bad', year: 2008, poster: '' }
  ]));
  doc.defaultView.dispatchEvent(new doc.defaultView.StorageEvent('storage', { key: 'tp:watchlist' }));
  const section = doc.getElementById('cat-milista');
  await waitFor(() => section.hidden === false && section.querySelectorAll('.card').length === 2, 'Mi lista con dos obras');
  const remove = section.querySelector('.card-remove');
  assert.equal(remove.getAttribute('aria-label'), 'Quitar The Matrix de Mi lista');
  remove.click();
  await waitFor(() => section.querySelectorAll('.card').length === 1, 'queda una guardada');
  assert.equal(section.querySelector('.card-title').textContent, 'Breaking Bad');
  assert.deepEqual(JSON.parse(store.getItem('tp:watchlist')).map(entry => entry.tmdb), [1396]);
});
