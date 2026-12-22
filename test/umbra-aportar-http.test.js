import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Agent } from 'undici';
import { runtimeFetch } from '../addon/compat.js';
import { classifyResult, planAporte, submitAporte } from '../addon/umbra-aportar.js';
import { discoverAportarPage } from '../scripts/umbra-aportar.js';
import { parseTorrent } from '../addon/torrent-file.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

// Prueba de extremo a extremo con HTTP real (undici + servidor TLS local): es el
// único camino que las pruebas con `fetch` simulado no tocan —cabeceras,
// multipart, redirección y clasificación de la respuesta final—. El servidor es
// HTTPS con un certificado autofirmado porque `resolveUrl()` solo acepta
// acciones `https:`, igual que en producción.
const COOKIE = 'umbra_session=abc123def456; umbra_remember=xyz987654321';
const TORRENT_NAME = 'Example.2020.1080p.WEB-DL.Latino';
const torrentBuffer = makeTorrent({ name: TORRENT_NAME, length: 900 * 1024 * 1024 });
const TORRENT_HASH = parseTorrent(torrentBuffer).infoHash;

const FORM_MULTIPART = `<form method="post" action="/aportar/crear" enctype="multipart/form-data">
  <input type="hidden" name="_token" value="tok-oculto">
  <select name="categoria"><option value="7">Películas</option><option value="9">Series</option></select>
  <input type="text" name="nombre" required>
  <input type="text" name="anio">
  <input type="text" name="url_imdb">
  <input type="text" name="magnet">
  <textarea name="sinopsis"></textarea>
  <input type="file" name="torrent" required>
</form>`;

const FORM_SIMPLE = `<form method="post" action="/aportar/simple">
  <input type="hidden" name="csrf" value="tok-simple">
  <input type="text" name="nombre" required>
  <input type="text" name="magnet">
</form>`;

function selfSignedCert() {
  try {
    const dir = mkdtempSync(path.join(tmpdir(), 'umbra-tls-'));
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', key, '-out', cert, '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1'
    ], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch {
    return null;
  }
}

const TLS = selfSignedCert();
const agent = TLS ? new Agent({ connect: { rejectUnauthorized: false } }) : null;
const localFetch = (url, options = {}) => runtimeFetch(url, { ...options, dispatcher: agent });

async function startSite({ aportarHtml = FORM_MULTIPART, meta = '<meta name="csrf-token" content="tok-meta">' } = {}) {
  const state = { requests: [], headers: null, body: Buffer.alloc(0) };
  const server = createServer({ key: TLS.key, cert: TLS.cert }, (req, res) => {
    state.requests.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/aportar') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head>${meta}</head><body>${aportarHtml}</body></html>`);
      return;
    }
    if (req.method === 'GET' && req.url === '/torrent/123/ejemplo') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h1>Aporte publicado correctamente</h1>');
      return;
    }
    if (req.method === 'POST' && (req.url === '/aportar/crear' || req.url === '/aportar/simple')) {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        state.body = Buffer.concat(chunks);
        state.headers = req.headers;
        if (req.url === '/aportar/simple') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, cuerpo: state.body.toString('utf8'), tipo: req.headers['content-type'] }));
          return;
        }
        res.writeHead(302, { Location: '/torrent/123/ejemplo' });
        res.end();
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('no encontrado');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `https://127.0.0.1:${port}`, state };
}

after(() => TLS?.cleanup());

