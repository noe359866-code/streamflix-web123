import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { getCatalogItem } from '../addon/web-catalog.js';

const htmlPromise = readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const searchScriptPromise = readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8');
const detailScriptPromise = readFile(new URL('../public/js/detail.js', import.meta.url), 'utf8');
const watchlistScriptPromise = readFile(new URL('../public/js/watchlist.js', import.meta.url), 'utf8');

const item = {
  id: 693134,
  title: 'Dune: Part Two',
  type: 'movie',
  rating: 8.1,
  year: 2024,
  date: '2024-02-27',
  posterPath: '/poster.jpg',
  backdropPath: '/backdrop.jpg',
  posterUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-693134.jpg',
  backdropUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/backdrop-default/movie-693134.jpg',
  overview: 'Sinopsis real de prueba',
  imdbId: 'tt15239678',
  runtimeMinutes: 166,
  genres: ['Acción', 'Ciencia ficción'],
  languages: ['Inglés', 'Español'],
  // Datos de la ficha estilo referencia (logo, dirección, clasificación…).
  logoPath: '/logo.jpg',
  director: 'Denis Villeneuve',
  certification: 'PG-13',
  voteCount: 5200,
  budget: 190000000,
  revenue: 714000000,
  companies: [{ name: 'Legendary Pictures', logoPath: '/legendary.png' }],
  cast: [{ personId: 7, name: 'Actor real', character: 'Personaje', photo: 'https://image.tmdb.org/t/p/w185/actor.jpg' }],
  recommendations: [{
    id: 438631,
    title: 'Dune',
    type: 'movie',
    rating: 8,
    year: 2021,
    date: '2021-09-15',
    posterPath: '/dune.jpg',
    posterUrl: 'https://image.tmdb.org/t/p/w342/dune.jpg',
    backdropPath: '/dune-backdrop.jpg',
    backdropUrl: null
  }]
};

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => payload };
}

async function bootDetail(t, { auto = false, searchHandler, route: customRoute, item: customItem = item, prepare } = {}) {
  const [html, searchScript, detailScript, watchlistScript] = await Promise.all([
    htmlPromise, searchScriptPromise, detailScriptPromise, watchlistScriptPromise
  ]);
  const route = customRoute || `/torrent/movie/693134${auto ? '?auto=1' : ''}`;
  const dom = new JSDOM(html, { url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    if (url.pathname === '/api/catalog') return jsonResponse({ ok: true, item: customItem });
    if (url.pathname === '/api/torrent-search') {
      return searchHandler ? searchHandler(url) : jsonResponse({
        ok: true,
        status: 'empty',
        work: { type: customItem.type === 'tv' ? 'series' : 'movie', name: customItem.title, year: customItem.year, imdbId: customItem.imdbId, tmdbId: customItem.id },
        torrents: [],
        stats: {}
      });
    }
    throw new Error(`Petición inesperada: ${url.pathname}`);
  };
  if (typeof prepare === 'function') prepare(dom);
  dom.window.eval(searchScript);
  dom.window.eval(watchlistScript);
  dom.window.eval(detailScript);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });
  const waitFor = async (predicate, message = 'condición de la ficha') => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail(`No se cumplió: ${message}`);
  };
  return { window: dom.window, doc: dom.window.document, calls, waitFor };
}

test('la plantilla carga el estilo de detalle y no contiene recomendaciones de demostración', async () => {
  const html = await htmlPromise;
  const doc = new JSDOM(html).window.document;
  assert.ok(doc.querySelector('link[href="/css/detail.css"]'));
  assert.ok(doc.getElementById('detail-hero-work'));
  assert.equal(doc.getElementById('detail-recommendations').hidden, true);
  assert.equal(doc.getElementById('detail-recommendations-list').children.length, 0);
  assert.doesNotMatch(html, /Dune: Part Two|Actor real|Más como esta<\/h2>[^<]*Dune/);
});

test('la ficha directa usa un único nodo en el hero con metadatos, reparto y recomendaciones reales', async t => {
  const { doc, calls, waitFor } = await bootDetail(t);
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'metadatos de la ficha');
  const work = doc.getElementById('ts-work');
  assert.equal(work.hidden, false);
  assert.equal(work.parentElement.id, 'detail-hero-work');
  assert.equal(doc.querySelectorAll('#ts-work').length, 1);
  assert.equal(doc.getElementById('torrent-search').contains(work), false);
  assert.ok(doc.getElementById('detail-page-hero').classList.contains('has-work'));
  assert.match(doc.getElementById('ts-work-meta').textContent, /★ 8\.1\/10/);
  assert.match(doc.getElementById('ts-work-meta').textContent, /Inglés · Español/);
  // Ficha estilo referencia: clasificación, votos, logo, dirección y datos.
  assert.match(doc.getElementById('ts-work-meta').textContent, /PG-13/);
  assert.match(doc.getElementById('ts-work-meta').textContent, /5 mil votos/);
  assert.equal(doc.getElementById('ts-work-logo').hidden, false);
  assert.match(doc.getElementById('ts-work-logo').getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w500\/logo\.jpg/);
  assert.match(doc.getElementById('ts-work-director').textContent, /Dirección: Denis Villeneuve/);
  assert.match(doc.getElementById('ts-work-facts').textContent, /Presupuesto/);
  assert.match(doc.getElementById('ts-work-facts').textContent, /\$190,000,000/);
  assert.match(doc.getElementById('ts-work-facts').textContent, /\$714,000,000/);
  assert.match(doc.querySelector('.ts-work-company-logo')?.getAttribute('src') || '', /w154\/legendary\.png/);
  assert.equal(doc.getElementById('ts-work-desc').textContent, item.overview);
  assert.equal(doc.querySelectorAll('#ts-cast-list .ts-cast-item').length, 1);
  assert.equal(doc.getElementById('detail-recommendations').hidden, false);
  const recommendation = doc.querySelector('#detail-recommendations-list .detail-rec-card');
  assert.equal(recommendation.getAttribute('href'), '/torrent/movie/438631');
  assert.match(recommendation.textContent, /Dune/);
  assert.match(recommendation.querySelector('.detail-rec-media img')?.getAttribute('src') || '', /w780\/dune-backdrop\.jpg/, 'tarjeta ancha con fondo 16:9');
  assert.equal(calls.some(call => call.pathname === '/api/torrent-search'), false, 'una ruta directa no busca sola');
  assert.ok(doc.getElementById('ts-form'), 'el buscador sigue disponible debajo');
});

