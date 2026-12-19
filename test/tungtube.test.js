import test from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import {
  MAX_TUNGTUBE_STREAMS, TUNGTUBE_PROVIDER, TUNGTUBE_STREAM_NAME,
  buildTungTubeUrl, getTungTubeStreams, isTungTubeConfigured,
  parseTungTubeStreams, validTungTubeBaseUrl
} from '../addon/tungtube.js';

const BASE = 'https://media.ejemplo.tld';
const env = extra => ({ ...extra });

async function withEnv(vars, run) {
  const previous = {};
  for (const [name, value] of Object.entries(vars)) {
    previous[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  // `await`: la variable debe seguir puesta mientras corre la consulta; con un
  // `return run()` síncrono se restauraba antes de que la promesa terminase.
  try { return await run(); }
  finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('TUNGTUBE_URL sólo acepta una base HTTPS pública', () => {
  assert.equal(validTungTubeBaseUrl(`${BASE}/`)?.href, `${BASE}/`);
  // HTTP explícito, credenciales, consulta o fragmento desactivan el proveedor.
  assert.equal(validTungTubeBaseUrl('http://media.ejemplo.tld'), null);
  assert.equal(validTungTubeBaseUrl('https://usuario:clave@media.ejemplo.tld'), null);
  assert.equal(validTungTubeBaseUrl(`${BASE}/?token=1`), null);
  assert.equal(validTungTubeBaseUrl(`${BASE}/#x`), null);
  // Hosts internos o sin punto no son destinos públicos.
  assert.equal(validTungTubeBaseUrl('https://localhost:8080'), null);
  assert.equal(validTungTubeBaseUrl('https://127.0.0.1'), null);
  assert.equal(validTungTubeBaseUrl('https://10.0.0.5'), null);
  assert.equal(validTungTubeBaseUrl(''), null);
  assert.equal(validTungTubeBaseUrl(undefined), null);

  assert.equal(isTungTubeConfigured(env()), false);
  assert.equal(isTungTubeConfigured({ TUNGTUBE_URL: 'http://media.ejemplo.tld' }), false);
  assert.equal(isTungTubeConfigured({ TUNGTUBE_URL: BASE }), true);
});

test('la petición sigue el contrato documentado', () => {
  const base = validTungTubeBaseUrl(`${BASE}/`);
  const movie = buildTungTubeUrl(base, { type: 'movie', imdb: 'tt0111161' });
  assert.equal(movie.origin, BASE);
  assert.equal(movie.pathname, '/api/streams');
  assert.equal(movie.searchParams.get('type'), 'movie');
  assert.equal(movie.searchParams.get('imdb'), 'tt0111161');
  assert.equal(movie.searchParams.get('season'), null);

  const episode = buildTungTubeUrl(base, { type: 'series', imdb: 'tt0944947', season: 1, episode: 2 });
  assert.equal(episode.searchParams.get('season'), '1');
  assert.equal(episode.searchParams.get('episode'), '2');

  // Una base con prefijo de ruta se respeta.
  const prefixed = buildTungTubeUrl(validTungTubeBaseUrl('https://media.ejemplo.tld/tung/'), { type: 'movie', imdb: 'tt1' });
  assert.equal(prefixed.pathname, '/tung/api/streams');
});

test('parseTungTubeStreams valida URLs, sanea títulos y limita el número', () => {
  const streams = parseTungTubeStreams({
    streams: [
      { url: 'https://cdn.ejemplo.tld/a/1080.m3u8?tok=1', name: '1080p', title: 'Latino', behaviorHints: { notWebReady: true, videoSize: 1000, proxyHeaders: { request: { Referer: 'https://media.ejemplo.tld', Cookie: 'x' } } } },
      { url: 'https://cdn.ejemplo.tld/a/1080.m3u8?tok=1', name: 'duplicado' },
      { url: 'http://cdn.ejemplo.tld/a/720.mp4' },
      { url: 'https://127.0.0.1/a/720.mp4' },
      { url: 'https://cdn.ejemplo.tld/a/720.mkv' },
      { url: 'javascript:alert(1)' },
      { url: 'https://cdn.ejemplo.tld/b/720.mp4', label: '720p' },
      'no-es-un-objeto',
      { url: 'https://cdn.ejemplo.tld/c/2160.m3u8', name: '4K\ncon salto' }
    ]
  });
  assert.equal(streams.length, 3);
  assert.equal(streams[0].name, TUNGTUBE_STREAM_NAME);
  assert.equal(streams[0].title, '1080p · Latino');
  assert.equal(streams[0].url, 'https://cdn.ejemplo.tld/a/1080.m3u8?tok=1');
  assert.deepEqual(streams[0].behaviorHints, { notWebReady: true, videoSize: 1000, proxyHeaders: { request: { Referer: 'https://media.ejemplo.tld' } } });
  // `label` se acepta como alias de `name` y los saltos de línea se limpian.
  assert.equal(streams[1].title, '720p');
  assert.equal(streams[2].title, '4K con salto');
  assert.equal(streams[2].url, 'https://cdn.ejemplo.tld/c/2160.m3u8');

  assert.throws(() => parseTungTubeStreams({ streams: 'no' }), SyntaxError);
  assert.throws(() => parseTungTubeStreams(null), SyntaxError);

  const many = parseTungTubeStreams({
    streams: Array.from({ length: 12 }, (_, i) => ({ url: `https://cdn.ejemplo.tld/${i}.m3u8` }))
  });
  assert.equal(many.length, MAX_TUNGTUBE_STREAMS);
});

test('sin TUNGTUBE_URL no hay petición ni streams', async () => {
  let called = 0;
  const fetcher = async () => { called++; return Response.json({ streams: [] }); };
  const sinVariable = await getTungTubeStreams('movie', 'tt0111161', 0, 0, fetcher, {});
  assert.deepEqual(sinVariable, []);
  assert.equal(called, 0, 'no debe consultarse nada sin configurar');

  // Un http:// también se descarta en lugar de degradar TLS.
  const clara = await getTungTubeStreams('movie', 'tt0111161', 0, 0, fetcher, { TUNGTUBE_URL: 'http://media.ejemplo.tld' });
  assert.deepEqual(clara, []);
  assert.equal(called, 0);

  // IDs que no son IMDb se ignoran sin red (TungTube indexa por TMDb/IMDb).
  const tmdb = await getTungTubeStreams('movie', 'tmdb:550', 0, 0, fetcher, { TUNGTUBE_URL: BASE });
  assert.deepEqual(tmdb, []);
  assert.equal(called, 0);
});

test('con TUNGTUBE_URL consulta el endpoint y devuelve streams saneados', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers });
    return Response.json({ streams: [{ url: 'https://cdn.ejemplo.tld/tt0111161/1080.m3u8', name: '1080p', title: 'Latino' }] });
  };
  const streams = await getTungTubeStreams('movie', 'tt0111161', 0, 0, fetcher, { TUNGTUBE_URL: BASE, TUNGTUBE_API_KEY: 'clave-secreta' });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://cdn.ejemplo.tld/tt0111161/1080.m3u8');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/api/streams?type=movie&imdb=tt0111161`);
  // `fetchUpstream` normaliza las cabeceras con `Headers`: las claves llegan en minúsculas.
  assert.equal(calls[0].headers.authorization, 'Bearer clave-secreta');

  // Sin clave configurada no se envía la cabecera.
  await getTungTubeStreams('movie', 'tt0111161', 0, 0, fetcher, { TUNGTUBE_URL: BASE });
  assert.equal(calls[1].headers.authorization, undefined);

  // Serie: temporada y episodio viajan en la consulta.
  await getTungTubeStreams('series', 'tt0944947', 1, 2, fetcher, { TUNGTUBE_URL: BASE });
  assert.equal(calls[2].url, `${BASE}/api/streams?type=series&imdb=tt0944947&season=1&episode=2`);

  // Un 500 del servicio se propaga para que la respuesta se marque degradada.
  const failing = async () => new Response('boom', { status: 500 });
  await assert.rejects(() => getTungTubeStreams('movie', 'tt0111161', 0, 0, failing, { TUNGTUBE_URL: BASE }));
});

