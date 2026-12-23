import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrirSesion, conSesion, crearSesionGuardada, sellarSesion } from '../addon/umbra-sesion.js';

const SECRETO = '__Host-umbra=identificador-original-0001; umbra_entrance_seen=1';
const NUEVA = 'identificador-renovado-0002';
const cookies = valor => new Map([['__Host-umbra', valor], ['umbra_entrance_seen', '1']]);

test('la sesión guardada no se lee sin el secreto con el que se guardó', () => {
  const sellada = sellarSesion(SECRETO, cookies(NUEVA));
  assert.equal(sellada.includes(NUEVA), false);
  assert.equal(Buffer.from(JSON.parse(sellada).d, 'base64').includes(NUEVA), false);
  assert.deepEqual(abrirSesion(`${SECRETO}\n`, sellada), { desde: 0, pares: [...cookies(NUEVA)] });
  assert.deepEqual(abrirSesion('__Host-umbra=otra-cookie-recien-copiada', sellada), null, 'con un secreto nuevo se ignora');
  const tocada = JSON.parse(sellada);
  tocada.d = Buffer.from('datos cambiados a mano').toString('base64');
  for (const roto of [JSON.stringify(tocada), '', '{}', 'nada', 'null']) assert.deepEqual(abrirSesion(SECRETO, roto), null);
  assert.equal(sellarSesion('corto', cookies(NUEVA)), '', 'con una clave adivinable no se guarda');
});

test('la tanda siguiente entra con el identificador que UMBRA renovó', async () => {
  const disco = {};
  const nueva = env => crearSesionGuardada({ env, leer: ruta => disco[ruta] || '', escribir: (ruta, texto) => { disco[ruta] = texto; } });
  const env = { UMBRA_COOKIE: SECRETO, UMBRA_SESION: 'sesion.json' };
  const primera = nueva(env);
  const mias = cookies('identificador-original-0001');
  assert.equal(primera.recuperar(mias), false, 'la primera vez no hay nada');
  const enviadas = [];
  const umbra = conSesion(async (url, { headers }) => {
    enviadas.push(headers.Cookie);
    return { status: 200, headers: { getSetCookie: () => [`__Host-umbra=${NUEVA}; Path=/`, 'ajena=1'] } };
  }, mias, () => primera.guardar(mias));
  await umbra('https://umbra-lat.org/aportar');
  await umbra('https://umbra-lat.org/aportar');
  assert.match(enviadas[1], new RegExp(NUEVA));

  const otras = cookies('identificador-original-0001');
  assert.equal(nueva(env).recuperar(otras), true);
  assert.deepEqual([...otras], [...cookies(NUEVA)]);
  // Una cookie recién copiada manda sobre lo guardado.
  const recien = cookies('identificador-del-usuario-0003');
  assert.equal(nueva({ ...env, UMBRA_COOKIE: '__Host-umbra=identificador-del-usuario-0003' }).recuperar(recien), false);
  assert.equal(recien.get('__Host-umbra'), 'identificador-del-usuario-0003');
  // Sin ruta no se toca el disco.
  assert.equal(nueva({ UMBRA_COOKIE: SECRETO }).guardar(mias), false);
});

test('la cookie de visitante no sustituye a la sesión', async () => {
  for (const status of [302, 401]) {
    const mias = cookies('identificador-original-0001');
    await conSesion(async () => ({ status, headers: { getSetCookie: () => ['__Host-umbra=visitante'] } }), mias, () => assert.fail('no se guarda'))('https://umbra-lat.org/');
    assert.equal(mias.get('__Host-umbra'), 'identificador-original-0001');
  }
});

test('se avisa antes de que la cookie cumpla los 7 días', () => {
  const disco = {};
  const DIA = 86_400_000;
  let hoy = Date.UTC(2026, 11, 1);
  const nueva = valor => crearSesionGuardada({
    env: { UMBRA_COOKIE: `__Host-umbra=${valor}`, UMBRA_SESION: 's' }, leer: ruta => disco[ruta] || '',
    escribir: (ruta, texto) => { disco[ruta] = texto; }, ahora: () => hoy
  });
  const tras = (valor, dias) => { hoy += dias * DIA; const sesion = nueva(valor); sesion.recuperar(cookies(valor)); return sesion; };
  assert.equal(tras('identificador-original-0001', 0).aviso(), '');
  // Renovar el identificador no alarga la sesión.
  tras('identificador-original-0001', 3).guardar(cookies(NUEVA));
  assert.equal(nueva('identificador-original-0001').aviso(), '', 'sin leer no se sabe');
  assert.match(tras('identificador-original-0001', 3).aviso(), /lleva 6 días.*UMBRA_COOKIE/);
  assert.equal(tras('identificador-del-usuario-0003', 0).aviso(), '', 'con la nueva se empieza de cero');
});

test('una cookie que UMBRA borra no sustituye a la sesión', async () => {
  for (const linea of ['__Host-umbra=borrada; Max-Age=0; Path=/', '__Host-umbra=borrada; Expires=Thu, 01 Jan 1970 00:00:00 GMT']) {
    const mias = cookies('identificador-original-0001');
    await conSesion(async () => ({ status: 200, headers: { getSetCookie: () => [linea] } }), mias, () => assert.fail('no se guarda'))('https://umbra-lat.org/');
    assert.equal(mias.get('__Host-umbra'), 'identificador-original-0001');
  }
});
