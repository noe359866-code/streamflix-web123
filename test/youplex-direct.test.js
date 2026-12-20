import test from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import { serverConfig } from '../addon/config.js';
import { handleApiRequest } from '../addon/http.js';
import { getYouplexStreams, parseYouplexStreams, validYouplexBaseUrl, YOUPLEX_STREAM_NAME } from '../addon/youplex-direct.js';

const base = 'https://youplex.example.com';
const media = 'https://video.example.com/play/movie.m3u8?token=temporary';
const payload = { success: true, sources: [{ url: media, quality: '720p', headers: { Referer: 'https://video.example.com/' } }] };

async function withEnv(value, fn) {
  const old = process.env.YOUPLEX_URL;
  if (value === undefined) delete process.env.YOUPLEX_URL; else process.env.YOUPLEX_URL = value;
  try { return await fn(); } finally { if (old === undefined) delete process.env.YOUPLEX_URL; else process.env.YOUPLEX_URL = old; }
}

test('Youplex es opcional y solo admite un origen HTTPS público autorizado', async () => {
  assert.equal(validYouplexBaseUrl(base).origin, base);
  for (const raw of ['', 'http://youplex.example.com', 'https://localhost', 'https://127.0.0.1', `${base}/api`, `${base}/?token=x`, 'https://name:pass@youplex.example.com']) assert.equal(validYouplexBaseUrl(raw), null);
  assert.equal(serverConfig({}).hlsProviders.includes('youplex_direct'), false);
  assert.equal(serverConfig({ YOUPLEX_URL: base }).hlsProviders.includes('youplex_direct'), true);
  let calls = 0;
  assert.deepEqual(await getYouplexStreams('movie', 'tmdb:1', async () => { calls++; }, {}), []);
  assert.equal(calls, 0);
});

test('Youplex acepta HLS, MP4 y proxy autorizado; rechaza URL, cabeceras y datos inseguros', () => {
  const proxy = `${base}/api/hls?url=${encodeURIComponent(media)}`;
  const rows = [payload.sources[0], payload.sources[0], { url: proxy }, { url: 'https://cdn.example.com/movie.mp4' },
    { url: 'https://127.0.0.1/movie.m3u8' }, { url: 'http://cdn.example.com/movie.mp4' },
    { url: 'https://evil.example.com/api/hls?url=https://cdn.example.com/a.m3u8' },
    { url: `${base}/api/hls?url=http%3A%2F%2F127.0.0.1%2Fx` },
    { url: 'https://cdn.example.com/foo.m3u8', headers: { Authorization: 'secret' } },
    { url: 'https://cdn.example.com/another.m3u8', headers: { Referer: 'https://example.com/\r\nx: injected' } }];
  const result = parseYouplexStreams({ success: true, sources: rows }, base);
  assert.equal(result.length, 3);
  assert.equal(result[0].name, YOUPLEX_STREAM_NAME);
  assert.match(result[0].title, /Inglés · audio sin verificar/);
  assert.deepEqual(result[0].behaviorHints.proxyHeaders.request, { Referer: 'https://video.example.com/' });
  assert.equal(result[1].url, proxy);
  assert.throws(() => parseYouplexStreams({ sources: 'oops' }, base), SyntaxError);
  assert.deepEqual(parseYouplexStreams({ success: false, sources: [] }, base), []);
});

