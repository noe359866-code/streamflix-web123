import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { enhanceRows, initCinema } from '../public/js/cinema.js';
import { openModal, closeModal } from '../public/js/ui.js';

test('carruseles añaden controles accesibles sin duplicarlos y usan la fila actual', () => {
  const dom = new JSDOM('<section class="section"><div class="section-head"><h2>Series</h2></div><div class="row"></div></section>');
  globalThis.document = dom.window.document;
  globalThis.matchMedia = () => ({ matches: false });
  enhanceRows(document);
  enhanceRows(document);
  const buttons = document.querySelectorAll('.rail-arrow');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[1].getAttribute('aria-label'), 'Siguiente: Series');
  const row = document.querySelector('.row');
  Object.defineProperty(row, 'clientWidth', { value: 1000 });
  let scroll;
  row.scrollBy = options => { scroll = options; };
  buttons[1].click();
  assert.equal(scroll.left, 850);
  buttons[0].click();
  assert.equal(scroll.left, -850);
  dom.window.close();
});

test('buscar desde la barra móvil enfoca el campo de búsqueda', () => {
  const dom = new JSDOM('<button data-focus-search>Buscar</button><input id="search-input">');
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  window.scrollTo = () => {};
  initCinema();
  document.querySelector('button').click();
  assert.equal(document.activeElement.id, 'search-input');
  dom.window.close();
});

test('modal enfoca cerrar, bloquea scroll y restaura foco al salir', () => {
  const dom = new JSDOM('<button id="opener">Abrir</button><div id="modal-root"></div>');
  globalThis.document = dom.window.document;
  const opener = document.getElementById('opener');
  opener.focus();
  openModal({ title: 'Opciones', body: '<input aria-label="Nombre">' });
  assert.ok(document.activeElement.matches('[data-close-modal]'));
  assert.equal(document.body.style.overflow, 'hidden');
  closeModal();
  assert.equal(document.activeElement, opener);
  assert.equal(document.body.style.overflow, '');
  dom.window.close();
});
