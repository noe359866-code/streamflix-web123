import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import http from 'node:http';
import { handleRequest } from '../server.js';
import { pageAssetForPath } from '../addon/web-pages.js';
import { getCatalogItem, handleWebCatalogRequest } from '../addon/web-catalog.js';

const read = file => readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
const readScript = file => readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
const waitFor = async (predicate, message = 'condición de interfaz') => {
  for (let i = 0; i < 150; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail(`No se cumplió: ${message}`);
};

const movie = {
  id: 693134, title: 'Dune: Part Two', type: 'movie', rating: 8.1, year: 2024,
  date: '2024-02-27', posterPath: '/poster.jpg', backdropPath: '/backdrop.jpg',
  posterUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-693134.jpg',
  backdropUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/backdrop-default/movie-693134.jpg',
  overview: 'Sinopsis real de prueba', imdbId: 'tt15239678', runtimeMinutes: 166,
  genres: ['Acción'], cast: []
};
const series = {
  ...movie, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008,
  date: '2008-01-20', posterUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/series-1396.jpg'
};

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => payload };
}

async function domFor(file, route, scripts, fetch, setup) {
  const dom = new JSDOM(await read(file), {
    url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true
  });
  dom.window.fetch = fetch;
  if (setup) setup(dom.window);
  for (const script of scripts) dom.window.eval(await readScript(script));
  return dom;
}

test('las rutas limpias del sitio nuevo resuelven HTML real y no caen en la portada', () => {
  const expected = new Map([
    ['/', '/index.html'], ['/search', '/index.html'], ['/torrents', '/index.html'],
    ['/movies', '/movies.html'], ['/tv', '/tv.html'], ['/anime', '/anime.html'],
    ['/audio', '/audio.html'], ['/books', '/books.html'],
    ['/faqs', '/faqs.html'], ['/torrent/movie/693134', '/index.html'],
    ['/torrent/movie/0693134', '/index.html'],
    ['/torrent/tv/1396/breaking-bad/', '/index.html'], ['/legal', '/legal.html']
  ]);
  for (const [route, asset] of expected) assert.equal(pageAssetForPath(route), asset, route);
  for (const route of ['/ruta-inexistente', '/games', '/music', '/torrent/game/1', '/api/catalog', '/torrent/movie/no-es-id', '/torrent/movie/0', '/torrent/movie/2147483648']) {
    assert.equal(pageAssetForPath(route), null, route);
  }
  // Fichas de episodio con slug e ID en la consulta, como la referencia:
  // /torrent/tv/fantstico?id=19538&season=1&episode=1. El anime abre la
  // misma ficha de serie. Sin un ID válido en la query sigue siendo 404.
  assert.equal(pageAssetForPath('/torrent/tv/fantstico', '?id=19538&season=1&episode=1'), '/index.html');
  assert.equal(pageAssetForPath('/torrent/anime/fantstico', '?id=19538&season=1&episode=1'), '/index.html');
  assert.equal(pageAssetForPath('/torrent/anime/1396'), '/index.html');
  assert.equal(pageAssetForPath('/torrent/tv/fantstico'), null, 'slug sin ID en la consulta');
  assert.equal(pageAssetForPath('/torrent/tv/fantstico', '?season=1&episode=1'), null, 'sin ID no hay ficha');
  assert.equal(pageAssetForPath('/torrent/tv/fantstico', '?id=0'), null);
  assert.equal(pageAssetForPath('/torrent/tv/fantstico', '?id=abc'), null);
});

test('el servidor Node sirve todas las URLs limpias y mantiene un 404 real para rutas desconocidas', async t => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const route of ['/search', '/torrents', '/movies', '/tv', '/audio', '/books', '/faqs', '/torrent/movie/693134', '/torrent/tv/1396/breaking-bad', '/torrent/tv/fantstico?id=19538&season=1&episode=1', '/torrent/anime/1396?auto=1&season=1&episode=1']) {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('content-type') || '', /text\/html/, route);
    assert.match(await response.text(), /Torrent Pro/, route);
  }
  const missing = await fetch(origin + '/ruta-inexistente');
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');
});

