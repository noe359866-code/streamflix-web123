import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPosterProvider } from '../addon/catalog-options.js';
import { parseConfig } from '../addon/config.js';
import { handleApiRequest } from '../addon/http.js';
import { clearCatalogCache } from '../addon/catalog.js';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';
import { clearPlatformCache } from '../addon/platforms.js';
import { clearRatingsCache, enrichMetaWithRatings } from '../addon/ratings.js';

const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const base = {
  region: 'NI', linkMode: 'hls', qualities: ['1080p'], languages: ['latino'],
  languageVersion: 2, sort: 'seeders', limit: 20,
  catalogs: { imdb: true, nuvio: false, tmdb: false }
};
const originalMeta = {
  id: 'tt0133093', moviedb_id: 603, type: 'movie', name: 'The Matrix',
  poster: 'https://images.example/original.jpg', background: 'https://images.example/original-bg.jpg',
  description: 'Neo learns the truth.'
};
const ratings = { imdbId: 'tt0133093', scores: { imdb: { source: 'imdb', value: 8.7, scale: 10 } } };
const openOptions = { position: 'br', badgeStyle: 'h', labelStyle: 'o', badgeSize: 'm', badgeShape: 'r', badgeBackground: 'd', ratingsLimit: 4, backdrops: true };

function mockRes() {
  const headers = {};
  return {
    status: 200, headers, body: '', headersSent: false, writableEnded: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status; this.headersSent = true;
      for (const [key, value] of Object.entries(extra)) headers[String(key).toLowerCase()] = value;
    },
    end(chunk) { if (chunk !== undefined) this.body += String(chunk); this.writableEnded = true; },
    json() { return JSON.parse(this.body); }
  };
}