test('consulta TMDb directamente y convierte IMDb con la credencial del servidor', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: String(url), options });
    return String(url).startsWith('https://api.themoviedb.org/') ? Response.json({ movie_results: [{ id: 603 }] }) : Response.json(payload);
  };
  const env = { YOUPLEX_URL: base, TMDB_API_KEY: 'test-key' };
  assert.equal((await getYouplexStreams('movie', 'tt0133093', fetcher, env)).length, 1);
  assert.match(calls[0].url, /\/find\/tt0133093\?external_source=imdb_id/);
  assert.equal(calls[1].url, `${base}/api/scrape?type=movie&id=603`);
  assert.equal(calls[1].options.redirect, 'error');
  await getYouplexStreams('series', 'tmdb:1399:2:3', fetcher, env);
  assert.equal(calls[2].url, `${base}/api/scrape?type=tv&id=1399&season=2&episode=3`);
  assert.deepEqual(await getYouplexStreams('movie', 'tt0133093', fetcher, { YOUPLEX_URL: base }), []);
  assert.deepEqual(await getYouplexStreams('series', 'tmdb:1399:0:1', fetcher, env), []);
  await assert.rejects(getYouplexStreams('movie', 'tmdb:603', async () => new Response('down', { status: 503 }), env));
});

test('modo directo mezcla Youplex con FanPelis, omite torrents y aísla fallos', async () => {
  await withEnv(base, async () => {
    let down = false;
    const fetcher = async raw => new URL(String(raw)).origin === base
      ? (down ? new Response('down', { status: 503 }) : Response.json(payload))
      : Response.json({ streams: [{ name: 'Fan', url: 'https://cdn.example.com/fan.m3u8' }] });
    const config = { providers: [], hlsProviders: ['fanpelis', 'youplex_direct'], linkMode: 'hls', limit: 5 };
    const streams = await getStreams('movie', 'tmdb:603', fetcher, config);
    assert.deepEqual(streams.map(x => x.name), ['FanPelis · HLS', YOUPLEX_STREAM_NAME]);
    assert.deepEqual(await getStreams('movie', 'tmdb:603', fetcher, { ...config, linkMode: 'torrents' }), []);
    down = true;
    const diagnostics = { errors: [] };
    assert.deepEqual((await getStreams('movie', 'tmdb:603', fetcher, config, diagnostics)).map(x => x.name), ['FanPelis · HLS']);
    assert.equal(diagnostics.errors[0].source, 'youplex_direct');
  });
});

test('Youplex no cachea resultados ni vacíos', async () => {
  await withEnv(base, async () => {
    const token = Buffer.from(JSON.stringify({ linkMode: 'hls', limit: 5 })).toString('base64url');
    for (const present of [true, false]) {
      const req = { method: 'GET', url: `/${token}/stream/movie/tmdb:603.json`, headers: { host: 'example.test' } };
      const res = { headers: {}, writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body?.toString() || ''; } };
      const fetcher = async raw => new URL(String(raw)).origin === base ? Response.json(present ? payload : { success: false, sources: [] }) : Response.json({ streams: [] });
      await handleApiRequest(req, res, fetcher);
      assert.equal(res.status, 200);
      assert.equal(res.headers['Cache-Control'], 'no-store');
      assert.equal(JSON.parse(res.body).streams.some(x => x.name === YOUPLEX_STREAM_NAME), present);
    }
  });
});

test('estado público solo revela configuración, nunca URLs ni credenciales', async () => {
  const keys = ['YOUPLEX_URL', 'PENCARIMOVIE_URL', 'TMDB_API_KEY', 'TMDB_READ_ACCESS_TOKEN', 'TMDB_ACCESS_TOKEN'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    for (const configured of [false, true]) {
      if (configured) {
        process.env.YOUPLEX_URL = base;
        process.env.PENCARIMOVIE_URL = 'https://telegram.example.com';
        process.env.TMDB_API_KEY = 'dont-leak-this-key';
      }
      const res = { headers: {}, writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body?.toString() || ''; } };
      await handleApiRequest({ method: 'GET', url: '/api/direct-sources', headers: { host: 'example.test' } }, res);
      assert.equal(res.status, 200);
      assert.equal(res.headers['Cache-Control'], 'no-store');
      assert.deepEqual(JSON.parse(res.body), { telegram: { configured }, youplex: { configured, imdbLookupConfigured: configured } });
      assert.doesNotMatch(res.body, /example\.com|dont-leak/);
    }
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});
