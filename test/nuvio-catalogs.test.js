import assert from 'node:assert/strict';
import test from 'node:test';
import { clearNuvioCatalogCache, getNuvioCatalogs } from '../addon/nuvio-catalogs.js';

const response = name => ({
  ok: true,
  json: async () => ({ catalogs: [{ type: 'movie', id: 'trending', name }] })
});

const catalogFetcher = name => async () => response(name);

test('reutiliza el manifiesto de Nuvio dentro del TTL', async () => {
  clearNuvioCatalogCache();
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return response('Catálogo de prueba');
  };
  try {
    const first = await getNuvioCatalogs(fetcher);
    const second = await getNuvioCatalogs(fetcher);
    assert.deepEqual(second, first);
    assert.equal(first[0].name, 'Catálogo de prueba');
    assert.equal(calls, 1);
  } finally {
    clearNuvioCatalogCache();
  }
});

test('sirve el último manifiesto válido mientras renueva una copia caducada', async () => {
  clearNuvioCatalogCache();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  let release;
  try {
    const previous = await getNuvioCatalogs(catalogFetcher('Catálogo anterior'));
    now += 6 * 60_000;

    let markStarted;
    const started = new Promise(resolve => { markStarted = resolve; });
    const refreshing = async () => {
      markStarted();
      await new Promise(resolve => { release = resolve; });
      return response('Catálogo actualizado');
    };
    const stale = await getNuvioCatalogs(refreshing);
    assert.deepEqual(stale, previous, 'la renovación lenta no bloquea el catálogo previo');
    await started;
    release();
    await new Promise(resolve => setImmediate(resolve));

    now += 1;
    const fresh = await getNuvioCatalogs(async () => { throw new Error('no debe consultar mientras la caché esté fresca'); });
    assert.equal(fresh[0].name, 'Catálogo actualizado');
  } finally {
    release?.();
    Date.now = realNow;
    clearNuvioCatalogCache();
  }
});
