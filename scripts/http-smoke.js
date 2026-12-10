import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const port = 18983;
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1' };
delete env.TMDB_API_KEY;
delete env.TMDB_READ_ACCESS_TOKEN;
delete env.TMDB_ACCESS_TOKEN;
const child = spawn(process.execPath, ['--import', './scripts/http-smoke-upstreams.mjs', 'server.js'], { env, stdio: 'inherit' });
const origin = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { const res = await fetch(`${origin}/health`); if (res.ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, 'El servidor no arrancó');
  const config = { qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10, languageVersion: 2 };
  const token = Buffer.from(JSON.stringify(config)).toString('base64url');
  const forbidden = /knaben|black hole|torrents-csv|apibay|yts|solidtorrents|eztv|therarbg|1337x|torrentgalaxy|bt4g|btdig|torrentdownload|limetorrents|yourbittorrent|torrentfunk|torrentela|rutor|nyaa|nekobt|animetosho|subsplease|tokyotosho|anirena|acgrip|acgnx|animegarden|tsukihime|youplex|frozenlayer|torrentby|torrent9|uindex|rutrackerru|torlock|rargb|showrss|showrss\.info|dontorrent|dontorrent\.(?:bargains|meme|gs)|torznab|mejortorrent|divxtotal|elitetorrent|hacktorrent|pelispanda|pasateatorrent|name="providers"|name="direct"|name="formats"|HLS/i;
  for (const route of ['/configure', `/${token}/configure`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.doesNotMatch(html, /Formatos de vídeo directo|name="formats"|HLS/i);
    assert.match(html, /Torrent Pro/);
    assert.match(html, /Português brasileiro/);
    assert.match(html, /Búsqueda automática/);
    assert.doesNotMatch(html, forbidden, 'La página de configuración no debe mostrar ni permitir elegir proveedores');
  }
  for (const route of ['/manifest.json', `/${token}/manifest.json`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const manifest = await res.json(); assert.equal(manifest.logo, `${origin}/images/torrent-pro-icon.png`); assert.equal((await fetch(manifest.logo)).headers.get('content-type'), 'image/png'); assert.equal(manifest.name, 'Torrent Pro'); assert.equal(manifest.version, '1.9.4'); assert.ok(manifest.resources.includes('stream')); assert.ok(manifest.behaviorHints.configurable);
  }
  const baseManifest = await (await fetch(`${origin}/manifest.json`)).json();
  assert.deepEqual(baseManifest.catalogs.map(catalog => [catalog.type, catalog.id]), [
    ['movie', 'cm_top'], ['series', 'cm_top'], ['movie', 'cm_year'], ['series', 'cm_year'],
    ['movie', 'cm_featured'], ['series', 'cm_featured']
  ]);
  const catalogRes = await fetch(`${origin}/catalog/movie/cm_top.json?skip=0`);
  assert.equal(catalogRes.status, 200); assert.equal(catalogRes.headers.get('access-control-allow-origin'), '*');
  const catalog = await catalogRes.json(); assert.ok(Array.isArray(catalog.metas));
  assert.ok(catalog.metas.every(meta => /^tt\d+$/.test(meta.id) && meta.type === 'movie' && meta.name));
  // Stremio solicita bloques de 100 en la ruta, con o sin filtro de género.
  assert.equal(catalog.metas.length, 100);
  for (const route of ['/catalog/movie/cm_top/skip=100.json', '/catalog/movie/cm_top/genre=Drama&skip=100.json']) {
    const pageRes = await fetch(origin + route);
    assert.equal(pageRes.status, 200);
    assert.match(pageRes.headers.get('content-type'), /application\/json/);
    const page = await pageRes.json();
    assert.equal(page.metas.length, 100);
    assert.equal(page.metas[0].id, 'tt1000100');
  }
  // Sin credenciales TMDb el fallo no se guarda como un catálogo vacío exitoso.
  const platformRes = await fetch(`${origin}/catalog/movie/watch_movie_8/skip=100.json`);
  assert.equal(platformRes.status, 503);
  assert.equal(platformRes.headers.get('cache-control'), 'no-store');
  const yearCatalog = await fetch(`${origin}/catalog/series/cm_year.json?genre=1999&skip=0`);
  assert.equal(yearCatalog.status, 200); assert.ok(Array.isArray((await yearCatalog.json()).metas));
  const emptyCatalog = await fetch(`${origin}/catalog/movie/unknown_catalog.json`);
  assert.equal(emptyCatalog.status, 200); assert.deepEqual(await emptyCatalog.json(), { metas: [] });
  const proxiedManifest = await (await fetch(`${origin}/manifest.json`, { headers: { 'x-forwarded-proto': 'https' } })).json();
  assert.equal(proxiedManifest.logo, `https://127.0.0.1:${port}/images/torrent-pro-icon.png`);
  const legacyToken = Buffer.from(JSON.stringify({ providers: ['knaben'], direct: [], formats: [], limit: 10 })).toString('base64url');
  assert.equal((await fetch(`${origin}/${legacyToken}/manifest.json`)).status, 200);
  let res = await fetch(`${origin}/invalid/manifest.json`); assert.equal(res.status, 400);
  res = await fetch(`${origin}/${token}/stream/movie/invalid.json`);
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const invalidStream = await res.json();
  assert.deepEqual(invalidStream.streams, []);
  assert.equal(invalidStream.code, 'INVALID_ID');
  res = await fetch(`${origin}/${token}/stream/movie/tt123.json`, { method: 'OPTIONS' }); assert.equal(res.status, 204);
  console.log('Rutas HTTP, configuración sin selector de proveedores, manifest, validación y CORS: OK');
} finally { child.kill(); }