test('auto=1 conserva la ficha y sus recomendaciones mientras llega la búsqueda', async t => {
  let resolveSearch;
  const pendingSearch = new Promise(resolve => { resolveSearch = resolve; });
  const { doc, calls, waitFor } = await bootDetail(t, {
    auto: true,
    searchHandler: () => pendingSearch
  });
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda automática');
  await waitFor(() => doc.getElementById('ts-form').getAttribute('aria-busy') === 'true', 'estado de búsqueda');
  assert.equal(doc.getElementById('ts-work').hidden, false, 'la ficha no parpadea fuera durante la consulta');
  assert.equal(doc.getElementById('ts-work-desc').textContent, item.overview);
  assert.equal(doc.querySelectorAll('#ts-cast-list .ts-cast-item').length, 1);
  assert.equal(doc.getElementById('detail-recommendations').hidden, false);
  assert.ok(doc.getElementById('detail-page-hero').classList.contains('has-work'));
  const request = calls.find(call => call.pathname === '/api/torrent-search');
  assert.equal(request.searchParams.get('tmdb'), '693134');
  assert.equal(request.searchParams.get('type'), 'movie');
  const scrolled = [];
  doc.defaultView.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id || ''); };
  resolveSearch(jsonResponse({
    ok: true,
    status: 'empty',
    work: { type: 'movie', name: item.title, year: item.year, imdbId: item.imdbId, tmdbId: item.id },
    torrents: [],
    stats: {}
  }));
  await waitFor(() => doc.getElementById('ts-form').getAttribute('aria-busy') === 'false', 'búsqueda terminada');
  assert.equal(doc.getElementById('ts-work').hidden, false);
  assert.equal(doc.getElementById('ts-work-desc').textContent, item.overview);
  assert.equal(scrolled.includes('ts-results-title'), false, 'auto=1 ya no baja a los resultados al terminar: la vista se queda en la ficha');
});

test('auto=1 con error tampoco desplaza la vista; la misma búsqueda escrita a mano sí baja al panel', async t => {
  let resolveSearch;
  const pendingSearch = new Promise(resolve => { resolveSearch = resolve; });
  const { doc, calls, waitFor } = await bootDetail(t, {
    auto: true,
    searchHandler: () => pendingSearch
  });
  await waitFor(() => calls.some(call => call.pathname === '/api/torrent-search'), 'búsqueda automática');
  const scrolled = [];
  doc.defaultView.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id || ''); };
  resolveSearch(jsonResponse({ ok: false, error: 'Las fuentes no responden ahora mismo.' }, 503));
  await waitFor(() => doc.getElementById('ts-form').getAttribute('aria-busy') === 'false', 'búsqueda fallida terminada');
  assert.match(doc.getElementById('ts-form-error')?.textContent || '', /Las fuentes no responden/, 'el error queda visible en el panel');
  assert.equal(scrolled.includes('torrent-search'), false, 'auto=1 fallido no salta al panel: la vista se queda en la ficha');
  assert.equal(scrolled.includes('ts-results-title'), false);
  assert.equal(scrolled.includes('ts-candidates'), false);

  const before = calls.filter(call => call.pathname === '/api/torrent-search').length;
  doc.getElementById('ts-form').dispatchEvent(new doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(
    () => calls.filter(call => call.pathname === '/api/torrent-search').length === before + 1
      && doc.getElementById('ts-form').getAttribute('aria-busy') === 'false',
    'búsqueda manual terminada'
  );
  assert.ok(scrolled.includes('torrent-search'), 'la búsqueda manual fallida sí baja al panel');
});

test('getCatalogItem normaliza idiomas y recomendaciones sin duplicados ni la obra actual', async () => {
  let requested;
  const raw = {
    id: item.id,
    title: item.title,
    release_date: item.date,
    vote_average: item.rating,
    vote_count: 5200,
    budget: 190000000,
    revenue: 714000000,
    poster_path: item.posterPath,
    backdrop_path: item.backdropPath,
    overview: item.overview,
    external_ids: { imdb_id: item.imdbId },
    credits: { crew: [{ name: 'Denis Villeneuve', job: 'Director' }, { name: 'Someone Else', job: 'Producer' }] },
    release_dates: { results: [{ iso_3166_1: 'ES', release_dates: [{ certification: 'PG-13', type: 3 }] }] },
    production_companies: [
      { name: 'Legendary Pictures', logo_path: '/legendary.png' },
      { name: 'Sin logo', logo_path: null }
    ],
    spoken_languages: [{ name: 'Inglés' }, { name: 'Inglés' }, { english_name: 'Español' }],
    recommendations: { results: [
      { id: 438631, title: 'Dune', release_date: '2021-09-15', vote_average: 8, poster_path: '/dune.jpg', backdrop_path: '/dune-backdrop.jpg' },
      { id: item.id, title: item.title, release_date: item.date },
      { id: 438631, title: 'Dune duplicada' },
      { id: 999, title: '', release_date: '2024-01-01' }
    ] }
  };
  const normalized = await getCatalogItem({
    type: 'movie', id: String(item.id), env: { TMDB_API_KEY: 'a'.repeat(32) },
    fetcher: async rawUrl => {
      const url = new URL(String(rawUrl));
      if (url.hostname === 'v3-cinemeta.strem.io') return jsonResponse({ meta: null });
      requested = url;
      return jsonResponse(raw);
    }
  });
  assert.deepEqual(normalized.languages, ['Inglés', 'Español']);
  assert.equal(normalized.recommendations.length, 1);
  assert.equal(normalized.recommendations[0].id, 438631);
  assert.equal(normalized.recommendations[0].type, 'movie');
  assert.equal(normalized.recommendations[0].backdropPath, '/dune-backdrop.jpg');
  assert.equal(normalized.recommendations[0].backdropUrl, null, 'las recomendaciones no usan fondo OpenPosterDB');
  assert.equal(normalized.recommendations[0].backdropSource, 'tmdb');
  // Datos de la ficha estilo referencia, validados y sin inventar.
  assert.equal(normalized.director, 'Denis Villeneuve');
  assert.equal(normalized.certification, 'PG-13');
  assert.equal(normalized.voteCount, 5200);
  assert.equal(normalized.budget, 190000000);
  assert.equal(normalized.revenue, 714000000);
  assert.deepEqual(normalized.companies, [{ name: 'Legendary Pictures', logoPath: '/legendary.png' }]);
  assert.match(requested.searchParams.get('append_to_response'), /recommendations/);
  assert.match(requested.searchParams.get('append_to_response'), /release_dates/);
});

const episodeTorrent = index => {
  const hash = index.toString(16).padStart(40, '0');
  return {
    infoHash: hash,
    name: `Fantástico S02E05 release ${index} 1080p WEB-DL`,
    magnet: `magnet:?xt=urn:btih:${hash}`,
    quality: '1080p',
    specs: ['WEB-DL'],
    sizeBytes: 2_000_000_000,
    totalSizeBytes: null,
    seeders: 20 + index,
    languages: [],
    subtitles: [],
    source: 'TheRARBG',
    sources: ['TheRARBG'],
    fileIdx: null
  };
};

