import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { handleWebApiRequest } from '../addon/web-http.js';
import { WEB_VERSION } from '../addon/web-version.js';
import { sendJsonPayload } from '../addon/http-payload.js';
import { handleRequest, securityHeadersFor } from '../server.js';

function createMockRes() {
  let statusCode = 200;
  let headers = {};
  let body;
  let ended = false;
  return {
    get headersSent() { return ended; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    end(chunk) {
      ended = true;
      if (chunk !== undefined) body = typeof chunk === 'string' ? chunk : String(chunk);
    },
    get status() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; }
  };
}

const req = (headers = {}) => ({ method: 'GET', url: '/health', headers: { host: 'magnetar.example', ...headers } });

test('HSTS solo se anuncia con TLS terminado y despliegue de producción', () => {
  const httpsProd = securityHeadersFor(req({ 'x-forwarded-proto': 'https' }), { NODE_ENV: 'production' });
  assert.equal(httpsProd['Strict-Transport-Security'], 'max-age=31536000');
  // Sin `includeSubDomains`: el host público puede compartirse con otros proyectos.
  assert.doesNotMatch(httpsProd['Strict-Transport-Security'], /includeSubDomains/i);

  // Proxy que no anuncia TLS: no se fuerza la política sobre una conexión clara.
  assert.equal(securityHeadersFor(req(), { NODE_ENV: 'production' })['Strict-Transport-Security'], undefined);
  // Vista previa (sin NODE_ENV=production) no fija HSTS en el navegador del revisor.
  assert.equal(securityHeadersFor(req({ 'x-forwarded-proto': 'https' }), {})['Strict-Transport-Security'], undefined);
  // Varias entradas en x-forwarded-proto: manda la primera (la del cliente).
  assert.equal(
    securityHeadersFor(req({ 'x-forwarded-proto': 'https, http' }), { NODE_ENV: 'production' })['Strict-Transport-Security'],
    'max-age=31536000'
  );
  // Las cabeceras base siguen intactas.
  const base = securityHeadersFor(req({}), {});
  assert.equal(base['Referrer-Policy'], 'no-referrer');
  assert.equal(base['X-Content-Type-Options'], 'nosniff');
  assert.match(base['Content-Security-Policy'], /form-action 'self'/);
});

test('toda respuesta JSON con cuerpo declara Vary: Accept-Encoding', async () => {
  const plain = createMockRes();
  await sendJsonPayload(req({}), plain, 200, { 'Cache-Control': 'public, max-age=60' }, '{"ok":true}');
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.equal(plain.headers['content-encoding'], undefined);

  // Un `Vary` previo se conserva y se amplía en lugar de pisarse.
  const merged = createMockRes();
  await sendJsonPayload(req({}), merged, 200, { Vary: 'Origin' }, '{"ok":true}');
  assert.equal(merged.headers.vary, 'Origin, Accept-Encoding');

  const already = createMockRes();
  await sendJsonPayload(req({}), already, 200, { Vary: 'accept-encoding' }, '{"ok":true}');
  assert.equal(already.headers.vary, 'accept-encoding');

  // La variante comprimida comparte la misma declaración.
  const gzipped = createMockRes();
  await sendJsonPayload(
    req({ 'accept-encoding': 'gzip' }),
    gzipped,
    200,
    { 'Cache-Control': 'public, max-age=60' },
    JSON.stringify({ metas: Array.from({ length: 40 }, (_, i) => ({ id: `tt${i}`, name: `Título de prueba ${i}` })) })
  );
  assert.equal(gzipped.headers['content-encoding'], 'gzip');
  assert.equal(gzipped.headers.vary, 'Accept-Encoding');

  // HEAD y 204 no llevan cuerpo, así que no necesitan la declaración.
  const head = createMockRes();
  await sendJsonPayload(req({}), head, 200, { 'Cache-Control': 'public, max-age=60' }, '{"ok":true}', 'HEAD');
  assert.equal(head.headers.vary, undefined);
});

test('/health declara Allow y nosniff, y sirve GET/HEAD', async () => {
  const notAllowed = createMockRes();
  await handleWebApiRequest({ method: 'POST', url: '/health', headers: { host: 'magnetar.example' } }, notAllowed, undefined, { audit: () => {} });
  assert.equal(notAllowed.status, 405);
  assert.equal(notAllowed.headers.allow, 'GET, HEAD, OPTIONS');
  assert.equal(notAllowed.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(JSON.parse(notAllowed.body), { error: 'Método no permitido' });

  const ok = createMockRes();
  await handleWebApiRequest({ method: 'GET', url: '/health', headers: { host: 'magnetar.example' } }, ok, undefined, { audit: () => {} });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['x-content-type-options'], 'nosniff');
  assert.equal(JSON.parse(ok.body).version, WEB_VERSION);
});

test('/health y /api/status publican el SHA de Dokku o del build de Netlify', async () => {
  const previousGit = process.env.GIT_REV;
  const previousNetlify = process.env.NETLIFY_DEPLOY_REVISION;
  const revision = 'd45ac8c108b30eba6592cdfffa7aeb0e7712798f';
  delete process.env.GIT_REV;
  process.env.NETLIFY_DEPLOY_REVISION = revision;
  try {
    for (const pathname of ['/health', '/api/status']) {
      const res = createMockRes();
      await handleWebApiRequest({ method: 'GET', url: pathname, headers: { host: 'magnetar.example' } }, res, undefined, { audit: () => {} });
      assert.equal(res.status, 200, pathname);
      const body = JSON.parse(res.body);
      assert.equal(body.commit, revision.slice(0, 7), pathname);
      assert.equal(body.revision, revision, pathname);
    }
    process.env.GIT_REV = revision;
    process.env.NETLIFY_DEPLOY_REVISION = '408122f2992a1a74e0505c60b8c03d03369b8279';
    const res = createMockRes();
    await handleWebApiRequest({ method: 'GET', url: '/health', headers: { host: 'magnetar.example' } }, res, undefined, { audit: () => {} });
    assert.equal(JSON.parse(res.body).revision, revision, 'GIT_REV conserva prioridad en runtimes legacy');
  } finally {
    if (previousGit === undefined) delete process.env.GIT_REV;
    else process.env.GIT_REV = previousGit;
    if (previousNetlify === undefined) delete process.env.NETLIFY_DEPLOY_REVISION;
    else process.env.NETLIFY_DEPLOY_REVISION = previousNetlify;
  }
});

test('el servidor real no envía HSTS en desarrollo ni sobre HTTP', async t => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const plain = await fetch(`${origin}/health`);
  assert.equal(plain.headers.get('strict-transport-security'), null);
  // Aunque el proxy simule TLS, sin NODE_ENV=production no se fija la política.
  const forwarded = await fetch(`${origin}/health`, { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(forwarded.headers.get('strict-transport-security'), null);
  const varied = await fetch(`${origin}/api/torrent-search/titles?q=M`);
  assert.equal(varied.status, 200);
  assert.match(varied.headers.get('vary') || '', /accept-encoding/i);
  const removed = await fetch(`${origin}/manifest.json`);
  assert.equal(removed.status, 404);
});
