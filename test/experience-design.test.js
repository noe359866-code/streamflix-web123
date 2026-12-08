import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

test('la web ofrece navegación por teclado y acceso a la configuración', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector('.skip-link')?.getAttribute('href'), '#view');
  assert.equal(doc.querySelector('#view')?.getAttribute('tabindex'), '-1');
  assert.ok(doc.querySelector('a[href="/configure"]'));
  assert.ok(doc.querySelector('link[href="/css/experience.css"]'));
});

test('la configuración carga el refinamiento sin sustituir los controles existentes', async () => {
  const html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
  const doc = new JSDOM(html).window.document;
  assert.ok(doc.querySelector('link[href="/css/config-experience.css"]'));
  for (const selector of ['#platform-gate', '#platform-continue', '#config', '#language-section', '#install', '#copy']) {
    assert.ok(doc.querySelector(selector), selector);
  }
});
