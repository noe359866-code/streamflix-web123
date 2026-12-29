import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { pageAssetForPath } from '../addon/web-pages.js';

const htmlPromise = readFile(new URL('../public/collection.html', import.meta.url), 'utf8');
const scriptPromise = readFile(new URL('../public/js/collection.js', import.meta.url), 'utf8');

async function boot(t, handler, route = '/collection/2344') {
  const [html, script] = await Promise.all([htmlPromise, scriptPromise]);
  const dom = new JSDOM(html, { url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return handler(url);
  };
  dom.window.eval(script);
  t.after(() => dom.window.close());
  const waitFor = async (predicate, message) => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail(`No se cumplió: ${message}`);
  };
  return { doc: dom.window.document, window: dom.window, calls, waitFor };
}

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body
});

const collection = {
  id: 2344,
  name: 'The Matrix: Colección',
  overview: 'Una trilogía sobre la simulación.',
  parts: [
    { id: 603, title: 'The Matrix', year: 1999, date: '1999-03-31', rating: 8.2, posterPath: '/matrix.jpg', posterUrl: 'https://openposterdb.com/abc/tmdb/poster-default/movie-603.jpg' },
    { id: 604, title: 'The Matrix Reloaded', year: 2003, date: '2003-05-15', rating: 7.2, posterPath: '/reloaded.jpg', posterUrl: '' }
  ]
};

test('la ruta /collection/:id tiene plantilla propia y sin datos de ejemplo', async () => {
  assert.equal(pageAssetForPath('/collection/2344'), '/collection.html');
  assert.equal(pageAssetForPath('/collection/0'), null);
  const html = await htmlPromise;
  assert.match(html, /<script defer src="\/js\/collection\.js"><\/script>/);
  assert.doesNotMatch(html, /The Matrix|Colección de prueba/);
});

test('la saga pinta sus películas reales con enlace a la ficha y el buscador', async t => {
  const { doc, calls, waitFor } = await boot(t, url => {
    assert.equal(url.pathname, '/api/catalog');
    assert.equal(url.searchParams.get('collection'), '2344');
    return jsonResponse({ ok: true, collection });
  });
  await waitFor(() => doc.querySelectorAll('#collection-parts .media-card').length === 2, 'tarjetas de la saga');
  assert.equal(calls.length, 1);
  assert.equal(doc.title, 'The Matrix: Colección · Saga · Torrent Pro');
  assert.equal(doc.getElementById('collection-name').textContent, 'The Matrix: Colección');
  assert.equal(doc.getElementById('collection-lead').hidden, false);
  assert.match(doc.getElementById('collection-lead').textContent, /simulación/);
  assert.match(doc.getElementById('collection-parts-title').textContent, /2 películas/);
  const cards = [...doc.querySelectorAll('#collection-parts .media-card')];
  assert.equal(cards[0].getAttribute('href'), '/torrent/movie/603?auto=1');
  assert.equal(cards[1].getAttribute('href'), '/torrent/movie/604?auto=1');
  assert.match(cards[0].textContent, /The Matrix/);
  assert.match(cards[0].querySelector('.media-card-rating').textContent, /★ 8\.2/);
  assert.match(cards[0].querySelector('img').getAttribute('src'), /openposterdb\.com/);
  // Sin póster de OpenPosterDB cae al de TMDb y nunca a un hueco vacío.
  assert.match(cards[1].querySelector('img').getAttribute('src'), /image\.tmdb\.org\/t\/p\/w342\/reloaded\.jpg/);
});

test('un fallo de TMDb se explica en la página y no deja tarjetas falsas', async t => {
  const { doc, waitFor } = await boot(t, () => jsonResponse({ ok: false, error: 'TMDb no está disponible ahora.', code: 'TMDB_UPSTREAM_ERROR' }, 502));
  await waitFor(() => !doc.getElementById('collection-status').hidden, 'aviso de error');
  assert.match(doc.getElementById('collection-status').textContent, /TMDb no está disponible/);
  assert.equal(doc.querySelectorAll('#collection-parts .media-card').length, 0);
  assert.equal(doc.getElementById('collection-parts-title').textContent, 'No se pudo abrir la saga');
});