test('la ficha de serie por slug muestra el selector de episodio y la tabla de ese episodio', async t => {
  const tvItem = { ...item, id: 19538, title: 'Fantástico', type: 'tv', year: 1973, date: '1973-08-05', recommendations: [] };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/fantstico?id=19538&season=2&episode=5&auto=1',
    item: tvItem,
    searchHandler: async () => jsonResponse({
      ok: true,
      status: 'results',
      work: { type: 'series', name: tvItem.title, year: tvItem.year, tmdbId: tvItem.id, season: 2, episode: 5 },
      torrents: Array.from({ length: 12 }, (_, index) => episodeTorrent(index)),
      stats: { total: 12 }
    })
  });
  await waitFor(() => doc.querySelectorAll('#ts-results > li').length === 10, 'primera página de la tabla del episodio');

  const catalogCall = calls.find(call => call.pathname === '/api/catalog');
  assert.equal(catalogCall.searchParams.get('type'), 'tv');
  assert.equal(catalogCall.searchParams.get('id'), '19538');
  const searchCall = calls.find(call => call.pathname === '/api/torrent-search');
  assert.equal(searchCall.searchParams.get('type'), 'series');
  assert.equal(searchCall.searchParams.get('season'), '2');
  assert.equal(searchCall.searchParams.get('episode'), '5');

  const picker = doc.getElementById('detail-episode-picker');
  assert.equal(picker.hidden, false, 'selector de temporada/episodio visible en series');
  assert.equal(doc.getElementById('detail-season').value, '2');
  assert.equal(doc.getElementById('detail-episode').value, '5');
  assert.match(doc.getElementById('ts-results-title').textContent, /S02E05/);
  assert.equal(doc.querySelectorAll('.ts-table-head span').length, 7, 'la tabla de la serie tiene las 7 columnas');
  assert.equal(doc.getElementById('ts-pager').hidden, false);
  assert.match(doc.getElementById('ts-pager-range').textContent, /1–10 de 12/);

  // Cambiar de episodio desde el hero relanza la búsqueda de ese episodio
  // y deja la URL compartible con el nuevo episodio.
  doc.getElementById('detail-episode').value = '6';
  picker.dispatchEvent(new doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => {
    const searchCalls = calls.filter(call => call.pathname === '/api/torrent-search');
    return searchCalls.length > 1 && searchCalls.at(-1).searchParams.get('episode') === '6';
  }, 'búsqueda del episodio 6 desde el selector');
  assert.match(doc.defaultView.location.search, /episode=6/);
});

test('la ruta de anime abre la ficha de serie con su tabla de episodio y su miga', async t => {
  const animeItem = { ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [] };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/anime/1396?auto=1&season=1&episode=1',
    item: animeItem,
    searchHandler: async () => jsonResponse({
      ok: true,
      status: 'results',
      work: { type: 'series', name: animeItem.title, tmdbId: animeItem.id, season: 1, episode: 1 },
      torrents: Array.from({ length: 3 }, (_, index) => episodeTorrent(index)),
      stats: { total: 3 }
    })
  });
  await waitFor(() => doc.querySelectorAll('#ts-results > li').length === 3, 'tabla del episodio en la ficha de anime');

  assert.equal(doc.getElementById('detail-breadcrumb-category').textContent, 'Anime');
  assert.equal(doc.getElementById('detail-breadcrumb-category').getAttribute('href'), '/anime');
  const catalogCall = calls.find(call => call.pathname === '/api/catalog');
  assert.equal(catalogCall.searchParams.get('type'), 'tv');
  const searchCall = calls.find(call => call.pathname === '/api/torrent-search');
  assert.equal(searchCall.searchParams.get('type'), 'series');
  assert.equal(searchCall.searchParams.get('season'), '1');
  assert.equal(searchCall.searchParams.get('episode'), '1');
  assert.equal(doc.getElementById('detail-episode-picker').hidden, false, 'selector de episodio también en anime');
  assert.match(doc.getElementById('ts-results-title').textContent, /S01E01/);
});

test('la ficha de serie muestra los episodios reales de la temporada y pulsar uno carga su tabla', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    status: 'Returning Series', seasonsCount: 5,
    seasonNumber: 1,
    episodes: [
      { number: 1, title: 'Pilot', overview: 'Un profesor de química se convierte en delincuente.', stillPath: '/still-pilot.jpg', airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 },
      { number: 2, title: "Cat's in the Bag...", overview: '', stillPath: null, airDate: '2008-01-27', runtimeMinutes: 48, voteAverage: null },
      // Fecha imposible (no existe un 31 de febrero): el pie omite la fecha
      // en vez de «rodarla» al 2 de marzo, que sería inventarla.
      { number: 3, title: 'Gray Matter', overview: '', stillPath: null, airDate: '2008-02-31', runtimeMinutes: 48, voteAverage: null }
    ]
  };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => doc.getElementById('ts-episodes') && !doc.getElementById('ts-episodes').hidden, 'sección de episodios visible');

  const catalogCall = calls.find(call => call.pathname === '/api/catalog');
  assert.equal(catalogCall.searchParams.get('season'), '1', 'la ficha pide la temporada inicial');
  assert.equal(doc.getElementById('ts-episodes-title').textContent, 'Episodios · Temporada 1 · 3 episodios');
  const rows = [...doc.querySelectorAll('#ts-episodes-list .ts-episode-row')];
  assert.equal(rows.length, 3);
  assert.match(rows[0].textContent, /1\. Pilot/);
  assert.match(rows[0].querySelector('.ts-episode-still')?.getAttribute('src') || '', /\/t\/p\/w300\/still-pilot\.jpg/);
  assert.match(rows[0].textContent, /2008-01-20 · 58 min · ★ 8\.5/);
  assert.equal(rows[1].querySelector('.ts-episode-still'), null, 'sin still publicado no se inventa imagen');
  assert.equal(rows[1].classList.contains('ts-episode-row--text'), true, 'sin miniatura la tarjeta reserva el hueco de la píldora');
  assert.equal(rows[1].querySelector('.ts-episode-overview'), null, 'sin sinopsis publicada no se inventa texto');
  assert.match(doc.getElementById('detail-episode-current').textContent, /«Pilot»/, 'el selector nombra el episodio actual con su título real');
  // La cabecera de resultados repite el episodio y su duración real.
  assert.equal(doc.getElementById('ts-results-context').hidden, false, 'contexto del episodio visible');
  assert.equal(doc.getElementById('ts-results-context').textContent, 'T1 · E1 · 58 min');
  assert.match(doc.getElementById('ts-work-facts').textContent, /Estado.*En emisión/, 'el estado real de la serie va en los datos');
  assert.match(doc.getElementById('ts-work-facts').textContent, /Temporadas.*5/, 'el conteo de temporadas real va en los datos');

  rows[1].click();
  assert.equal(doc.getElementById('detail-episode').value, '2', 'el episodio pulsado va al selector');
  assert.equal(doc.getElementById('ts-episode').value, '2', 'y al campo oculto del buscador');
  assert.equal(rows[1].classList.contains('is-current'), true);

  rows[2].click();
  assert.equal(doc.getElementById('detail-episode').value, '3');
  assert.match(doc.getElementById('detail-episode-current').textContent, /«Gray Matter»/, 'el pie nombra el episodio pulsado');
  assert.doesNotMatch(doc.getElementById('detail-episode-current').textContent, /mar 2008/, 'la fecha imposible se omite, no se rueda a marzo');
});

test('los géneros con ID enlazan a su categoría filtrada y el tagline se muestra si TMDb lo publica', async t => {
  const genreItem = {
    ...item,
    genreIds: [28, 878],
    tagline: 'Long live the fighters.'
  };
  const { doc, waitFor } = await bootDetail(t, { item: genreItem });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha con géneros');

  const genreLinks = [...doc.querySelectorAll('#ts-work-genres a.ts-genre-chip')];
  assert.deepEqual(
    genreLinks.map(link => link.getAttribute('href')),
    ['/movies?genre=28', '/movies?genre=878'],
    'cada género enlaza a Películas filtradas por ese género'
  );
  assert.deepEqual(genreLinks.map(link => link.textContent), ['Acción', 'Ciencia ficción']);
  assert.equal(doc.getElementById('ts-work-tagline').hidden, false);
  assert.equal(doc.getElementById('ts-work-tagline').textContent, 'Long live the fighters.');
});

