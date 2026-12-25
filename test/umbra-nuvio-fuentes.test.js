import assert from 'node:assert/strict';
import test from 'node:test';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';
import { construirListasSmart, paginaDeCatalogo, NUVIO_SMART_CATALOGS } from '../addon/umbra-descubrir.js';

const manifest = {
  catalogs: [
    { type: 'movie', id: 'trending-movies', name: 'Trending Movies', extra: [{ name: 'skip' }] },
    { type: 'series', id: 'trending-series', name: 'Trending Series', extra: [{ name: 'skip' }] }
  ]
};

test('el modo smart incluye catálogos de Nuvio y el modo clásico no', () => {
  const smart = construirListasSmart({}, { ahora: Date.UTC(2026, 11, 25) });
  const nuvio = smart.filter(def => def.origen === 'nuvio');
  assert.equal(nuvio.length, NUVIO_SMART_CATALOGS.length);
  assert.ok(nuvio.every(def => def.id.startsWith('nuvio:')));
  assert.ok(smart.some(def => def.id === 'cm_top'), 'Cinemeta sigue en el modo smart');
  const clasico = construirListasSmart({ UMBRA_FUENTES: 'clasico' }, { ahora: Date.UTC(2026, 11, 25) });
  assert.equal(clasico.some(def => def.origen === 'nuvio'), false);
});

test('paginaDeCatalogo pide el catálogo de Nuvio con skip y devuelve sus metas', async () => {
  clearNuvioCatalogCache();
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.pathname.endsWith('/manifest.json')) return Response.json(manifest);
    return Response.json({ metas: [{ id: 'tt1234567', type: 'movie', name: 'Película', releaseInfo: '2024' }] });
  };
  try {
    const metas = await paginaDeCatalogo({ type: 'movie', id: 'nuvio:trending-movies', skip: 50, genre: null }, fetcher);
    assert.equal(metas.length, 1);
    assert.equal(metas[0].id, 'tt1234567');
    const catalogCall = calls.find(url => url.pathname.includes('/catalog/'));
    assert.ok(catalogCall, 'debe llamar al endpoint de catálogo');
    assert.match(decodeURIComponent(catalogCall.pathname), /skip=50\.json$/);
  } finally {
    clearNuvioCatalogCache();
  }
});

test('paginaDeCatalogo devuelve lista vacía si el catálogo de Nuvio no existe', async () => {
  clearNuvioCatalogCache();
  const fetcher = async () => Response.json(manifest);
  try {
    assert.deepEqual(await paginaDeCatalogo({ type: 'movie', id: 'nuvio:no-existe', skip: 0 }, fetcher), []);
  } finally {
    clearNuvioCatalogCache();
  }
});
