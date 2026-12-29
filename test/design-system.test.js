import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const base = new URL('../public/', import.meta.url);
const read = path => readFile(new URL(path, base), 'utf8');

// El sistema visual vive en capas: site.css define tokens y movimiento, y cada
// pantalla los reutiliza. Estas pruebas fijan el contrato para que una capa no
// vuelva a inventarse duraciones, sombras o esqueletos propios.
test('site.css publica los tokens del sistema visual', async () => {
  const css = await read('css/site.css');
  for (const token of [
    '--space-1: 4px;',
    '--space-4: 16px;',
    '--space-6: 24px;',
    '--radius-xs: 8px;',
    '--radius-md: 18px;',
    '--shadow-1:',
    '--shadow-2:',
    '--surface-1:',
    '--surface-2:',
    '--surface-3:',
    '--dur-1: 140ms;',
    '--dur-2: 220ms;',
    '--dur-3: 320ms;',
    '--ring:',
    '--z-header: 90;',
    '--z-nav: 95;'
  ]) {
    assert.ok(css.includes(token), `falta el token ${token}`);
  }
  // Las capas usan los tokens en lugar de repetir números sueltos.
  assert.match(css, /\.site-header\s*\{[^}]*z-index:\s*var\(--z-header\);/s, 'cabecera sobre --z-header');
  assert.match(css, /\.mobile-nav\s*\{[^}]*z-index:\s*var\(--z-nav\);/s, 'barra móvil sobre --z-nav');
});

test('el fondo suma grano y una aurora lenta, ambas sin capturar clics', async () => {
  const css = await read('css/site.css');
  assert.match(css, /body::before\s*\{[^}]*feTurbulence/s, 'grano de película en el fondo');
  assert.match(css, /body::after\s*\{[^}]*animation:\s*tp-drift/s, 'aurora en deriva lenta');
  assert.match(css, /@keyframes tp-drift/, 'la deriva tiene su animación declarada');
  const block = /body::before\s*\{[^}]*\}/s.exec(css)?.[0] || '';
  assert.match(block, /pointer-events:\s*none;/, 'el grano no bloquea la interacción');
});

test('el movimiento es compartido y respeta prefers-reduced-motion', async () => {
  const css = await read('css/site.css');
  for (const name of ['tp-fade', 'tp-rise', 'tp-shimmer', 'tp-menu-in']) {
    assert.match(css, new RegExp(`@keyframes ${name}\\b`), `falta @keyframes ${name}`);
  }
  // Se anima `translate`, no `transform`, para no pisar los efectos de hover.
  const rise = /@keyframes tp-rise\s*\{[^}]*\}[^}]*\}/s.exec(css)?.[0] || '';
  assert.match(rise, /translate:/, 'tp-rise mueve translate');
  assert.doesNotMatch(rise, /transform:/, 'tp-rise no toca transform');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)/, 'las entradas sólo se activan sin reducción');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration:\s*0\.01ms !important/, 'reducción global de animaciones');
});

test('accesibilidad visual: foco con halo, contraste reforzado y cifras alineadas', async () => {
  const css = await read('css/site.css');
  assert.match(css, /:focus-visible\s*\{[^}]*box-shadow:\s*var\(--ring\);/s, 'anillo de foco');
  assert.match(css, /@media \(prefers-contrast: more\)/, 'mejora para quien pide más contraste');
  assert.match(css, /font-variant-numeric:\s*tabular-nums/, 'cifras tabulares en contadores');
  assert.match(css, /p \{[^}]*text-wrap:\s*pretty;/s, 'párrafos sin líneas huérfanas');
  const media = await read('css/experience.css');
  assert.match(media, /\.media-card:focus-visible\s*\{[^}]*box-shadow:\s*var\(--ring\)/s, 'la tarjeta enfocada muestra el anillo');
  assert.match(media, /@media \(hover: none\)[\s\S]*\.media-card:hover\s*\{[^}]*transform:\s*none;/s, 'en táctil el hover no se queda pegado');
});

