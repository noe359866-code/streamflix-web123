import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStreams, parseCpasbienDetailHtml, parseCpasbienSearchHtml,
  queryCpasbien, serverProviders, validCpasbienBaseUrl
} from '../addon/index.js';

const H1 = '1'.repeat(40);
const H2 = '2'.repeat(40);
const H3 = '3'.repeat(40);
const BASE = 'https://cpasbien.example';
const searchHtml = `<html><body>
  <a href="/detail/123" title="Example 2020 1080p" class="titre">Example</a>
  <a href="/detail/124" title="Example S01E02 1080p" class="titre">Example S01E02</a>
  <a href="/detail/125" title="Other 2020 1080p" class="titre">Other</a>
</body></html>`;
const detailHtml = (name = 'Example 2020 1080p', hash = H1) => `<html><head><title>${name} - Torrent sur Cpasbien</title></head><body>
  <a href="/category/films">Films</a>
  <div>Poids du fichier: <span>1,5 Go</span></div>
  <div>Seeds: <span class="seed_ok">17</span> <span class="seed_nok">4</span></div>
  <a href="/get_torrents/${hash}">Descargar</a>
</body></html>`;

function restoreEnv(t, name) {
  const previous = process.env[name];
  t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
}

test('Cpasbien lee las fichas documentadas y conserva tamaño, seeds e info-hash', () => {
  const rows = parseCpasbienSearchHtml(searchHtml, BASE);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].path, '/detail/123');
  assert.equal(rows[0].name, 'Example 2020 1080p');
  const detail = parseCpasbienDetailHtml(detailHtml(), rows[0]);
  assert.equal(detail.hash, H1);
  assert.equal(detail.name, 'Example 2020 1080p');
  assert.equal(detail.seeders, 17);
  assert.ok(detail.size > 1.4 * 1024 ** 3);
});

test('Cpasbien rechaza hashes contradictorios, categorías ajenas y contenido adulto', () => {
  const conflicting = detailHtml('Example 2020', H1).replace('</body>', `<a href="magnet:?xt=urn:btih:${H2}">magnet</a></body>`);
  assert.equal(parseCpasbienDetailHtml(conflicting), null);
  assert.equal(parseCpasbienDetailHtml(detailHtml().replace('/category/films', '/category/musique')), null);
  assert.equal(parseCpasbienDetailHtml(detailHtml('Example XXX 2020')), null);
  assert.deepEqual(parseCpasbienSearchHtml('<html>Aucun résultat</html>', BASE), []);
  assert.throws(() => parseCpasbienSearchHtml('<form name="search"></form>', BASE), SyntaxError);
  assert.throws(() => parseCpasbienSearchHtml('<html><title>Just a moment...</title></html>', BASE), SyntaxError);
});

test('Cpasbien usa POST torrentSearch, abre sólo fichas del origen y filtra título/año/episodio', async () => {
  const calls = [];
  const items = await queryCpasbien(async (raw, options) => {
    const url = new URL(String(raw));
    calls.push({ url, method: options.method, body: options.body });
    if (url.pathname === '/') return new Response(searchHtml);
    if (url.pathname === '/detail/123') return new Response(detailHtml());
    if (url.pathname === '/detail/124') return new Response(detailHtml('Example S01E02 1080p', H2));
    if (url.pathname === '/detail/125') return new Response(detailHtml('Other 2020 1080p', H3));
    throw new Error(`URL inesperada: ${url}`);
  }, 'movie', 'Example 2020', { meta: { name: 'Example', year: 2020 } }, { CPASBIEN_BASE_URL: BASE });

  assert.equal(items.length, 1);
  assert.equal(items[0].hash, H1);
  assert.equal(items[0].source, 'Cpasbien');
  assert.equal(new URL(items[0].magnet).searchParams.get('xt'), `urn:btih:${H1}`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url.origin, BASE);
  assert.equal(calls[0].body, 'torrentSearch=Example+2020');
  assert.ok(calls.slice(1).every(call => call.url.origin === BASE && call.url.pathname.startsWith('/detail/')));

  const wrongType = await queryCpasbien(async raw => {
    const url = new URL(String(raw));
    if (url.pathname === '/') return new Response(`<a href="/detail/123" title="Example 2020 1080p">Example</a>`);
    return new Response(detailHtml().replace('/category/films', '/category/series'));
  }, 'movie', 'Example 2020', { meta: { name: 'Example', year: 2020 } }, { CPASBIEN_BASE_URL: BASE });
  assert.deepEqual(wrongType, []);

  const series = await queryCpasbien(async raw => {
    const url = new URL(String(raw));
    if (url.pathname === '/') return new Response(searchHtml);
    return new Response(detailHtml('Example S01E02 1080p', H2).replace('/category/films', '/category/series'));
  }, 'series', 'Example S01E02', { meta: { name: 'Example' }, season: 1, episode: 2 }, { CPASBIEN_BASE_URL: BASE });
  assert.deepEqual(series.map(item => item.hash), [H2]);
});

