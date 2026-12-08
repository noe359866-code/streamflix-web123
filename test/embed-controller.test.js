import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEmbedController } from '../public/js/embed-controller.js';

function setup(t) {
  const dom = new JSDOM('<div id="host"></div>', { url: 'https://app.example' });
  const jobs = new Map();
  let nextId = 0;
  const timers = { setTimeout: callback => { jobs.set(++nextId, callback); return nextId; }, clearTimeout: id => jobs.delete(id) };
  const states = [];
  const host = dom.window.document.getElementById('host');
  const controller = createEmbedController({ host, timers, onState: state => states.push(state) });
  t.after(() => { controller.dispose(); dom.window.close(); });
  return { host, controller, states, jobs, Event: dom.window.Event };
}

test('cargar un iframe no se presenta como vídeo verificado y retira el timeout', t => {
  const { host, controller, states, jobs, Event } = setup(t);
  controller.load('https://player.example/video');
  assert.deepEqual(states, ['loading']);
  assert.equal(jobs.size, 1);
  const frame = host.firstElementChild;
  assert.match(frame.getAttribute('sandbox'), /allow-scripts/);
  assert.doesNotMatch(frame.getAttribute('sandbox'), /allow-popups|allow-top-navigation|allow-same-origin/);
  frame.dispatchEvent(new Event('load'));
  assert.deepEqual(states, ['loading', 'loaded-unverified']);
  assert.equal(jobs.size, 0);
});

test('un timeout ofrece recuperación pero no cambia automáticamente de servidor', t => {
  const { host, controller, states, jobs } = setup(t);
  controller.load('https://player.example/slow');
  const frame = host.firstElementChild;
  [...jobs.values()][0]();
  assert.equal(states.at(-1), 'timeout');
  assert.equal(host.firstElementChild, frame);
});

test('cambiar de servidor ignora eventos del anterior y libera listeners y timers al salir', t => {
  const { host, controller, states, jobs, Event } = setup(t);
  controller.load('https://player.example/one');
  const oldFrame = host.firstElementChild;
  controller.load('https://player.example/two');
  assert.notEqual(host.firstElementChild, oldFrame);
  assert.equal(jobs.size, 1);
  oldFrame.dispatchEvent(new Event('load'));
  assert.equal(states.at(-1), 'loading');
  const frame = host.firstElementChild;
  controller.dispose();
  frame.dispatchEvent(new Event('error'));
  assert.equal(states.at(-1), 'loading');
  assert.equal(jobs.size, 0);
  assert.equal(host.childElementCount, 0);
  controller.load('https://player.example/three');
  assert.equal(host.childElementCount, 0);
});

test('un error del iframe cancela la espera y muestra un estado recuperable', t => {
  const { host, controller, states, jobs, Event } = setup(t);
  controller.load('https://player.example/error');
  host.firstElementChild.dispatchEvent(new Event('error'));
  assert.equal(states.at(-1), 'error');
  assert.equal(jobs.size, 0);
});

test('modo compatible se activa solo para HTTPS de otro origen y sigue bloqueando ventanas y navegación superior', t => {
  const { host, controller } = setup(t);
  controller.load('https://player.example/video', 'Externo', { compatibility: true });
  let frame = host.firstElementChild;
  assert.match(frame.getAttribute('sandbox'), /allow-same-origin/);
  assert.doesNotMatch(frame.getAttribute('sandbox'), /allow-popups|allow-top-navigation/);
  assert.equal(frame.getAttribute('referrerpolicy'), 'strict-origin');
  controller.load('https://app.example/video', 'Mismo origen', { compatibility: true });
  frame = host.firstElementChild;
  assert.doesNotMatch(frame.getAttribute('sandbox'), /allow-same-origin/);
  assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer');
  controller.load('http://player.example/video', 'Inseguro', { compatibility: true });
  assert.doesNotMatch(host.firstElementChild.getAttribute('sandbox'), /allow-same-origin/);
});