test('getStreams integra TungTube cuando la variable está definida', async () => {
  const routes = [];
  const fetcher = async (url) => {
    routes.push(String(url));
    const target = new URL(String(url));
    if (target.hostname === 'media.ejemplo.tld') {
      return Response.json({ streams: [{ url: 'https://cdn.ejemplo.tld/x/1080.m3u8', name: '1080p' }] });
    }
    if (target.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Sample', year: 1999 } });
    return Response.json({ streams: [] });
  };
  const config = { providers: [], hlsProviders: ['tungtube'], linkMode: 'hls', qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 5, debrid: [] };

  const sinVariable = await withEnv({ TUNGTUBE_URL: undefined }, () => getStreams('movie', 'tt0111161', fetcher, config));
  assert.deepEqual(sinVariable, []);
  assert.equal(routes.some(url => url.includes('media.ejemplo.tld')), false, 'sin variable no se consulta el servicio');

  const conVariable = await withEnv({ TUNGTUBE_URL: BASE }, () => getStreams('movie', 'tt0111161', fetcher, config));
  assert.equal(conVariable.length, 1);
  assert.equal(conVariable[0].name, TUNGTUBE_STREAM_NAME);
  assert.equal(conVariable[0].url, 'https://cdn.ejemplo.tld/x/1080.m3u8');
  assert.ok(routes.some(url => url.includes('media.ejemplo.tld/api/streams?type=movie&imdb=tt0111161')));
});

test('el proveedor declara sus variables de entorno', () => {
  assert.deepEqual(TUNGTUBE_PROVIDER, { id: 'tungtube', urlEnv: 'TUNGTUBE_URL', keyEnv: 'TUNGTUBE_API_KEY', label: 'TungTube' });
});
