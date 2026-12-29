import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../public/site.webmanifest', import.meta.url), 'utf8'));
const htmlFiles = (await readdir(new URL('../public/', import.meta.url)))
  .filter(name => name.endsWith('.html'));

test('el manifest PWA declara identidad, ámbito e iconos reales', async () => {
  assert.equal(manifest.name, 'Torrent Pro · Búsqueda de torrents');
  assert.equal(manifest.short_name, 'Torrent Pro');
  assert.equal(manifest.lang, 'es');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#08090c');
  assert.equal(manifest.background_color, '#08090c');
  const sizes = manifest.icons.map(icon => icon.sizes);
  assert.ok(sizes.includes('512x512') && sizes.includes('192x192'), 'iconos 512 y 192 para instalar');
  for (const icon of manifest.icons) {
    const file = new URL(`../public${icon.src}`, import.meta.url);
    assert.ok((await stat(file)).size > 0, `${icon.src} existe`);
    assert.match(icon.src, /^\/images\//);
  }
  assert.deepEqual(manifest.shortcuts.map(shortcut => shortcut.url), ['/movies', '/tv', '/search']);
});

test('todas las páginas enlazan el manifest', async () => {
  assert.ok(htmlFiles.length >= 14, 'se revisan todas las plantillas públicas');
  for (const name of htmlFiles) {
    const html = await readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
    assert.match(html, /<link rel="manifest" href="\/site\.webmanifest">/, name);
    assert.match(html, /<meta name="theme-color" content="#08090c">/, `${name}: color de tema`);
  }
});

test('el servidor publica el manifest con su tipo MIME correcto', async () => {
  const { handleRequest } = await import('../server.js');
  let status = 0;
  let headers = {};
  let body;
  const res = {
    get headersSent() { return body !== undefined; },
    writeHead(code, hdrs = {}) { status = code; headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v])); },
    end(chunk) { if (chunk !== undefined) body = String(chunk); }
  };
  await handleRequest({ method: 'GET', url: '/site.webmanifest', headers: { host: 'app.example', 'accept-encoding': 'identity' }, socket: { remoteAddress: '8.8.8.8' } }, res);
  assert.equal(status, 200);
  assert.match(headers['content-type'], /application\/manifest\+json/);
  assert.equal(JSON.parse(body).short_name, 'Torrent Pro');
});
