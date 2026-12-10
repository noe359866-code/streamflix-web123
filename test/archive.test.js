import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getArchiveStreams } from '../addon/archive.js';
import { getStreams } from '../addon/index.js';
const response = data => ({ ok: true, json: async () => data });
const hash = '0123456789abcdef0123456789abcdef01234567';
function mock(url) {
  const u = new URL(String(url));
  if (u.hostname.includes('cinemeta')) return response({ meta: { name: 'Sintel', year: 2010 } });
  if (u.hostname === 'api.knaben.org') return response({ hits: [{ title: 'Sintel 2010 1080p', hash, seeders: 4 }] });
  if (u.pathname === '/advancedsearch.php') return response({ response: { docs: [
    { identifier: 'sintel', title: 'Sintel', year: 2010 },
    { identifier: 'wrong-year', title: 'Sintel', year: 2011 },
    { identifier: '../bad', title: 'Sintel', year: 2010 }
  ] } });
  if (u.pathname === '/metadata/sintel') return response({ metadata: { title: 'Sintel', year: 2010, mediatype: 'movies' }, files: [
    { name: 'Sintel trailer.mp4', size: '30000000' }, { name: '../secret.mp4', size: '999999999' },
    { name: 'sintel HD.mp4', size: '5000000' }, { name: 'private.mp4', private: 'true', size: '999999999' }
  ] });
  throw new Error('unexpected ' + url);
}
test('Archive fusiona MP4 con torrent, evitando archivo privado, trailer y rutas inválidas', async () => {
  const streams = await getStreams('movie', 'tt123', mock, { providers: ['knaben', 'archive'], limit: 2 });
  assert.equal(streams.length, 2);
  assert.equal(streams[0].infoHash, hash);
  assert.equal(streams[1].url, 'https://archive.org/download/sintel/sintel%20HD.mp4');
});
test('Archive solo busca películas y no inventa episodios o año', async () => {
  const meta = { name: 'Sintel', year: 2010 };
  assert.deepEqual(await getArchiveStreams(mock, 'series', meta), []);
  assert.deepEqual(await getArchiveStreams(mock, 'movie', { name: 'Sintel' }), []);
});
test('Archive omite elementos restringidos y fallos de metadatos', async () => {
  const fetcher = async url => {
    if (String(url).includes('advancedsearch')) return response({ response: { docs: [{ identifier: 'restricted', title: 'Sintel', year: 2010 }] } });
    return response({ metadata: { title: 'Sintel', year: 2010, mediatype: 'movies', 'access-restricted-item': 'true' }, files: [{ name: 'movie.mp4' }] });
  };
  assert.deepEqual(await getArchiveStreams(fetcher, 'movie', { name: 'Sintel', year: 2010 }), []);
});

test('Archive conserva fichas válidas y propaga el error si fallan todas', async () => {
  const fetcher = failAll => async raw => {
    const url = new URL(raw);
    if (url.pathname === '/advancedsearch.php') return response({ response: { docs: [1, 2].map(id => ({ identifier: `sintel-${id}`, title: 'Sintel', year: 2010 })) } });
    if (failAll || url.pathname.endsWith('-1')) return new Response('unavailable', { status: 503 });
    return response({ metadata: { title: 'Sintel', year: 2010, mediatype: 'movies' }, files: [{ name: 'movie.mp4', size: '1000' }] });
  };
  const meta = { name: 'Sintel', year: 2010 };
  await assert.rejects(getArchiveStreams(fetcher(true), 'movie', meta));
  const streams = await getArchiveStreams(fetcher(false), 'movie', meta);
  assert.equal(streams.length, 1);
  assert.match(streams[0].url, /sintel-2\/movie\.mp4$/);
});