test('displayMode es optional, allowlistado y separa información de imágenes sin romper legacy', () => {
  assert.equal(parseConfig(encodeToken({ ...base, displayMode: 'invalid' }), {}), null);
  assert.equal('displayMode' in parseConfig(encodeToken(base), {}), false);
  for (const mode of ['info', 'poster', 'both']) {
    assert.equal(parseConfig(encodeToken({ ...base, displayMode: mode }), {}).displayMode, mode);
  }

  const metas = [originalMeta];
  const open = { posterProvider: 'openposterdb', posterOptions: openOptions, ratings: { sources: ['imdb'] } };
  assert.equal(applyPosterProvider(metas, { ...open, displayMode: 'info' }), metas);
  const poster = applyPosterProvider(metas, { ...open, displayMode: 'poster' })[0];
  assert.equal(new URL(poster.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(new URL(poster.background).pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
  assert.equal(applyPosterProvider(metas, { ...open, displayMode: 'both' })[0].poster, poster.poster);

  const info = enrichMetaWithRatings(originalMeta, ratings, { ...open, displayMode: 'info' });
  assert.equal(info.poster, originalMeta.poster);
  assert.equal(info.background, originalMeta.background);
  assert.equal(info.imdbRating, '8.7');
  assert.match(info.description, /IMDb 8\.7/);

  const posterOnly = enrichMetaWithRatings(originalMeta, ratings, { ...open, displayMode: 'poster' });
  assert.equal(posterOnly.poster, poster.poster);
  assert.equal(posterOnly.background, poster.background);
  assert.equal(posterOnly.imdbRating, undefined);
  assert.equal(posterOnly.description, originalMeta.description);
  assert.equal(posterOnly.links, undefined);

  const both = enrichMetaWithRatings(originalMeta, ratings, { ...open, displayMode: 'both' });
  assert.equal(both.poster, poster.poster);
  assert.match(both.description, /IMDb 8\.7/);
  assert.equal(both.imdbRating, '8.7');

  for (const provider of [
    { posterProvider: 'openposterdb', posterOptions: openOptions },
    { posterProvider: 'betterposters' },
    { posterProvider: 'rpdb', rpdbKey: 't0-free-rpdb' }
  ]) {
    assert.equal(applyPosterProvider(metas, { ...provider, displayMode: 'both', ratings: { offline: true } }), metas);
  }
});

test('HTTP anuncia meta y aplica info/poster/both en catálogo, ficha y streams', async () => {
  clearCatalogCache(); clearNuvioCatalogCache(); clearPlatformCache(); clearRatingsCache();
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url.hostname);
    if (url.hostname.includes('cinemeta')) {
      if (url.pathname.includes('/meta/')) return { ok: true, json: async () => ({ meta: { ...originalMeta, imdbRating: '8.7' } }) };
      return { ok: true, json: async () => ({ metas: [{ ...originalMeta, imdbRating: '8.7' }] }) };
    }
    if (url.hostname.includes('fanpelis') || url.pathname.includes('/stream/')) {
      return { ok: true, json: async () => ({ streams: [{ name: 'FanPelis · HLS', url: 'https://cdn.example/master.m3u8' }] }) };
    }
    return { ok: false, json: async () => ({}), text: async () => '' };
  };
  const request = async url => {
    const res = mockRes();
    await handleApiRequest({ method: 'GET', url, headers: { host: 'example.test' } }, res, fetcher);
    return res;
  };
  const tokenFor = extra => encodeToken({ ...base, ...extra });
  try {
    const infoToken = tokenFor({ displayMode: 'info' });
    const infoManifest = await request(`/${infoToken}/manifest.json`);
    assert.equal(infoManifest.status, 200);
    assert.equal(infoManifest.json().resources.includes('meta'), true);
    const infoCatalog = (await request(`/${infoToken}/catalog/movie/cm_top.json`)).json().metas[0];
    assert.equal(infoCatalog.poster, originalMeta.poster);
    assert.equal(infoCatalog.background, originalMeta.background);
    assert.equal(infoCatalog.imdbRating, '8.7');
    const infoMeta = (await request(`/${infoToken}/meta/movie/tt0133093.json`)).json().meta;
    assert.equal(infoMeta.poster, originalMeta.poster);
    assert.match(infoMeta.description, /IMDb 8\.7/);
    const infoStreams = (await request(`/${infoToken}/stream/movie/tt0133093.json`)).json().streams;
    assert.ok(infoStreams.some(stream => stream.name === 'Puntuaciones' && /IMDb 8\.7/.test(stream.title)));

    clearRatingsCache();
    calls.length = 0;
    const posterToken = tokenFor({
      displayMode: 'poster', posterProvider: 'openposterdb', posterOptions: openOptions,
      ratings: { enabled: true, includeMeta: true, publicAggregator: true, sources: ['imdb'] }
    });
    const posterManifest = await request(`/${posterToken}/manifest.json`);
    assert.equal(posterManifest.json().resources.includes('meta'), true);
    const posterCatalog = (await request(`/${posterToken}/catalog/movie/cm_top.json`)).json().metas[0];
    assert.equal(new URL(posterCatalog.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
    assert.equal(new URL(posterCatalog.background).pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
    assert.equal(posterCatalog.imdbRating, undefined);
    calls.length = 0;
    const posterMeta = (await request(`/${posterToken}/meta/movie/tt0133093.json`)).json().meta;
    assert.equal(new URL(posterMeta.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
    assert.equal(new URL(posterMeta.background).pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
    assert.equal(posterMeta.description, originalMeta.description);
    assert.equal(posterMeta.imdbRating, undefined);
    assert.equal(calls.includes('rating-aggregator.elfhosted.com'), false, 'poster-only no consulta el agregador JSON');
    const posterStreams = (await request(`/${posterToken}/stream/movie/tt0133093.json`)).json().streams;
    assert.equal(posterStreams.some(stream => stream.name === 'Puntuaciones'), false);

    const bothToken = tokenFor({ displayMode: 'both', posterProvider: 'openposterdb', posterOptions: openOptions });
    const bothManifest = await request(`/${bothToken}/manifest.json`);
    assert.equal(bothManifest.json().resources.includes('meta'), true);
    const bothCatalog = (await request(`/${bothToken}/catalog/movie/cm_top.json`)).json().metas[0];
    assert.equal(new URL(bothCatalog.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
    assert.equal(new URL(bothCatalog.poster).searchParams.get('ratings_limit'), '4');
    assert.equal(bothCatalog.imdbRating, '8.7');
    const bothMeta = (await request(`/${bothToken}/meta/movie/tt0133093.json`)).json().meta;
    assert.equal(new URL(bothMeta.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
    assert.equal(bothMeta.imdbRating, '8.7');
    assert.match(bothMeta.description, /IMDb 8\.7/);
    const bothStreams = (await request(`/${bothToken}/stream/movie/tt0133093.json`)).json().streams;
    assert.ok(bothStreams.some(stream => stream.name === 'Puntuaciones' && /IMDb 8\.7/.test(stream.title)));

    const offlineToken = tokenFor({
      displayMode: 'both', posterProvider: 'openposterdb',
      ratings: { offline: true, sources: ['imdb'] }
    });
    const offlineCatalog = (await request(`/${offlineToken}/catalog/movie/cm_top.json`)).json().metas[0];
    assert.equal(offlineCatalog.imdbRating, undefined);
    assert.equal(offlineCatalog.poster, originalMeta.poster);

    const standardToken = tokenFor({ displayMode: 'poster', posterProvider: 'none' });
    const standardManifest = await request(`/${standardToken}/manifest.json`);
    assert.equal(standardManifest.json().resources.includes('meta'), false);
  } finally {
    clearCatalogCache(); clearNuvioCatalogCache(); clearPlatformCache(); clearRatingsCache();
  }
});

test('HTTP both conserva la tarjeta de puntuaciones cuando no hay streams reproducibles', async () => {
  clearCatalogCache(); clearNuvioCatalogCache(); clearPlatformCache(); clearRatingsCache();
  const token = encodeToken({ ...base, displayMode: 'both', posterProvider: 'openposterdb' });
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname.includes('cinemeta')) {
      return { ok: true, json: async () => ({ meta: { ...originalMeta, imdbRating: '8.7' } }) };
    }
    if (url.hostname.includes('fanpelis') || url.pathname.includes('/stream/')) {
      return { ok: true, json: async () => ({ streams: [] }) };
    }
    return { ok: false, json: async () => ({}), text: async () => '' };
  };
  try {
    const res = mockRes();
    await handleApiRequest({ method: 'GET', url: `/${token}/stream/movie/tt0133093.json`, headers: { host: 'example.test' } }, res, fetcher);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json().streams.map(stream => stream.name), ['Puntuaciones']);
    assert.match(res.json().streams[0].title, /IMDb 8\.7/);
  } finally {
    clearCatalogCache(); clearNuvioCatalogCache(); clearPlatformCache(); clearRatingsCache();
  }
});