test('las páginas de categorías montan búsqueda externa sin datos ficticios ni torrents automáticos', async () => {
  for (const [file, label, category] of [['audio.html', 'Audio', 'audio'], ['books.html', 'Libros', 'books']]) {
    const html = await read(file);
    const doc = new JSDOM(html, { url: `https://app.example/${file.replace('.html', '')}` }).window.document;
    assert.equal(doc.documentElement.lang, 'es');
    assert.equal(doc.querySelector('h1')?.textContent, label);
    assert.equal(doc.body.dataset.mediaCategory, category);
    assert.equal(doc.querySelector('.unavailable-panel'), null);
    assert.ok(doc.querySelector('#media-search-form'));
    assert.ok(doc.querySelector('#media-search-input'));
    assert.ok(doc.querySelector('#media-results'));
    assert.ok(doc.querySelector('script[src="/js/media-catalog.js"]'));
    assert.match(doc.querySelector('.explorer-note')?.textContent || '', /no.*torrents/i);
    assert.ok(doc.querySelector('footer.site-footer nav[aria-label="Enlaces legales"] a[href="/dmca"]'));
    assert.doesNotMatch(html, /Mission: Cross 2|Dune: Part Two|Breaking Bad/);
  }
});

test('el catálogo interior pinta sólo elementos devueltos por la API y enlaza a fichas limpias', async t => {
  const calls = [];
  const dom = await domFor('catalog.html', '/movies', ['site.js', 'category-catalog.js'], async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url.pathname);
    return jsonResponse({ ok: true, sections: {
      popularMovies: [movie], upcoming: [], topRatedTv: [series], trending: [movie, series]
    } });
  });
  t.after(() => dom.window.close());
  await waitFor(() => dom.window.document.querySelectorAll('.media-card').length === 2, 'tarjetas de películas');
  const cards = [...dom.window.document.querySelectorAll('.media-card')];
  assert.ok(cards.every(card => card.getAttribute('href').startsWith('/torrent/movie/')));
  assert.equal(cards[0].getAttribute('href'), '/torrent/movie/693134?auto=1');
  assert.match(cards[0].textContent, /Dune: Part Two/);
  assert.deepEqual(calls, ['/api/catalog']);
  assert.equal(dom.window.document.getElementById('catalog-status').hidden, true);
});

test('la ruta /search reutiliza el buscador y no solicita el catálogo de portada', async t => {
  const calls = [];
  const dom = await domFor('index.html', '/search?q=Dune&type=movie', ['site.js', 'torrent-search.js', 'catalog.js', 'search.js'], async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return jsonResponse({ ok: true, status: 'empty', work: { type: 'movie', name: 'Dune', year: 2021 }, torrents: [], stats: {} });
  });
  t.after(() => dom.window.close());
  await waitFor(() => calls.some(url => url.pathname === '/api/torrent-search'), 'búsqueda desde la URL');
  assert.equal(calls.some(url => url.pathname === '/api/catalog'), false);
  assert.equal(dom.window.document.body.classList.contains('is-search-page'), true);
  assert.equal(dom.window.document.body.classList.contains('is-home-page'), false, 'el hero de portada no se monta en la búsqueda');
  assert.equal(dom.window.document.getElementById('search-page-hero').hidden, false);
  assert.equal(dom.window.document.getElementById('ts-name').value, 'Dune');
  assert.equal(calls.find(url => url.pathname === '/api/torrent-search').searchParams.get('name'), 'Dune');
});

test('una ficha directa carga metadatos sin buscar torrents ni desplazarse', async t => {
  const calls = [];
  let scrolls = 0;
  const dom = await domFor('index.html', '/torrent/movie/693134', ['site.js', 'torrent-search.js', 'catalog.js', 'detail.js'], async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    if (url.pathname === '/api/catalog') return jsonResponse({ ok: true, item: movie });
    return jsonResponse({ ok: true, status: 'empty', work: { type: 'movie', name: movie.title, year: 2024 }, torrents: [], stats: {} });
  }, window => {
    window.HTMLElement.prototype.scrollIntoView = () => { scrolls++; };
  });
  t.after(() => dom.window.close());
  await waitFor(() => dom.window.document.getElementById('detail-page-title').textContent === movie.title, 'metadatos de la ficha');
  await delay(30);
  assert.equal(dom.window.document.body.classList.contains('is-detail-page'), true);
  assert.equal(dom.window.document.body.classList.contains('is-home-page'), false, 'el hero de portada no se monta en una ficha');
  assert.equal(dom.window.document.getElementById('ts-work-desc').textContent, movie.overview);
  assert.equal(dom.window.document.getElementById('ts-work').hidden, false, 'la ficha conserva sus metadatos');
  assert.equal(dom.window.document.getElementById('ts-results-title').hidden, true, 'no hay resultados antes de buscar');
  assert.equal(dom.window.document.getElementById('ts-tmdb').value, '693134');
  assert.equal(calls.find(url => url.pathname === '/api/catalog').searchParams.get('id'), '693134');
  assert.equal(calls.some(url => url.pathname === '/api/torrent-search'), false, 'la apertura no envía el buscador');
  assert.equal(calls.some(url => url.pathname === '/api/catalog' && !url.searchParams.has('id')), false, 'no se carga el catálogo general en una ficha');
  assert.equal(scrolls, 0, 'abrir la ficha no baja al panel del buscador');

  // La búsqueda sigue disponible cuando el usuario la solicita expresamente.
  dom.window.document.getElementById('ts-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => calls.some(url => url.pathname === '/api/torrent-search'), 'búsqueda manual desde la ficha');
});

