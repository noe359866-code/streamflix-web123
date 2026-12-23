import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumenMarkdown } from '../scripts/umbra-resumen.js';

const titulo = (titulo_pedido, extra = {}) => ({ titulo_pedido, anio_pedido: '2020', exitCode: 0, borrador: null, enviado: null, omitido: null, error: null, avisos: [], ...extra });

test('el resumen separa lo enviado, lo que hay que completar y lo omitido', () => {
  const texto = resumenMarkdown({
    generado: '2026-12-22T23:17:18.145Z', maximo: 150, pedidos: 10, avisos: ['Copia la cookie.'],
    borradores: { en_espera: 3, enviados: [{ id: 31, estado: 'submitted', reparado: true, origen: 'Blu-ray' }, { id: 32, error: 'falta el origen', ayuda: 'elígelo a mano' }] },
    resultados: [
      titulo('Uno', { borrador: { id: 5 }, enviado: { id: 5 }, aporte: { resolucion: '1080p', origen: 'WEB-DL', audio: ['es', 'en'] } }),
      titulo('Dos', { exitCode: 1, borrador: { id: 6 }, error: '#2691: error: Falta algo.' }),
      titulo('Tres', { motivo: 'sin_fuente', omitido: 'nada' }), titulo('Cuatro', { motivo: 'sin_fuente', omitido: 'nada' }),
      titulo('Cinco', { exitCode: 1, error: 'UMBRA respondió 502' })
    ]
  });
  assert.match(texto, /\*\*2 enviados a revisión\*\* · 2 por completar a mano · 2 omitidos · 1 con error/);
  assert.match(texto, /5 título\(s\) quedaron sin intentar/);
  assert.match(texto, /\*\*Uno\*\* \(2020\) — borrador 5 · 1080p · WEB-DL · es, en/);
  assert.match(texto, /Borrador atrasado 31 — completado: origen Blu-ray/);
  assert.match(texto, /Borrador 32: elígelo a mano/);
  assert.match(texto, /Sin release que sirva\*\* \(2\): Tres, Cuatro/);
  assert.match(texto, /3 borrador\(es\) siguen igual/);
  assert.doesNotMatch(texto, /#2691/, 'en un comentario enlazaría con otro PR');
});

test('el resumen neutraliza lo que venga en los nombres y cabe en un comentario', () => {
  const malo = resumenMarkdown({ resultados: [titulo('<img src=x> @alguien [web](https://x.example) `a`', { exitCode: 1, error: 'fallo' })] });
  assert.doesNotMatch(malo, /<img|@alguien|\[web\]\(/);
  const largo = resumenMarkdown({ resultados: Array.from({ length: 1000 }, (_, i) => titulo(`Título ${i} ${'x'.repeat(50)}`, { omitido: 'nada' })) });
  assert.ok(largo.length < 26_000);
  assert.equal(largo.split('<details>').length, largo.split('</details>').length);
});

test('el resumen vale para un título suelto y para un informe mínimo', () => {
  assert.match(resumenMarkdown({ modo: 'publicar', ficha: { titulo: 'Dune' }, torrent: { nombre: 'x' }, borrador: { id: 5 }, enviado: { id: 5 } }), /\*\*Dune\*\* — borrador 5/);
  assert.match(resumenMarkdown({ error: 'La cookie no tiene sesión activa.', resultados: [] }), /La cookie no tiene sesión/);
});
