import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { pageAssetForPath } from '../addon/web-pages.js';
import { handleRequest } from '../server.js';

const providersHtml = await readFile(new URL('../public/providers.html', import.meta.url), 'utf8');
const collectionsHtml = await readFile(new URL('../public/collections.html', import.meta.url), 'utf8');
const categoryJs = await readFile(new URL('../public/js/category-catalog.js', import.meta.url), 'utf8');

function mockRes() {
  let statusCode = 200;
  let headers = {};
  let body;
  return {
    get headersSent() { return body !== undefined; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    end(chunk) { if (chunk !== undefined) body = typeof chunk === 'string' ? chunk : String(chunk); },
    get status() { return statusCode; },
    get headers() { return headers; },
    get text() { return body; }
  };
}

test('las rutas /providers y /collections sirven sus plantillas propias', () => {
  assert.equal(pageAssetForPath('/providers'), '/providers.html');
  assert.equal(pageAssetForPath('/collections'), '/collections.html');
  // Las rutas con barra final se normalizan, y no se inventan vecinas.
  assert.equal(pageAssetForPath('/providers/'), '/providers.html');
  assert.equal(pageAssetForPath('/collections/'), '/collections.html');
  assert.equal(pageAssetForPath('/providers/netflix'), null);
});

test('la página de plataformas enlaza al catálogo real por servicio', () => {
  const names = new Map([...categoryJs.matchAll(/(\d{1,5}): '([^']+)'/g)]
    .map(([, id, name]) => [Number(id), name]));
  const movieLinks = [...providersHtml.matchAll(/href="\/movies\?provider=(\d{1,5})"/g)].map(match => Number(match[1]));
  const tvLinks = [...providersHtml.matchAll(/href="\/tv\?provider=(\d{1,5})"/g)].map(match => Number(match[1]));
  assert.ok(movieLinks.length >= 15 && tvLinks.length >= 15, 'catálogo amplio de plataformas');
  assert.deepEqual(new Set(tvLinks), new Set(movieLinks), 'cada plataforma ofrece películas y series');
  for (const id of movieLinks) {
    assert.ok(names.has(id), `el id ${id} tiene nombre en el catálogo (PLATFORM_NAMES)`);
  }
  // Netflix, Disney+ y Max son los que ya usaba la portada.
  for (const [id, name] of [[8, 'Netflix'], [337, 'Disney+'], [1899, 'Max']]) {
    assert.match(providersHtml, new RegExp(`href="/movies\\?provider=${id}">${name.replace('+', '\\+')} · Películas`));
  }
  assert.match(providersHtml, /href="\/anime">Crunchyroll · Anime</);
});

test('las colecciones temáticas sólo enlazan géneros que la página admite', () => {
  const movieGenres = new Set([...categoryJs.matchAll(/const MOVIE_GENRES = \[([\s\S]*?)\];/g)]
    .flatMap(([, block]) => [...block.matchAll(/\[(\d{1,5}),/g)].map(match => Number(match[1]))));
  const tvGenres = new Set([...categoryJs.matchAll(/const TV_GENRES = \[([\s\S]*?)\];/g)]
    .flatMap(([, block]) => [...block.matchAll(/\[(\d{1,5}),/g)].map(match => Number(match[1]))));
  assert.ok(movieGenres.size > 10 && tvGenres.size > 10);
  const links = [...collectionsHtml.matchAll(/href="\/(movies|tv)\?genre=(\d{1,5})"/g)];
  assert.ok(links.length >= 25, 'la página ofrece muchas temáticas');
  for (const [, kind, id] of links) {
    const set = kind === 'tv' ? tvGenres : movieGenres;
    assert.ok(set.has(Number(id)), `${kind} admite el género ${id}`);
  }
  assert.equal(new Set([...collectionsHtml.matchAll(/<h2 id="collection-[^"]+">([^<]+)<\/h2>/g)].map(m => m[1])).size, 8, 'ocho colecciones');
  assert.match(collectionsHtml, /href="\/anime"/);
});

test('las dos páginas nuevas usan el layout del sitio y son accesibles sin JS', async () => {
  for (const [name, html] of [['providers.html', providersHtml], ['collections.html', collectionsHtml]]) {
    assert.match(html, /<link rel="manifest" href="\/site\.webmanifest">/, name);
    assert.match(html, /class="site-header"/, name);
    assert.match(html, /class="site-footer"/, name);
    assert.match(html, /class="page-breadcrumb"/, name);
    assert.match(html, /href="\/collections">Colecciones<\/a>/, `${name}: pie con Colecciones`);
    assert.match(html, /href="\/providers">Plataformas<\/a>/, `${name}: pie con Plataformas`);
    assert.doesNotMatch(html, /category-catalog\.js/, `${name}: no carga el catálogo dinámico`);
  }
  // Todas las plantillas públicas comparten el pie con las dos entradas nuevas.
  for (const file of (await readdir(new URL('../public/', import.meta.url))).filter(name => name.endsWith('.html'))) {
    const html = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.match(html, /href="\/providers">Plataformas</, `${file}: pie`);
    assert.match(html, /href="\/collections">Colecciones</, `${file}: pie`);
  }
});

test('el servidor sirve /providers y /collections con su HTML', async () => {
  for (const [path, marker] of [['/providers', 'id="providers-title"'], ['/collections', 'id="collections-title"']]) {
    const res = mockRes();
    await handleRequest({ method: 'GET', url: path, headers: { host: 'app.example' }, socket: { remoteAddress: '8.8.8.8' } }, res);
    assert.equal(res.status, 200, path);
    assert.match(res.text, new RegExp(marker), path);
  }
});
