import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

export async function setupWeb(t, hash = '#/') {
  const html = await readFile(new URL('../../public/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: `https://app.example/${hash}` });
  const globals = {
    window: dom.window, document: dom.window.document, location: dom.window.location,
    history: dom.window.history, localStorage: dom.window.localStorage,
    HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent,
    FormData: dom.window.FormData, getComputedStyle: dom.window.getComputedStyle,
    matchMedia: () => ({ matches: false })
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  dom.window.scrollTo = () => {};
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  return dom.window;
}

export async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('La interfaz no terminó de actualizarse');
}

export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function routeContext(view) {
  const controller = new AbortController();
  const cleanups = [];
  return {
    view, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    reload() {}, onCleanup: callback => cleanups.push(callback),
    dispose() { controller.abort(); cleanups.forEach(cleanup => cleanup()); }
  };
}
