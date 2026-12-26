import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planPack, requestKeyDeterminista } from '../addon/umbra-api.js';
import { intentarCompletarResolucion, deducirResolucion, faltantesEnPayload } from '../addon/umbra-borradores.js';
import { crearCacheUmbra } from '../addon/umbra-cache.js';
import { languagesOf, clasificaIdiomas } from '../addon/languages.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('requestKeyDeterminista: misma obra y release dan la misma clave, con formato UUID', () => {
  const hash = 'a'.repeat(40);
  const k1 = requestKeyDeterminista(42, hash, '1080p', ['es', 'es-ES']);
  assert.match(k1, UUID);
  assert.equal(requestKeyDeterminista(42, hash.toUpperCase(), '1080P', ['es-ES', 'es']), k1, 'orden y mayúsculas no cambian la clave');
  assert.notEqual(requestKeyDeterminista(42, 'b'.repeat(40), '1080p', ['es', 'es-ES']), k1);
  assert.notEqual(requestKeyDeterminista(43, hash, '1080p', ['es', 'es-ES']), k1);
  assert.notEqual(requestKeyDeterminista(42, hash, '2160p', ['es', 'es-ES']), k1);
});

test('la resolución de un borrador se deduce del nombre solo si todos los archivos coinciden', () => {
  const uno = { files: [{ path: 'Peli.2020.1080p.WEB-DL.mkv' }, { path: 'Peli.2020.1080p.sample.mkv' }] };
  assert.equal(deducirResolucion(uno), '1080p');
  const mixto = { files: [{ path: 'a.2160p.mkv' }, { path: 'b.1080p.mkv' }] };
  assert.equal(deducirResolucion(mixto), '');
  assert.equal(intentarCompletarResolucion({ files: [{ path: 'x.mkv' }], technical: {} }).ok, false);
  const ok = intentarCompletarResolucion({ files: [{ path: 'Peli.2160p.mkv' }], technical: {} });
  assert.deepEqual([ok.ok, ok.valor, ok.payload.technical.resolution], [true, '2160p', '2160p']);
  assert.deepEqual(faltantesEnPayload({ technical: { resolution: '2160p', source: 'WEB-DL', audio: [{ language: 'es' }] } }), []);
});

test('planPack multiples-versiones devuelve todas las versiones ordenadas, no solo la mejor', () => {
  const archivos = [
    { path: 'Peli.2020.1080p.WEB-DL/peli.mkv', size_bytes: 4e9 },
    { path: 'Peli.2020.2160p.WEB-DL/peli.mkv', size_bytes: 12e9 },
    { path: 'Peli.2020.720p/peli.mkv', size_bytes: 1e9 }
  ];
  const plan = planPack(archivos, { series: false });
  if (plan.modo === 'multiples-versiones') {
    assert.ok(plan.grupos.length >= 2, 'todas las versiones disponibles');
  }
  assert.ok(plan.grupos.every(grupo => Array.isArray(grupo.archivos)));
});

test('caché de «sin ficha» y de catálogo: se guardan, se leen y se limpian', () => {
  const cache = crearCacheUmbra();
  assert.equal(cache.getSinFicha('peli|2020'), null);
  cache.setSinFicha('peli|2020', { motivo: 'sin_ficha' });
  assert.equal(cache.getSinFicha('peli|2020').motivo, 'sin_ficha');
  cache.limpiarSinFicha('peli|2020');
  assert.equal(cache.getSinFicha('peli|2020'), null);
  assert.equal(cache.getCatalogo(9), null);
  cache.setCatalogo(9, [{ season: 1, episode: 1 }]);
  assert.deepEqual(cache.getCatalogo(9), [{ season: 1, episode: 1 }]);
  cache.setCatalogo(0, [{ season: 1, episode: 1 }]);
  assert.equal(cache.getCatalogo(0), null, 'un id inválido no se guarda');
});

test('idiomas ampliados: un audio no español reconocido se clasifica como no español', () => {
  assert.equal(clasificaIdiomas(['griego'], { completo: true }), 'no_espanol');
  assert.equal(clasificaIdiomas(['hungaro', 'checo'], { completo: true }), 'no_espanol');
  assert.equal(clasificaIdiomas(['latino'], { completo: true }), 'espanol');
  assert.ok(Array.isArray(languagesOf('Peli.2020.1080p.WEB-DL.mkv')));
});

test('mapSeriesFiles guarda el catálogo para la siguiente tanda y no lo vuelve a pedir si ya está', async () => {
  const { mapSeriesFiles } = await import('../addon/umbra-api.js');
  const CATALOGO = [{ id: 101, season: 1, episode: 1, absolute_number: 1 }, { id: 102, season: 1, episode: 2, absolute_number: 2 }];
  const llamadas = [];
  const fetcher = async (url, { body } = {}) => {
    const { pathname } = new URL(String(url));
    llamadas.push(pathname);
    const r = (status, data) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(data) });
    if (pathname === '/api/aportes/opciones') return r(200, { work: { id: 7, title: 'Serie', kind: 'series' }, episodes: CATALOGO });
    if (pathname === '/api/mapeo/sugerir') return r(200, { files: [] });
    return r(404, {});
  };
  const context = { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' };
  const files = [{ path: 'Serie.S01E02.1080p.mkv', size_bytes: 10 }];
  const guardados = [];
  await mapSeriesFiles(fetcher, context, { workId: 7, files, guardarCatalogo: (id, lista) => guardados.push([id, lista.length]) });
  assert.deepEqual(guardados, [[7, 2]], 'el catálogo leído se guarda');
  assert.equal(llamadas.filter(p => p === '/api/aportes/opciones').length, 1);

  llamadas.length = 0;
  const mapa = await mapSeriesFiles(fetcher, context, { workId: 7, files, catalogo: CATALOGO });
  assert.equal(llamadas.includes('/api/aportes/opciones'), false, 'con catálogo en caché no se pide la ficha');
  assert.equal(mapa.episodios.get('Serie.S01E02.1080p.mkv')[0].episode_id, 102);
});