test('Cpasbien sigue el redirect de búsqueda sólo dentro del mismo origen', async () => {
  const calls = [];
  const items = await queryCpasbien(async (raw, options) => {
    const url = new URL(String(raw));
    calls.push({ url, method: options.method });
    if (calls.length === 1) return new Response(null, { status: 302, headers: { Location: '/recherche/Example%202020' } });
    if (url.pathname === '/recherche/Example%202020') return new Response(`<a href="/detail/123" title="Example 2020 1080p">Example</a>`);
    if (url.pathname === '/detail/123') return new Response(detailHtml());
    throw new Error(`URL inesperada: ${url}`);
  }, 'movie', 'Example 2020', { meta: { name: 'Example', year: 2020 } }, { CPASBIEN_BASE_URL: BASE });
  assert.equal(items.length, 1);
  assert.deepEqual(calls.map(call => call.method), ['POST', 'GET', 'GET']);
  assert.ok(calls.every(call => call.url.origin === BASE));

  await assert.rejects(queryCpasbien(async () => new Response(null, {
    status: 302, headers: { Location: 'https://other.example/detail/123' }
  }), 'movie', 'Example', {}, { CPASBIEN_BASE_URL: BASE }), SyntaxError);
});

test('Cpasbien no consulta sin configuración y sólo se activa con una URL HTTPS de origen válido', async t => {
  restoreEnv(t, 'CPASBIEN_BASE_URL');
  delete process.env.CPASBIEN_BASE_URL;
  assert.equal(validCpasbienBaseUrl('http://cpasbien.example'), null);
  assert.equal(validCpasbienBaseUrl('https://user:pass@cpasbien.example'), null);
  assert.equal(validCpasbienBaseUrl('https://cpasbien.example/path'), null);
  assert.equal(serverProviders({}).includes('cpasbien'), false);
  assert.ok(serverProviders({ CPASBIEN_BASE_URL: BASE }).includes('cpasbien'));

  let calls = 0;
  const diagnostics = { errors: [] };
  const streams = await getStreams('movie', 'tt123', async raw => {
    calls++;
    if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Example', year: 2020 } });
    throw new Error('no debe consultar Cpasbien sin configuración');
  }, { providers: ['cpasbien'], linkMode: 'torrents', hlsProviders: [] }, diagnostics);
  assert.deepEqual(streams, []);
  assert.equal(calls, 1);
  assert.ok(diagnostics.skipped.includes('cpasbien'));
});

test('un 429 de Cpasbien queda aislado y no elimina resultados de otra fuente', async t => {
  restoreEnv(t, 'CPASBIEN_BASE_URL');
  process.env.CPASBIEN_BASE_URL = BASE;
  const diagnostics = { errors: [] };
  const streams = await getStreams('movie', 'tt123', async raw => {
    const url = new URL(String(raw));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', year: 2020 } });
    if (url.hostname === 'cpasbien.example') return new Response('rate limited', { status: 429, headers: { 'Retry-After': '30' } });
    if (url.hostname === 'api.knaben.org') return Response.json({ hits: [{ title: 'Example 2020 1080p', hash: H3, seeders: 9 }] });
    throw new Error(`URL inesperada: ${url}`);
  }, { providers: ['cpasbien', 'knaben'], linkMode: 'torrents', hlsProviders: [], limit: 10 }, diagnostics);
  assert.deepEqual(streams.map(stream => stream.infoHash), [H3]);
  assert.ok(diagnostics.errors.some(error => error.source === 'cpasbien' && error.code === 'RATE_LIMITED'));
  assert.equal(diagnostics.retryAfterMs, 30_000);
});