test('la ficha muestra las plataformas de streaming reales que publica TMDb', async t => {
  const streamingItem = {
    ...item,
    providers: [
      { id: 8, name: 'Netflix', logoPath: '/netflix-logo.png' },
      { id: 337, name: 'Disney+', logoPath: '/disney-logo.png' },
      { id: 999, name: 'Sin logo', logoPath: null }
    ]
  };
  const { doc, waitFor } = await bootDetail(t, { item: streamingItem });
  await waitFor(() => doc.getElementById('ts-work-providers') && !doc.getElementById('ts-work-providers').hidden, 'plataformas visibles');

  const box = doc.getElementById('ts-work-providers');
  assert.match(box.getAttribute('aria-label') || '', /Netflix.*Disney\+/, 'el nombre accesible lista los servicios reales');
  const logos = [...box.querySelectorAll('.ts-work-provider-logo')];
  assert.equal(logos.length, 2, 'solo proveedores con logo real publicado');
  assert.match(logos[0].getAttribute('src') || '', /\/t\/p\/w92\/netflix-logo\.png/);
  assert.equal(logos[0].getAttribute('alt'), 'Netflix');
  assert.equal(logos[1].getAttribute('alt'), 'Disney+');
});

test('la ficha de película no muestra el selector de episodio ni el panel de temporada', async t => {
  const { doc, waitFor } = await bootDetail(t);
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha de película');
  assert.equal(doc.getElementById('detail-episode-picker').hidden, true);
  assert.equal(doc.getElementById('ts-episodes').hidden, true, 'las películas no muestran episodios');
  // El panel se oculta por atributo (JS), no por CSS: funciona en cualquier navegador.
  assert.equal(doc.getElementById('detail-season-panel').hidden, true, 'sin selector no hay panel de temporada');
});

test('el panel de temporada agrupa selector y episodios, con la píldora EP n de cada episodio', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    status: 'Returning Series', seasonsCount: 5, seasonNumber: 1,
    episodes: [
      { number: 1, title: 'Pilot', overview: '', stillPath: '/still-pilot.jpg', airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 },
      { number: 2, title: "Cat's in the Bag...", overview: '', stillPath: null, airDate: '2008-01-27', runtimeMinutes: 48, voteAverage: null },
      { number: 3, title: 'Gray Matter', overview: '', stillPath: null, airDate: '2008-02-03', runtimeMinutes: 48, voteAverage: null }
    ]
  };
  const { doc, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => doc.getElementById('ts-episodes') && !doc.getElementById('ts-episodes').hidden, 'episodios del panel');

  const panel = doc.getElementById('detail-season-panel');
  assert.ok(panel, 'existe el panel de temporada');
  assert.equal(doc.getElementById('detail-page-hero').contains(panel), true, 'el panel vive en la ficha');
  assert.equal(panel.contains(doc.getElementById('detail-episode-picker')), true, 'el selector está dentro del panel');
  assert.equal(panel.contains(doc.getElementById('ts-episodes')), true, 'la guía de episodios también');
  assert.equal(doc.querySelectorAll('#ts-work #ts-episodes').length, 0, 'la lista no se duplica dentro de la ficha');

  const rows = [...doc.querySelectorAll('#ts-episodes-list .ts-episode-row')];
  assert.deepEqual(rows.map(row => row.dataset.number), ['1', '2', '3'], 'cada tarjeta lleva el número real del episodio');
  assert.equal(rows[0].classList.contains('is-current'), true, 'el episodio consultado queda marcado');
  assert.equal(rows[0].getAttribute('aria-current'), 'true');

  // La cabecera de la ficha resume estado y temporadas reales de la serie.
  const meta = doc.getElementById('ts-work-meta').textContent;
  assert.match(meta, /En emisión/, 'el estado de emisión acompaña al título');
  assert.match(meta, /5 temporadas/, 'el número de temporadas se lee de TMDb');
});

test('las píldoras de temporada cambian de temporada y episodio con datos reales de TMDb', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    status: 'Ended', seasonsCount: 5, seasonNumber: 1,
    episodes: [{ number: 1, title: 'Pilot', overview: '', stillPath: '/still-pilot.jpg', airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 }]
  };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => doc.getElementById('detail-season-chips') && !doc.getElementById('detail-season-chips').hidden, 'píldoras de temporada');

  const chips = [...doc.querySelectorAll('.detail-season-chip')];
  assert.deepEqual(chips.map(chip => chip.textContent), ['T1', 'T2', 'T3', 'T4', 'T5'], 'una píldora por temporada publicada');
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true', 'la temporada en curso queda marcada');
  assert.equal(chips[1].getAttribute('aria-pressed'), 'false');

  chips[1].click();
  await waitFor(() => {
    const catalogCalls = calls.filter(call => call.pathname === '/api/catalog');
    return catalogCalls.at(-1)?.searchParams.get('season') === '2';
  }, 'los episodios de la temporada 2');
  assert.equal(doc.getElementById('detail-season').value, '2');
  assert.equal(doc.getElementById('detail-episode').value, '1', 'el episodio vuelve al primero de la temporada');
  assert.equal(chips[1].getAttribute('aria-pressed'), 'true');
  assert.equal(chips[0].getAttribute('aria-pressed'), 'false');
  const searchCall = calls.filter(call => call.pathname === '/api/torrent-search').at(-1);
  assert.equal(searchCall.searchParams.get('season'), '2');
  assert.equal(searchCall.searchParams.get('episode'), '1');
  assert.match(doc.defaultView.location.search, /season=2/);
});

test('una temporada larga trae buscador de episodios, recuento y estado sin coincidencias', async t => {
  const episodes = Array.from({ length: 9 }, (_, index) => ({
    number: index + 1,
    title: index === 0 ? 'Pilot' : `Episodio ${index + 1}`,
    overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null
  }));
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1, episodes
  };
  const { doc, window, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios de la temporada');

  const tools = doc.getElementById('ts-episodes-tools');
  assert.equal(tools.hidden, false, 'con muchas entregas aparece el buscador');
  const search = doc.getElementById('ts-episodes-search');
  const visible = () => [...doc.querySelectorAll('#ts-episodes-list > li')].filter(li => !li.hidden).length;
  assert.equal(visible(), 9);

  search.value = 'pilot';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(visible(), 1, 'la búsqueda por título deja sólo la coincidencia');
  assert.equal(doc.getElementById('ts-episodes-count').textContent, 'Mostrando 1 de 9');
  assert.equal(doc.getElementById('ts-episodes-empty').hidden, true);

  // Buscar por número también funciona.
  search.value = '7';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(visible(), 1);
  assert.match([...doc.querySelectorAll('#ts-episodes-list > li')].find(li => !li.hidden).textContent, /7\. Episodio 7/);

  search.value = 'zzz';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(visible(), 0);
  assert.equal(doc.getElementById('ts-episodes-empty').hidden, false, 'sin coincidencias se avisa');
  assert.equal(doc.getElementById('ts-episodes-count').textContent, 'Mostrando 0 de 9');

  // Escape limpia el filtro sin cambiar de temporada.
  search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(search.value, '');
  assert.equal(visible(), 9);
  assert.equal(doc.getElementById('ts-episodes-empty').hidden, true);
});

