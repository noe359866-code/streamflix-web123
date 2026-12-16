import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FANPELIS_MANIFEST_CONTRACT,
  FANPELIS_MANIFEST_URL,
  FANPELIS_ORIGIN,
  FANPELIS_STREAM_NAME,
  getFanPelisStreams,
  parseFanPelisStreams
} from '../addon/fanpelis.js';
import { getStreams } from '../addon/index.js';

const jsonResponse = data => ({ ok: true, status: 200, json: async () => data });

test('FanPelis sigue el contrato del manifiesto y las rutas Stremio de IMDb/TMDb', async () => {
  const requested = [];
  const fetcher = async url => {
    requested.push(String(url));
    return jsonResponse({ streams: [{ title: 'Película latina · 1080p', url: 'https://cdn.example/video/master.m3u8?token=play' }] });
  };
  const movie = await getFanPelisStreams('movie', 'tt1234567', fetcher);
  const episode = await getFanPelisStreams('series', 'tt7654321:2:7', fetcher);
  const tmdbMovie = await getFanPelisStreams('movie', 'tmdb:603', fetcher);
  const tmdbEpisode = await getFanPelisStreams('series', 'tmdb:1399:1:1', fetcher);

  assert.equal(FANPELIS_MANIFEST_URL, `${FANPELIS_ORIGIN}/manifest.json`);
  assert.deepEqual(FANPELIS_MANIFEST_CONTRACT, {
    resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:']
  });
  assert.deepEqual(requested, [
    `${FANPELIS_ORIGIN}/stream/movie/tt1234567.json`,
    `${FANPELIS_ORIGIN}/stream/series/tt7654321%3A2%3A7.json`,
    `${FANPELIS_ORIGIN}/stream/movie/tmdb%3A603.json`,
    `${FANPELIS_ORIGIN}/stream/series/tmdb%3A1399%3A1%3A1.json`
  ]);
  assert.equal(movie[0].name, FANPELIS_STREAM_NAME);
  assert.equal(movie[0].title, 'Película latina · 1080p');
  assert.equal(movie[0].url, 'https://cdn.example/video/master.m3u8?token=play');
  assert.equal(episode.length, 1);
  assert.equal(tmdbMovie.length, 1);
  assert.equal(tmdbEpisode.length, 1);
});

test('normaliza el objeto Stremio HLS real, preserva hints útiles y filtra headers sensibles', () => {
  const streams = parseFanPelisStreams({ streams: [
    {
      name: '🔵 1080p · FHD · HLS',
      title: '  Opción\n 1  ',
      url: 'https://cdn.example/master.m3u8#fragment',
      behaviorHints: {
        bingeGroup: 'fanpelis-unk-hls',
        notWebReady: true,
        videoSize: 1_053_576_303_174,
        proxyHeaders: { request: {
          Referer: 'https://watch.example/player',
          Origin: 'https://watch.example',
          Accept: 'application/vnd.apple.mpegurl',
          Cookie: 'session=private',
          Authorization: 'Bearer secret',
          'X-Evil': 'ignored'
        }, response: { 'Access-Control-Allow-Origin': '*' } }
      }
    },
    { title: 'duplicate', url: 'https://cdn.example/master.m3u8' },
    { title: 'plain HTTP', url: 'http://cdn.example/master.m3u8' },
    { title: 'MP4 is not HLS', url: 'https://cdn.example/movie.mp4' },
    { title: 'Private IP', url: 'https://127.0.0.1/master.m3u8' },
    { title: 'Credentials', url: 'https://user:pass@cdn.example/master.m3u8' }
  ] });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, FANPELIS_STREAM_NAME);
  assert.equal(streams[0].title, '🔵 1080p · FHD · HLS · Opción 1');
  assert.equal(streams[0].url, 'https://cdn.example/master.m3u8');
  assert.deepEqual(streams[0].behaviorHints, {
    bingeGroup: 'fanpelis-unk-hls',
    notWebReady: true,
    videoSize: 1_053_576_303_174,
    proxyHeaders: { request: {
      Referer: 'https://watch.example/player',
      Origin: 'https://watch.example',
      Accept: 'application/vnd.apple.mpegurl'
    } }
  });
});

test('FanPelis rechaza tipos/IDs ajenos, respuestas incorrectas y no convierte errores en streams', async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    return jsonResponse({ metas: [] });
  };
  await assert.rejects(getFanPelisStreams('movie', 'tt1234567', fetcher), /Respuesta HLS/);
  assert.deepEqual(await getFanPelisStreams('series', 'tt1234567', fetcher), []);
  assert.deepEqual(await getFanPelisStreams('movie', 'tmdb:0', fetcher), []);
  assert.deepEqual(await getFanPelisStreams('series', 'tmdb:1399:0:1', fetcher), []);
  assert.deepEqual(await getFanPelisStreams('catalog', 'tmdb:603', fetcher), []);
  assert.equal(calls.length, 1);
});

test('getStreams mezcla los links HLS de FanPelis y cuenta una respuesta vacía como fuente sana', async () => {
  const requested = [];
  const diagnostics = { errors: [] };
  const fetcher = async url => {
    requested.push(String(url));
    return jsonResponse({ streams: [{ title: 'HLS de prueba', url: 'https://cdn.example/movie/master.m3u8' }] });
  };
  const config = {
    providers: [], hlsProviders: ['fanpelis'], qualities: ['1080p'], languages: ['unknown'],
    sort: 'seeders', limit: 5, debrid: []
  };
  const streams = await getStreams('movie', 'tt1234567', fetcher, config, diagnostics);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, FANPELIS_STREAM_NAME);
  assert.match(requested[0], /\/stream\/movie\/tt1234567\.json$/);
  assert.deepEqual(diagnostics.errors, []);
  assert.equal(diagnostics.successes, 1);
});
