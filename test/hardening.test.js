import test from 'node:test';
import assert from 'node:assert/strict';
import { getPlatformCatalog, clearPlatformCache } from '../addon/platforms.js';
import { getStreams } from '../addon/index.js';
import { handleApiRequest } from '../addon/http.js';
import { handleRequest } from '../server.js';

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

test('la API de plataformas aplica un plazo', async () => {
  const res = { writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
  await handleApiRequest({ url: '/api/platforms?region=NI', method: 'GET', headers: { host: 'example.test' } }, res, async () => {
    await new Promise(resolve => setTimeout(resolve, 30));
    return Response.json({ results: [] });
  });
  assert.notEqual(res.status, 500);
});
