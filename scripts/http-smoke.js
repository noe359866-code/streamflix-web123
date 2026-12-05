import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const port = 18983;
const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
const origin = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { const res = await fetch(`${origin}/health`); if (res.ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, 'El servidor no arrancó');
  const config = { direct: ['vimeus'], formats: ['hls'], limit: 10 };
  const token = Buffer.from(JSON.stringify(config)).toString('base64url');
  for (const route of ['/configure', `/${token}/configure`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text(); assert.match(html, /Vídeo directo/);
    assert.match(html, /Torrent Pro/);
    for (const provider of ['knaben', 'blackhole', 'torrentscsv', 'apibay', 'torznab']) assert.match(html, new RegExp(`name="providers" value="${provider}"`));
    assert.match(html, /Português brasileiro/);
    assert.match(html, /TORZNAB_URL/);
  }
  for (const route of ['/manifest.json', `/${token}/manifest.json`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const manifest = await res.json(); assert.equal(manifest.logo, `${origin}/images/torrent-pro-icon.png`); assert.equal((await fetch(manifest.logo)).headers.get('content-type'), 'image/png'); assert.equal(manifest.name, 'Torrent Pro'); assert.ok(manifest.resources.includes('stream')); assert.ok(manifest.behaviorHints.configurable);
  }
  const proxiedManifest = await (await fetch(`${origin}/manifest.json`, { headers: { 'x-forwarded-proto': 'https' } })).json();
  assert.equal(proxiedManifest.logo, `https://127.0.0.1:${port}/images/torrent-pro-icon.png`);
  let res = await fetch(`${origin}/invalid/manifest.json`); assert.equal(res.status, 400);
  res = await fetch(`${origin}/${token}/stream/movie/invalid.json`); assert.deepEqual(await res.json(), { streams: [] });
  res = await fetch(`${origin}/${token}/stream/movie/tt123.json`, { method: 'OPTIONS' }); assert.equal(res.status, 204);
  console.log('Rutas HTTP, configuración, manifest, validación y CORS: OK');
} finally { child.kill(); }
