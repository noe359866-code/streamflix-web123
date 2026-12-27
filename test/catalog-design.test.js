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
  const sections = { trending, popularMovies, topRatedTv, upcoming };
  return { ok: true, source: 'tmdb', hero: trending.slice(0, 5), sections };
}

async function boot(t) {
  const [html, searchScript, catalogScript] = await Promise.all([
    htmlPromise,
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8'),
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

test('la portada copia la estructura de referencia: hero en carrusel y filas con conteo', async () => {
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
  assert.ok(doc.querySelector('.catalog-tabs'), 'pestañas de categoría tipo Youplex');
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

test('el catálogo pinta el hero y las filas 15/20/20/20 con tarjetas anchas y de póster', async t => {
  const { doc, waitFor } = await boot(t);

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

  const poster = doc.querySelector('#cat-tendencias .card--poster img');
  assert.match(poster.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/poster-default\//, 'póster: OpenPosterDB primero, TMDB w500 de respaldo');
  const wide = doc.querySelector('#cat-tendencias .card--wide img');
  assert.match(wide.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/backdrop-default\//, 'ancha: OpenPosterDB primero, TMDB w780 de respaldo');
});

test('pulsar una tarjeta de película rellena el buscador y busca por su ID de TMDb', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-peliculas .card')].some(b => b.getAttribute('aria-label')?.includes('Dune: Part Two')), 'tarjeta Dune desde la API');
  const card = [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two'));
  assert.ok(card, 'tarjeta Dune: Part Two');
  card.click();
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda tras pulsar la tarjeta');
  const url = calls.find(call => call.pathname === '/api/torrent-search');
  assert.equal(url.pathname, '/api/torrent-search');
  assert.equal(url.searchParams.get('tmdb'), '693134');
  assert.equal(url.searchParams.get('type'), 'movie');
  assert.equal(url.searchParams.get('name'), 'Dune: Part Two');
  assert.equal(doc.getElementById('ts-name').value, 'Dune: Part Two');
  assert.equal(doc.getElementById('ts-tmdb').value, '693134');
  assert.equal(doc.getElementById('ts-episode-fields').hidden, true);
});

test('pulsar una tarjeta de serie fija tipo serie y temporada/episodio 1', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-series .card')].some(b => b.getAttribute('aria-label')?.includes('Breaking Bad')), 'tarjeta Breaking Bad desde la API');
  const card = [...doc.querySelectorAll('#cat-series .card')].find(b => b.getAttribute('aria-label').includes('Breaking Bad'));
  assert.ok(card, 'tarjeta Breaking Bad');
  card.click();
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda de la serie');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('type'), 'series');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('tmdb'), '1396');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('season'), '1');
  assert.equal(calls.find(call => call.pathname === '/api/torrent-search').searchParams.get('episode'), '1');
  assert.equal(doc.getElementById('ts-episode-fields').hidden, false);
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

test('fusión de referencias: Top 10, proveedores, estreno en próximos y seguir explorando', async t => {
  const { doc, calls, waitFor } = await boot(t);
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
  assert.match(doc.querySelector('#cat-proximos .card-releasebadge')?.textContent || '', /^Estreno 15 ene$/, 'próximos estrenos: insignia de estreno');
  assert.ok(doc.querySelector('#hero-track .hero-bg'), 'hero con backdrop a sangre completa');
  assert.equal(doc.querySelector('#hero-track .hero-poster'), null, 'el póster no reduce el hero');
  assert.equal(doc.querySelectorAll('#hero-track .hero-provider').length, 0, 'los proveedores no se duplican en el hero');
  assert.equal(doc.querySelectorAll('#provider-track .provider-tile').length, 2, 'fila compacta de proveedores');
  assert.match(doc.querySelector('#provider-track .provider-logo')?.getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w154\/netflix-logo\.png/, 'logo TMDB del proveedor');
  assert.match(doc.querySelector('#hero-track .hero-logo')?.getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w500\/mission-cross-logo\.jpg/, 'logo del título en el hero cuando TMDB lo trae');
  assert.ok(doc.querySelector('#hero-track .hero-title')?.classList.contains('sr-only'), 'el título de texto queda para lectores cuando hay logo');

  // Seguir explorando: al buscar una obra desde una tarjeta queda guardada
  // en este dispositivo, y su tarjeta vuelve a lanzar la búsqueda exacta.
  await waitFor(() => [...doc.querySelectorAll('#cat-peliculas .card')].some(b => b.getAttribute('aria-label')?.includes('Dune: Part Two')), 'tarjeta Dune');
  [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two')).click();
  await waitFor(
    () => doc.getElementById('cat-recientes').hidden === false
      && (doc.querySelector('#cat-recientes .card-title')?.textContent || '').includes('Dune: Part Two'),
    'historial tras buscar la obra'
  );
  const searchesBefore = calls.filter(call => call.pathname === '/api/torrent-search').length;
  doc.querySelector('#cat-recientes .card').click();
  await waitFor(() => calls.filter(call => call.pathname === '/api/torrent-search').length > searchesBefore, 'búsqueda desde el historial');
  const lastSearch = calls.filter(call => call.pathname === '/api/torrent-search').at(-1);
  assert.equal(lastSearch.searchParams.get('tmdb'), '693134', 'el historial rebusca por su ID de TMDb');
});

test('la navegación móvil marca la sección seleccionada', async t => {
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

test('tocar el póster: la sinopsis de la tarjeta se pinta al instante y los torrents llegan solos debajo', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-peliculas .card')].some(b => b.getAttribute('aria-label')?.includes('Dune: Part Two')), 'tarjeta Dune');
  const card = [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two'));
  card.click();

  // Sin esperar a la red: la ficha ya está pintada con los datos de la tarjeta.
  assert.equal(doc.getElementById('ts-work').hidden, false, 'ficha visible al tocar el póster');
  assert.match(doc.getElementById('ts-work-title').textContent, /Dune: Part Two/);
  assert.match(doc.getElementById('ts-work-desc').textContent, /Sinopsis de Dune: Part Two/, 'sinopsis inmediata desde la tarjeta');
  assert.match(doc.getElementById('ts-work-poster').getAttribute('src') || '', /^https:\/\/openposterdb\.com\//, 'póster inmediato desde OpenPosterDB');
  assert.ok(doc.querySelector('.ts-loading'), 'los torrents se están buscando debajo de la sinopsis');

  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search' && call.searchParams.get('tmdb') === '693134'), 'búsqueda automática de torrents');
  // La ficha del servidor de prueba viene sin sinopsis: se conserva la de la tarjeta.
  await waitFor(() => (doc.getElementById('ts-status').textContent || '').includes('Sin torrents encontrados'), 'respuesta del servidor');
  assert.match(doc.getElementById('ts-work-desc').textContent, /Sinopsis de Dune: Part Two/, 'la sinopsis se conserva tras la respuesta');
  assert.equal(doc.querySelector('.ts-loading'), null, 'sin fila de carga huérfana al terminar');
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
