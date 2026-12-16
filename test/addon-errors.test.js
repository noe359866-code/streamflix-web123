import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDeadline, validStreamId, classifyError } from '../addon/errors.js';
import { getStreams } from '../addon/index.js';
import { createRequestGate } from '../addon/common.js';
import { handleApiRequest } from '../addon/http.js';
import { FANPELIS_ORIGIN } from '../addon/fanpelis.js';

const config = { providers: ['knaben', 'blackhole'], qualities: ['1080p'], languages: ['unknown'], limit: 10 };
const token = Buffer.from(JSON.stringify(config)).toString('base64url');
const response = data => ({ ok: true, json: async () => data });
async function request(path, fetcher, method = 'GET') {
  const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
  await handleApiRequest({ url: path, method, headers: { host: 'example.test' } }, res, fetcher);
  return res;
}

test('classifyError no filtra códigos HTTP ni TypeError de red a mensajes internos', () => {
  assert.equal(classifyError(Object.assign(new Error('TMDb HTTP 504'), { status: 504 })).status, 504);
  assert.equal(classifyError(Object.assign(new Error('HTTP 503'), { status: 503 })).code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(classifyError(new TypeError('fetch failed')).code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(classifyError(new SyntaxError('Unexpected token')).code, 'INVALID_RESPONSE');
  assert.doesNotMatch(classifyError(new Error('https://secret.example/token=1')).message, /secret\.example|token=/);
});

test('deadline limita adaptadores colgados y consume rechazos tardíos', async () => {
  await assert.rejects(withDeadline(() => new Promise(() => {}), 5), { code: 'UPSTREAM_TIMEOUT' });
  await assert.rejects(withDeadline(() => new Promise((_, reject) => setTimeout(() => reject(Error('late')), 15)), 2), { code: 'UPSTREAM_TIMEOUT' });
  assert.equal(await withDeadline(() => 42, 100), 42);
});

test('valida IDs IMDb/TMDb del manifiesto y rechaza temporadas especiales u otros inválidos', () => {
  assert.equal(validStreamId('movie', 'tt123'), true);
  assert.equal(validStreamId('movie', 'tmdb:603'), true);
  assert.equal(validStreamId('series', 'tt123:1:2'), true);
  assert.equal(validStreamId('series', 'tmdb:1399:1:1'), true);
  assert.equal(validStreamId('series', 'tt123:0:1'), false);
  for (const id of ['tt123', 'tt123:1:0', 'tt123:1000:1', 'tt123:1:1000', 'tt123:1:1:2', 'tmdb:1399:0:1']) assert.equal(validStreamId('series', id), false);
  assert.equal(validStreamId('movie', 'tt123:1:1'), false);
  assert.equal(validStreamId('movie', 'tmdb:0'), false);
});

test('GET y HEAD inválidos no consultan proveedores', async () => {
  for (const method of ['GET', 'HEAD']) {
    const res = await request('/stream/series/tt123%3A1%3A0.json', () => { throw Error('No debe llamarse'); }, method);
    assert.equal(res.status, 400);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    if (method === 'HEAD') assert.equal(res.body, undefined);
  }
});

test('la ruta Stremio acepta tmdb: y usa FanPelis como HLS sin consultar fuentes que exigen IMDb', async () => {
  const calls = [];
  const res = await request('/stream/movie/tmdb%3A603.json', async raw => {
    const url = new URL(String(raw));
    calls.push(url.href);
    assert.equal(url.origin, FANPELIS_ORIGIN);
    return response({ streams: [{ title: 'The Matrix · 1080p HLS', url: 'https://cdn.example/movie/master.m3u8' }] });
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(calls, [`${FANPELIS_ORIGIN}/stream/movie/tmdb%3A603.json`]);
  assert.ok(JSON.parse(res.body).streams.some(stream => stream.url === 'https://cdn.example/movie/master.m3u8'));
});

test('fallos reales responden JSON seguro, CORS y sin caché; vacío válido sigue siendo 200', async () => {
  const fail = await request(`/${token}/stream/movie/tt123.json`, async () => { throw Error('https://private.test?token=SECRET'); });
  assert.equal(fail.status, 503);
  assert.equal(fail.headers['Cache-Control'], 'no-store');
  assert.equal(fail.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(fail.headers['Retry-After'], '15');
  assert.equal(JSON.parse(fail.body).code, 'SOURCES_UNAVAILABLE');
  assert.doesNotMatch(fail.body, /SECRET|private/);
  const diagnostics = { errors: [] };
  const empty = await getStreams('movie', 'tt123', async url => response(String(url).includes('cinemeta') ? { meta: { name: 'Example' } } : { hits: [], results: [] }), config, diagnostics);
  assert.deepEqual(empty, []);
  assert.deepEqual(diagnostics.errors, []);
});

test('conserva streams de la fuente sana pero no cachea una respuesta degradada', async () => {
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (String(url).includes('knaben')) return response({ hits: [{ title: 'Example 2020 1080p', hash: 'a'.repeat(40), seeders: 5 }] });
    throw Error('HTTP 429');
  };
  const diagnostics = { errors: [] };
  assert.equal((await getStreams('movie', 'tt123', fetcher, config, diagnostics)).length, 1);
  assert.equal(diagnostics.errors[0].code, 'RATE_LIMITED');
  const res = await request(`/${token}/stream/movie/tt123.json`, fetcher);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.ok(JSON.parse(res.body).streams.some(stream => stream.infoHash === 'a'.repeat(40)));
});

test('gates estrictos no convierten errores en vacíos cacheados y permiten recuperación', async () => {
  const gate = createRequestGate({ ttlMs: 10000, propagateErrors: true });
  await assert.rejects(gate('key', async () => { throw Error('offline'); }), /offline/);
  assert.deepEqual(await gate('key', async () => ['recovered']), ['recovered']);
  assert.equal(classifyError(new SyntaxError('secret payload')).code, 'INVALID_RESPONSE');
  assert.equal(classifyError({ name: 'TimeoutError' }).status, 504);
});

test('un vacío con una fuente caída responde 200 sin cachear el resultado parcial', async () => {
  // Antes: vacío + cualquier fuente caída => 503, que Stremio muestra como error/reintento.
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (String(url).includes('knaben')) return response({ hits: [] });
    throw Error('HTTP 429');
  };
  const res = await request(`/${token}/stream/movie/tt123.json`, fetcher);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(JSON.parse(res.body).streams, []);
  assert.equal(res.headers['Retry-After'], undefined);
});

test('sin metadatos (nadie respondió) se mantiene el error sin caché', async () => {
  const fetcher = async () => { throw Error('HTTP 503'); };
  const res = await request(`/${token}/stream/movie/tt556.json`, fetcher);
  assert.equal(res.status, 503);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(JSON.parse(res.body).code, 'SOURCES_UNAVAILABLE');
  assert.equal(res.headers['Retry-After'], '15');
});

test('diagnostics cuenta las fuentes que respondieron aunque devuelvan vacío', async () => {
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (String(url).includes('knaben')) return response({ hits: [] });
    throw Error('HTTP 500');
  };
  const diagnostics = { errors: [] };
  assert.deepEqual(await getStreams('movie', 'tt777', fetcher, { providers: ['knaben', 'blackhole'], qualities: ['1080p'], languages: ['unknown'], limit: 10 }, diagnostics), []);
  assert.equal(diagnostics.successes, 1);
  assert.equal(diagnostics.errors[0].source, 'blackhole');
});
