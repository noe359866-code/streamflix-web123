import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { getCatalogItem } from '../addon/web-catalog.js';

const htmlPromise = readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const searchScriptPromise = readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8');
const detailScriptPromise = readFile(new URL('../public/js/detail.js', import.meta.url), 'utf8');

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
  cast: [{ personId: 7, name: 'Actor real', character: 'Personaje', photo: 'https://image.tmdb.org/t/p/w185/actor.jpg' }],
  recommendations: [{
    id: 438631,
    title: 'Dune',
    type: 'movie',
    rating: 8,
    year: 2021,
    date: '2021-09-15',
    posterPath: '/dune.jpg',
    posterUrl: 'https://image.tmdb.org/t/p/w342/dune.jpg'
  }]
};

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => payload };
}

async function bootDetail(t, { auto = false, searchHandler } = {}) {
  const [html, searchScript, detailScript] = await Promise.all([htmlPromise, searchScriptPromise, detailScriptPromise]);
  const route = `/torrent/movie/693134${auto ? '?auto=1' : ''}`;
  const dom = new JSDOM(html, { url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    if (url.pathname === '/api/catalog') return jsonResponse({ ok: true, item });
    if (url.pathname === '/api/torrent-search') {
      return searchHandler ? searchHandler(url) : jsonResponse({
        ok: true,
        status: 'empty',
        work: { type: 'movie', name: item.title, year: item.year, imdbId: item.imdbId, tmdbId: item.id },
        torrents: [],
        stats: {}
      });
    }
    throw new Error(`Petición inesperada: ${url.pathname}`);
  };
  dom.window.eval(searchScript);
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
  assert.equal(doc.getElementById('ts-work-desc').textContent, item.overview);
  assert.equal(doc.querySelectorAll('#ts-cast-list .ts-cast-item').length, 1);
  assert.equal(doc.getElementById('detail-recommendations').hidden, false);
  const recommendation = doc.querySelector('#detail-recommendations-list .detail-rec-card');
  assert.equal(recommendation.getAttribute('href'), '/torrent/movie/438631');
  assert.match(recommendation.textContent, /Dune/);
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
  assert.ok(scrolled.includes('ts-results-title'), 'auto=1 lleva a los resultados al terminar');
});

test('getCatalogItem normaliza idiomas y recomendaciones sin duplicados ni la obra actual', async () => {
  let requested;
  const raw = {
    id: item.id,
    title: item.title,
    release_date: item.date,
    vote_average: item.rating,
    poster_path: item.posterPath,
    backdrop_path: item.backdropPath,
    overview: item.overview,
    external_ids: { imdb_id: item.imdbId },
    spoken_languages: [{ name: 'Inglés' }, { name: 'Inglés' }, { english_name: 'Español' }],
    recommendations: { results: [
      { id: 438631, title: 'Dune', release_date: '2021-09-15', vote_average: 8, poster_path: '/dune.jpg' },
      { id: item.id, title: item.title, release_date: item.date },
      { id: 438631, title: 'Dune duplicada' },
      { id: 999, title: '', release_date: '2024-01-01' }
    ] }
  };
  const normalized = await getCatalogItem({
    type: 'movie', id: String(item.id), env: { TMDB_API_KEY: 'a'.repeat(32) },
    fetcher: async rawUrl => {
      requested = new URL(String(rawUrl));
      return jsonResponse(raw);
    }
  });
  assert.deepEqual(normalized.languages, ['Inglés', 'Español']);
  assert.equal(normalized.recommendations.length, 1);
  assert.equal(normalized.recommendations[0].id, 438631);
  assert.equal(normalized.recommendations[0].type, 'movie');
  assert.match(requested.searchParams.get('append_to_response'), /recommendations/);
});
