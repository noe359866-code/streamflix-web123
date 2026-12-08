import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const addon = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
const home = await readFile(new URL('../public/js/views/home.js', import.meta.url), 'utf8');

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

test('aviso de inicio no depende de que el catálogo tenga resultados', () => {
  assert.match(home, /emptyHTML\([^\n]+\) \+ supportNoticeHTML/);
  assert.match(home, /\$\{supportNoticeHTML\}/);
  assert.match(home, /https:\/\/ko-fi\.com\/torrentpro/);
  assert.doesNotMatch(home, /3h 43m|3h 43m \/ 4h/);
});

test('el widget de Ko-fi se configura una vez y falla sin romper la página si no carga', async () => {
  const script = await readFile(new URL('../public/js/kofi-widget.js', import.meta.url), 'utf8');
  const dom = new JSDOM('', { runScripts: 'outside-only' });
  assert.doesNotThrow(() => dom.window.eval(script));
  const calls = [];
  dom.window.kofiWidgetOverlay = { draw: (...args) => calls.push(args) };
  dom.window.eval(script);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'torrentpro');
  assert.equal(calls[0][1].type, 'floating-chat');
  assert.equal(calls[0][1]['floating-chat.stylesheets'], '[]');
  dom.window.close();
});

test('el script externo solo se carga en el catálogo, no en la configuración con posibles claves', async () => {
  const index = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(index, /src="https:\/\/storage\.ko-fi\.com\/cdn\/scripts\/overlay-widget\.js"/);
  assert.match(index, /src="\/js\/kofi-widget\.js"/);
  assert.doesNotMatch(addon, /overlay-widget\.js|kofi-widget\.js/);
});
