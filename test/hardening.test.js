import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { getPlatformCatalog, clearPlatformCache } from '../addon/platforms.js';
import { getStreams } from '../addon/index.js';
import { handleApiRequest } from '../addon/http.js';
import { handleRequest } from '../server.js';
import { toggleFavorite, getFavorites, isFavorite } from '../public/js/store.js';
import { getTopMovies } from '../public/js/api.js';
import { renderDetail } from '../public/js/views/detail.js';
import { routeContext } from './helpers/web-dom.js';

test('un episodio malicioso no se interpreta como HTML en la ficha', async () => {
  const dom = new JSDOM('<!doctype html><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>', { url: 'https://app.example/' });
  const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage });
  const context = routeContext(dom.window.document.getElementById('view'));
  globalThis.fetch = async () => Response.json({ meta: { id: 'tt9988771', type: 'series', name: 'Controlled metadata', videos: [
    { season: 1, episode: '<img data-review-proof src="/x" onerror="window.__episodeProof=true">', name: '<b>x</b>' },
    { id: 'tt9988771:0:1', season: 0, episode: 1, name: 'Special', url: 'https://example.test/not-youtube' },
    { season: 1, episode: 2, name: '<img data-name-proof src="/y">', overview: '<img data-overview-proof src="/z">' }
  ] } });
  try {
    await renderDetail(context, 'series', 'tt9988771');
    assert.equal(context.view.querySelector('[data-review-proof],[data-name-proof],[data-overview-proof]'), null);
    assert.equal(context.view.querySelector('[data-trailer]'), null);
    assert.equal(context.view.querySelector('.episode-num').textContent, '02');
    assert.equal(context.view.querySelector('.episode h4').textContent, '<img data-name-proof src="/y">');
  } finally {
    context.dispose();
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('un catálogo con filas nulas no se congela en datos de ejemplo', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ metas: calls === 1 ? [null, { id: 'tt1234567', type: 'movie', name: 'Recovered' }] : [{ id: 'tt1234567', type: 'movie', name: 'Recovered' }] });
  });
  const first = await getTopMovies();
  assert.equal(first[0].name, 'Recovered');
  assert.equal(first.every(item => item.isDemo), false);
});

test('favoritos corruptos o sin cuota no rompen ni mienten', () => {
  globalThis.localStorage = {
    getItem: key => key.startsWith('streamflix.favorites') ? '[null]' : null,
    setItem() { throw new DOMException('Controlled quota limit', 'QuotaExceededError'); }
  };
  assert.equal(isFavorite('tt1234567'), false);
  assert.equal(toggleFavorite({ id: 'tt1234567', type: 'movie', name: 'Controlled' }), false);
  assert.equal(getFavorites().length, 0);
});

test('un salto de plataformas no recorre todas las páginas previas', async () => {
  clearPlatformCache();
  const env = { TMDB_API_KEY: 'controlled-test-key' };
  const stats = { discover: 0, externalIds: 0 };
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname.includes('/watch/providers/')) return Response.json({ results: [{ provider_id: 8, provider_name: 'Test Platform' }] });
    if (url.pathname.includes('/discover/')) {
      stats.discover++;
      const page = Number(url.searchParams.get('page'));
      assert.ok(page >= 50, page);
      return Response.json({ results: Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1, title: `Title ${page}-${i}`, release_date: '2020-01-01' })), total_pages: 100 });
    }
    stats.externalIds++;
    const id = url.pathname.split('/').at(-2);
    return Response.json({ imdb_id: `tt${String(id).padStart(7, '0')}` });
  };
  const results = await getPlatformCatalog('movie', 8, 'NI', 980, fetcher, env);
  assert.equal(results.length, 20);
  assert.ok(stats.discover <= 6, stats.discover);
  assert.ok(stats.externalIds <= 120, stats.externalIds);
});

test('un fallo de Internet Archive se informa y no se cachea como vacío', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async raw => new URL(raw).hostname === 'v3-cinemeta.strem.io'
    ? Response.json({ meta: { name: 'Controlled sample', year: 2020 } })
    : new Response('', { status: 503 });
  try {
    const diagnostics = { errors: [] };
    const streams = await getStreams('movie', 'tt9988770', globalThis.fetch, { providers: ['archive'], limit: 10 }, diagnostics);
    assert.equal(streams.length, 0);
    assert.ok(diagnostics.errors.some(error => error.source === 'archive'));
  } finally {
    globalThis.fetch = original;
  }
});

test('un estático ausente no se entrega como la aplicación', async () => {
  const res = { headersSent: false, writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
  await handleRequest({ url: '/js/review-missing-module.js', method: 'GET', headers: { host: '127.0.0.1' } }, res);
  assert.equal(res.status, 404);
  assert.match(res.headers['Content-Security-Policy'] || '', /default-src 'self'/);
});

test('la ficha muestra reintento si el catálogo falla', async t => {
  const { setupWeb, routeContext } = await import('./helpers/web-dom.js');
  const browser = await setupWeb(t);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('HTTP 503'); });
  const context = routeContext(browser.document.getElementById('view'));
  t.after(context.dispose);
  const { renderDetail } = await import('../public/js/views/detail.js');
  await renderDetail(context, 'movie', 'tt1234567');
  assert.ok(context.view.querySelector('[data-detail-retry]'));
  assert.match(context.view.textContent, /No se pudo cargar la ficha/);
  assert.equal(context.view.querySelector('a[href="#/ver/movie/tt1234567"]').textContent, 'Probar reproductores por IMDb');
});

test('la API de plataformas aplica un plazo', async () => {
  const res = { writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
  await handleApiRequest({ url: '/api/platforms?region=NI', method: 'GET', headers: { host: 'example.test' } }, res, async () => {
    await new Promise(resolve => setTimeout(resolve, 30));
    return Response.json({ results: [] });
  });
  assert.notEqual(res.status, 500);
});
