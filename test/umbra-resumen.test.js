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

test('el resumen separa los borradores que arregla el bot, los terminados y los tuyos', () => {
  const texto = resumenMarkdown({
    resultados: [
      { origen: 'sustituir', sustituye: 1, titulo_pedido: 'Cambiada', borrador: { id: 1 }, enviado: { id: 1 }, exitCode: 0 },
      { origen: 'sustituir', sustituye: 2, titulo_pedido: 'Sin otro', motivo: 'sin_fuente', omitido: 'Ninguno dice su origen', exitCode: 0 }
    ],
    borradores: { enviados: [
      { id: 1, titulo: 'Cambiada', error: 'falta el origen', sustituir: true }, { id: 2, titulo: 'Sin otro', error: 'falta el origen', sustituir: true },
      { id: 3, titulo: 'Repetida', error: 'UMBRA ya tiene este mismo torrent (aporte #24024)', fin: true }, { id: 4, titulo: 'Tuya', error: 'falta el origen', ayuda: 'elígelo a mano' }
    ] }
  });
  assert.match(texto, /1 enviados a revisión\*\* · 1 por completar a mano · 1 esperando otro torrent · 0 omitidos · 0 con error/);
  assert.match(texto, /Borrador 2 \*\*Sin otro\*\*: .*se vuelve a buscar en una semana/);
  assert.match(texto, /se pueden borrar \(1\)\n- Borrador 3 \*\*Repetida/);
  assert.match(texto, /Borrador 4 \*\*Tuya\*\*: elígelo a mano/);
  assert.doesNotMatch(texto, /Borrador 1 /);
});

test('el resumen neutraliza lo que venga en los nombres y cabe en un comentario', () => {
  const malo = resumenMarkdown({ resultados: [titulo('<img src=x> @alguien [web](https://x.example) `a`', { exitCode: 1, error: 'fallo' })] });
  assert.doesNotMatch(malo, /<img|@alguien|\[web\]\(/);
  const largo = resumenMarkdown({ resultados: Array.from({ length: 1000 }, (_, i) => titulo(`Título ${i} ${'x'.repeat(50)}`, { omitido: 'nada' })) });
  assert.ok(largo.length < 26_000);
  assert.equal(largo.split('<details>').length, largo.split('</details>').length);
});

test('el resumen cuenta los borradores borrados por no ser español', () => {
  const texto = resumenMarkdown({
    generado: '2026-12-24T10:00:00.000Z',
    borradores: { enviados: [], purgados: [{ id: 90, revision: 2, idioma: 'en' }, { id: 91, revision: 1, idioma: 'pt-BR' }] },
    resultados: []
  });
  assert.match(texto, /· 2 borrados por no ser español/);
  assert.match(texto, /### Borrados por no ser español \(2\)/);
  assert.match(texto, /Borrador 90: audio en/);
  assert.match(texto, /Borrador 91: audio pt-BR/);
  // Sin purga, la sección ni aparece.
  const limpio = resumenMarkdown({ borradores: { enviados: [] }, resultados: [] });
  assert.doesNotMatch(limpio, /borrados por no ser español/);
});

test('el resumen vale para un título suelto y para un informe mínimo', () => {
  assert.match(resumenMarkdown({ modo: 'publicar', ficha: { titulo: 'Dune' }, torrent: { nombre: 'x' }, borrador: { id: 5 }, enviado: { id: 5 } }), /\*\*Dune\*\* — borrador 5/);
  assert.match(resumenMarkdown({ error: 'La cookie no tiene sesión activa.', resultados: [] }), /La cookie no tiene sesión/);
});

test('el resumen dice qué bloqueó a los descartes y qué habría bastado', () => {
  const texto = resumenMarkdown({
    resultados: [
      titulo('Uno', {
        motivo: 'sin_fuente', omitido: 'ninguno encaja',
        rechazos: {
          total: 5,
          base: { combinacion: { idioma: 'exigido', calidad: 'pedidas', seeders: 'min' }, acepta: 0, fallos: { seeders: 3, sin_idioma: 2 } },
          mejor: { combinacion: { idioma: 'exigido', calidad: 'pedidas', seeders: '0' }, acepta: 3 },
          combinaciones: []
        },
        errores: { total: 2, por_clase: { red: 1, sitio: 1 }, muestra: [] }
      })
    ]
  });
  assert.match(texto, /Descartes en los filtros: sin seeders suficientes 3 · sin idioma declarado 2/);
  assert.match(texto, /Con sin mínimo de seeders habría entrado 3/);
  assert.match(texto, /Fallos clasificados: red 1 · sitio 1/);
});

test('sin descartes ni fallos clasificados no se añaden líneas vacías', () => {
  const texto = resumenMarkdown({ resultados: [titulo('Uno', { borrador: { id: 5 }, enviado: { id: 5 } })] });
  assert.doesNotMatch(texto, /Descartes en los filtros/);
  assert.doesNotMatch(texto, /Fallos clasificados/);
});
