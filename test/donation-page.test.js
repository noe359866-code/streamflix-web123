import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import http from 'node:http';
import { handleRequest } from '../server.js';

const html = await readFile(new URL('../public/donation.html', import.meta.url), 'utf8');
const script = await readFile(new URL('../public/js/donation.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 15));

test('la página muestra cero real, calcula el progreso y no inventa un ranking', async () => {
  const dom = new JSDOM(html, { url: 'https://example.com/donation', runScripts: 'outside-only', pretendToBeVisual: true });
  let data = { amountCents: 0, targetCents: 5000, currency: 'USD', estimated: true };
  dom.window.fetch = async () => ({ ok: true, json: async () => data });
  dom.window.eval(script);
  await tick();
  const doc = dom.window.document;
  assert.equal(doc.querySelector('[data-amount]').textContent, '$0.00');
  assert.equal(doc.querySelector('[data-percent]').textContent, '0%');
  assert.equal(doc.querySelector('[data-remaining]').textContent, '$50.00');
  assert.equal(doc.querySelector('[data-progress]').hidden, false);
  assert.match(doc.querySelector('.empty-rank').textContent, /no está disponible/);
  data = { ...data, amountCents: 6000 };
  doc.dispatchEvent(new dom.window.Event('visibilitychange'));
  await tick();
  assert.equal(doc.querySelector('[data-amount]').textContent, '$60.00');
  assert.equal(doc.querySelector('[data-percent]').textContent, '100%');
  assert.equal(doc.querySelector('[data-remaining]').textContent, '$0.00');
  assert.equal(doc.querySelector('[data-progress]').value, 5000);
  data = { ...data, amountCents: 1250 };
  const pageshow = new dom.window.Event('pageshow');
  Object.defineProperty(pageshow, 'persisted', { value: true });
  dom.window.dispatchEvent(pageshow);
  await tick();
  assert.equal(doc.querySelector('[data-amount]').textContent, '$12.50');
  assert.equal(doc.querySelector('[data-remaining]').textContent, '$37.50');
  dom.window.close();
});

test('un error o respuesta inválida oculta las cifras en lugar de mostrar cero', async () => {
  const dom = new JSDOM(html, { url: 'https://example.com/donation', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.fetch = async () => ({ ok: false });
  dom.window.eval(script);
  await tick();
  const doc = dom.window.document;
  assert.equal(doc.querySelector('[data-amount]').textContent, '—');
  assert.equal(doc.querySelector('[data-percent]').textContent, '—');
  assert.equal(doc.querySelector('[data-progress]').hidden, true);
  assert.match(doc.querySelector('[data-progress-status]').textContent, /no disponible/);
  dom.window.fetch = async () => ({ ok: true, json: async () => ({ amountCents: 0, targetCents: 5000, currency: 'USD' }) });
  doc.dispatchEvent(new dom.window.Event('visibilitychange'));
  await tick();
  assert.equal(doc.querySelector('[data-amount]').textContent, '—');
  dom.window.close();
});

test('la página explica el coste real, la duración de la meta y lo que no incluye', async () => {
  const dom = new JSDOM(html, { url: 'https://example.com/donation', runScripts: 'outside-only' });
  const doc = dom.window.document;
  const text = doc.body.textContent.replace(/\s+/g, ' ');
  // Cifras medidas, no promesas: peticiones salientes (no «60 proveedores»), CPU y duración en un VPS.
  assert.match(text, /~60 peticiones/);
  assert.match(text, /hasta 50 por defecto/);
  assert.doesNotMatch(text, /~60 fuentes/);
  assert.match(text, /~50 ms/);
  assert.match(text, /~10 meses/);
  // Honestidad explícita: lo que no se financia y lo que no se promete.
  assert.match(text, /No pagamos contenido ni licencias/);
  assert.match(text, /No hay sueldos/);
  assert.match(text, /Disponibilidad/);
  assert.match(text, /60 USD\/año: la meta de 50 USD rinde unos 10 meses/);
  assert.doesNotMatch(text, /cubre el primer año con holgura|dos justos/);
  assert.match(text, /Legalidad en todos los países/);
  assert.match(text, /Vercel/);
  // Enlace a la explicación técnica, sin romper la CSP (target+rel).
  const link = doc.querySelector('.transparency-note a[href$="docs/costes.md"]');
  assert.ok(link);
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  dom.window.close();
});

test('la ruta /donation funciona en el servidor y está reescrita en Vercel', async () => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const path of ['/donation', '/donation/']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Un hogar para StreamFlix/);
    }
    const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
    for (const path of ['/donation', '/donation/']) assert.ok(config.rewrites.some(rule => rule.source === path && rule.destination === '/donation.html'));
  } finally { await new Promise(resolve => server.close(resolve)); }
});
