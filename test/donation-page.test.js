import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('la página de apoyo expone Ko-fi y Discord sin scripts inline ni referencias a VPS', async () => {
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