test('extremo a extremo: descubre, rellena y publica un multipart por HTTP real', async t => {
  if (!TLS) return t.skip('openssl no está disponible para crear el certificado de prueba');
  const { server, base, state } = await startSite();
  t.after(() => server.close());

  const discovery = await discoverAportarPage({ fetcher: localFetch, base, cookie: COOKIE, env: {} });
  assert.equal(discovery.status, 'form');
  assert.equal(discovery.csrf, 'tok-meta');
  assert.equal(discovery.form.action, `${base}/aportar/crear`);
  assert.equal(discovery.form.fileField, 'torrent');

  const plan = planAporte(discovery.form, {
    title: TORRENT_NAME,
    description: 'Sinopsis de prueba.',
    category: 'Películas',
    magnet: `magnet:?xt=urn:btih:${TORRENT_HASH}`,
    imdb: 'tt1234567',
    year: 2020,
    quality: '1080p',
    infoHash: TORRENT_HASH,
    type: 'movie'
  });
  assert.deepEqual(plan.missing, []);

  const response = await submitAporte({
    fetcher: localFetch,
    plan,
    file: { buffer: torrentBuffer, name: 'ejemplo.torrent' },
    cookie: COOKIE,
    referer: `${base}/aportar`,
    csrf: discovery.csrf
  });
  assert.equal(response.status, 200, 'debe seguir la redirección a la ficha');
  assert.match(response.url, /\/torrent\/123\/ejemplo$/);
  assert.equal(classifyResult(response).outcome, 'publicado');

  // Lo que llegó al servidor: cookie, token, multipart y archivo.
  assert.equal(state.headers.cookie, COOKIE);
  assert.equal(state.headers['x-csrf-token'], 'tok-meta');
  assert.equal(state.headers.origin, base, 'el ORIGEN declarado debe ser el del sitio');
  assert.equal(state.headers.referer, `${base}/aportar`);
  assert.match(state.headers['content-type'], /^multipart\/form-data; boundary=/);
  const body = state.body.toString('latin1');
  assert.match(body, /name="_token"\r\n\r\ntok-oculto/);
  assert.match(body, new RegExp(`name="nombre"\\r\\n\\r\\n${TORRENT_NAME.replace(/\./g, '\\.')}`));
  assert.match(body, /name="categoria"\r\n\r\n7/);
  assert.match(body, /name="url_imdb"\r\n\r\nhttps:\/\/www\.imdb\.com\/title\/tt1234567\//);
  assert.match(body, /name="torrent"; filename="ejemplo\.torrent"\r\nContent-Type: application\/x-bittorrent\r\n\r\n/);
  assert.ok(body.includes(torrentBuffer.toString('latin1')), 'el binario del .torrent viaja dentro del multipart');
  assert.match(body, /\r\n------umbra[a-z0-9]+--\r\n$/, 'el cuerpo termina en el delimitador final');
});

test('extremo a extremo: un formulario urlencoded se envía codificado', async t => {
  if (!TLS) return t.skip('openssl no está disponible para crear el certificado de prueba');
  const { server, base, state } = await startSite({ aportarHtml: FORM_SIMPLE, meta: '' });
  t.after(() => server.close());

  const discovery = await discoverAportarPage({ fetcher: localFetch, base, cookie: COOKIE, env: {} });
  assert.equal(discovery.status, 'form');
  assert.equal(discovery.form.enctype, 'application/x-www-form-urlencoded');

  const plan = planAporte(discovery.form, {
    title: TORRENT_NAME,
    magnet: `magnet:?xt=urn:btih:${TORRENT_HASH}`
  });
  const response = await submitAporte({ fetcher: localFetch, plan, cookie: COOKIE, referer: `${base}/aportar` });
  assert.equal(response.status, 200);
  assert.equal(state.headers['content-type'], 'application/x-www-form-urlencoded');
  const parsed = new URLSearchParams(state.body.toString('utf8'));
  assert.equal(parsed.get('csrf'), 'tok-simple');
  assert.equal(parsed.get('nombre'), TORRENT_NAME);
  assert.match(parsed.get('magnet'), /^magnet:\?xt=urn:btih:/);
});

test('extremo a extremo: la pantalla de acceso detiene el flujo sin POST', async t => {
  if (!TLS) return t.skip('openssl no está disponible para crear el certificado de prueba');
  const login = '<form method="post" action="/acceso"><input type="email" name="correo"><input type="password" name="password"></form>';
  const { server, base, state } = await startSite({ aportarHtml: login, meta: '' });
  t.after(() => server.close());

  const discovery = await discoverAportarPage({ fetcher: localFetch, base, cookie: COOKIE, env: {} });
  assert.equal(discovery.status, 'login');
  assert.equal(state.requests.filter(request => request.startsWith('POST')).length, 0);
});
