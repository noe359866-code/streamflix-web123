import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aniosDelBarrido, construirListasSmart, descubrirCandidatosSmart, seleccionarAnios
} from '../addon/umbra-descubrir.js';
import { getCinemetaYearCatalog } from '../addon/catalog.js';
import { runDoctorUmbra } from '../scripts/umbra-doctor.js';

const AHORA = Date.parse('2026-12-25T00:00:00Z');
const jsonResp = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
  json: async () => body
});

test('el barrido cubre todos los años menos los dos últimos, que ya trae «reciente»', () => {
  const anios = aniosDelBarrido({ UMBRA_ANIO_MIN: '1950', UMBRA_ANIO_MAX: '2037' }, AHORA);
  assert.equal(anios[0], 2024, 'empieza en el año anterior al «reciente»');
  assert.equal(anios.at(-1), 1950);
  assert.equal(anios.length, 2024 - 1950 + 1);
  assert.ok(!anios.includes(2026) && !anios.includes(2025), 'los dos últimos van por la fuente reciente');
  // El máximo nunca pasa del año en curso, aunque la variable diga 2037.
  assert.equal(aniosDelBarrido({ UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2037' }, AHORA)[0], 2024);
  assert.deepEqual(aniosDelBarrido({ UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2001' }, AHORA), [2001, 2000]);
  assert.deepEqual(aniosDelBarrido({ UMBRA_ANIO_MIN: '2025', UMBRA_ANIO_MAX: '2026' }, AHORA), []);
});

test('seleccionarAnios rota: primero los que nunca se tocaron y luego los agotados', () => {
  const env = { UMBRA_ANIO_MIN: '1990', UMBRA_ANIO_MAX: '1999', UMBRA_ANIOS_POR_TANDA: '2' };
  assert.deepEqual(seleccionarAnios(env, new Map(), { ahora: AHORA }), [1999, 1998]);

  const cursores = new Map([
    ['movie:cm_year:1999', { skip: 0, ciclos: 1 }],
    ['movie:cm_year:1998', { skip: 0, ciclos: 1 }]
  ]);
  assert.deepEqual(seleccionarAnios(env, cursores, { ahora: AHORA }), [1997, 1996], 'los agotados pasan al final');

  const aMedias = new Map([['movie:cm_year:1999', { skip: 400, ciclos: 0 }]]);
  assert.deepEqual(seleccionarAnios(env, aMedias, { ahora: AHORA }), [1998, 1997], 'un año a medias deja paso a los nuevos');

  assert.deepEqual(seleccionarAnios({ ...env, UMBRA_ANIOS_POR_TANDA: '0' }, new Map(), { ahora: AHORA }), []);
  assert.equal(seleccionarAnios({ ...env, UMBRA_ANIOS_POR_TANDA: '0' }, new Map(), { ahora: AHORA, limite: 5 }).length, 5, 'el límite explícito manda');
});

test('construirListasSmart añade los años del barrido y se apaga con 0', () => {
  const env = { UMBRA_ANIO_MIN: '1990', UMBRA_ANIO_MAX: '1999', UMBRA_ANIOS_POR_TANDA: '2' };
  const listas = construirListasSmart(env, { ahora: AHORA });
  const anios = listas.filter(lista => lista.origen === 'anio');
  assert.deepEqual(anios.map(lista => lista.genre), ['1999', '1999', '1998', '1998'], 'película y serie por año');
  assert.ok(anios.every(lista => lista.id === 'cm_year'));
  const amplias = construirListasSmart({ ...env, UMBRA_ANIO_MAX: '2037', UMBRA_ANIOS_POR_TANDA: '1' }, { ahora: AHORA });
  assert.equal(amplias.filter(lista => lista.origen === 'reciente').length, 4, 'los dos últimos años siguen viniendo de «reciente»');
  assert.equal(amplias.filter(lista => lista.origen === 'anio').length, 2, 'un año del barrido: película y serie');
  assert.equal(amplias.filter(lista => lista.origen === 'anio').every(lista => lista.genre === '2024'), true, 'el barrido no repite los años de «reciente»');

  assert.equal(construirListasSmart({ ...env, UMBRA_ANIOS_POR_TANDA: '0' }, { ahora: AHORA }).filter(l => l.origen === 'anio').length, 0);
  assert.equal(construirListasSmart({ ...env, UMBRA_FUENTES: 'clasico' }, { ahora: AHORA }).filter(l => l.origen === 'anio').length, 0);
});

test('getCinemetaYearCatalog pide el año exacto también fuera de los 30 del manifiesto', async () => {
  const llamadas = [];
  const fetcher = async url => {
    llamadas.push(new URL(url));
    return jsonResp(200, { metas: [{ id: 'tt0111361', name: 'Tammy and the T-Rex', releaseInfo: '1994', imdbRating: '5.4' }] });
  };
  const metas = await getCinemetaYearCatalog('movie', 1994, 0, fetcher);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'tt0111361');
  assert.equal(llamadas[0].pathname, '/year/catalog/movie/year/genre=1994.json');
  await getCinemetaYearCatalog('series', '1998', 100, fetcher);
  assert.equal(llamadas.at(-1).pathname, '/year/catalog/series/year/genre=1998&skip=100.json');
  // Nada de años imposibles ni tipos ajenos: ni siquiera se pide.
  const antes = llamadas.length;
  assert.deepEqual(await getCinemetaYearCatalog('movie', 1800, 0, fetcher), []);
  assert.deepEqual(await getCinemetaYearCatalog('movie', 'abc', 0, fetcher), []);
  assert.deepEqual(await getCinemetaYearCatalog('anime', 1994, 0, fetcher), []);
  assert.equal(llamadas.length, antes);
});

test('el descubrimiento barre un año antiguo, lo anota y avanza su cursor', async () => {
  const pedidas = [];
  const fetcher = async url => {
    const href = String(url);
    pedidas.push(href);
    if (href.includes('/year/catalog/movie/year/genre=1999.json')) {
      return jsonResp(200, { metas: [{ id: 'tt0133093', name: 'Matrix', releaseInfo: '1999', imdbRating: '8.7', genres: ['Action', 'Sci-Fi'] }] });
    }
    if (href.includes('/year/catalog/series/year/genre=1999.json')) {
      return jsonResp(200, { metas: [{ id: 'tt0903747', name: 'Breaking Bad', releaseInfo: '1999', imdbRating: '9.5' }] });
    }
    return jsonResp(200, { metas: [{ id: 'tt0000001', name: 'Otra cosa', releaseInfo: '1999', imdbRating: '6.0' }] });
  };
  const cursores = new Map();
  const env = {
    UMBRA_TORRENT_FIRST: '0', UMBRA_ANIOS_POR_TANDA: '1',
    UMBRA_ANIO_MIN: '1990', UMBRA_ANIO_MAX: '1999'
  };
  const info = await descubrirCandidatosSmart(fetcher, env, { exclude: new Set(), limit: 4, paginas: 1, cursores, ahora: AHORA });

  assert.deepEqual(info.anios, [1999], 'la tanda anuncia qué año barrió');
  assert.ok(pedidas.some(href => href.includes('genre=1999')), 'se pidió el catálogo de ese año');
  const delAnio = info.candidatos.filter(candidato => candidato.origen === 'anio');
  assert.ok(delAnio.length >= 1, 'el año barrido aporta candidatos');
  assert.ok(delAnio.every(candidato => candidato.fuente === 'movie:cm_year:1999' || candidato.fuente === 'series:cm_year:1999'));
  assert.ok(cursores.get('movie:cm_year:1999').skip > 0, 'el cursor del año avanza para la siguiente tanda');
  assert.ok(cursores.get('series:cm_year:1999').skip > 0);
});

test('un año agotado reinicia su cursor con un ciclo más', async () => {
  const fetcher = async url => {
    const href = String(url);
    if (href.includes('genre=1998')) return jsonResp(200, { metas: [] });
    return jsonResp(200, { metas: [{ id: 'tt1234567', name: 'Relleno', releaseInfo: '1998', imdbRating: '7.0' }] });
  };
  const cursores = new Map([['movie:cm_year:1998', { skip: 200, ciclos: 0 }]]);
  await descubrirCandidatosSmart(fetcher, {
    UMBRA_TORRENT_FIRST: '0', UMBRA_ANIOS_POR_TANDA: '1', UMBRA_ANIO_MIN: '1998', UMBRA_ANIO_MAX: '1998'
  }, { exclude: new Set(), limit: 2, paginas: 1, cursores, ahora: AHORA });
  assert.deepEqual(cursores.get('movie:cm_year:1998'), { skip: 0, ciclos: 1, actualizado: new Date(AHORA).toISOString() });
});

test('el doctor dice si TMDb está configurada, sin mostrar el valor', async () => {
  const sin = await runDoctorUmbra({ env: { UMBRA_COOKIE: '__Host-umbra=cookie-1234' }, readFile: () => undefined, sinRed: true });
  assert.equal(sin.sesion.tmdb.configurada, false);
  assert.ok(sin.recomendaciones.some(linea => /TMDB_READ_ACCESS_TOKEN/.test(linea)));

  const clave = 'a'.repeat(32);
  const con = await runDoctorUmbra({ env: { UMBRA_COOKIE: '__Host-umbra=cookie-1234', TMDB_API_KEY: clave }, readFile: () => undefined, sinRed: true });
  assert.equal(con.sesion.tmdb.configurada, true);
  assert.equal(JSON.stringify(con).includes(clave), false, 'la clave no aparece en el diagnóstico');
});

test('el resumen del PR dice qué años antiguos se barrieron', async () => {
  const { resumenMarkdown } = await import('../scripts/umbra-resumen.js');
  const texto = resumenMarkdown({ generado: '2026-12-29T06:00:00Z', resultados: [], auto: { anios: [1994, 1998] } });
  assert.match(texto, /Barrido de años antiguos: 1994, 1998/);
  const sinBarrido = resumenMarkdown({ generado: '2026-12-29T06:00:00Z', resultados: [], auto: { anios: [] } });
  assert.doesNotMatch(sinBarrido, /Barrido de años antiguos/);
});
