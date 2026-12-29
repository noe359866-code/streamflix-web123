import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = name => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');

/* Contratos de adaptación: PC grande, portátil, tablet, móvil (vertical y
   horizontal), pantallas con muesca y dispositivos táctiles. Se comprueban
   sobre el CSS servido, sin depender de un navegador real. */

test('la ficha y los resultados definen todos los tramos de pantalla', async () => {
  const detailCss = await read('css/detail.css');
  for (const [query, name] of [
    [/@media \(min-width: 1440px\)/, 'pantallas grandes'],
    [/@media \(max-width: 1100px\)/, 'portátiles'],
    [/@media \(max-width: 900px\)/, 'tablet horizontal'],
    [/@media \(max-width: 760px\)/, 'tablet vertical'],
    [/@media \(max-width: 620px\)/, 'móvil'],
    [/@media \(max-width: 400px\)/, 'móvil pequeño'],
    [/@media \(orientation: landscape\) and \(max-height: 560px\)/, 'móvil en horizontal']
  ]) {
    assert.match(detailCss, query, `detail.css: tramo de ${name}`);
  }
  const searchCss = await read('css/torrent-search.css');
  assert.match(searchCss, /@media \(max-width: 1100px\)/, 'resultados en tablet');
  assert.match(searchCss, /@media \(max-width: 760px\)/, 'resultados en móvil');
  assert.match(searchCss, /@media \(max-width: 420px\)/, 'resultados en móvil pequeño');
});

