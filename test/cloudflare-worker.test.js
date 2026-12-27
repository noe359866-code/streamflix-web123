import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudflareHandler } from '../worker/index.js';

const ORIGIN = 'https://magnetar.workers.dev';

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

test('el Worker no expone Routes de Netlify ni adaptadores de Node en el entry', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /serverless-http|netlify/i, 'el entry del Worker no debe mencionar Netlify');
  assert.match(source, /createShims/);
});
