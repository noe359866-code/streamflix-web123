import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../addon/http.js';
import { getStreams } from '../addon/index.js';
import { serverConfig } from '../addon/config.js';
import {
  PENCARIMOVIE_STREAM_NAME, getPencariMovieStreams,
  parsePencariMovieStreams, validPencariMovieBaseUrl
} from '../addon/pencarimovie.js';

const ORIGIN = 'https://pencari.example.com';
const media = `${ORIGIN}/api/download/eyJzaG9ydF9jb2RlIjoiMSJ9/movie.mkv`;
const row = { name: 'PencariMovie 1080p', description: 'Película\nTelegram', url: media, behaviorHints: { filename: 'movie.mkv', videoSize: 500, bingeGroup: 'pm', proxyHeaders: { request: { Authorization: 'secret' } } } };
const res = () => ({
  status: 0, headers: {}, body: '',
  writeHead(status, headers) { this.status = status; this.headers = headers; },
  end(body) { this.body = body?.toString() || ''; }
});

async function withEnv(value, task) {
  const old = process.env.PENCARIMOVIE_URL;
  if (value === undefined) delete process.env.PENCARIMOVIE_URL;
  else process.env.PENCARIMOVIE_URL = value;
  try { return await task(); }
  finally {
    if (old === undefined) delete process.env.PENCARIMOVIE_URL;
    else process.env.PENCARIMOVIE_URL = old;
  }
}

test('solo se activa con un origen HTTPS público sin token ni ruta', async () => {
  assert.equal(validPencariMovieBaseUrl(ORIGIN).origin, ORIGIN);
  for (const bad of ['', 'http://pencari.example.com', 'https://127.0.0.1', 'https://localhost', `${ORIGIN}/secret`, `${ORIGIN}/manifest.json`, `${ORIGIN}/?token=secret`, `${ORIGIN}/#secret`, 'https://user:password@pencari.example.com']) {
    assert.equal(validPencariMovieBaseUrl(bad), null, bad);
  }
  assert.equal(serverConfig({}).hlsProviders.includes('pencarimovie'), false);
  assert.equal(serverConfig({ PENCARIMOVIE_URL: ORIGIN }).hlsProviders.includes('pencarimovie'), true);
  let calls = 0;
  assert.deepEqual(await getPencariMovieStreams('movie', 'tt0133093', async () => { calls++; }, {}), []);
  assert.equal(calls, 0);
});

test('acepta solo vídeos públicos del origen autorizado y elimina tarjetas y credenciales', () => {
  const streams = parsePencariMovieStreams({ streams: [
    { externalUrl: 'https://example.com', name: 'anuncio' }, row, row,
    { url: `${ORIGIN}/admin-token/api/download/abc/a.mp4` },
    { url: `${ORIGIN}/api/download/abc/a.mp4?token=secret` },
    { url: 'https://other.example.com/api/download/abc/a.mp4' },
    { url: 'http://pencari.example.com/api/download/abc/a.mp4' },
    { url: `${ORIGIN}/api/settings` },
    { url: 'https://user:pass@pencari.example.com/api/download/abc/a.mp4' }
  ] }, ORIGIN);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, media);
  assert.equal(streams[0].name, 'Telegram · Directo');
  assert.match(streams[0].description, /^🇬🇧 Inglés · audio sin verificar\nTelegram 1080p\nPelícula\nTelegram$/);
  assert.doesNotMatch(streams[0].description, /PencariMovie/i);
  assert.deepEqual(streams[0].behaviorHints, { filename: 'movie.mkv', bingeGroup: 'pm', videoSize: 500 });
  assert.throws(() => parsePencariMovieStreams({ streams: 'error' }, ORIGIN), SyntaxError);
});

