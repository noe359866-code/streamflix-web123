import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

test('la web principal ofrece el buscador por Nombre/TMDb/IMDb y conserva tiempo en línea y donaciones', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.match(doc.querySelector('title')?.textContent || '', /Tiempo en línea del servidor/);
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

  // Donaciones: porcentaje y meses estimados.
  assert.ok(doc.querySelector('#donation-card'));
  assert.ok(doc.querySelector('#donation-percent'));
  assert.ok(doc.querySelector('#donation-amount'));
  assert.ok(doc.querySelector('#donation-months'));
  assert.ok(doc.querySelector('#donation-bar-fill'));
  assert.match(doc.querySelector('#donation-card')?.textContent || '', /Alcanza para/);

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
