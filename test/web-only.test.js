import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { handleRequest } from '../server.js';
import { setRuntimeFetch } from '../addon/compat.js';
import { isPublicWebApiRoute, isRemovedAddonRoute } from '../addon/web-http.js';
import { readWebVersion, WEB_VERSION } from '../addon/web-version.js';
import { manifest as internalManifest } from '../addon/config.js';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const H_LATINO = '1'.repeat(40);
const H_CASTELLANO = '2'.repeat(40);
const H_ESPANOL = '3'.repeat(40);
const H_INGLES = '4'.repeat(40);
const H_UNKNOWN = '5'.repeat(40);
const H_DUAL = 'a'.repeat(40);

async function startServer(t) {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('el mount público solo admite búsqueda y estado; addon, catálogos y configurador responden 404', async t => {
  const origin = await startServer(t);
  const removed = [
    '/manifest.json',
    '/token/manifest.json',
    '/stream/movie/tt0133093.json',
    '/token/stream/series/tt0133093:1:1.json',
    '/catalog/movie/cm_top.json',
    '/token/catalog/series/cm_top.json',
    '/meta/movie/tt0133093.json',
    '/configure',
    '/token/configure',
    '/addon.html',
    '/js/config-main.js',
    '/css/config.css',
    '/api/platforms',
    '/api/bot/search?q=Matrix',
    '/api/cinemeta/catalog/movie/top.json',
    '/api/direct-sources',
    '/api/ruta-inexistente'
  ];
  for (const path of removed) {
    assert.equal(isPublicWebApiRoute(path), false, path);
    assert.equal(isRemovedAddonRoute(path), true, path);
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
    const body = await response.json();
    assert.equal(body.code, 'NOT_FOUND', path);
    assert.equal(body.ok, false, path);
  }

  const head = await fetch(`${origin}/manifest.json`, { method: 'HEAD' });
  assert.equal(head.status, 404);
  assert.equal(await head.text(), '');

  const home = await fetch(`${origin}/`);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Filtros opcionales/);
  assert.doesNotMatch(html, /Stremio|stremio:|href="\/configure"/i);
  assert.match(home.headers.get('content-security-policy') || '', /connect-src 'self';/);
  assert.doesNotMatch(home.headers.get('content-security-policy') || '', /strem\.io/);

  for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
    const legal = await fetch(origin + route);
    assert.equal(legal.status, 200, route);
    assert.match(legal.headers.get('content-type') || '', /text\/html/, route);
    const legalHtml = await legal.text();
    assert.match(legalHtml, /class="site-footer"/, route);
    assert.match(legalHtml, /href="\/dmca"/, route);
  }
  for (const route of ['/donation', '/donation/', '/donation.html']) {
    const donation = await fetch(origin + route);
    assert.equal(donation.status, 404, route);
    assert.equal(await donation.text(), 'Not found', route);
  }

  for (const path of ['/health', '/api/status']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.equal(body.ok, true, path);
    assert.equal(body.version, WEB_VERSION, path);
    assert.equal(body.service, 'torrent-pro', path);
  }

  const missing = await fetch(`${origin}/esta-ruta-no-existe`);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');
});

test('la versión pública se lee del paquete web aunque el manifiesto interno tenga otra versión', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'streamflix-web-version-'));
  const fixture = path.join(dir, 'package.json');
  const fixtureVersion = internalManifest.version === '99.88.77' ? '99.88.78' : '99.88.77';
  await writeFile(fixture, JSON.stringify({ name: 'web-fixture', version: fixtureVersion }));
  assert.equal(await readWebVersion(pathToFileURL(fixture)), fixtureVersion);
  assert.notEqual(fixtureVersion, internalManifest.version);
  assert.equal(WEB_VERSION, JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);
  t.after(() => rm(dir, { recursive: true, force: true }));
});