test('los esqueletos de carga existen en las dos superficies', async () => {
  const catalog = await read('css/catalog.css');
  assert.match(catalog, /\.row-skeleton-media\s*\{[^}]*aspect-ratio:\s*2 \/ 3;/s, 'póster esqueleto con la proporción real');
  assert.match(catalog, /\.row-skeleton-media,[\s\S]*animation:\s*tp-shimmer/s, 'brillo compartido en la portada');
  const torrents = await read('css/torrent-search.css');
  assert.match(torrents, /\.ts-skeleton-row\s*\{/, 'filas esqueleto en la tabla');
  assert.match(torrents, /\.ts-skeleton-bar\s*\{[^}]*animation:\s*tp-shimmer/s, 'mismo brillo en la tabla');
});

test('la portada pinta esqueletos mientras llega /api/catalog', async () => {
  const html = await read('index.html');
  const catalogScript = await read('js/catalog.js');
  assert.match(catalogScript, /function showRowSkeletons\(\)/, 'existe el pintado de esqueletos');
  assert.match(catalogScript, /function clearRowSkeletons\(\)/, 'existe la limpieza');
  assert.match(catalogScript, /container\.setAttribute\('aria-busy', 'true'\)/, 'el contenedor anuncia que está cargando');

  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  let resolveCatalog;
  const pending = new Promise(resolve => { resolveCatalog = resolve; });
  dom.window.fetch = () => pending;
  dom.window.eval(catalogScript);

  const doc = dom.window.document;
  const rows = doc.getElementById('catalog-rows');
  const rowSkeletons = () => rows.querySelectorAll('.row-skeleton').length;

  assert.equal(rows.getAttribute('aria-busy'), 'true', 'la portada se marca ocupada');
  assert.ok(rowSkeletons() > 0, 'hay tarjetas esqueleto mientras se espera la API');
  assert.equal(doc.querySelectorAll('#cat-peliculas .row-skeleton').length, 6, 'seis por fila');
  assert.equal(doc.querySelector('#cat-peliculas .row-skeleton')?.getAttribute('aria-hidden'), 'true', 'decorativos para lectores');

  resolveCatalog({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({
      ok: true,
      source: 'tmdb',
      hero: [],
      sections: {
        popularMovies: [{
          id: 1, title: 'Película Uno', type: 'movie', rating: 7, year: 2026,
          posterUrl: 'https://openposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-1.jpg'
        }]
      }
    })
  });

  for (let i = 0; i < 100 && rowSkeletons() > 0; i++) await delay(10);
  assert.equal(rowSkeletons(), 0, 'los esqueletos desaparecen con los datos');
  assert.equal(rows.getAttribute('aria-busy'), null, 'se retira el aviso de carga');
  assert.equal(doc.querySelectorAll('#cat-peliculas .card').length, 1, 'la fila pinta la tarjeta real');
  dom.window.close();
});

test('si el catálogo falla no quedan esqueletos ni huecos', async () => {
  const html = await read('index.html');
  const catalogScript = await read('js/catalog.js');
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.fetch = async () => { throw new Error('sin red'); };
  dom.window.eval(catalogScript);

  const doc = dom.window.document;
  const rows = doc.getElementById('catalog-rows');
  for (let i = 0; i < 100 && !rows.querySelector('.catalog-unavailable'); i++) await delay(10);

  assert.ok(rows.querySelector('.catalog-unavailable'), 'se explica el fallo');
  assert.equal(rows.querySelectorAll('.row-skeleton').length, 0, 'no quedan esqueletos');
  assert.equal(rows.getAttribute('aria-busy'), null, 'no queda el aviso de carga');
  dom.window.close();
});

test('la búsqueda de torrents muestra filas esqueleto y las limpia', async () => {
  const script = await read('js/torrent-search.js');
  assert.match(script, /make\('li', 'ts-skeleton-row'\)/, 'la tabla pinta esqueletos');
  assert.match(script, /querySelectorAll\('\.ts-skeleton-row'\)\.forEach\(node => node\.remove\(\)\)/, 'la limpieza está en el finally');
  assert.match(script, /tableWrap\.setAttribute\('aria-busy', 'true'\)/, 'la tabla anuncia la carga');

  const html = await read('index.html');
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  let resolveSearch;
  const pending = new Promise(resolve => { resolveSearch = resolve; });
  dom.window.fetch = () => pending;
  dom.window.eval(script);

  const doc = dom.window.document;
  const form = doc.getElementById('ts-form');
  doc.getElementById('ts-name').value = 'Dune';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  await delay(30);
  assert.equal(doc.querySelectorAll('.ts-skeleton-row').length, 3, 'tres filas mientras se consulta');
  assert.equal(doc.getElementById('ts-table').hidden, false, 'la tabla se muestra con los esqueletos');
  assert.equal(doc.getElementById('ts-table').getAttribute('aria-busy'), 'true', 'la tabla se marca ocupada');

  resolveSearch({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({
      ok: true,
      status: 'empty',
      work: { type: 'movie', name: 'Dune', year: 2021 },
      torrents: []
    })
  });

  for (let i = 0; i < 100 && doc.querySelectorAll('.ts-skeleton-row').length; i++) await delay(10);
  assert.equal(doc.querySelectorAll('.ts-skeleton-row').length, 0, 'los esqueletos se retiran');
  assert.equal(doc.getElementById('ts-table').getAttribute('aria-busy'), null, 'sin aria-busy al terminar');
  assert.equal(doc.getElementById('ts-table').hidden, true, 'sin filas la tabla vuelve a ocultarse');
  dom.window.close();
});
