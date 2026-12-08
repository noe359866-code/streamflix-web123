import test from 'node:test';
import assert from 'node:assert/strict';
import { matches } from '../addon/common.js';
import { selectStreams } from '../addon/stream-results.js';
import { handleApiRequest } from '../addon/http.js';

const config = { qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 };
const hash = 'a'.repeat(40);

test('descarta etiquetas de episodios múltiples o contradictorias sin archivo seleccionado', () => {
  assert.equal(matches('Example', 'Example S01E01 1080p', 'series', 1, 1), true);
  for (const title of ['Example S01E01.S01E02 1080p', 'Example S01E01.S02E01 1080p', 'Example S01E01-E02 1080p', 'Example S01E01.02 1080p']) {
    assert.equal(matches('Example', title, 'series', 1, 1), false, title);
  }
});

test('al deduplicar una serie conserva la versión con índice de archivo comprobado', () => {
  const candidates = [
    { name: 'Example S01E01 1080p', hash, source: 'Sin índice', seeders: 90 },
    { name: 'Example temporada completa 1080p', hash, source: 'Archivo verificado', seeders: 5, verified: true, fileIdx: 3 }
  ];
  const result = selectStreams(candidates, { meta: { name: 'Example' }, type: 'series', season: 1, episode: 1, config });
  assert.equal(result.length, 1);
  assert.equal(result[0].infoHash, hash);
  assert.equal(result[0].fileIdx, 3);
  assert.match(result[0].title, /Archivo verificado/);
});

test('manifiesto y opciones CORS son compatibles con clientes de addon', async () => {
  async function request(url, method = 'GET') {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    await handleApiRequest({ url, method, headers: { host: 'addon.example', 'x-forwarded-proto': 'https' } }, res,
      async () => { throw new Error('sin TMDb'); });
    return res;
  }
  const manifest = await request('/manifest.json');
  const data = JSON.parse(manifest.body);
  assert.equal(manifest.status, 200);
  assert.equal(manifest.headers['Access-Control-Allow-Origin'], '*');
  assert.ok(data.resources.includes('stream'));
  assert.deepEqual(data.types, ['movie', 'series']);
  const options = await request('/stream/series/tt1234567:1:1.json', 'OPTIONS');
  assert.equal(options.status, 204);
  assert.equal(options.headers['Access-Control-Allow-Origin'], '*');
});
