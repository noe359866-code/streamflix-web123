import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inboundClientAddress } from '../addon/http.js';

const req = (peer, forwarded) => ({ socket: { remoteAddress: peer }, headers: { 'x-forwarded-for': forwarded } });
test('la IP reenviada solo se acepta desde proxies confiables y no desde el cliente', () => {
  assert.equal(inboundClientAddress(req('203.0.113.5', '1.2.3.4')), '203.0.113.5');
  assert.equal(inboundClientAddress(req('10.0.0.2', '6.6.6.6, 203.0.113.8, 10.0.0.1'), '10.0.0.0/8'), '203.0.113.8');
  assert.equal(inboundClientAddress(req('::ffff:10.0.0.2', '203.0.113.8'), '10.0.0.0/8'), '203.0.113.8');
  assert.equal(inboundClientAddress(req('10.0.0.2', 'invalid'), '10.0.0.0/8'), '10.0.0.2');
  assert.equal(inboundClientAddress(req('10.0.0.2', '203.0.113.8'), 'invalid'), '10.0.0.2');
});
test('la CSP de ambos despliegues no permite scripts inline', async () => {
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.match(server, /script-src 'self' https:\/\/storage\.ko-fi\.com\/cdn\/scripts\/overlay-widget\.js;/);
  const csp = vercel.headers[0].headers.find(header => header.key === 'Content-Security-Policy').value;
  assert.match(csp, /script-src 'self' https:\/\/storage\.ko-fi\.com\/cdn\/scripts\/overlay-widget\.js;/);
  assert.doesNotMatch(csp.match(/script-src [^;]+/)[0], /'unsafe-inline'/);
  for (const file of ['index.html', 'addon.html']) {
    const html = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /<script\s*>/i);
  }
});

test('el servidor local aplica cabeceras a HTML y API y rechaza métodos estáticos', async t => {
  const http = await import('node:http');
  const { handleRequest } = await import('../server.js');
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/health']) {
    const res = await fetch(origin + path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.match(res.headers.get('content-security-policy'), /form-action 'self'/);
    assert.match(res.headers.get('permissions-policy'), /camera=\(\)/);
  }
  const post = await fetch(origin + '/', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});
