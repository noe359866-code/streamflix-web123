import test from 'node:test';
import assert from 'node:assert/strict';
import { combinacionesDeDescarte, diagnosticarTorrent, matrizDescarte, mensajeDescarte, resumenDescarte } from '../addon/umbra-descarte.js';

const torrent = (extra = {}) => ({
  infoHash: String(Math.random()).slice(2).padEnd(40, 'a').slice(0, 40),
  name: 'x', quality: '1080p', seeders: 10, languages: [{ id: 'latino' }], ...extra
});

const politica = (extra = {}) => ({
  pedidos: new Set(['castellano', 'latino', 'espanol']),
  calidades: new Set(['2160p', '1080p']),
  minSeeders: 3,
  spanishOnly: true,
  idioma: 'exigido',
  ...extra
});

test('un torrent dice TODOS sus motivos, no solo el primero', () => {
  const { acepta, fallos } = diagnosticarTorrent(
    { quality: '720p', seeders: 1, languages: [] },
    politica()
  );
  assert.equal(acepta, false);
  assert.deepEqual(fallos.map(item => item.criterio).sort(), ['calidad', 'seeders', 'sin_idioma']);
});

test('la matriz cubre todas las combinaciones de idioma, calidad y seeders', () => {
  const lista = combinacionesDeDescarte({ spanishOnly: true });
  assert.equal(lista.length, 27, '3 idiomas × 3 calidades × 3 seeders');
  assert.deepEqual(lista[0].combinacion, { idioma: 'exigido', calidad: 'pedidas', seeders: 'min' });
  assert.equal(lista[0].relajaciones, 0);
  assert.equal(lista.at(-1).relajaciones, 3);
  // Sin español declarado como objetivo no tiene sentido la dimensión «espanol».
  assert.equal(combinacionesDeDescarte({ spanishOnly: false }).length, 18);
  // Y con el idioma o la calidad cerrados, se queda en lo que se puede mandar.
  assert.equal(combinacionesDeDescarte({ spanishOnly: false, permiteIdiomaLibre: false, permiteCalidadLibre: false }).length, 3);
});

test('la matriz cuenta qué aceptaría cada combinación y cuál es la mejor', () => {
  const torrents = [
    torrent({ seeders: 0, languages: [{ id: 'latino' }] }),
    torrent({ seeders: 1, languages: [{ id: 'latino' }] }),
    torrent({ seeders: 50, quality: '720p', languages: [{ id: 'latino' }] }),
    torrent({ seeders: 10, languages: [] }),
    torrent({ seeders: 10, languages: [{ id: 'ingles' }] })
  ];
  const matriz = matrizDescarte(torrents, {
    idiomas: ['castellano', 'latino', 'espanol'], calidades: ['2160p', '1080p'], minSeeders: 3, spanishOnly: true
  });
  assert.equal(matriz.total, 5);
  assert.equal(matriz.base.acepta, 0);
  assert.equal(matriz.base.fallos.seeders, 2);
  assert.equal(matriz.base.fallos.sin_idioma, 1);
  assert.equal(matriz.base.fallos.idioma, 1);
  assert.equal(matriz.base.fallos.calidad, 1);
  // Con una sola relajación, lo que más acepta es quitar el mínimo de seeders.
  assert.equal(matriz.mejor.relajaciones, 1);
  assert.deepEqual(matriz.mejor.combinacion, { idioma: 'exigido', calidad: 'pedidas', seeders: '0' });
  assert.equal(matriz.mejor.acepta, 2);
  const porSeeders = matriz.filas.find(fila => fila.combinacion.idioma === 'exigido' && fila.combinacion.calidad === 'pedidas' && fila.combinacion.seeders === '0');
  assert.equal(porSeeders.acepta, 2, 'los dos con pocos seeders entran al quitar el mínimo');
  assert.deepEqual(matriz.escalera.map(fila => fila.acepta).every(cuantos => cuantos > 0), true);
});

test('el mensaje dice qué bloquea, de más a menos', () => {
  const matriz = matrizDescarte([
    torrent({ seeders: 0 }), torrent({ seeders: 1 }), torrent({ languages: [] }), torrent({ quality: '720p' })
  ], { idiomas: ['latino'], calidades: ['1080p'], minSeeders: 3, spanishOnly: true });
  const texto = mensajeDescarte(matriz);
  assert.match(texto, /^2 sin seeders suficientes/);
  assert.match(texto, /sin idioma declarado/);
  assert.match(texto, /fuera de la calidad pedida/);
});

test('el resumen no arrastra torrents ni objetos grandes', () => {
  const matriz = matrizDescarte([torrent(), torrent({ seeders: 0 })], { idiomas: ['latino'], calidades: ['1080p'], minSeeders: 3 });
  const resumen = resumenDescarte(matriz, { maxFilas: 3 });
  assert.equal(resumen.total, 2);
  assert.equal(resumen.base.acepta, 1);
  assert.equal(resumen.combinaciones.length, 3);
  assert.equal(JSON.stringify(resumen).includes('infoHash'), false);
  assert.equal(resumenDescarte(null), null);
});

test('lo relajado no inventa: sin español y sin idioma libre no entra nada', () => {
  const soloIngles = [torrent({ languages: [{ id: 'ingles' }] })];
  const matriz = matrizDescarte(soloIngles, {
    idiomas: ['latino'], calidades: ['1080p'], minSeeders: 0, spanishOnly: true, permiteIdiomaLibre: false
  });
  assert.equal(matriz.mejor, null);
  assert.equal(matriz.escalera.length, 0);
  assert.equal(matriz.filas.every(fila => fila.acepta === 0), true);
});
