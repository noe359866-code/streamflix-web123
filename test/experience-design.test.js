import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

test('la web principal ofrece el buscador, tiempo en línea y accesos de donación sin VPS', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.match(doc.querySelector('title')?.textContent || '', /Tiempo en línea del servidor/);
  assert.equal(doc.querySelector('meta[name="theme-color"]')?.getAttribute('content'), '#090711');
  assert.equal(doc.querySelector('.home-brand img')?.getAttribute('src'), '/images/magnetar-animado.svg');
  assert.equal(doc.querySelectorAll('link[rel="icon"]').length, 1, 'no debe haber favicons duplicados');
  assert.match(doc.querySelector('.home-kicker')?.textContent || '', /PELÍCULAS Y SERIES/);
  assert.match(doc.querySelector('#ts-heading')?.textContent || '', /Encuentra tu próxima historia/);
  assert.match(html, /\/images\/orbit\.jpg/);
  assert.match(html, /prefers-reduced-motion/);
  assert.ok(doc.querySelector('#ts-form #ts-name'));
  assert.ok(doc.querySelector('#ts-form #ts-tmdb'));
  assert.ok(doc.querySelector('#ts-form #ts-imdb'));
  assert.ok(doc.querySelector('link[href="/css/torrent-search.css"]'));
  assert.ok(doc.querySelector('script[src="/js/torrent-search.js"]'));
  assert.ok(doc.querySelector('#server-uptime'));
  assert.ok(doc.querySelector('#server-uptime-label'));
  assert.ok(doc.querySelector('#server-uptime-value'));
  assert.equal(doc.querySelector('#server-uptime-label')?.textContent, 'Tiempo en línea del servidor');
  assert.ok(doc.querySelector('script[src="/js/server-status.js"]'));

  assert.ok(doc.querySelector('.home-topbar a[href="https://ko-fi.com/magnetar1"]'));
  assert.ok(doc.querySelector('#donation-card'));
  assert.ok(doc.querySelector('#donation-card a[href="https://ko-fi.com/magnetar1"]'));
  assert.ok(doc.querySelector('#donation-card a[href="/donation#crypto-donation"]'));
  assert.doesNotMatch(html, /\bVPS\b/i);
  assert.doesNotMatch(html, /<script\s*>/i);
});

test('la configuración carga el refinamiento sin sustituir los controles existentes', async () => {
  const html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.ok(doc.querySelector('link[href="/css/config-experience.css"]'));
  for (const selector of ['#platform-gate', '#platform-continue', '#config', '#language-section', '#install', '#copy']) {
    assert.ok(doc.querySelector(selector), selector);
  }
});

test('logo animado reutilizable, legible y con movimiento reducido', async () => {
  const logo = await readFile(new URL('../public/images/magnetar-animado.svg', import.meta.url), 'utf8');
  const svg = new JSDOM(logo, { contentType: 'image/svg+xml' }).window.document;
  assert.equal(svg.documentElement.tagName, 'svg');
  assert.match(logo, /@keyframes\s+revolve/);
  assert.match(logo, /prefers-reduced-motion:\s*reduce/);
  assert.match(logo, /animation:\s*none/);
  assert.ok(svg.querySelector('title'));
  assert.equal(svg.querySelectorAll('script').length, 0);
  for (const page of ['addon.html', 'donation.html']) {
    const html = await readFile(new URL(`../public/${page}`, import.meta.url), 'utf8');
    const doc = new JSDOM(html).window.document;
    const img = doc.querySelector('header a img[src="/images/magnetar-animado.svg"]');
    assert.ok(img, page);
    assert.equal(img.getAttribute('alt'), ''); // el enlace ya tiene nombre accesible
    assert.match(img.closest('a').getAttribute('aria-label'), /Magnetar/);
  }
});
