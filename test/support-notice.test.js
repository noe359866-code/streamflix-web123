import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const addon = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');

test('aviso de apoyo es visible antes de elegir plataforma y enlaza a Ko-fi', () => {
  const dom = new JSDOM(addon);
  const notice = dom.window.document.querySelector('.support-notice');
  assert.ok(notice);
  assert.equal(notice.closest('[hidden]'), null);
  assert.ok(notice.compareDocumentPosition(dom.window.document.querySelector('#platform-gate')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(notice.querySelector('a').href, 'https://ko-fi.com/torrentpro');
  assert.match(notice.textContent, /podría quedar fuera de línea durante varios días/);
  assert.match(notice.textContent, /50 USD/);
  assert.match(notice.textContent, /varios meses o más, según los costos/);
  assert.match(notice.textContent, /totalmente opcional/);
  dom.window.close();
});