test('consulta películas y episodios con límite y sin redirecciones', async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url: String(url), options }); return Response.json({ streams: [row] }); };
  const env = { PENCARIMOVIE_URL: ORIGIN };
  assert.equal((await getPencariMovieStreams('movie', 'tt0133093', fetcher, env)).length, 1);
  assert.equal((await getPencariMovieStreams('series', 'tmdb:1399:1:2', fetcher, env)).length, 1);
  assert.equal(calls[0].url, `${ORIGIN}/stream/movie/tt0133093.json`);
  assert.equal(calls[1].url, `${ORIGIN}/stream/series/tmdb%3A1399%3A1%3A2.json`);
  assert.equal(calls[0].options.redirect, 'error');
  assert.ok(calls[0].options.signal);
  await assert.rejects(getPencariMovieStreams('movie', 'tt0133093', async () => new Response('no', { status: 503 }), env));
  assert.deepEqual(await getPencariMovieStreams('series', 'tt0133093', fetcher, env), []);
  assert.equal(calls.length, 2);
});

test('el modo directo entrega Pencari para IMDb y TMDb y omite en modo torrents', async () => {
  await withEnv(ORIGIN, async () => {
    const calls = [];
    const fetcher = async url => { calls.push(String(url)); return Response.json({ streams: [row] }); };
    const config = { providers: [], hlsProviders: ['pencarimovie'], linkMode: 'hls', limit: 5 };
    const diagnostics = { errors: [] };
    assert.equal((await getStreams('movie', 'tt0133093', fetcher, config, diagnostics))[0].name, PENCARIMOVIE_STREAM_NAME);
    assert.equal((await getStreams('series', 'tmdb:1399:1:2', fetcher, config))[0].name, PENCARIMOVIE_STREAM_NAME);
    assert.equal(diagnostics.successes, 1);
    assert.deepEqual(await getStreams('movie', 'tt0133093', fetcher, { ...config, linkMode: 'torrents' }), []);
    assert.equal(calls.length, 2);
  });
});

test('la ruta de streams nunca cachea Pencari, incluso si no hay resultados', async () => {
  await withEnv(ORIGIN, async () => {
    const token = Buffer.from(JSON.stringify({ linkMode: 'hls', limit: 5 })).toString('base64url');
    const req = { method: 'GET', url: `/${token}/stream/movie/tt0133093.json`, headers: { host: 'example.test' } };
    for (const present of [true, false]) {
      const response = res();
      const fetcher = async url => new URL(String(url)).origin === ORIGIN
        ? Response.json({ streams: present ? [row] : [] })
        : Response.json({ streams: [] });
      await handleApiRequest(req, response, fetcher);
      assert.equal(response.status, 200);
      assert.equal(response.headers['Cache-Control'], 'no-store');
      const streams = JSON.parse(response.body).streams;
      assert.equal(streams.some(stream => stream.name === PENCARIMOVIE_STREAM_NAME), present);
    }
  });
});

test('Pencari aparece junto a FanPelis con un límite reducido y el fallo queda aislado', async () => {
  await withEnv(ORIGIN, async () => {
    const fan = Array.from({ length: 5 }, (_, i) => ({ url: `https://cdn.example.com/${i}.m3u8`, name: `Fan ${i}` }));
    let down = false;
    const fetcher = async raw => new URL(String(raw)).origin === ORIGIN
      ? (down ? new Response('unavailable', { status: 503 }) : Response.json({ streams: [row] }))
      : Response.json({ streams: fan });
    const config = { providers: [], hlsProviders: ['fanpelis', 'pencarimovie'], linkMode: 'hls', limit: 2 };
    const both = await getStreams('movie', 'tmdb:603', fetcher, config);
    assert.equal(both.length, 2);
    assert.equal(both[0].name, 'FanPelis · HLS');
    assert.equal(both[1].name, PENCARIMOVIE_STREAM_NAME);
    down = true;
    const diagnostics = { errors: [] };
    const remaining = await getStreams('movie', 'tmdb:603', fetcher, config, diagnostics);
    assert.equal(remaining.length, 2);
    assert.ok(remaining.every(s => s.name === 'FanPelis · HLS'));
    assert.equal(diagnostics.errors[0].source, 'pencarimovie');
  });
});