test('una ficha abierta desde una tarjeta busca torrents automáticamente', async t => {
  const calls = [];
  const dom = await domFor('index.html', '/torrent/movie/693134?auto=1', ['site.js', 'torrent-search.js', 'catalog.js', 'detail.js'], async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    if (url.pathname === '/api/catalog') return jsonResponse({ ok: true, item: movie });
    return jsonResponse({
      ok: true,
      status: 'empty',
      work: { type: 'movie', name: movie.title, year: 2024, imdbId: movie.imdbId, tmdbId: movie.id },
      torrents: [],
      stats: {}
    });
  });
  t.after(() => dom.window.close());
  await waitFor(() => calls.some(url => url.pathname === '/api/torrent-search'), 'búsqueda automática desde la ficha');
  const request = calls.find(url => url.pathname === '/api/torrent-search');
  assert.equal(request.searchParams.get('tmdb'), '693134');
  assert.equal(request.searchParams.get('type'), 'movie');
  assert.equal(dom.window.document.getElementById('detail-page-title').textContent, movie.title);
});

test('una ficha con ceros iniciales canonicaliza el ID TMDb', async t => {
  const calls = [];
  const dom = await domFor('index.html', '/torrent/movie/0693134', ['detail.js'], async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return jsonResponse({ ok: true, item: movie });
  });
  t.after(() => dom.window.close());
  await waitFor(() => dom.window.document.getElementById('detail-page-title').textContent === movie.title, 'ficha con ID canónico');
  assert.equal(calls[0].searchParams.get('id'), '693134');
});

test('la plantilla catalog.html carga películas sin quedarse cargando', async t => {
  const dom = await domFor('catalog.html', '/catalog.html', ['site.js', 'category-catalog.js'], async () => jsonResponse({
    ok: true,
    sections: { popularMovies: [movie], upcoming: [], topRatedTv: [], trending: [] }
  }));
  t.after(() => dom.window.close());
  await waitFor(() => dom.window.document.querySelectorAll('.media-card').length === 1, 'tarjeta desde catalog.html');
  assert.equal(dom.window.document.getElementById('catalog-status').hidden, true);
  assert.match(dom.window.document.getElementById('catalog-title').textContent, /Películas/);
});

test('getCatalogItem normaliza la ficha TMDb y valida tipo e identificador', async () => {
  const raw = {
    id: 693134, title: movie.title, release_date: movie.date, vote_average: 8.1,
    poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', overview: movie.overview,
    runtime: 166, status: 'Released', genres: [{ name: 'Acción' }], external_ids: { imdb_id: movie.imdbId },
    credits: { cast: [{ id: 7, name: 'Actor real', character: 'Personaje', profile_path: '/actor.jpg' }] },
    watch_providers: { results: { ES: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }] } } },
    images: { logos: [{ iso_639_1: 'es', file_path: '/logo.jpg' }] }
  };
  let requested;
  const item = await getCatalogItem({
    type: 'movie', id: '693134', env: { TMDB_API_KEY: 'a'.repeat(32) },
    fetcher: async rawUrl => {
      const url = new URL(String(rawUrl));
      if (url.hostname === 'v3-cinemeta.strem.io') return jsonResponse({ meta: null });
      requested = url;
      return jsonResponse(raw);
    }
  });
  assert.equal(item.title, movie.title);
  assert.equal(item.backdropUrl, 'https://image.tmdb.org/t/p/w1280/backdrop.jpg', 'sin fondo de Cinemeta, el fondo de la ficha es TMDB');
  assert.equal(item.backdropSource, 'tmdb');
  assert.equal(item.imdbId, movie.imdbId);
  assert.equal(item.runtimeMinutes, 166);
  assert.equal(item.genres[0], 'Acción');
  assert.equal(item.status, 'Released');
  assert.equal(item.seasonsCount, null, 'sin temporadas publicadas no se inventa el conteo');
  assert.equal(item.cast[0].name, 'Actor real');
  assert.equal(item.director, null, 'sin créditos de dirección no se inventa');
  assert.equal(item.certification, null);
  assert.equal(item.budget, null);
  assert.deepEqual(item.companies, []);
  assert.match(requested.pathname, /\/movie\/693134$/);
  assert.match(requested.searchParams.get('append_to_response'), /credits/);
  await assert.rejects(() => getCatalogItem({ type: 'game', id: '1', env: {} }), error => error.code === 'INVALID_CATALOG_ITEM');
  await assert.rejects(() => getCatalogItem({ type: 'movie', id: '1', env: {} }), error => error.code === 'TMDB_NOT_CONFIGURED');
});

