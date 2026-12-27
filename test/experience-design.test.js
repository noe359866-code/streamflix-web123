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
  assert.equal(doc.querySelector('meta[name="theme-color"]')?.getAttribute('content'), '#070b16');
  assert.equal(doc.querySelector('.home-brand img')?.getAttribute('src'), '/images/torrent-pro-mark.png');
  assert.equal(doc.querySelectorAll('link[rel="icon"]').length, 1, 'no debe haber favicons duplicados');
  assert.match(doc.querySelector('.home-kicker')?.textContent || '', /TMDB · OPENPOSTERDB · FUENTES INTEGRADAS/);
  assert.match(doc.querySelector('#ts-heading')?.textContent || '', /Tu próxima historia/);
  assert.match(doc.querySelector('#ts-heading')?.textContent || '', /a tu medida/);
  assert.ok(doc.querySelector('link[href="/css/site.css"]'));
  assert.ok(doc.querySelector('link[href="/css/torrent-search.css"]'));
  assert.ok(doc.querySelector('script[src="/js/torrent-search.js"]'));
  for (const id of ['ts-form', 'ts-name', 'ts-tmdb', 'ts-imdb', 'ts-work-backdrop', 'ts-work-genres', 'ts-work-desc', 'server-uptime', 'server-uptime-label', 'server-uptime-value']) {
    assert.ok(doc.getElementById(id), id);
  }
  assert.equal(doc.querySelector('#server-uptime-label')?.textContent, 'Tiempo en línea del servidor');
  assert.ok(doc.querySelector('script[src="/js/server-status.js"]'));
  const sourceText = doc.querySelector('#fuentes')?.textContent || '';
  for (const source of ['Torrentio', 'FreeClaw', 'Peerflix', 'TorrentsDB', 'MediaFusion', 'LatinoBox']) {
    assert.match(sourceText, new RegExp(source, 'i'), source);
  }
  for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
    assert.ok(doc.querySelector(`.site-footer a[href="${route}"]`), route);
  }
  assert.doesNotMatch(html, /discord|ko-fi|kofi|donation|donaci[oó]n|cripto|crypto|\bVPS\b|magnetar-animado|orbit\.jpg/i);
  assert.doesNotMatch(html, /<script\s*>/i);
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
  }
  const home = await read('../public/index.html', 'utf8');
  assert.match(home, /property="og:image" content="https:\/\/[^"]+\/images\/torrent-pro-og\.png"/);
  assert.match(await read('../public/css/site.css', 'utf8'), /prefers-reduced-motion:\s*reduce/);
});
