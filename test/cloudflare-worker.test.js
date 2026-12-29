import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudflareHandler } from '../worker/index.js';
import { setRuntimeFetch } from '../addon/compat.js';
import { gzipSync } from 'node:zlib';

const ORIGIN = 'https://www.torrent-pro.top';

/** Assets simulados de `dist/`: una API simples que emula Workers Assets. */
function fakeAssets() {
  const files = new Map([
    ['/images/logo.png', ['png-bytes', 'image/png']]
  ]);
  return async (request, env) => {
    assert.ok(env && env.ASSETS, 'el Worker recibe el binding ASSETS');
    const pathname = new URL(request.url).pathname;
    const file = files.get(pathname);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(file[0], { status: 200, headers: { 'Content-Type': file[1] } });
  };
}

function invoke(handler, pathname, { method = 'GET', headers = {} } = {}) {
  return handler(new Request(new URL(pathname, ORIGIN), { method, headers }), { ASSETS: { fetch: () => Promise.reject(new Error('no se usa')) } });
}

test('el Worker sirve los HTML del bundle con no-cache, CSP y X-Request-Id', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const home = await invoke(handler, '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(home.headers.get('cache-control'), 'no-cache', 'el HTML no se cachea');
  assert.match(home.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('x-request-id'));

  const legal = await invoke(handler, '/legal');
  assert.equal(legal.status, 200);
  assert.match(legal.headers.get('content-type'), /text\/html/);
  assert.equal(legal.headers.get('cache-control'), 'no-cache');
  assert.ok(await legal.text());
});

test('el Worker resuelve las rutas limpias nuevas y rechaza IDs inválidos', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  for (const route of ['/search', '/torrents', '/movies', '/tv', '/audio', '/books', '/faqs', '/torrent/movie/693134', '/torrent/tv/1396/breaking-bad']) {
    const response = await invoke(handler, route);
    assert.equal(response.status, 200, route);
    assert.match(await response.text(), /Torrent Pro/, route);
  }
  for (const route of ['/torrent/movie/0', '/torrent/movie/2147483648', '/ruta-que-no-existe']) {
    const response = await invoke(handler, route);
    assert.equal(response.status, 404, route);
  }
});

test('el Worker sirve assets no HTML por Workers Assets con caché corta', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const css = await invoke(handler, '/images/logo.png');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('cache-control'), /max-age=\d+/);
});

test('el Worker sirve /deploy-revision.json dinámicamente con no-store', async t => {
  const previousRevision = process.env.CF_DEPLOY_REVISION;
  const previousVersion = process.env.MAGNETAR_WEB_VERSION;
  process.env.CF_DEPLOY_REVISION = 'abcdef1234567890abcdef1234567890abcdef12';
  process.env.MAGNETAR_WEB_VERSION = '0.0.11';
  t.after(() => {
    if (previousRevision === undefined) delete process.env.CF_DEPLOY_REVISION;
    else process.env.CF_DEPLOY_REVISION = previousRevision;
    if (previousVersion === undefined) delete process.env.MAGNETAR_WEB_VERSION;
    else process.env.MAGNETAR_WEB_VERSION = previousVersion;
  });
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const response = await invoke(handler, '/deploy-revision.json');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const metadata = JSON.parse(await response.text());
  assert.equal(metadata.ok, true);
  assert.equal(metadata.revision, 'abcdef1234567890abcdef1234567890abcdef12');
  assert.equal(metadata.commit, 'abcdef1');
  assert.equal(metadata.version, '0.0.11');
  assert.equal(metadata.context, 'cloudflare-workers');
});

test('el Worker responde 404 a rutas desconocidas y no devuelve la portada', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const missing = await invoke(handler, '/ruta-que-no-existe');
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  const missingHead = await invoke(handler, '/ruta-que-no-existe', { method: 'HEAD' });
  assert.equal(missingHead.status, 404);
  assert.equal(await missingHead.text(), '');
});

test('el Worker rechaza métodos no admitidos en rutas no dinámicas', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const post = await invoke(handler, '/', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});

test('el Worker consume CF-Connecting-IP para la IP del cliente', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  // La IP del cliente se respeta aunque no esté entre los proxys confiables:
  // CF-Connecting-IP la escribe Cloudflare y no se puede suplantar tras el proxy.
  const response = await invoke(handler, '/api/status', { headers: { 'cf-connecting-ip': '203.0.113.7' } });
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('x-request-id'));
});

