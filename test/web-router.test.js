import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, parseHash } from '../public/js/router.js';
import { renderDetail } from '../public/js/views/detail.js';
import { renderSearch } from '../public/js/views/catalog.js';
import { setupWeb, deferred } from './helpers/web-dom.js';

const response = data => ({ ok: true, json: async () => data });

test('router captura errores asíncronos y permite reintentar sin recargar toda la aplicación', async t => {
  const browser = await setupWeb(t);
  let attempts = 0;
  t.mock.method(console, 'error', () => {});
  const view = browser.document.querySelector('#view');
  const router = createRouter({ view, browser, resolve: () => async () => {
    if (++attempts === 1) throw new Error('No responde');
    view.textContent = 'Recuperado';
  } });
  t.after(router.dispose);
  await router.navigate();
  assert.ok(view.querySelector('[data-route-retry]'));
  assert.equal(view.getAttribute('aria-busy'), 'false');
  view.querySelector('[data-route-retry]').click();
  await Promise.resolve();
  assert.equal(view.textContent, 'Recuperado');
  assert.equal(attempts, 2);
});

test('la ficha lenta de otra ruta no sobrescribe el destino y su petición se cancela', async t => {
  const browser = await setupWeb(t, '#/pelicula/tt9000001');
  const late = deferred();
  let oldSignal;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (String(url).includes('tt9000001')) { oldSignal = signal; return late.promise; }
    return response({ meta: { id: 'tt9000002', name: 'Destino nuevo', type: 'movie' } });
  });
  const view = browser.document.querySelector('#view');
  const router = createRouter({ view, browser, resolve: ({ parts }) => context => renderDetail(context, 'movie', parts[1]) });
  t.after(router.dispose);
  const first = router.navigate();
  browser.history.replaceState(null, '', '#/pelicula/tt9000002');
  await router.navigate();
  assert.equal(oldSignal.aborted, true);
  late.resolve(response({ meta: { id: 'tt9000001', name: 'Respuesta vieja' } }));
  await first;
  assert.equal(view.querySelector('h1').textContent, 'Destino nuevo');
  assert.equal(browser.document.title, 'Destino nuevo — StreamFlix');
});

test('dos búsquedas consecutivas conservan solo los resultados de la última', async t => {
  const browser = await setupWeb(t, '#/buscar?q=lenta-regresion');
  const late = deferred();
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('lenta-regresion')) return late.promise;
    return response({ metas: [{ id: 'tt9000010', name: 'Resultado nuevo' }] });
  });
  const view = browser.document.querySelector('#view');
  const router = createRouter({ view, browser, resolve: ({ params }) => context => renderSearch(context, params.get('q')) });
  t.after(router.dispose);
  const first = router.navigate();
  browser.history.replaceState(null, '', '#/buscar?q=rapida-regresion');
  await router.navigate();
  late.resolve(response({ metas: [{ id: 'tt9000011', name: 'Resultado anterior' }] }));
  await first;
  assert.match(view.textContent, /Resultado nuevo/);
  assert.doesNotMatch(view.textContent, /Resultado anterior/);
});

test('recargar la misma ruta invalida el trabajo anterior y libera recursos', async t => {
  const browser = await setupWeb(t);
  const view = browser.document.querySelector('#view');
  const firstResult = deferred();
  let renders = 0, disposed = 0;
  const router = createRouter({ view, browser, resolve: () => async context => {
    const render = ++renders;
    context.onCleanup(() => disposed++);
    if (render === 1) await firstResult.promise;
    if (context.isCurrent()) view.textContent = String(render);
  } });
  t.after(router.dispose);
  const pending = router.navigate();
  await router.navigate();
  firstResult.resolve();
  await pending;
  assert.equal(view.textContent, '2');
  assert.equal(disposed, 1);
  router.dispose();
  assert.equal(disposed, 2);
});

test('un aborto de navegación no se muestra como fallo de catálogo', async t => {
  const browser = await setupWeb(t);
  const view = browser.document.querySelector('#view');
  const router = createRouter({ view, browser, resolve: () => async ({ signal }) => {
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    signal.throwIfAborted?.();
    throw error;
  } });
  t.after(router.dispose);
  await router.navigate();
  assert.equal(view.querySelector('[data-route-retry]'), null);
});

test('parser de rutas conserva parámetros y tolera escapes inválidos sin romper navegación', () => {
  const parsed = parseHash('#/buscar?q=uno%3Fdos&server=test');
  assert.deepEqual(parsed.parts, ['buscar']);
  assert.equal(parsed.params.get('q'), 'uno?dos');
  assert.deepEqual(parseHash('#/pelicula/%ZZ').parts, ['pelicula', '%ZZ']);
});
