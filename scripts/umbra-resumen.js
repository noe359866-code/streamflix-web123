#!/usr/bin/env node
/**
 * Resumen en Markdown del informe del aportador: qué se envió, qué tiene que
 * completar una persona y por qué se saltó lo demás. El informe completo de una
 * tanda no cabe en un comentario de GitHub, y en JSON no se lee.
 *
 *   node scripts/umbra-resumen.js umbra-aportar-report.json
 */
import { readFileSync } from 'node:fs';

const MOTIVOS = {
  sin_fuente: 'Sin release que sirva', sin_obra: 'Título no identificado', sin_ficha: 'Sin ficha segura en UMBRA', sin_metadatos: 'Sin metadatos del torrent',
  fuente_no_valida: 'Torrent no aprovechable', duplicado: 'UMBRA ya lo tiene', sin_origen: 'No se pudo saber el origen (WEB-DL, Blu-ray…)',
  sin_idioma: 'Sin español confirmado (no lo dice o no lo es)', limite: 'Cupo de UMBRA agotado',
  grabacion_cine: 'Solo hay grabaciones de cine', mala_calidad: 'Solo hay copias de mala calidad'
};
const MAX_FILAS = 60;
const MAX_TEXTO = 25_000;

// Los nombres vienen de webs ajenas: sin menciones, enlaces ni HTML. `#123` en un
// comentario enlazaría con un PR que no tiene nada que ver.
const limpio = (texto, largo = 220) => String(texto ?? '').replace(/^#\d+: error: /, '').replace(/ Puedes guardar el borrador y completarlo después\./, '')
  .replace(/\s+/g, ' ').trim().slice(0, largo).replace(/#(\d+)/g, 'n.º $1').replace(/[<>`|\[\]*_@]/g, caracter => ({ '<': '&lt;', '>': '&gt;', '@': '@\u200b' }[caracter] || `\\${caracter}`));
const lista = (titulo, filas) => (filas.length
  ? [`### ${titulo} (${filas.length})`, ...filas.slice(0, MAX_FILAS).map(fila => `- ${fila}`), ...(filas.length > MAX_FILAS ? [`- … y ${filas.length - MAX_FILAS} más`] : []), '']
  : []);

export function resumenMarkdown(report) {
  // Un título suelto (workflow manual) no es una tanda: se trata como una de uno.
  const suelto = {
    ...report, titulo_pedido: report.ficha?.titulo || report.torrent?.nombre || 'Aporte',
    aporte: report.aporte ? { ...report.aporte.imagen, audio: report.aporte.audio, idioma_segun: report.aportes?.[0]?.idioma_segun, origen_segun: report.aportes?.[0]?.origen_segun } : null
  };
  const resultados = Array.isArray(report.resultados) ? report.resultados : (report.torrent || report.error ? [suelto] : []);
  const { enviados: previos = [], en_espera = 0, purgados = [] } = report.borradores || {};
  const nombre = item => `**${limpio(item.titulo_pedido || item.titulo || item.magnet?.nombre || 'Sin título', 90)}${item.episodio ? ` ${limpio(item.episodio, 10)}` : ''}**${item.anio_pedido ? ` (${limpio(item.anio_pedido, 4)})` : ''}`;
  const ficha = ({ aporte }) => (aporte ? [aporte.resolucion, aporte.origen, (aporte.audio || []).join(', '), aporte.idioma_segun && aporte.idioma_segun !== 'nombre' ? `idioma según ${aporte.idioma_segun}` : '',
    aporte.origen_segun && !['nombre', 'sitio', 'UMBRA_ORIGEN_TECNICO'].includes(aporte.origen_segun) ? `origen: ${aporte.origen_segun}` : ''].filter(valor => valor && valor !== 'unknown').map(valor => limpio(valor, 60)).join(' · ') : '');

  const enviados = resultados.filter(item => item.enviado);
  const aMano = resultados.filter(item => item.borrador && !item.enviado);
  const omitidos = resultados.filter(item => !item.sustituye && !item.borrador && !item.enviado && (item.omitido || item.exitCode === 0));
  const errores = resultados.filter(item => !item.borrador && !item.enviado && !omitidos.includes(item) && !(item.sustituye && item.omitido) && item.error);
  const previosOk = previos.filter(item => !item.error);
  // Cada borrador sale una vez: si se le cambió el torrent, ya está en «Enviados».
  const cambios = new Map(resultados.filter(item => item.sustituye).map(item => [item.sustituye, item]));
  const previosMal = previos.filter(item => item.error && !item.borrado && !cambios.get(item.id)?.borrador);
  const yaEstan = previosMal.filter(item => item.fin);
  const buscando = previosMal.filter(item => item.sustituir);
  const manuales = previosMal.filter(item => !item.fin && !item.sustituir);
  const previo = item => `Borrador ${item.id}${item.titulo ? ` **${limpio(item.titulo, 90)}**` : ''}`;

  const grupos = new Map();
  for (const item of omitidos) {
    const clave = MOTIVOS[item.motivo] || 'Otros';
    grupos.set(clave, [...(grupos.get(clave) || []), limpio(`${item.titulo_pedido || item.titulo || 'Sin título'}${item.episodio ? ` ${item.episodio}` : ''}`, 70)]);
  }
  const sinIntentar = report.pedidos > resultados.length ? Math.min(report.pedidos, report.maximo || Infinity) - resultados.length : 0;
  const lineas = [
    `## Aportador UMBRA · ${limpio(String(report.generado || '').slice(0, 16).replace('T', ' '))} UTC`, '',
    `**${enviados.length + previosOk.length} enviados a revisión** · ${aMano.length + manuales.length} por completar a mano${buscando.length ? ` · ${buscando.length} esperando otro torrent` : ''} · ${omitidos.length} omitidos · ${errores.length} con error${purgados.length ? ` · ${purgados.length} borrados por no ser español` : ''}`,
    ...(sinIntentar > 0 ? [`${sinIntentar} título(s) quedaron sin intentar.`] : []),
    ...(report.esperas_cupo ? [`Se esperó ${report.esperas_cupo.minutos} min a que UMBRA repusiera el cupo.`] : []),
    ...(report.episodios?.pedidos ? [`Series: ${report.episodios.pedidos} episodio(s) de ${report.episodios.series} serie(s) en esta tanda.`] : []),
    ...(report.audio || []).filter(item => item.consultas || item.apagada).map(({ fuente, consultas, fallos, apagada }) => `${limpio(fuente, 20)}: ${consultas} título(s) consultados${fallos ? `, ${fallos} sin respuesta` : ''}${apagada ? `; se dejó de usar (${limpio(apagada, 60)})` : ''}.`), '',
    ...(report.error ? [`> **${limpio(report.error, 600)}**`, ''] : []),
    ...[...new Set(report.avisos || [])].flatMap(aviso => [`> ${limpio(aviso, 400)}`, '']),
    ...lista('Enviados a revisión', [
      ...enviados.map(item => `${nombre(item)} — ${[`borrador ${item.enviado.id}`, item.sustituye ? 'con otro torrent' : '', ficha(item)].filter(Boolean).join(' · ')}`),
      ...previosOk.map(item => `Borrador atrasado ${item.id}${item.reparado ? ` — completado: ${limpio(['origen', 'idioma', 'episodios'].filter(campo => item[campo]).map(campo => `${campo} ${item[campo]}`).join(', '))}` : ''}`)
    ]),
    ...lista('Por completar en [tus aportes](https://umbra-lat.org/aportes)', [
      ...aMano.map(item => `${nombre(item)} — borrador ${item.borrador.id}: ${limpio(item.error || item.avisos?.at(-1) || 'guardado sin enviar', 260)}`),
      ...manuales.map(item => `${previo(item)}: ${limpio(item.ayuda || item.error, 260)}`)
    ]),
    ...lista('El torrent no sirve: el bot busca otro', buscando.map(item => {
      const intento = cambios.get(item.id);
      const estado = !intento || ['limite', 'sesion', 'cf'].includes(intento.motivo) || !intento.motivo ? 'queda para la próxima tanda' : intento.motivo === 'borrador_cambiado' ? 'lo has editado: no se toca' : `aún no hay otro que sirva (${limpio(intento.omitido || intento.error, 160)}); se vuelve a buscar en una semana`;
      return `${previo(item)}: ${limpio(item.ayuda || item.error, 200)} → ${estado}`;
    })),
    ...lista('Ya están en UMBRA: estos borradores se pueden borrar', yaEstan.map(item => `${previo(item)}: ${limpio(item.error, 160)}`)),
    ...lista('Borrados por no ser español', purgados.map(item => `Borrador ${item.id}: audio ${limpio(item.idioma, 60)}`)),
    ...(en_espera ? [`${en_espera} borrador(es) siguen igual que cuando se rechazaron: no se reintentan hasta que los edites.`, ''] : []),
    ...lista('Con error', errores.map(item => `${nombre(item)} — ${limpio(item.error)}`)),
    ...(grupos.size ? [
      `<details><summary>Omitidos (${omitidos.length})</summary>`, '',
      ...[...grupos].sort((a, b) => b[1].length - a[1].length).map(([motivo, titulos]) => `- **${motivo}** (${titulos.length}): ${titulos.join(', ')}`), '', '</details>'
    ] : [])
  ];
  // Cortar por líneas: medio `<details>` rompería el resto del comentario.
  let texto = '';
  for (const linea of lineas) {
    if (texto.length + linea.length > MAX_TEXTO) return `${texto}\n${texto.includes('<details>') ? '\n</details>\n' : ''}\n… resumen recortado: el resto está en el artefacto.\n`;
    texto += `${linea}\n`;
  }
  return texto;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let report = {};
  try { report = JSON.parse(readFileSync(process.argv[2] || 'umbra-aportar-report.json', 'utf8')); } catch { report = { error: 'El informe no se pudo leer.' }; }
  process.stdout.write(resumenMarkdown(report));
}
