import test from 'node:test';
import assert from 'node:assert/strict';
import { clasificarError, crearPresupuestoErrores, describirErrores, reintentar } from '../addon/umbra-resiliencia.js';

test('cada fallo tiene su clase y su decisión', () => {
  assert.equal(clasificarError({ status: 500 }).clase, 'sitio');
  assert.equal(clasificarError({ status: 500 }).reintentable, true);
  assert.equal(clasificarError({ status: 429, retryAfterMs: 6000 }).clase, 'cupo');
  assert.equal(clasificarError({ status: 429 }).cortaTanda, true);
  assert.equal(clasificarError({ status: 401 }).clase, 'sesion');
  assert.equal(clasificarError({ status: 401 }).reintentable, false);
  assert.equal(clasificarError({ status: 403, message: 'La sesión no es válida' }).clase, 'sesion');
  assert.equal(clasificarError({ status: 400, message: 'dynamic_range: selecciona un valor normalizado válido' }).clase, 'validacion');
  assert.equal(clasificarError({ status: 422 }).clase, 'validacion');
  assert.equal(clasificarError({ status: 409, message: 'Este aporte ya existe' }).clase, 'duplicado');
  assert.equal(clasificarError(new Error('fetch failed')).clase, 'red');
  assert.equal(clasificarError(new Error('fetch failed')).reintentable, true);
  assert.equal(clasificarError(Object.assign(new Error('aborted'), { name: 'TimeoutError' })).clase, 'timeout');
  assert.equal(clasificarError({ cf: true }).clase, 'sitio');
  assert.equal(clasificarError({ cf: true }).cortaTanda, true);
  assert.equal(clasificarError(new Error('algo raro')).clase, 'desconocido');
  assert.equal(clasificarError(new Error('algo raro')).reintentable, false, 'sin clase no se insiste');
});

test('se reintenta lo repetible y no lo que volvería a fallar igual', async () => {
  let veces = 0;
  const dormidas = [];
  const valor = await reintentar(async () => {
    veces += 1;
    if (veces < 3) throw new Error('fetch failed');
    return 'ok';
  }, { intentos: 3, baseMs: 10, dormir: async ms => dormidas.push(ms) });
  assert.equal(valor, 'ok');
  assert.equal(veces, 3);
  assert.equal(dormidas.length, 2, 'espera entre intento e intento, no tras el último');
  assert.equal(dormidas[1] >= dormidas[0], true, 'la espera crece');

  let intentos = 0;
  await assert.rejects(
    () => reintentar(async () => { intentos += 1; throw Object.assign(new Error('payload inválido'), { status: 400 }); }, { intentos: 3, dormir: async () => {} }),
    error => error.status === 400 && error.intentos === 3
  );
  assert.equal(intentos, 1, 'un 400 no se repite');
});

test('el presupuesto corta la tanda antes de gastarla en fallos', () => {
  const presupuesto = crearPresupuestoErrores({ maxTotal: 4, maxPorClase: { red: 2 } });
  assert.equal(presupuesto.agotado(), false);
  presupuesto.anotar(new Error('fetch failed'), 'crear borrador');
  presupuesto.anotar(new Error('fetch failed'), 'crear borrador');
  assert.equal(presupuesto.agotado(), true, 'dos fallos de red ya son demasiados para seguir');
  assert.deepEqual(presupuesto.clases(), { red: 2 });
  const resumen = presupuesto.resumen();
  assert.equal(resumen.total, 2);
  assert.deepEqual(resumen.muestra[0], { clase: 'red', contexto: 'crear borrador' });
  assert.match(describirErrores(resumen), /^2 fallo\(s\): fallo de red 2$/);
});

test('una sesión o un cupo agotado cortan al primer aviso', () => {
  const sesion = crearPresupuestoErrores({ maxTotal: 99 });
  sesion.anotar({ status: 401 }, 'envío');
  assert.equal(sesion.agotado(), true);
  const cupo = crearPresupuestoErrores({ maxTotal: 99 });
  cupo.anotar('cupo', 'envío');
  assert.equal(cupo.agotado(), true);
  const vacio = crearPresupuestoErrores();
  assert.equal(vacio.resumen(), null);
  assert.equal(describirErrores(null), '');
});
