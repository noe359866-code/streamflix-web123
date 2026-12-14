import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Ko-fi está visible en la web (portada, configurador y apoyo) sin menciones a VPS', async () => {
  const [addonHtml, indexHtml, donationHtml] = await Promise.all([
    read('../public/addon.html'),
    read('../public/index.html'),
    read('../public/donation.html')
  ]);

  const addonDoc = new JSDOM(addonHtml).window.document;
  const notice = addonDoc.querySelector('.support-notice');
  assert.ok(notice, 'falta el aviso visible de apoyo en /configure');
  assert.equal(notice.closest('#configuration-content'), null, 'no debe quedar oculto antes de elegir plataforma');
  assert.equal(notice.closest('[hidden]'), null, 'no debe estar oculto');
  assert.equal(notice.closest('details'), null, 'debe estar directamente visible y no plegado en un menú cerrado');

  const topbarKofi = addonDoc.querySelector('.topbar-kofi');
  assert.ok(topbarKofi, 'falta el botón visible de Ko-fi en la cabecera de /configure');
  assert.equal(topbarKofi.getAttribute('href'), 'https://ko-fi.com/torrentpro');

  const link = notice.querySelector('a');
  assert.equal(link.getAttribute('href'), 'https://ko-fi.com/torrentpro');
  assert.equal(link.getAttribute('target'), '_blank');
  const rel = new Set((link.getAttribute('rel') || '').split(/\s+/));
  assert.ok(rel.has('noopener') && rel.has('noreferrer'), 'el enlace externo debe proteger la pestaña de origen');

  const indexDoc = new JSDOM(indexHtml).window.document;
  const homeTopKofi = indexDoc.querySelector('.home-topbar a[href="https://ko-fi.com/torrentpro"]');
  const homeCardKofi = indexDoc.querySelector('#donation-card a[href="https://ko-fi.com/torrentpro"]');
  assert.ok(homeTopKofi, 'falta el enlace visible de Ko-fi en la barra superior de /');
  assert.ok(homeCardKofi, 'falta el botón de Ko-fi en la tarjeta de apoyo de /');

  const donationDoc = new JSDOM(donationHtml).window.document;
  assert.ok(donationDoc.querySelector('a[href="https://ko-fi.com/torrentpro"]'), 'falta Ko-fi en /donation');

  for (const [name, html] of [['addon.html', addonHtml], ['index.html', indexHtml], ['donation.html', donationHtml]]) {
    assert.doesNotMatch(html, /\bVPS\b|50\s*USD|\$50\.00/i, `${name} no debe mencionar VPS ni metas del VPS`);
  }
});
