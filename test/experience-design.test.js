import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

test('la web principal muestra el contador en vivo de horas de vida en Vercel y el progreso de donaciones', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.match(doc.querySelector('title')?.textContent || '', /Horas de vida en Vercel/);
  assert.ok(doc.querySelector('#vercel-uptime'));
  assert.ok(doc.querySelector('#vercel-uptime-label'));
  assert.ok(doc.querySelector('#vercel-uptime-value'));
  assert.equal(doc.querySelector('#vercel-uptime-label')?.textContent, 'Horas de vida en Vercel');
  assert.ok(doc.querySelector('script[src="/js/vercel-status.js"]'));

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