test('el adaptador node-shim expone req/res compatibles con el motor', async () => {
  const { createShims } = await import('../worker/node-shim.js');
  const controller = new AbortController();
  const request = new Request(new URL('/api/status', ORIGIN), {
    headers: { 'cf-connecting-ip': '198.51.100.9', 'x-forwarded-proto': 'https' }
  });
  const { req, res } = createShims(request);
  assert.equal(req.method, 'GET');
  assert.equal(req.url, '/api/status');
  assert.equal(req.socket.remoteAddress, '198.51.100.9');
  assert.equal(req.aborted, false);
  res.setHeader('Content-Type', 'application/json');
  res.writeHead(200, { 'Cache-Control': 'no-store' });
  res.end('{"ok":true}');
  const response = res.toResponse();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(await response.text(), '{"ok":true}');

  // El aborto del cliente llega por request.signal y se traduce a los eventos.
  const abortable = new Request(new URL('/api/status', ORIGIN), { signal: controller.signal });
  const { req: req2, res: res2 } = createShims(abortable);
  let aborted = false;
  req2.on('aborted', () => { aborted = true; });
  controller.abort();
  assert.equal(aborted, true);
  assert.equal(req2.aborted, true);
  assert.equal(res2.destroyed, true);
});

test('el adaptador no recomprime cuerpos que ya declaran Content-Encoding', async t => {
  const { createShims } = await import('../worker/node-shim.js');
  const NativeResponse = globalThis.Response;
  const responseInits = [];
  globalThis.Response = class extends NativeResponse {
    constructor(body, init) {
      responseInits.push(init);
      super(body, init);
    }
  };
  t.after(() => { globalThis.Response = NativeResponse; });

  const compressedBody = gzipSync('{"ok":true}');
  const compressed = createShims(new Request(new URL('/api/catalog', ORIGIN))).res;
  compressed.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
  compressed.end(compressedBody);
  const compressedResponse = compressed.toResponse();
  assert.equal(responseInits.at(-1).encodeBody, 'manual');
  assert.deepEqual(new Uint8Array(await compressedResponse.arrayBuffer()), new Uint8Array(compressedBody));

  const plain = createShims(new Request(new URL('/api/status', ORIGIN))).res;
  plain.writeHead(200, { 'Content-Type': 'application/json' });
  plain.end('{"ok":true}');
  plain.toResponse();
  assert.equal(responseInits.at(-1).encodeBody, undefined, 'las respuestas sin codificar siguen usando el modo automático');
});

test('el Worker no expone Routes de Netlify ni adaptadores de Node en el entry', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /serverless-http|netlify/i, 'el entry del Worker no debe mencionar Netlify');
  assert.match(source, /createShims/);
});

test('el Worker pasa los secretos de env al catálogo sin depender de process.env', async t => {
  const credentialNames = ['TMDB_API_KEY', 'TMDB_READ_ACCESS_TOKEN', 'TMDB_ACCESS_TOKEN'];
  const previous = Object.fromEntries(credentialNames.map(name => [name, process.env[name]]));
  for (const name of credentialNames) delete process.env[name];
  t.after(() => {
    for (const name of credentialNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });

  const key = 'a'.repeat(32);
  let calls = 0;
  const restoreFetch = setRuntimeFetch(async raw => {
    const url = new URL(raw);
    // La ficha también pide el fondo a Cinemeta por IMDb; aquí solo se cuenta
    // la llamada a TMDB, que es la que debe llevar la clave de env una vez.
    if (url.hostname !== 'api.themoviedb.org') return new Response('{}', { status: 404 });
    calls++;
    assert.equal(url.searchParams.get('api_key'), key, 'la clave de env llega a TMDb');
    return new Response(JSON.stringify({
      id: 693134,
      title: 'Dune: Part Two',
      media_type: 'movie',
      release_date: '2024-02-27',
      overview: 'Ficha real de prueba',
      poster_path: '/poster.jpg',
      backdrop_path: '/backdrop.jpg',
      vote_average: 8.1,
      external_ids: { imdb_id: 'tt15239678' },
      genres: [{ name: 'Acción' }],
      credits: { cast: [] },
      watch_providers: { results: {} }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  t.after(restoreFetch);

  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const env = { ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) } };
  // Simula un runtime donde los secretos de env no se copian a process.env.
  Object.defineProperty(env, 'TMDB_API_KEY', { value: key, enumerable: false });
  const response = await handler(
    new Request('https://www.torrent-pro.top/api/catalog?type=movie&id=693134'),
    env
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.item.id, 693134);
  assert.equal(calls, 1, 'la ficha se obtiene una vez de TMDb');
});

test('el Worker sirve /sitemap.xml como XML dinámico, no como asset', async () => {
  const handler = createCloudflareHandler({ assetsFetch: fakeAssets() });
  const response = await invoke(handler, '/sitemap.xml');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/xml/);
  const xml = await response.text();
  assert.match(xml, /<loc>https:\/\/torrent-pro\.top\/movies<\/loc>/);
});
