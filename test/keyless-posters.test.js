import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKeylessPosters,
  queryTvmazePoster,
  queryWikipediaPoster,
  tvmazePosterFromLookup,
  wikipediaCandidates,
  wikipediaPosterFromSummary
} from '../addon/keyless-posters.js';
import { parseConfig } from '../addon/config.js';

const GOT_POSTER = 'https://static.tvmaze.com/uploads/images/original_untouched/498/1245274.jpg';
const MATRIX_POSTER = 'https://upload.wikimedia.org/wikipedia/en/d/db/The_Matrix.png';
const KEYLESS = { posterProvider: 'keyless' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function userAgentOf(options) {
  const headers = options?.headers;
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get('user-agent') || headers.get('User-Agent') || '';
  return headers['User-Agent'] || headers['user-agent'] || '';
}

test('sin clave: TVmaze exige externals.imdb coincidente e imagen HTTPS', () => {
  const data = { externals: { imdb: 'tt0944947' }, image: { original: GOT_POSTER } };
  assert.equal(tvmazePosterFromLookup(data, 'tt0944947'), GOT_POSTER);
  assert.equal(tvmazePosterFromLookup({ image: { original: GOT_POSTER } }, 'tt0944947'), GOT_POSTER);
  assert.equal(tvmazePosterFromLookup(data, 'tt0120737'), null);
  assert.equal(tvmazePosterFromLookup({ image: { original: 'http://inseguro.example/p.jpg' } }, 'tt0944947'), null);
  assert.equal(tvmazePosterFromLookup(null, 'tt0944947'), null);
});

test('sin clave: Wikipedia estricta exige el año en la descripción; la desambiguada no', () => {
  const summary = { originalimage: { source: MATRIX_POSTER }, description: '1999 film by the Wachowskis' };
  const meta = { name: 'The Matrix', type: 'movie', year: 1999 };
  assert.equal(wikipediaPosterFromSummary(summary, meta), MATRIX_POSTER);
  assert.equal(wikipediaPosterFromSummary(summary, { ...meta, year: 2003 }), null);
  assert.equal(wikipediaPosterFromSummary(summary, { ...meta, year: 2003 }, { strictYear: false }), MATRIX_POSTER);
  // Sin año conocido: basta con que la descripción declare film/serie según el tipo.
  assert.equal(wikipediaPosterFromSummary(summary, { name: 'The Matrix', type: 'movie' }), MATRIX_POSTER);
  assert.equal(wikipediaPosterFromSummary(summary, { name: 'The Matrix', type: 'series' }), null);
  assert.equal(wikipediaPosterFromSummary({ description: '1999 film' }, meta), null);
});

test('sin clave: candidatos Wikipedia con desambiguación por año o tipo', () => {
  assert.deepEqual(wikipediaCandidates({ name: 'The Matrix', type: 'movie', year: 1999 }), [
    { title: 'The Matrix (1999 film)', strictYear: false },
    { title: 'The Matrix', strictYear: true }
  ]);
  assert.deepEqual(wikipediaCandidates({ name: 'Game of Thrones', type: 'series', year: 2011 })[0],
    { title: 'Game of Thrones (TV series)', strictYear: false });
  assert.deepEqual(wikipediaCandidates({ name: '', type: 'movie' }), []);
});

test('sin clave: la consulta TVmaze lleva el IMDb y un User-Agent identificable', async () => {
  const seen = [];
  const fetcher = async (url, options) => {
    seen.push({ url: String(url), ua: userAgentOf(options) });
    return jsonResponse({ externals: { imdb: 'tt0944947' }, image: { original: GOT_POSTER } });
  };
  assert.equal(await queryTvmazePoster(fetcher, 'tt0944947'), GOT_POSTER);
  assert.equal(seen[0].url, 'https://api.tvmaze.com/lookup/shows?imdb=tt0944947');
  assert.match(seen[0].ua, /^Magnetar\/0\.0\.10 /);
  assert.equal(await queryTvmazePoster(fetcher, 'tmdb:1399'), null);
  assert.equal(seen.length, 1);
});

test('sin clave: Wikipedia pide primero el artículo desambiguado', async () => {
  const seen = [];
  const fetcher = async url => {
    seen.push(String(url));
    return jsonResponse({
      originalimage: { source: MATRIX_POSTER },
      description: '1999 film by the Wachowskis'
    });
  };
  assert.equal(await queryWikipediaPoster(fetcher, { name: 'The Matrix', type: 'movie', year: 1999 }), MATRIX_POSTER);
  assert.deepEqual(seen, ['https://en.wikipedia.org/api/rest_v1/page/summary/The_Matrix_(1999_film)']);
});

test('sin clave: serie con IMDb recibe el póster de TVmaze aunque ya tenga uno de Cinemeta', async () => {
  const seen = [];
  const fetcher = async url => {
    seen.push(String(url));
    return jsonResponse({ externals: { imdb: 'tt0944947' }, image: { original: GOT_POSTER } });
  };
  const meta = { id: 'tt0944947', type: 'series', name: 'Game of Thrones', poster: 'https://cinemeta.example/got.jpg' };
  const [out] = await applyKeylessPosters([meta], KEYLESS, fetcher);
  assert.equal(out.poster, GOT_POSTER);
  assert.equal(out.posterShape, 'poster');
  assert.equal(meta.poster, 'https://cinemeta.example/got.jpg');
  assert.deepEqual(seen, ['https://api.tvmaze.com/lookup/shows?imdb=tt0944947']);
});

test('sin clave: película con póster no se consulta; sin póster se rellena desde Wikipedia', async () => {
  const seen = [];
  const fetcher = async url => {
    seen.push(String(url));
    return jsonResponse({ originalimage: { source: MATRIX_POSTER }, description: '1999 film by the Wachowskis' });
  };
  const conPoster = { id: 'tt0133093', type: 'movie', name: 'The Matrix', year: 1999, poster: 'https://cinemeta.example/matrix.jpg' };
  const sinPoster = { id: 'tt0133093', type: 'movie', name: 'The Matrix', year: 1999 };
  const [conOut, sinOut] = await applyKeylessPosters([conPoster, sinPoster], KEYLESS, fetcher);
  assert.equal(conOut, conPoster);
  assert.equal(sinOut.poster, MATRIX_POSTER);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /The_Matrix_\(1999_film\)/);
});