test('la API pública devuelve todos los resultados por defecto y solo filtra cuando el cliente pide idioma', async t => {
  const restore = setRuntimeFetch(async raw => {
    const url = new URL(typeof raw === 'string' || raw instanceof URL ? raw : raw.url);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      if (url.pathname === '/meta/movie/tt0133093.json') {
        return Response.json({
          meta: {
            id: 'tt0133093', imdb_id: 'tt0133093', moviedb_id: 603,
            type: 'movie', name: 'The Matrix', year: '1999', releaseInfo: '1999'
          }
        });
      }
      if (url.pathname.startsWith('/catalog/movie/top/search=')) {
        return Response.json({
          metas: [{ id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999' }]
        });
      }
      return Response.json({ metas: [] });
    }
    if (url.hostname === 'api.knaben.org') {
      return Response.json({
        hits: [
          // Tamaños distintos: idénticos bytes en varios hashes activan el
          // antifraude de copias y convertirían este fixture en un vacío falso.
          { title: 'The.Matrix.1999.1080p.Latino', hash: H_LATINO, seeders: 10, bytes: 1_000_000_000 },
          { title: 'The.Matrix.1999.1080p.Castellano', hash: H_CASTELLANO, seeders: 20, bytes: 1_100_000_000 },
          { title: 'The.Matrix.1999.1080p.Spanish', hash: H_ESPANOL, seeders: 30, bytes: 1_200_000_000 },
          { title: 'The.Matrix.1999.1080p.Dual-Latino.English', hash: H_DUAL, seeders: 40, bytes: 1_250_000_000 },
          { title: 'The.Matrix.1999.1080p.English', hash: H_INGLES, seeders: 999, bytes: 1_300_000_000 },
          { title: 'The.Matrix.1999.1080p.x264-GROUP', hash: H_UNKNOWN, seeders: 888, bytes: 1_400_000_000 }
        ]
      });
    }
    if (url.hostname === 'www.imdb.com') return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
    return new Response('no simulado', { status: 503 });
  });
  t.after(() => restore());
  const origin = await startServer(t);
  // El transporte saliente del servidor está simulado; el cliente de la prueba
  // usa el fetch global para hablar con el servidor HTTP local.
  // Sin filtro de idioma: vuelven todos los resultados sin política fija.
  const all = await fetch(`${origin}/api/torrent-search?imdb=tt0133093&type=movie&providers=knaben&debrid=secret`);
  assert.equal(all.status, 200);
  const allData = await all.json();
  assert.equal(allData.ok, true);
  assert.equal(allData.stats.audioFilter, undefined, 'sin política estricta por defecto');
  assert.deepEqual(new Set(allData.torrents.map(t => t.infoHash)), new Set([H_LATINO, H_CASTELLANO, H_ESPANOL, H_DUAL, H_INGLES, H_UNKNOWN]));
  assert.doesNotMatch(JSON.stringify(allData), /secret|api_key|read_access_token/i);

  // Con filtro de idioma explícito: solo los que declaran ese audio.
  const filtered = await fetch(`${origin}/api/torrent-search?imdb=tt0133093&type=movie&languages=ingles&providers=knaben`);
  assert.equal(filtered.status, 200);
  const filteredData = await filtered.json();
  assert.equal(filteredData.ok, true);
  assert.deepEqual(new Set(filteredData.torrents.map(t => t.infoHash)), new Set([H_DUAL, H_INGLES]));
  for (const torrent of filteredData.torrents) {
    assert.ok(torrent.languages.some(l => l.id === 'ingles'));
  }

  // El autocompletado sigue siendo parte de la búsqueda, no un catálogo navegable.
  const titles = await fetch(`${origin}/api/torrent-search/titles?q=Matrix&type=movie`);
  assert.equal(titles.status, 200);
  assert.equal((await titles.json()).titles[0].imdbId, 'tt0133093');

  // Las rutas de catálogo siguen cerradas aunque exista upstream simulado.
  assert.equal((await fetch(`${origin}/catalog/movie/cm_top.json`)).status, 404);
  assert.equal((await fetch(`${origin}/api/platforms`)).status, 404);
});
