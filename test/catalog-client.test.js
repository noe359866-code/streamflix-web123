import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogClient } from '../public/js/catalog-client.js';
import { searchAll, getMeta, getTopMovies } from '../public/js/api.js';

const ok = data => ({ ok: true, json: async () => data });

test('caché del catálogo tiene caducidad y límite LRU', async () => {
  let clock = 0;
  const calls = [];
  const client = createCatalogClient({ bases: ['/api'], ttlMs: 100, maxEntries: 2, now: () => clock, fetcher: async url => { calls.push(url); return ok({ metas: [] }); } });
  await client.cinemeta('/a');
  await client.cinemeta('/b');
  await client.cinemeta('/a');
  await client.cinemeta('/c');
  assert.equal(calls.length, 3);
  await client.cinemeta('/b'); // expulsado, a se había usado más recientemente
  assert.equal(calls.length, 4);
  clock = 101;
  await client.cinemeta('/b');
  assert.equal(calls.length, 5);
});

test('un JSON inválido no se cachea y se prueba la siguiente fuente', async () => {
  const calls = [];
  const client = createCatalogClient({ bases: ['/first', '/second'], fetcher: async url => {
    calls.push(url);
    return ok(url.startsWith('/first') ? { error: 'upstream' } : { metas: [] });
  } });
  const data = await client.cinemeta('/list', { validate: value => Array.isArray(value.metas) });
  assert.deepEqual(data, { metas: [] });
  assert.deepEqual(calls, ['/first/list', '/second/list']);
  await client.cinemeta('/list');
  assert.equal(calls.length, 2);
});

test('abortar una ruta cancela la petición y no prueba fuentes ni guarda datos tardíos', async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = createCatalogClient({ bases: ['/first', '/second'], fetcher: async (_url, { signal }) => {
    calls++;
    if (calls > 1) return ok({ metas: [] });
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const request = client.cinemeta('/cancel', { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(calls, 1);
  await client.cinemeta('/cancel');
  assert.equal(calls, 2);
});

test('el presupuesto total evita encadenar esperas de todas las fuentes', async () => {
  let clock = 0, calls = 0;
  const client = createCatalogClient({ now: () => clock, budgetMs: 10, bases: ['/a', '/b', '/c'], fetcher: async () => {
    calls++;
    clock += 10;
    throw new Error('Sin conexión');
  } });
  await assert.rejects(client.cinemeta('/slow'), /Sin conexión/);
  assert.equal(calls, 1);
});

test('timeout cancela el transporte sin dejar una espera infinita', async () => {
  const client = createCatalogClient({ timeoutMs: 5, bases: ['/api'], fetcher: (_url, { signal }) =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  });
  await assert.rejects(client.cinemeta('/timeout'), { name: 'TimeoutError' });
});

test('un cuerpo que no es JSON no se cachea', async () => {
  const calls = [];
  const client = createCatalogClient({ bases: ['/first', '/second'], fetcher: async url => {
    calls.push(url);
    if (url.startsWith('/first')) return { ok: true, json: async () => { throw new SyntaxError('Unexpected token'); } };
    return ok({ metas: [] });
  } });
  assert.deepEqual(await client.cinemeta('/list', { validate: value => Array.isArray(value.metas) }), { metas: [] });
  assert.deepEqual(calls, ['/first/list', '/second/list']);
});

test('una búsqueda vacía válida no se convierte en error ni en catálogo de ejemplo', async t => {
  t.mock.method(globalThis, 'fetch', async () => ok({ metas: [] }));
  assert.deepEqual(await searchAll('empty-case'), { items: [], partial: false });
});

test('la búsqueda distingue fallo total y resultados parciales', async t => {
  t.mock.method(globalThis, 'fetch', async input => {
    if (String(input).includes('/movie/') && String(input).includes('partial-case')) {
      return ok({ metas: [{ id: 'tt1234567', name: 'Resultado parcial' }] });
    }
    throw new Error('offline');
  });
  const partial = await searchAll('partial-case');
  assert.equal(partial.partial, true);
  assert.equal(partial.items[0].name, 'Resultado parcial');
  await assert.rejects(searchAll('offline-case'), /No se pudo consultar/);
});

test('los datos de ejemplo se identifican y no sustituyen un catálogo vacío válido', async t => {
  let fail = true;
  t.mock.method(globalThis, 'fetch', async () => {
    if (fail) throw new Error('offline');
    return ok({ metas: [] });
  });
  const examples = await getTopMovies();
  assert.ok(examples.length && examples.every(item => item.isDemo));
  fail = false;
  assert.deepEqual(await getTopMovies(), []);
});

test('metadata con título ajeno o sin nombre no se acepta como ficha válida', async t => {
  t.mock.method(globalThis, 'fetch', async () => ok({ meta: { id: 'tt1111111', name: 'Otro título' } }));
  await assert.rejects(getMeta('movie', 'tt2222222'), /inválida/);
  await assert.rejects(getMeta('arbitrary', 'tt2222222'), /inválido/);
});


test('el buscador utiliza extras Stremio y codifica caracteres reservados del título', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => { calls.push(String(input)); return ok({ metas: [] }); });
  await searchAll('Título / ? & #');
  assert.deepEqual(calls, [
    '/api/cinemeta/catalog/movie/top/search=T%C3%ADtulo%20%2F%20%3F%20%26%20%23.json',
    '/api/cinemeta/catalog/series/top/search=T%C3%ADtulo%20%2F%20%3F%20%26%20%23.json'
  ]);
});
