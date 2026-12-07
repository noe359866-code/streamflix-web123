import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await delay(5);
  }
  assert.fail('La interfaz no terminó de actualizarse');
}

test('la web carga plataformas, títulos, paginación, cambio de región y reintento', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://app.example/#/plataformas' });
  const old = {};
  for (const key of ['window', 'document', 'location', 'localStorage', 'HTMLElement', 'fetch']) old[key] = globalThis[key];
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, location: dom.window.location,
    localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement
  });
  dom.window.scrollTo = () => {};
  const calls = [];
  let failLists = false;
  globalThis.fetch = async input => {
    const url = new URL(input, 'https://app.example');
    calls.push(url);
    if (url.pathname === '/api/platforms') {
      if (failLists) return { ok: false, status: 503 };
      return { ok: true, json: async () => ({ catalogs: [
        { type: 'movie', id: 'watch_movie_8', name: 'Netflix · Películas' },
        { type: 'series', id: 'watch_series_119', name: 'Prime Video · Series' }
      ] }) };
    }
    if (url.pathname.startsWith('/api/platforms/')) {
      const skip = Number(url.searchParams.get('skip'));
      return { ok: true, json: async () => ({ metas: Array.from({ length: skip ? 1 : 20 }, (_, index) => ({
        id: `tt${String(skip + index + 1000000)}`, name: `Título ${skip + index}`, type: url.pathname.includes('/series/') ? 'series' : 'movie'
      })) }) };
    }
    throw new Error(`Unexpected request: ${input}`);
  };
  try {
    await import('../public/js/app.js');
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('#platform-results .card').length === 20);
    assert.equal(document.querySelector('#platform-region').value, 'NI');
    assert.equal(document.querySelector('#platform-list').options.length, 2);
    assert.equal(document.querySelectorAll('#platform-highlights [data-platform-catalog]').length, 2);
    assert.equal(document.querySelector('[data-platform-catalog="watch_movie_8"]').getAttribute('aria-pressed'), 'true');
    assert.equal(document.querySelector('#platform-results .card').getAttribute('href'), '#/pelicula/tt1000000');
    document.querySelector('#platform-more').click();
    await waitFor(() => document.querySelectorAll('#platform-results .card').length === 21);
    assert.ok(calls.some(url => url.searchParams.get('skip') === '20'));
    const select = document.querySelector('#platform-list');
    document.querySelector('[data-platform-catalog="watch_series_119"]').click();
    assert.equal(select.value, 'watch_series_119');
    assert.equal(document.querySelector('[data-platform-catalog="watch_series_119"]').getAttribute('aria-pressed'), 'true');
    await waitFor(() => document.querySelector('#platform-results .card')?.getAttribute('href') === '#/serie/tt1000000');
    failLists = true;
    const region = document.querySelector('#platform-region');
    region.value = 'MX';
    region.dispatchEvent(new dom.window.Event('change'));
    await waitFor(() => document.querySelector('#platform-retry'));
    assert.equal(JSON.parse(dom.window.localStorage.getItem('streamflix.prefs.v1')).catalogRegion, 'MX');
    failLists = false;
    document.querySelector('#platform-retry').click();
    await waitFor(() => document.querySelectorAll('#platform-results .card').length === 20);
    assert.ok(calls.some(url => url.pathname === '/api/platforms/movie/8' && url.searchParams.get('region') === 'MX'));
  } finally {
    dom.window.close();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});
