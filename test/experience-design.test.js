import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (path, encoding) => readFile(new URL(path, import.meta.url), encoding);
const pages = ['index.html', 'legal.html', 'terms.html', 'privacy.html', 'cookies.html', 'dmca.html'];

test('la portada presenta el buscador, las fuentes y el pie legal sin apoyo externo', async () => {
  const html = await read('../public/index.html', 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.match(doc.querySelector('title')?.textContent || '', /Torrent Pro · Búsqueda de torrents/);
  assert.equal(doc.querySelector('meta[name="theme-color"]')?.getAttribute('content'), '#08090c');
  assert.equal(doc.querySelector('.home-brand img')?.getAttribute('src'), '/images/torrent-pro-mark.png');
  assert.equal(doc.querySelectorAll('link[rel="icon"]').length, 1, 'no debe haber favicons duplicados');
  assert.match(doc.querySelector('.home-kicker')?.textContent || '', /TMDb · CATÁLOGO EN DIRECTO/);
  assert.match(doc.querySelector('#ts-heading')?.textContent || '', /Tu próxima historia/);
  assert.match(doc.querySelector('#ts-heading')?.textContent || '', /a tu medida/);
  assert.ok(doc.querySelector('link[href="/css/site.css"]'));
  assert.ok(doc.querySelector('link[href="/css/torrent-search.css"]'));
  assert.ok(doc.querySelector('script[src="/js/torrent-search.js"]'));
  for (const id of ['hero-prev', 'hero-next', 'hero-dots']) {
    assert.equal(doc.getElementById(id).hidden, true, `${id} permanece oculto sin destacados`);
  }
  for (const id of ['ts-form', 'ts-name', 'ts-tmdb', 'ts-imdb', 'ts-work-backdrop', 'ts-work-genres', 'ts-work-desc']) {
    assert.ok(doc.getElementById(id), id);
  }
  // Sin sección de fuentes, contador de uptime ni música de fondo.
  assert.equal(doc.getElementById('fuentes'), null, 'sin sección de fuentes en portada');
  assert.equal(doc.getElementById('server-uptime'), null, 'sin contador de uptime');
  assert.equal(doc.querySelector('script[src="/js/server-status.js"]'), null);
  assert.equal(doc.querySelector('script[src="/js/background-music.js"]'), null);
  for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
    assert.ok(doc.querySelector(`.site-footer a[href="${route}"]`), route);
  }
  assert.doesNotMatch(html, /discord|ko-fi|kofi|donation|donaci[oó]n|cripto|crypto|\bVPS\b|magnetar-animado|orbit\.jpg/i);
  assert.doesNotMatch(html, /<script\s*>/i);

  // La portada recuperó el hero cinematográfico, pero conserva el buscador,
  // las filas y el Top 10 cuando la API tiene datos.
  const css = await read('../public/css/experience.css', 'utf8');
  const combinedCss = await read('../public/css/combined.css', 'utf8');
  const siteCss = await read('../public/css/site.css', 'utf8');
  assert.match(css, /\.hero\s*\{\s*display:\s*none;/, 'el hero no parpadea fuera de la portada');
  assert.match(css, /body\.is-home-page \.hero\s*\{\s*display:\s*block;/, 'el hero cinematográfico está activo en Inicio');
  assert.match(combinedCss, /\.hero\s*\{[^}]*width:\s*100%;/s, 'el hero ocupa todo el ancho');
  assert.match(combinedCss, /\.hero-shade\s*\{[^}]*linear-gradient/s, 'los backdrops tienen degradados legibles');
  assert.match(css, /body\.is-home-page \.site-header\s*\{[^}]*position: fixed;/s, 'la cabecera de Inicio flota sobre el hero');
  assert.match(siteCss, /\.site-header\s*\{[^}]*position: sticky;/s, 'las páginas interiores conservan la cabecera en flujo');
  assert.match(siteCss, /grid-template-columns: auto minmax\(0, 1fr\) auto;/, 'cabecera interior con logotipo, navegación y buscador separados');
  assert.match(css, /body\.is-home-page \.mobile-nav\s*\{[^}]*transform: translateX\(-50%\);/s, 'la barra móvil de Inicio queda centrada');
  assert.match(css, /body\.is-home-page \.card--wide\s*\{[^}]*height: auto;/s, 'las tarjetas anchas recuperan su altura en móvil');
  assert.doesNotMatch(css, /\.catalog-tabs\s*\{[^}]*clear:\s*both;/s, 'los filtros quedan en flujo normal');
  assert.ok(!/YouPlex|Youplex|Cinejoy|CineHax/i.test(css), 'sin referencias de otros diseños en el CSS');
});

test('la identidad visual Crimson usa el carmesí y no el verde ni el violeta anterior', async () => {
  const siteCss = await read('../public/css/site.css', 'utf8');
  const catalogCss = await read('../public/css/catalog.css', 'utf8');
  const detailCss = await read('../public/css/detail.css', 'utf8');
  // Un solo acento carmesí con su secundario coral cálido.
  assert.match(siteCss, /--accent:\s*#ff2442;/, 'acento carmesí');
  assert.match(siteCss, /--accent-2:\s*#ff8a5c;/, 'acento coral secundario');
  assert.match(siteCss, /--gradient:\s*linear-gradient\([^;]*#ff3b56[^;]*#ff8a5c[^;]*\)/, 'degradado de marca');
  assert.match(siteCss, /--bg:\s*#08090c;/, 'tinta casi negra de la referencia');
  // El degradado de acción va profundo: sobre carmesí claro el texto blanco
  // no llegaría a AA.
  assert.match(siteCss, /--gradient-action:\s*linear-gradient\([^;]*#d0092b[^;]*#8a0019[^;]*\)/, 'acción en rojo profundo');
  // Sin restos de la identidad violeta/cian anterior.
  for (const sheet of [siteCss, catalogCss, detailCss]) {
    assert.doesNotMatch(sheet, /#8b5cf6|#22d3ee|#7c5cff/i, 'sin violetas ni cianes heredados');
  }
  // La paleta verde anterior no debe sobrevivir en ninguna capa.
  for (const [name, sheet] of [['site', siteCss], ['catalog', catalogCss], ['detail', detailCss]]) {
    assert.doesNotMatch(sheet, /#00a76f|#5be49b|#22332b/i, `${name}: sin restos del verde antiguo`);
  }
  // El hero respira a pantalla completa y usa el backdrop del estudio sin datos.
  assert.match(catalogCss, /\.hero\s*\{[^}]*min-height:\s*clamp\(/s, 'hero de altura cinematográfica');
  assert.match(catalogCss, /\/images\/studio-backdrop\.jpg/, 'respaldo visual real cuando TMDb no responde');
  // Tokens fluidos: la tipografía escala sin saltos entre móvil y escritorio.
  assert.match(siteCss, /clamp\(2rem, 1\.2rem \+ 2\.6vw, 3\.35rem\)/, 'titular fluido en site.css');
});

test('el hero de la portada es una tarjeta de cristal con el backdrop detrás', async () => {
  const catalogCss = await read('../public/css/catalog.css', 'utf8');
  const heroPanel = /\n\.hero-text \{[^}]*\}/s.exec(catalogCss)?.[0] || '';
  assert.match(heroPanel, /backdrop-filter:\s*blur\(/, 'el panel difumina el backdrop');
  assert.match(heroPanel, /border-radius:\s*var\(--radius\)/, 'el cristal tiene esquinas propias');
  assert.match(heroPanel, /border:\s*1px solid rgba\(255, 255, 255, 0\.1\)/, 'filo luminoso de 1 px');
  assert.match(catalogCss, /body\.is-home-page \.hero \{[^}]*border-radius:\s*var\(--radius-lg\)/s, 'el escenario flota con esquinas redondeadas');
  assert.match(catalogCss, /body\.is-home-page \.hero \{[^}]*margin:\s*calc\(var\(--header-h\) \+ 10px\)/s, 'la tarjeta arranca bajo la cabecera');
  assert.match(catalogCss, /@media \(max-width: 560px\)[\s\S]*\.hero-text \{ padding:/, 'en el teléfono el cristal se aprieta');
});

test('la portada conserva los filtros y la navegación sin bloquear las secciones', async () => {
  const html = await read('../public/index.html', 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelectorAll('.catalog-tab[data-filter]').length >= 3, true);
  assert.equal(doc.querySelector('#cat-peliculas .row-track') !== null, true);
  assert.equal(doc.querySelector('#cat-series .row-track') !== null, true);
  assert.equal(doc.querySelector('#cat-proximos .row-track') !== null, true);
  assert.equal(doc.querySelector('#site-search-form') !== null, true);
});

test('la identidad PNG es reusable, transparente y tiene favicon e imagen social', async () => {
  const logo = await read('../public/images/torrent-pro-logo.png');
  assert.equal(logo.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(logo.readUInt32BE(16), 1024);
  assert.equal(logo.readUInt32BE(20), 1024);
  assert.equal(logo[25], 6, 'el logo debe tener canal RGBA, no un fondo blanco opaco');
  const mark = await read('../public/images/torrent-pro-mark.png');
  assert.equal(mark.readUInt32BE(16), 256);
  assert.equal(mark.readUInt32BE(20), 256);
  assert.equal(mark[25], 6, 'la derivada de cabecera también debe ser transparente');
  assert.ok(mark.length < logo.length / 4, 'la cabecera debe usar un asset considerablemente más ligero');
  const favicon = await read('../public/images/torrent-pro-favicon.png');
  assert.equal(favicon.readUInt32BE(16), 64);
  assert.equal(favicon.readUInt32BE(20), 64);
  const apple = await read('../public/images/torrent-pro-apple-touch-icon.png');
  assert.equal(apple.readUInt32BE(16), 180);
  assert.equal(apple.readUInt32BE(20), 180);
  const og = await read('../public/images/torrent-pro-og.png');
  assert.equal(og.readUInt32BE(16), 1200);
  assert.equal(og.readUInt32BE(20), 630);

  for (const page of pages) {
    const html = await read(`../public/${page}`, 'utf8');
    const doc = new JSDOM(html).window.document;
    const img = doc.querySelector('header a img[src="/images/torrent-pro-mark.png"]');
    assert.ok(img, page);
    assert.equal(img.getAttribute('alt'), '', 'el enlace ya tiene nombre accesible');
    assert.match(img.closest('a').getAttribute('aria-label'), /Torrent Pro/);
    assert.ok(doc.querySelector('link[rel="icon"][href="/images/torrent-pro-favicon.png"]'), page);
    if (page !== 'index.html') {
      const navLabels = [...doc.querySelectorAll('header .home-nav a')].map(link => link.textContent.trim());
      assert.deepEqual(navLabels, ['Inicio', 'Buscador', 'Legal'], `${page}: navegación sin duplicados`);
      assert.ok(doc.querySelector('header .home-nav a[href="/#torrent-search"]'), page);
    }
  }
  const home = await read('../public/index.html', 'utf8');
  assert.match(home, /property="og:image" content="https:\/\/[^"]+\/images\/torrent-pro-og\.png"/);
  assert.match(await read('../public/css/site.css', 'utf8'), /prefers-reduced-motion:\s*reduce/);
});
