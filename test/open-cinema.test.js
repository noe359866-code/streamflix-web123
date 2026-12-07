import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getOpenCinemaStreams } from '../addon/open-cinema.js';
import { defaults, getStreams, parseConfig } from '../addon/index.js';

const ok = data => ({ ok: true, json: async () => data });
const meta = { name: 'Example Film', year: 1940 };
function locFetcher(payload) {
  return async url => {
    if (String(url).includes('cinemeta')) return ok({ meta });
    if (String(url).includes('loc.gov/search')) return ok(payload);
    throw new Error(`unexpected request ${url}`);
  };
}

test('LOC da stream MP4 solo con título, año y derechos explícitos', async () => {
  const fetcher = locFetcher({ results: [{ title: 'Example Film', date: '1940', rights: 'No known restrictions', resources: [{ url: 'https://www.loc.gov/media/film.mp4' }] }] });
  assert.deepEqual(await getOpenCinemaStreams(fetcher, 'series', meta), []);
  const streams = await getOpenCinemaStreams(fetcher, 'movie', meta);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://www.loc.gov/media/film.mp4');
});

test('LOC no trata búsqueda, derechos inciertos o dominios externos como reproducibles', async () => {
  const fetcher = locFetcher({ results: [
    { title: 'Example Film', date: '1940', rights: 'Copyright status undetermined', resources: [{ url: 'https://www.loc.gov/media/film.mp4' }] },
    { title: 'Example Film', date: '1940', rights: 'Public domain', resources: [{ url: 'https://evil.example/film.mp4' }] },
    { title: 'Other Film', date: '1940', rights: 'Public domain', resources: [{ url: 'https://www.loc.gov/media/other.mp4' }] }
  ] });
  assert.deepEqual(await getOpenCinemaStreams(fetcher, 'movie', meta), []);
});

test('LOC está habilitado como proveedor predeterminado y en la configuración', () => {
  assert.ok(defaults.providers.includes('loc'));
  const token = Buffer.from(JSON.stringify({ providers: ['loc'], limit: 10 })).toString('base64url');
  assert.ok(parseConfig(token));
});

test('resultados LOC se suman a streams de película', async () => {
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return ok({ meta });
    if (String(url).includes('loc.gov/search')) return ok({ results: [{ title: 'Example Film', date: '1940', rights: 'Public domain', resources: [{ url: 'https://www.loc.gov/media/film.mp4' }] }] });
    return ok({ hits: [] });
  };
  const streams = await getStreams('movie', 'tt1234567', fetcher, { providers: ['loc'], limit: 10 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Library of Congress');
});
