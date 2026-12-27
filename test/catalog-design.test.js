import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const htmlPromise = readFile(new URL('../public/index.html', import.meta.url), 'utf8');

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
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        ok: true,
        status: 'results',
        work: { type: 'movie', name: 'Dune: Part Two', year: 2024, imdbId: 'tt15239678', tmdbId: 693134 },
        torrents: [],
        stats: { total: 0, succeeded: 1, failed: 0, skipped: 0, degraded: false, failures: [] }
      })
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
  assert.ok(doc.querySelector('.site-header'), 'cabecera fija');
  assert.ok(doc.getElementById('site-search-form'), 'buscador en cabecera');
  assert.ok(doc.getElementById('hero-track'), 'hero en carrusel');
  assert.ok(doc.querySelector('.ts-table-head'), 'cabecera de tabla de resultados');
  assert.ok(doc.querySelector('.catalog-tabs'), 'pestañas de categoría tipo Youplex');
  assert.ok(doc.getElementById('catalog-sort'), 'orden del catálogo');
  assert.ok(doc.getElementById('catalog-search-form'), 'buscador de la barra de destacados');
  assert.ok(doc.getElementById('ts-recommended'), 'recomendados de la ficha');
  assert.equal(doc.querySelectorAll('.ts-filter-chip').length, 6, 'chips de filtro rápido');
  for (const id of ['cat-tendencias', 'cat-peliculas', 'cat-series', 'cat-proximos']) {
    assert.ok(doc.getElementById(id), id);
  }
});

test('el catálogo pinta el hero y las filas 15/20/20/20 con tarjetas anchas y de póster', async t => {
  const { doc } = await boot(t);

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
  assert.match(poster.src, /^https:\/\/image\.tmdb\.org\/t\/p\/w500\//);
  const wide = doc.querySelector('#cat-tendencias .card--wide img');
  assert.match(wide.src, /^https:\/\/image\.tmdb\.org\/t\/p\/w780\//);
});

test('pulsar una tarjeta de película rellena el buscador y busca por su ID de TMDb', async t => {
  const { doc, calls, waitFor } = await boot(t);
  const card = [...doc.querySelectorAll('#cat-peliculas .card')].find(b => b.getAttribute('aria-label').includes('Dune: Part Two'));
  assert.ok(card, 'tarjeta Dune: Part Two');
  card.click();
  await waitFor(() => calls.length === 1, 'búsqueda tras pulsar la tarjeta');
  const url = calls[0];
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
  const card = [...doc.querySelectorAll('#cat-series .card')].find(b => b.getAttribute('aria-label').includes('Breaking Bad'));
  assert.ok(card, 'tarjeta Breaking Bad');
  card.click();
  await waitFor(() => calls.length === 1, 'búsqueda de la serie');
  assert.equal(calls[0].searchParams.get('type'), 'series');
  assert.equal(calls[0].searchParams.get('tmdb'), '1396');
  assert.equal(calls[0].searchParams.get('season'), '1');
  assert.equal(calls[0].searchParams.get('episode'), '1');
  assert.equal(doc.getElementById('ts-episode-fields').hidden, false);
});

test('el buscador de la cabecera busca solo por título', async t => {
  const { doc, calls, waitFor } = await boot(t);
  const input = doc.getElementById('site-search');
  input.value = 'La matriz';
  doc.getElementById('site-search-form').dispatchEvent(new doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => calls.length === 1, 'búsqueda desde cabecera');
  assert.equal(calls[0].searchParams.get('name'), 'La matriz');
  assert.equal(calls[0].searchParams.get('tmdb'), null);
  assert.equal(doc.getElementById('ts-name').value, 'La matriz');
});