test('las tarjetas de episodio se recorren con las flechas del teclado', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1,
    episodes: [1, 2, 3].map(number => ({
      number, title: `Episodio ${number}`, overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null
    }))
  };
  const { doc, window, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');

  const rows = [...doc.querySelectorAll('.ts-episode-row')];
  assert.equal(rows.filter(row => row.tabIndex === 0).length, 1, 'un solo punto de entrada al tabular');
  assert.equal(rows[0].tabIndex, 0, 'el episodio en curso recibe el tabulador');
  rows[0].focus();
  assert.equal(doc.activeElement, rows[0]);

  rows[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(doc.activeElement, rows[1], 'la flecha derecha avanza');
  rows[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(doc.activeElement, rows[2]);
  rows[2].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(doc.activeElement, rows[2], 'no se sale del final');
  rows[2].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(doc.activeElement, rows[0], 'Inicio vuelve al primero');
  rows[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  assert.equal(doc.activeElement, rows[2], 'Fin salta al último');
  assert.equal(rows[2].tabIndex, 0);
  assert.equal(rows[0].tabIndex, -1);
});

test('el panel copia el enlace compartible del episodio elegido', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1,
    episodes: [{ number: 1, title: 'Pilot', overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 }]
  };
  const { doc, window, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=2&episode=5',
    item: seriesItem
  });
  await waitFor(() => doc.getElementById('detail-copy-link').hidden === false, 'botón de copiar visible');

  const copied = [];
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { copied.push(text); } }
  });
  doc.getElementById('detail-copy-link').click();
  await waitFor(() => copied.length === 1, 'texto copiado al portapapeles');
  assert.equal(copied[0], 'https://app.example/torrent/tv/1396?auto=1&season=2&episode=5');
  await waitFor(() => /copiado/i.test(doc.getElementById('detail-copy-status').textContent), 'confirmación del copiado');
  assert.equal(doc.getElementById('detail-copy-link').textContent, 'Enlace copiado');
});

test('cambiar de temporada muestra esqueletos y avisa si los episodios no llegan', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    status: 'Ended', seasonsCount: 5, seasonNumber: 1,
    episodes: [{ number: 1, title: 'Pilot', overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 }]
  };
  const { doc, window, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => doc.getElementById('detail-season-chips').hidden === false, 'píldoras de temporada');

  let release = () => {};
  window.fetch = raw => {
    if (String(raw).includes('/api/catalog')) {
      return new Promise(resolve => {
        release = () => resolve({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) });
      });
    }
    return Promise.resolve(jsonResponse({ ok: true, status: 'empty', work: {}, torrents: [], stats: {} }));
  };

  doc.querySelectorAll('.detail-season-chip')[1].click();
  assert.ok(doc.querySelectorAll('.ts-episode-skeleton').length >= 3, 'esqueletos mientras se consulta la temporada');
  release();
  await waitFor(() => doc.getElementById('detail-episodes-note').hidden === false, 'aviso de temporada sin datos');
  assert.match(doc.getElementById('detail-episodes-note').textContent, /No pudimos cargar los episodios/);
  assert.equal(doc.getElementById('ts-episodes').hidden, true, 'sin datos no se deja una cuadrícula vacía');
});

test('episodios y píldoras de temporada son enlaces reales a su URL', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 3, seasonNumber: 1,
    episodes: [1, 2].map(number => ({
      number, title: `Episodio ${number}`, overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null
    }))
  };
  const { doc, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');

  const rows = [...doc.querySelectorAll('.ts-episode-row')];
  assert.equal(rows[0].tagName, 'A', 'la tarjeta es un enlace, no un botón');
  assert.equal(rows[0].getAttribute('href'), '/torrent/tv/1396?auto=1&season=1&episode=1');
  assert.equal(rows[1].getAttribute('href'), '/torrent/tv/1396?auto=1&season=1&episode=2');

  const chips = [...doc.querySelectorAll('.detail-season-chip')];
  assert.equal(chips[1].tagName, 'A');
  assert.equal(chips[1].getAttribute('href'), '/torrent/tv/1396?auto=1&season=2&episode=1');

  // Un clic normal no navega: sincroniza el selector y relanza la tabla.
  rows[1].click();
  assert.equal(doc.getElementById('detail-episode').value, '2');
});

test('la ficha se divide en escenario (póster 3D) y banda de datos', async () => {
  const html = await htmlPromise;
  const doc = new JSDOM(html).window.document;
  const work = doc.getElementById('ts-work');

  // Escenario: póster dentro de la tarjeta 3D, ficha corta a la izquierda.
  const stage = work.querySelector(':scope > .ts-work-body > .ts-work-stage');
  assert.ok(stage, 'el escenario existe dentro del cuerpo de la ficha');
  const media = stage.querySelector('.ts-work-media');
  assert.ok(media, 'el póster tiene su marco propio');
  assert.equal(media.querySelector('#ts-work-poster').closest('.ts-work-media-card'), media.firstElementChild, 'el póster vive en la tarjeta con volumen');
  const copy = stage.querySelector('.ts-work-copy');
  for (const id of ['ts-work-logo', 'ts-work-title', 'ts-work-meta', 'ts-work-tagline', 'ts-work-genres', 'ts-work-director']) {
    assert.ok(copy.querySelector(`#${id}`), `${id} queda en la ficha corta`);
  }
  assert.equal(copy.querySelector('.ts-work-media'), null, 'el texto no se mezcla con el póster');

  // Datos largos: debajo del escenario, dentro del ancho de la página.
  const details = work.querySelector(':scope > .ts-work-body > .ts-work-details');
  for (const id of ['ts-work-desc', 'ts-work-facts', 'ts-cast', 'ts-work-providers', 'ts-work-ids', 'ts-work-note']) {
    assert.ok(details.querySelector(`#${id}`), `${id} queda en la banda de datos`);
  }
  assert.equal(stage.querySelector('#ts-work-desc'), null, 'la sinopsis no se cuela en el escenario');

  // Acción principal y anillo de puntuación.
  const cta = copy.querySelector('.ts-work-cta a');
  assert.equal(cta.getAttribute('href'), '#torrent-search');
  assert.match(cta.textContent, /Buscar torrents/);
  assert.equal(doc.getElementById('ts-work-cta-episodes').hidden, true, 'sin episodios, sin enlace de episodios');
  const score = doc.getElementById('ts-work-score');
  assert.equal(score.hidden, true, 'el anillo espera la nota real');
  assert.equal(score.getAttribute('role'), 'img');
});

test('el anillo de puntuación muestra la nota y los votos reales de TMDb', async t => {
  const { doc, waitFor } = await bootDetail(t);
  await waitFor(() => !doc.getElementById('ts-work-score').hidden, 'anillo con nota');

  const score = doc.getElementById('ts-work-score');
  assert.equal(doc.getElementById('ts-work-score-value').textContent, '8.1');
  assert.equal(doc.getElementById('ts-work-score-votes').textContent, '5 mil votos');
  assert.match(score.getAttribute('style') || '', /--score:\s*81\.0%/, 'el anillo avanza según la nota');
  assert.equal(score.getAttribute('aria-label'), 'Puntuación de TMDb: 8.1 de 10, 5 mil votos');
  // La nota ya no se repite como chip: el anillo es la única fuente visual.
  assert.ok(doc.querySelector('#ts-work-meta .ts-meta-chip--rating'), 'el dato sigue en el texto accesible de la línea');
});