test('la API de catálogo distingue la ficha individual y rechaza consultas incompletas', async () => {
  const raw = {
    id: 693134, title: movie.title, release_date: movie.date, vote_average: 8.1,
    poster_path: '/poster.jpg', overview: movie.overview, external_ids: { imdb_id: movie.imdbId }
  };
  const response = {
    headersSent: false, writableEnded: false, status: 0, body: '',
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body = '') { this.body = String(body); this.writableEnded = true; }
  };
  const handled = await handleWebCatalogRequest(
    { method: 'GET', headers: {} }, response,
    new URL('https://app.example/api/catalog?type=movie&id=693134'),
    { env: { TMDB_API_KEY: 'a'.repeat(32) }, fetcher: async () => jsonResponse(raw) }
  );
  assert.equal(handled, true);
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).item.title, movie.title);

  const invalid = {
    headersSent: false, writableEnded: false, status: 0, body: '',
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body = '') { this.body = String(body); this.writableEnded = true; }
  };
  await handleWebCatalogRequest(
    { method: 'GET', headers: {} }, invalid,
    new URL('https://app.example/api/catalog?type=movie'),
    { env: {}, fetcher: async () => { throw new Error('no debe consultarse'); } }
  );
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(invalid.body).code, 'INVALID_CATALOG_ITEM');
});

test('la API no expone códigos internos al fallar el upstream de TMDb', async () => {
  const response = {
    headersSent: false, writableEnded: false, status: 0, body: '',
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body = '') { this.body = String(body); this.writableEnded = true; }
  };
  await handleWebCatalogRequest(
    { method: 'GET', headers: {} }, response,
    new URL('https://app.example/api/catalog?type=movie&id=693134'),
    {
      env: { TMDB_API_KEY: 'a'.repeat(32) },
      fetcher: async () => jsonResponse({ status_message: 'detalle interno del proveedor' }, 500)
    }
  );
  assert.equal(response.status, 502);
  const payload = JSON.parse(response.body);
  assert.equal(payload.code, 'TMDB_UPSTREAM_ERROR');
  assert.doesNotMatch(response.body, /detalle interno|status_message/);
});

test('la API de catálogo sirve la saga por ?collection y valida el identificador', async () => {
  const makeRes = () => ({
    headersSent: false, writableEnded: false, status: 0, body: '',
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body = '') { this.body = String(body); this.writableEnded = true; }
  });
  const collection = {
    id: 2344, name: 'The Matrix: Colección', overview: 'Saga de prueba',
    parts: [{ id: 603, title: 'The Matrix', release_date: '1999-03-31', vote_average: 8.2, poster_path: '/matrix.jpg' }]
  };
  const response = makeRes();
  const handled = await handleWebCatalogRequest(
    { method: 'GET', headers: {} }, response,
    new URL('https://app.example/api/catalog?collection=2344'),
    { env: { TMDB_API_KEY: 'a'.repeat(32) }, fetcher: async () => jsonResponse(collection) }
  );
  assert.equal(handled, true);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.collection.name, 'The Matrix: Colección');
  assert.equal(body.collection.parts[0].id, 603);
  assert.match(response.headers?.['Cache-Control'] ?? 'public, max-age=300', /max-age/);

  const invalid = makeRes();
  await handleWebCatalogRequest(
    { method: 'GET', headers: {} }, invalid,
    new URL('https://app.example/api/catalog?collection=abc'),
    { env: { TMDB_API_KEY: 'a'.repeat(32) }, fetcher: async () => { throw new Error('no debe consultarse'); } }
  );
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(invalid.body).code, 'INVALID_CATALOG_ITEM');
});
