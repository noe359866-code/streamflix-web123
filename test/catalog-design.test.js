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

  const poster = doc.querySelector('#cat-tendencias .card--poster img');
  assert.match(poster.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/poster-default\//, 'póster: OpenPosterDB primero, TMDB w500 de respaldo');
  const wide = doc.querySelector('#cat-tendencias .card--wide img');
  assert.match(wide.src, /^https:\/\/openposterdb\.com\/[^/]+\/tmdb\/backdrop-default\//, 'ancha: OpenPosterDB primero, TMDB w780 de respaldo');
});

test('pulsar una tarjeta de película abre su ficha sin buscar torrents', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-peliculas .card')].some(b => b.getAttribute('aria-label')?.includes('Dune: Part Two')), 'tarjeta Dune desde la API');
  const card = [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two'));
  assert.ok(card, 'tarjeta Dune: Part Two');
  assert.equal(card.tagName, 'A');
  assert.equal(card.getAttribute('href'), '/torrent/movie/693134');
  const activity = observeSearchActivity(doc);
  assert.equal(clickWithoutNavigation(card), false, 'la navegación no es cancelada por el catálogo');
  await assertNoTorrentSearch(calls, activity);
  assert.equal(doc.defaultView.location.pathname, '/', 'no se reescribe la URL con replaceState');
  assert.equal(doc.getElementById('ts-work').hidden, true, 'no se baja a la ficha instantánea del buscador');

  const heroMore = doc.querySelector('#hero-track .hero-more');
  assert.equal(heroMore.getAttribute('href'), '/torrent/movie/1579433');
  assert.equal(clickWithoutNavigation(heroMore), false, '«Ver ficha» del hero conserva su enlace');
  await assertNoTorrentSearch(calls, activity);
});

test('pulsar una tarjeta de serie abre su ficha sin buscar torrents', async t => {
  const { doc, calls, waitFor } = await boot(t);
  await waitFor(() => [...doc.querySelectorAll('#cat-series .card')].some(b => b.getAttribute('aria-label')?.includes('Breaking Bad')), 'tarjeta Breaking Bad desde la API');
  const card = [...doc.querySelectorAll('#cat-series .card')].find(b => b.getAttribute('aria-label').includes('Breaking Bad'));
  assert.ok(card, 'tarjeta Breaking Bad');
  assert.equal(card.tagName, 'A');
  assert.equal(card.getAttribute('href'), '/torrent/tv/1396');
  const activity = observeSearchActivity(doc);
  assert.equal(clickWithoutNavigation(card), false);
  await assertNoTorrentSearch(calls, activity);
  assert.equal(doc.defaultView.location.pathname, '/');
  assert.equal(doc.getElementById('ts-episode-fields').hidden, true, 'no se configura una búsqueda de episodio');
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

  // Seguir explorando conserva la identidad TMDb y también abre la ficha;
  // no hace falta una búsqueda previa para comprobar este enlace.
  doc.defaultView.localStorage.setItem('tp-recent-works-v1', JSON.stringify([{
    t: 'Dune: Part Two', type: 'movie', y: 2024, tmdb: 693134,
    poster: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-693134.jpg'
  }]));
  doc.defaultView.dispatchEvent(new doc.defaultView.CustomEvent('tp:recent'));
  await waitFor(() => doc.getElementById('cat-recientes').hidden === false
    && (doc.querySelector('#cat-recientes .card-title')?.textContent || '').includes('Dune: Part Two'), 'historial local');
  const recent = doc.querySelector('#cat-recientes .card');
  assert.equal(recent.tagName, 'A');
  assert.equal(recent.getAttribute('href'), '/torrent/movie/693134');
  const activity = observeSearchActivity(doc);
  assert.equal(clickWithoutNavigation(recent), false);
  await assertNoTorrentSearch(calls, activity);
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