test('sin nota publicada el anillo no se queda a medias', async t => {
  const noRating = { ...item, rating: null, voteCount: null };
  const { doc, waitFor } = await bootDetail(t, { item: noRating });
  await waitFor(() => doc.getElementById('ts-work').hidden === false, 'ficha sin nota');
  assert.equal(doc.getElementById('ts-work-score').hidden, true);
  assert.equal(doc.getElementById('ts-work-score').hasAttribute('aria-label'), false);
});

test('las series añaden la acción para elegir episodio en el escenario', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [], seasonsCount: 2,
    episodes: [{ number: 1, title: 'Episodio 1', overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null }]
  };
  const { doc, waitFor } = await bootDetail(t, { route: '/torrent/tv/1396?auto=1&season=1&episode=1', item: seriesItem });
  await waitFor(() => doc.getElementById('ts-work-cta-episodes')?.hidden === false, 'acción de episodios');
  const link = doc.getElementById('ts-work-cta-episodes');
  assert.equal(link.getAttribute('href'), '#detail-season-panel');
  assert.equal(doc.getElementById('detail-season-panel').hidden, false, 'el destino existe y está visible');
});

test('detail.css compone el escenario a sangre con el póster en 3D', async () => {
  const css = await readFile(new URL('../public/css/detail.css', import.meta.url), 'utf8');
  assert.match(css, /body\.is-detail-page #ts-work\s*\{[^}]*width: 100vw;/s, 'el escenario ocupa el ancho completo');
  assert.match(css, /--stage-h:\s*clamp\(/, 'altura del escenario tokenizada');
  assert.match(css, /body\.is-detail-page #ts-work-backdrop\s*\{[^}]*height: var\(--stage-h\);/s, 'el fondo de TMDb mide el escenario');
  assert.match(css, /body\.is-detail-page \.ts-work-media\s*\{[^}]*perspective:/s, 'el póster tiene perspectiva propia');
  assert.match(css, /body\.is-detail-page \.ts-work-media-card\s*\{[^}]*rotateY\(/s, 'el póster se inclina en 3D');
  assert.match(css, /@keyframes tp-float/, 'flotación lenta del póster');
  assert.match(css, /prefers-reduced-motion: no-preference\)\s*\{\s*body\.is-detail-page \.ts-work-media-card/, 'la flotación se apaga con movimiento reducido');
  assert.match(css, /body\.is-detail-page \.ts-work-details\s*\{[^}]*width: min\(1420px,/s, 'la banda de datos respeta el ancho de la página');
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*grid-template-columns: 1fr;/, 'en el teléfono el escenario se apila');

  const searchCss = await readFile(new URL('../public/css/torrent-search.css', import.meta.url), 'utf8');
  assert.match(searchCss, /\.ts-work-score-ring\s*\{[^}]*conic-gradient\(var\(--accent-2\) var\(--score\)/s, 'anillo dibujado con la nota');
  assert.match(searchCss, /\.ts-work-meta \.ts-meta-chip--rating \{ display: none; \}/, 'la nota no se duplica en la línea');
  assert.match(searchCss, /\.ts-work-cta \{ display: none; \}/, 'la acción sólo aparece en la ficha de la obra');

  const detailJs = await detailScriptPromise;
  assert.match(detailJs, /\(hover: hover\) and \(pointer: fine\)/, 'el paralaje pide ratón fino');
  assert.match(detailJs, /prefers-reduced-motion: reduce/, 'el paralaje respeta el movimiento reducido');
  assert.match(detailJs, /requestAnimationFrame/, 'el paralaje se limita a un frame por animación');
});

test('la ficha anuncia el estado de una película no estrenada en su propio chip', async t => {
  const { doc, waitFor } = await bootDetail(t, { item: { ...item, status: 'Post Production' } });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'metadatos de la ficha');
  const meta = doc.getElementById('ts-work-meta').textContent;
  assert.match(meta, /Postproducción/);
  assert.equal(doc.querySelectorAll('#ts-work-meta .ts-meta-chip--status').length, 1, 'un solo chip de estado');
  assert.match(meta, /2h 46m/, 'la duración se lee en horas y minutos');
});

test('«Estrenada» no se repite en la línea: la fecha de estreno ya lo dice', async t => {
  const { doc, waitFor } = await bootDetail(t, { item: { ...item, status: 'Released' } });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'metadatos de la ficha');
  assert.equal(doc.querySelector('#ts-work-meta .ts-meta-chip--status'), null);
  assert.doesNotMatch(doc.getElementById('ts-work-meta').textContent, /Estrenada/);
});

test('una temporada de cientos de episodios se sirve por bloques de 50', async t => {
  const episodes = Array.from({ length: 120 }, (_, index) => ({
    number: index + 1,
    title: `Episodio ${index + 1}`,
    overview: '',
    stillPath: null,
    airDate: '2020-01-01',
    runtimeMinutes: 24,
    voteAverage: null
  }));
  const animeItem = {
    ...item, id: 21, title: 'One Piece', type: 'tv', year: 1999, date: '1999-10-20',
    recommendations: [], seasonsCount: 1, seasonNumber: 1, episodes
  };
  const { doc, window, waitFor } = await bootDetail(t, {
    route: '/torrent/anime/21?auto=1&season=1&episode=1',
    item: animeItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');

  const list = doc.getElementById('ts-episodes-list');
  const range = doc.getElementById('ts-episodes-range');
  const label = doc.getElementById('ts-episodes-range-label');
  const prev = doc.getElementById('ts-episodes-prev');
  const next = doc.getElementById('ts-episodes-next');
  const visible = () => [...list.children].filter(li => !li.hidden).length;

  assert.equal(list.children.length, 120, 'la temporada completa queda en la lista');
  assert.equal(visible(), 50, 'sólo se pinta el primer bloque');
  assert.equal(range.hidden, false, 'con temporada larga aparece el paginado');
  assert.equal(label.textContent, 'Episodios 1–50 de 120');
  assert.equal(prev.disabled, true, 'no hay bloque anterior');
  assert.equal(next.disabled, false);

  next.click();
  assert.equal(label.textContent, 'Episodios 51–100 de 120');
  assert.equal(visible(), 50);
  next.click();
  assert.equal(label.textContent, 'Episodios 101–120 de 120');
  assert.equal(visible(), 20);
  assert.equal(next.disabled, true, 'no se pasa del final');
  prev.disabled = false;
  prev.click();
  assert.equal(label.textContent, 'Episodios 51–100 de 120');

  // La búsqueda mira la temporada entera, no sólo el bloque abierto.
  const search = doc.getElementById('ts-episodes-search');
  search.value = '115';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(visible(), 1, 'encuentra el episodio 115 aunque esté en otro bloque');
  assert.equal(doc.getElementById('ts-episodes-count').textContent, 'Mostrando 1 de 120');

  search.value = '';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(label.textContent, 'Episodios 51–100 de 120', 'al limpiar vuelve al bloque en curso');
});

test('una temporada corta no muestra paginado de bloques', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1,
    episodes: [1, 2, 3, 4, 5, 6, 7].map(number => ({
      number, title: `Episodio ${number}`, overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null
    }))
  };
  const { doc, waitFor } = await bootDetail(t, { route: '/torrent/tv/1396?auto=1&season=1&episode=1', item: seriesItem });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');
  assert.equal(doc.getElementById('ts-episodes-range').hidden, true);
  assert.equal([...doc.getElementById('ts-episodes-list').children].filter(li => !li.hidden).length, 7);
});

test('la rejilla de números elige episodio y lo deja marcado en las dos vistas', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1,
    episodes: Array.from({ length: 12 }, (_, index) => ({
      number: index + 1, title: `Episodio ${index + 1}`, overview: '', stillPath: null,
      airDate: '2008-01-20', runtimeMinutes: 48, voteAverage: null
    }))
  };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');

  const jump = doc.getElementById('ts-episode-jump');
  const picks = [...doc.querySelectorAll('.ts-episode-pick')];
  assert.equal(jump.hidden, false, 'la rejilla de salto está a la vista');
  assert.deepEqual(picks.map(node => node.textContent), Array.from({ length: 12 }, (_, i) => String(i + 1)));
  assert.equal(picks.filter(node => node.classList.contains('is-current')).length, 1, 'sólo uno marcado');
  assert.equal(picks[0].getAttribute('aria-current'), 'true', 'el episodio 1 es el actual');
  assert.equal(picks[6].getAttribute('aria-current'), null);

  picks[6].click();
  await waitFor(() => calls.filter(call => call.pathname === '/api/torrent-search')
    .some(call => call.searchParams.get('episode') === '7'), 'la tabla del episodio 7');

  assert.equal(doc.getElementById('detail-episode').value, '7', 'el selector sigue a la rejilla');
  assert.equal(picks[6].getAttribute('aria-current'), 'true');
  assert.equal(picks[0].getAttribute('aria-current'), null, 'el anterior pierde la marca');
  const row = doc.querySelector('#ts-episodes-list .ts-episode-row[data-number="7"]');
  assert.equal(row.classList.contains('is-current'), true, 'la lista rica se sincroniza');
  assert.equal(doc.querySelectorAll('.ts-episode-row.is-current').length, 1);
});

test('la rejilla de números respeta los bloques de una temporada larga', async t => {
  const episodes = Array.from({ length: 120 }, (_, index) => ({
    number: index + 1, title: `Episodio ${index + 1}`, overview: '', stillPath: null,
    airDate: '2020-01-01', runtimeMinutes: 24, voteAverage: null
  }));
  const animeItem = {
    ...item, id: 21, title: 'One Piece', type: 'tv', year: 1999, date: '1999-10-20',
    recommendations: [], seasonsCount: 1, seasonNumber: 1, episodes
  };
  const { doc, waitFor } = await bootDetail(t, {
    route: '/torrent/anime/21?auto=1&season=1&episode=1',
    item: animeItem
  });
  await waitFor(() => !doc.getElementById('ts-episodes').hidden, 'episodios');

  const visiblePicks = () => [...doc.querySelectorAll('.ts-episode-pick')].filter(node => !node.hidden).length;
  assert.equal(visiblePicks(), 50, 'sólo los números del primer bloque');
  doc.getElementById('ts-episodes-next').click();
  assert.equal(visiblePicks(), 50);
  assert.equal(doc.querySelector('.ts-episode-pick[data-number="51"]').hidden, false, 'el bloque abre en el 51');
  assert.equal(doc.querySelector('.ts-episode-pick[data-number="50"]').hidden, true);

  // Al buscar, la rejilla se aparta: manda la lista de coincidencias.
  const search = doc.getElementById('ts-episodes-search');
  search.value = '115';
  search.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  assert.equal(doc.getElementById('ts-episode-jump').hidden, true);
});

test('la temporada se elige en un desplegable «Temporada N» y al cambiarla vuelve al episodio 1', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 5, seasonNumber: 1,
    episodes: [{ number: 1, title: 'Pilot', overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: null }]
  };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=2&episode=3',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('detail-season-field-select').hidden, 'desplegable de temporadas');

  const select = doc.getElementById('detail-season-select');
  const field = doc.getElementById('detail-season-field');
  assert.equal(doc.getElementById('detail-season-field-select').hidden, false, 'el desplegable sustituye al campo libre');
  assert.equal(field.hidden, true);
  assert.deepEqual([...select.options].map(option => option.textContent), [
    'Temporada 1', 'Temporada 2', 'Temporada 3', 'Temporada 4', 'Temporada 5'
  ]);
  assert.equal(select.value, '2', 'abre en la temporada de la URL');
  assert.equal(doc.getElementById('detail-season').value, '2', 'el campo real sigue sincronizado');

  select.value = '3';
  select.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  await waitFor(() => calls.filter(call => call.pathname === '/api/catalog')
    .some(call => call.searchParams.get('season') === '3'), 'episodios de la temporada 3');

  assert.equal(doc.getElementById('detail-season').value, '3');
  assert.equal(doc.getElementById('detail-episode').value, '1', 'el episodio vuelve al primero');
  const searchCall = calls.filter(call => call.pathname === '/api/torrent-search').at(-1);
  assert.equal(searchCall.searchParams.get('season'), '3');
  assert.equal(searchCall.searchParams.get('episode'), '1');
  const chips = [...doc.querySelectorAll('.detail-season-chip')];
  assert.equal(chips[2].getAttribute('aria-pressed'), 'true', 'la píldora T3 queda marcada');
});