test('sin clave: si TVmaze no encuentra la serie y falta póster, Wikipedia rellena', async () => {
  const seen = [];
  const fetcher = async url => {
    const value = String(url);
    seen.push(value);
    if (value.startsWith('https://api.tvmaze.com/')) return jsonResponse({ error: 'not found' }, 404);
    return jsonResponse({ originalimage: { source: GOT_POSTER }, description: 'American fantasy drama television series' });
  };
  const meta = { id: 'tt0944947', type: 'series', name: 'Game of Thrones', year: 2011 };
  const [out] = await applyKeylessPosters([meta], KEYLESS, fetcher);
  assert.equal(out.poster, GOT_POSTER);
  assert.ok(seen.some(url => url.includes('api.tvmaze.com')));
  assert.ok(seen.some(url => url.includes('Game_of_Thrones_(TV_series)')));
});

test('sin clave: modo local, modo sólo-info y otros proveedores no tocan la red', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return jsonResponse({}); };
  const meta = { id: 'tt0944947', type: 'series', name: 'Game of Thrones' };
  assert.deepEqual(await applyKeylessPosters([meta], { posterProvider: 'keyless', ratings: { offline: true } }, fetcher), [meta]);
  assert.deepEqual(await applyKeylessPosters([meta], { posterProvider: 'keyless', displayMode: 'info' }, fetcher), [meta]);
  assert.deepEqual(await applyKeylessPosters([meta], { posterProvider: 'rpdb' }, fetcher), [meta]);
  assert.deepEqual(await applyKeylessPosters([meta], {}, fetcher), [meta]);
  assert.equal(calls, 0);
});

test('sin clave: el token acepta posterProvider keyless', () => {
  const base = { qualities: ['720p'], languages: ['latino'], sort: 'seeders', limit: 10 };
  assert.equal(parseConfig(encode({ ...base, posterProvider: 'keyless' })).posterProvider, 'keyless');
  assert.equal(parseConfig(encode({ ...base, posterProvider: 'desconocido' })), null);
});