test('los objetivos táctiles crecen y el hover no se queda pegado en pantallas táctiles', async () => {
  const detailCss = await read('css/detail.css');
  const searchCss = await read('css/torrent-search.css');
  for (const [name, css] of [['detail', detailCss], ['torrent-search', searchCss]]) {
    assert.match(css, /@media \(hover: none\), \(pointer: coarse\)/, `${name}: reglas para puntero grueso`);
  }
  assert.match(detailCss, /\.detail-season-chip \{ min-height: 44px/, 'píldoras de temporada de 44 px');
  assert.match(searchCss, /\.ts-btn--sm \{ min-height: 44px; \}/, 'botones pequeños de 44 px');
  // El hover de las tarjetas y chips sólo se aplica con puntero real.
  assert.match(searchCss, /@media \(hover: hover\) \{\s*\.ts-episode-row:hover/s, 'hover de episodio condicionado');
  assert.match(detailCss, /@media \(hover: hover\) \{\s*body\.is-detail-page \.detail-season-chip:hover/s, 'hover de temporada condicionado');
});

test('los campos de texto usan 16 px en móvil para no disparar el zoom de iOS', async () => {
  const detailCss = await read('css/detail.css');
  const searchCss = await read('css/torrent-search.css');
  assert.match(detailCss, /@media \(max-width: 620px\)[\s\S]*?\.detail-episode-field input \{[^}]*font-size: 16px/, 'temporada y episodio a 16 px');
  assert.match(searchCss, /@media \(max-width: 760px\)[\s\S]*?\.ts-control \.ts-filter-input \{ font-size: 16px; \}/, 'filtro de resultados a 16 px');
});

test('los controles nuevos del panel (buscador y copiar enlace) también se adaptan', async () => {
  const detailCss = await read('css/detail.css');
  assert.match(detailCss, /@media \(max-width: 620px\)[\s\S]*?\.ts-episodes-search input \{ font-size: 16px; \}/, 'buscador de episodios a 16 px');
  assert.match(detailCss, /@media \(max-width: 620px\)[\s\S]*?\.detail-copy-link \{ flex: 1 1 auto; min-height: 44px; \}/, 'copiar enlace a fila completa en el móvil');
  assert.match(detailCss, /@media \(hover: none\), \(pointer: coarse\)[\s\S]*?\.detail-copy-link \{ min-height: 44px; \}/, 'copiar enlace táctil de 44 px');
  assert.match(detailCss, /@media \(max-width: 760px\)[\s\S]*?\.ts-episode-skeleton \{ height: 150px; \}/, 'esqueletos más bajos en tablet');
});

test('la tabla de resultados conserva el patrón de la referencia en cualquier ancho', async () => {
  const searchCss = await read('css/torrent-search.css');
  // Escritorio: iconos compactos y cabecera ordenable; móvil: una superficie.
  assert.match(searchCss, /\.ts-btn--icon \{ width: 34px/, 'iconos compactos en escritorio');
  assert.match(searchCss, /@media \(hover: none\), \(pointer: coarse\)[\s\S]*?\.ts-btn--icon \{ width: 44px/, 'iconos táctiles de 44 px');
  assert.match(searchCss, /@media \(max-width: 1100px\)[\s\S]*?\.ts-table-head \{ display: none; \}/, 'sin cabecera de columnas en pantallas estrechas');
  assert.match(searchCss, /@media \(max-width: 760px\)[\s\S]*?\.ts-torrent \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/, 'filas en dos columnas en el móvil');

  const doc = new JSDOM(await read('index.html')).window.document;
  const table = doc.getElementById('ts-table');
  assert.ok(table, 'existe la superficie de la tabla');
  assert.equal(table.hasAttribute('hidden'), true, 'sin resultados no se pinta');
  assert.equal(table.contains(doc.getElementById('ts-results')), true, 'las filas viven dentro');
  assert.equal(table.contains(doc.getElementById('ts-pager')), true, 'el pie de paginación también');
});

test('la cuadrícula de episodios pasa de tarjetas anchas a dos columnas y a una', async () => {
  const detailCss = await read('css/detail.css');
  assert.match(detailCss, /repeat\(auto-fill, minmax\(262px, 1fr\)\)/, 'tarjetas grandes en escritorio ancho');
  assert.match(detailCss, /@media \(max-width: 620px\)[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/, 'dos tarjetas por fila en móvil');
  assert.match(detailCss, /@media \(max-width: 400px\)[\s\S]*?grid-template-columns: 1fr/, 'una tarjeta por fila en móviles pequeños');
});

test('el armazón respeta muescas y alturas reales de viewport móvil', async () => {
  const siteCss = await read('css/site.css');
  assert.match(siteCss, /min-height: 100vh;\s*min-height: 100svh;/, 'altura de viewport con respaldo');
  assert.match(siteCss, /safe-area-inset-left/, 'margen seguro horizontal');
  assert.match(siteCss, /safe-area-inset-bottom/, 'barra inferior sobre la muesca');
  assert.match(siteCss, /\.mobile-nav \{[\s\S]*?safe-area-inset-right/, 'barra de navegación dentro de la zona segura');
});

test('las novedades de la ficha (panel, cabecera y columnas) se ocultan por atributo, sin depender de :has', async () => {
  const html = await read('index.html');
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector('meta[name="viewport"]')?.getAttribute('content'), 'width=device-width, initial-scale=1');
  assert.equal(doc.getElementById('detail-season-panel').hasAttribute('hidden'), true);
  assert.equal(doc.getElementById('ts-results-head').hasAttribute('hidden'), true);
  assert.equal(doc.querySelector('.ts-table-head').hasAttribute('hidden'), true);

  const detailCss = await read('css/detail.css');
  const searchCss = await read('css/torrent-search.css');
  for (const [name, css] of [['detail', detailCss], ['torrent-search', searchCss]]) {
    assert.doesNotMatch(css, /:has\(/, `${name}: sin dependencia de :has en la ficha ni en los resultados`);
  }
  const detailJs = await read('js/detail.js');
  assert.match(detailJs, /seasonPanel\.hidden = false/, 'detail.js muestra el panel cuando toca');
  const searchJs = await read('js/torrent-search.js');
  assert.match(searchJs, /resultsHead\.hidden = false/, 'torrent-search.js muestra la franja con resultados');
});
