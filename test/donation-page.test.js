import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('la página de apoyo expone Ko-fi, la dirección cripto y Discord sin scripts inline ni referencias a VPS', async () => {
  const html = await read('../public/donation.html');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\bon[a-z]+\s*=/i);
  assert.doesNotMatch(html, /\bVPS\b|50\s*USD|\$50\.00|\/api\/kofi\/goal/i);

  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector('header .back')?.getAttribute('href'), '/configure');

  const kofi = doc.querySelector('a[href="https://ko-fi.com/torrentpro"]');
  assert.ok(kofi, 'debe enlazar visiblemente a Ko-fi');
  assert.equal(kofi.getAttribute('target'), '_blank');
  assert.match(kofi.getAttribute('rel') || '', /\bnoopener\b/);
  assert.match(kofi.getAttribute('rel') || '', /\bnoreferrer\b/);

  const wallet = doc.querySelector('#crypto-wallet-address');
  assert.equal(wallet?.textContent.trim(), '0xd320c740529da8ef9799486a1f1584defeb5f9bc');
  assert.ok(doc.querySelector('#crypto-donation'), 'la dirección cripto debe tener una sección enlazable');
  assert.ok(doc.querySelector('#copy-crypto-address[type="button"]'), 'debe ofrecer un botón para copiar la dirección');
  assert.ok(doc.querySelector('#crypto-copy-status[role="status"][aria-live="polite"]'));
  const crypto = doc.querySelector('#crypto-donation');
  assert.match(crypto.querySelector('#crypto-title')?.textContent || '', /USDT.*Binance Smart Chain/i);
  assert.match(crypto.textContent, /USDT con la red BEP-20 \(BSC\)/i);
  assert.match(crypto.querySelector('.wallet-warning')?.textContent || '', /Solo USDT BEP-20 en Binance Smart Chain \(BSC\)/i);
  assert.match(crypto.querySelector('.wallet-warning')?.textContent || '', /No lo envíes como ERC-20 ni a otra red/i);
  assert.equal(wallet.getAttribute('aria-label'), 'Dirección de donación en USDT BEP-20 (BSC)');
  assert.ok(doc.querySelector('script[src="/js/donation.js"]'));

  const discord = doc.querySelector('a[href="https://discord.gg/t9CV2jXRVN"]');
  assert.ok(discord, 'debe enlazar también a la comunidad en Discord');
  assert.equal(discord.getAttribute('target'), '_blank');

  const transparency = doc.querySelector('.transparency');
  assert.ok(transparency, 'falta el bloque de transparencia');
  const copy = transparency.textContent;
  assert.match(copy, /Ningún contenido, licencia ni catálogo/i);
  assert.match(copy, /plan pro|trato preferente/i);
  assert.match(copy, /sueldo|venta de datos/i);
});

test('el botón copia la dirección cripto exacta y anuncia el resultado', async () => {
  const html = await read('../public/donation.html');
  const script = await read('../public/js/donation.js');
  const dom = new JSDOM(html, { url: 'https://example.com/donation', runScripts: 'outside-only' });
  const copied = [];
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { copied.push(text); } }
  });
  try {
    dom.window.eval(script);
    dom.window.document.querySelector('#copy-crypto-address').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(copied, ['0xd320c740529da8ef9799486a1f1584defeb5f9bc']);
    assert.equal(dom.window.document.querySelector('#crypto-copy-status').textContent, 'Dirección copiada.');
  } finally {
    dom.window.close();
  }
});