test('sin temporadas publicadas se mantiene el campo numérico libre', async t => {
  const tvItem = { ...item, id: 19538, title: 'Fantástico', type: 'tv', year: 1973, date: '1973-08-05', recommendations: [] };
  const { doc, waitFor } = await bootDetail(t, { route: '/torrent/tv/19538?auto=1&season=2&episode=5', item: tvItem });
  await waitFor(() => !doc.getElementById('detail-episode-picker').hidden, 'selector visible');
  assert.equal(doc.getElementById('detail-season-field-select').hidden, true);
  assert.equal(doc.getElementById('detail-season-field').hidden, false);
  assert.equal(doc.getElementById('detail-season').value, '2');
});

test('el episodio se elige en un desplegable con título y fecha («EP 3: Título (fecha)»)', async t => {
  const seriesItem = {
    ...item, id: 1396, title: 'Breaking Bad', type: 'tv', year: 2008, date: '2008-01-20', recommendations: [],
    seasonsCount: 1, seasonNumber: 1,
    episodes: [
      { number: 1, title: 'Pilot', overview: '', stillPath: null, airDate: '2008-01-20', runtimeMinutes: 58, voteAverage: 8.5 },
      { number: 2, title: "Cat's in the Bag...", overview: '', stillPath: null, airDate: '2008-01-27', runtimeMinutes: 48, voteAverage: null },
      { number: 3, title: 'Gray Matter', overview: '', stillPath: null, airDate: '2008-02-31', runtimeMinutes: 48, voteAverage: null }
    ]
  };
  const { doc, calls, waitFor } = await bootDetail(t, {
    route: '/torrent/tv/1396?auto=1&season=1&episode=1',
    item: seriesItem
  });
  await waitFor(() => !doc.getElementById('detail-episode-field-select').hidden, 'desplegable de episodios');

  const select = doc.getElementById('detail-episode-select');
  assert.equal(doc.getElementById('detail-episode-field').hidden, true, 'el desplegable sustituye al campo libre');
  assert.equal(select.options.length, 3);
  assert.equal(select.options[0].textContent, 'EP 1: Pilot (20 ene 2008)', 'número, título y fecha del episodio');
  assert.equal(select.options[1].textContent, "EP 2: Cat's in the Bag... (27 ene 2008)");
  assert.equal(select.options[2].textContent, 'EP 3: Gray Matter', 'una fecha imposible no se inventa');
  assert.equal(select.value, '1', 'abre en el episodio en curso');

  select.value = '2';
  select.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  await waitFor(() => calls.filter(call => call.pathname === '/api/torrent-search')
    .some(call => call.searchParams.get('episode') === '2'), 'tabla del episodio 2');

  assert.equal(doc.getElementById('detail-episode').value, '2', 'el campo real sigue sincronizado');
  assert.equal(doc.querySelector('.ts-episode-row.is-current').dataset.number, '2', 'la lista y la rejilla le siguen');
  assert.equal(doc.querySelector('.ts-episode-pick.is-current').dataset.number, '2');
  assert.match(doc.getElementById('detail-episode-current').textContent, /«Cat's in the Bag\.\.\.»/);
});

test('sin episodios publicados se mantiene el campo numérico de episodio', async t => {
  const tvItem = { ...item, id: 19538, title: 'Fantástico', type: 'tv', year: 1973, date: '1973-08-05', recommendations: [] };
  const { doc, waitFor } = await bootDetail(t, { route: '/torrent/tv/19538?auto=1&season=2&episode=5', item: tvItem });
  await waitFor(() => !doc.getElementById('detail-episode-picker').hidden, 'selector visible');
  assert.equal(doc.getElementById('detail-episode-field-select').hidden, true);
  assert.equal(doc.getElementById('detail-episode-field').hidden, false);
  assert.equal(doc.getElementById('detail-episode').value, '5');
});

test('la sinopsis se publica una sola vez: el hero no repite el párrafo de la ficha', async t => {
  const synopsis = 'Sinopsis única sobre Arrakis y sus tormentas de arena.';
  const { doc, waitFor } = await bootDetail(t, { item: { ...item, overview: synopsis } });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  await waitFor(() => doc.getElementById('ts-work-desc').textContent === synopsis, 'sinopsis en la banda de datos');
  const lead = doc.getElementById('detail-page-description').textContent;
  assert.doesNotMatch(lead, /Arrakis/, 'el gancho del hero no copia la sinopsis');
  assert.match(lead, /Sinopsis, reparto/, 'el hero resume qué hay en la ficha');
  const occurrences = (doc.body.textContent.match(/Sinopsis única sobre Arrakis/g) || []).length;
  assert.equal(occurrences, 1, 'el texto no se duplica en la página');
});

test('«Disponible en» y los logos de producción vacíos no se publican', async t => {
  const { doc, waitFor } = await bootDetail(t, { item: { ...item, companies: [], providers: [] } });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  assert.equal(doc.getElementById('ts-work-providers').hidden, true, 'sin plataformas se oculta el rótulo con la lista');
  assert.equal(doc.getElementById('ts-work-companies').hidden, true, 'sin logos no queda una fila vacía');

  // Un logo que no carga se retira y, si no queda ninguno, la fila se oculta.
  const second = await bootDetail(t, {
    item: { ...item, companies: [{ name: 'Color Force', logoPath: '/color-force.png' }], providers: [] }
  });
  await second.waitFor(() => second.doc.querySelector('#ts-work-companies img'), 'logo de productora');
  const logo = second.doc.querySelector('#ts-work-companies img');
  assert.equal(second.doc.getElementById('ts-work-companies').hidden, false);
  logo.dispatchEvent(new second.window.Event('error'));
  assert.equal(second.doc.getElementById('ts-work-companies').hidden, true, 'la fila desaparece con el último logo roto');
});

test('la ficha enlaza la saga de TMDb cuando la obra pertenece a una colección', async t => {
  const saga = { id: 2344, name: 'The Matrix: Colección', posterPath: '/saga.jpg', backdropPath: '/saga-back.jpg' };
  const { doc, waitFor } = await bootDetail(t, { item: { ...item, collection: saga } });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  await waitFor(() => !doc.getElementById('ts-work-collection').hidden, 'bloque de saga visible');
  const block = doc.getElementById('ts-work-collection');
  assert.equal(block.getAttribute('href'), '/collection/2344');
  assert.match(block.textContent, /Saga/);
  assert.match(block.textContent, /The Matrix: Colección/);
  assert.match(block.getAttribute('aria-label') || '', /saga completa/);
});

test('sin saga el bloque no se publica ni arrastra enlace', async t => {
  const { doc, waitFor } = await bootDetail(t);
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  const block = doc.getElementById('ts-work-collection');
  assert.equal(block.hidden, true);
  assert.equal(block.getAttribute('href'), null);
  assert.equal(block.textContent, '');
});

test('la ficha guarda la obra en Mi lista y lo refleja en el botón', async t => {
  const { doc, window, waitFor } = await bootDetail(t);
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  const button = doc.getElementById('ts-work-watchlist');
  assert.equal(button.hidden, false, 'el botón aparece con la ficha');
  assert.equal(button.textContent, '+ Mi lista');
  assert.equal(button.getAttribute('aria-pressed'), 'false');

  button.click();
  assert.equal(button.textContent, '✓ En Mi lista');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(button.classList.contains('is-saved'), true);
  const saved = JSON.parse(window.localStorage.getItem('tp:watchlist'));
  assert.equal(saved.length, 1);
  assert.deepEqual(
    { tmdb: saved[0].tmdb, type: saved[0].type, title: saved[0].title },
    { tmdb: item.id, type: 'movie', title: item.title }
  );
  assert.match(doc.getElementById('detail-copy-status').textContent, /Guardada en Mi lista/);

  // Un segundo toque la quita: la lista queda vacía y el botón vuelve.
  button.click();
  assert.equal(button.textContent, '+ Mi lista');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(JSON.parse(window.localStorage.getItem('tp:watchlist')).length, 0);
  assert.match(doc.getElementById('detail-copy-status').textContent, /Quitada de Mi lista/);
});

test('una obra ya guardada abre la ficha con el botón en estado guardado', async t => {
  const { doc, window, waitFor } = await bootDetail(t, {
    prepare: dom => {
      dom.window.localStorage.setItem('tp:watchlist', JSON.stringify([
        { tmdb: item.id, type: 'movie', title: item.title, year: item.year, poster: '' }
      ]));
    }
  });
  await waitFor(() => doc.getElementById('detail-page-title').textContent === item.title, 'ficha cargada');
  const button = doc.getElementById('ts-work-watchlist');
  assert.equal(button.textContent, '✓ En Mi lista');
  assert.equal(button.getAttribute('aria-label'), 'Quitar de Mi lista');
  assert.equal(window.localStorage.getItem('tp:watchlist').includes(String(item.id)), true);
});
