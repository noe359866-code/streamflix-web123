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
  const rescatados = Number(report.borradores?.rescatados || report.borradores?.enviados?.filter(item => item.rescatado).length || 0);
  const detenidoMsg = report.detenido_por_tiempo
    ? `La tanda se detuvo por tiempo (${report.detenido_por_tiempo.aportes_hechos} aportes en ${report.detenido_por_tiempo.minutos} min; quedan ${report.detenido_por_tiempo.pendientes} pendientes para la próxima).`
    : report.detenido_por_presupuesto
      ? report.detenido_por_presupuesto.motivo === 'servidor'
        ? `La tanda se detuvo porque UMBRA declaró el cupo agotado (quedaban ${report.detenido_por_presupuesto.cupo_restante ?? 0} llamada(s); quedan ${report.detenido_por_presupuesto.pendientes} títulos para la próxima).`
        : `La tanda se detuvo al llegar al presupuesto de llamadas a la API (${report.detenido_por_presupuesto.llamadas_api}/${report.detenido_por_presupuesto.limite}; quedan ${report.detenido_por_presupuesto.pendientes} pendientes para no provocar 429).`
      : report.detenido_por_el_sitio
        ? `Detenido por el sitio (${limpio(report.detenido_por_el_sitio.motivo, 30)}): ${report.detenido_por_el_sitio.pendientes} título(s) pasan a la próxima tanda.`
        : '';
  const ahorros = Number(report.cuota?.ahorrosCache ?? report.cuota?.ahorradasCache) || 0;
  const cuotaLinea = report.cupo?.saltada
    ? `Cupo de UMBRA en pausa hasta ${limpio(report.cupo.pausado_hasta, 30)} (${report.cupo.espera_min} min restantes): tanda saltada sin gastar peticiones.`
    : report.cuota?.llamadas
      ? `API UMBRA: ${report.cuota.llamadas} llamada(s)${ahorros ? ` · ${ahorros} ahorrada(s) por caché` : ''}${report.cuota.pausasRitmo ? ` · ${report.cuota.pausasRitmo} pausa(s) de ritmo` : ''}.`
      : '';
  const servidor = report.cuota?.servidor;
  const cupoServidorLinea = servidor?.conocido
    ? `Cupo que declara UMBRA: ${servidor.restante} llamada(s) restantes${servidor.limite ? ` de ${servidor.limite}` : ''}${report.cuota?.presupuesto_tanda ? ` · presupuesto de esta tanda ${report.cuota.presupuesto_tanda}` : ''}${servidor.reset ? ` · ventana hasta ${limpio(servidor.reset, 30)}` : ''}.`
    : '';
  // Qué fuentes encontraron de verdad los torrents de esta tanda. Antes el
  // informe no lo decía (`fuentes: []`) y parecía que el bot no consultaba los
  // addons de Stremio (Torrentio, Magnetio, FreeClaw…): esto lo hace visible.
  const fuentesDe = item => (Array.isArray(item?.fuentes) ? item.fuentes
    : Array.isArray(item?.torrent?.fuentes) ? item.torrent.fuentes : []);
  const fuentesUsadas = new Map();
  // Las fuentes que respondieron con torrents, contadas por título: si un addon
  // responde y todo se cae en los filtros, aquí se ve que sí se consultó.
  const fuentesRespondieron = new Map();
  for (const item of resultados) {
    for (const id of fuentesDe(item)) {
      const clave = String(id || '').trim();
      if (clave) fuentesUsadas.set(clave, (fuentesUsadas.get(clave) || 0) + 1);
    }
    const respondieron = item?.fuentes_stats?.respondieron || item?.torrent?.fuentes_stats?.respondieron;
    if (!respondieron || typeof respondieron !== 'object') continue;
    for (const [id, cuantos] of Object.entries(respondieron)) {
      const clave = String(id || '').trim();
      if (clave && Number(cuantos) > 0) fuentesRespondieron.set(clave, (fuentesRespondieron.get(clave) || 0) + 1);
    }
  }
  const listadoFuentes = mapa => [...mapa].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, 10);
  const fuentesLinea = fuentesUsadas.size
    ? `Fuentes que dieron los torrents elegidos: ${listadoFuentes(fuentesUsadas).map(([id, n]) => `${limpio(id, 24)} ${n}`).join(' · ')}.`
    : '';
  const respondieronLinea = fuentesRespondieron.size
    ? `Fuentes que respondieron con torrents (títulos): ${listadoFuentes(fuentesRespondieron).map(([id, n]) => `${limpio(id, 24)} ${n}`).join(' · ')}.`
    : '';
  // Descartes dentro de los filtros: suma de motivos y la combinación que los
  // aceptaría. Sin esto, «ningún torrent encaja» no decía qué sobraba.
  const MOTIVOS_DESCARTE = {
    sin_idioma: 'sin idioma declarado', idioma: 'sin el español pedido',
    calidad: 'fuera de la calidad pedida', seeders: 'sin seeders suficientes'
  };
  const bloqueos = new Map();
  let comboUtil = null;
  for (const item of resultados) {
    const rechazo = item?.rechazos || item?.torrent?.rechazos;
    if (!rechazo) continue;
    for (const [criterio, cuantos] of Object.entries(rechazo.base?.fallos || {})) {
      bloqueos.set(criterio, (bloqueos.get(criterio) || 0) + Number(cuantos || 0));
    }
    if (!comboUtil && rechazo.mejor) comboUtil = rechazo.mejor;
  }
  const RELAJACIONES = {
    idioma: { espanol: 'español sin variante', cualquiera: 'idioma libre' },
    calidad: { con_720: 'admitir 720p', cualquiera: 'cualquier calidad' },
    seeders: { 1: 'mínimo de 1 seeder', 0: 'sin mínimo de seeders' }
  };
  const aflojado = comboUtil
    ? Object.entries(RELAJACIONES).map(([campo, valores]) => valores[comboUtil.combinacion?.[campo]]).filter(Boolean).join(' + ')
    : '';
  const descarteLinea = bloqueos.size
    ? `Descartes en los filtros: ${[...bloqueos].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([criterio, cuantos]) => `${MOTIVOS_DESCARTE[criterio] || limpio(criterio, 24)} ${cuantos}`).join(' · ')}${aflojado ? `. Con ${aflojado} habría entrado ${comboUtil.acepta}` : ''}.`
    : '';
  const fallosClase = new Map();
  for (const item of resultados) {
    for (const [clase, cuantos] of Object.entries(item?.errores?.por_clase || {})) {
      fallosClase.set(clase, (fallosClase.get(clase) || 0) + Number(cuantos || 0));
    }
  }
  const erroresLinea = fallosClase.size
    ? `Fallos clasificados: ${[...fallosClase].sort((a, b) => b[1] - a[1]).map(([clase, cuantos]) => `${limpio(clase, 16)} ${cuantos}`).join(' · ')}.`
    : '';
  const cuello = report.telemetria?.cuello_de_botella;
  const topProv = Array.isArray(report.telemetria?.proveedores_top) ? report.telemetria.proveedores_top.slice(0, 3) : [];
  const lineas = [
    `## Aportador UMBRA · ${limpio(String(report.generado || '').slice(0, 16).replace('T', ' '))} UTC`, '',
    `**${enviados.length + previosOk.length} enviados a revisión** · ${aMano.length + manuales.length} por completar a mano${buscando.length ? ` · ${buscando.length} esperando otro torrent` : ''} · ${omitidos.length} omitidos · ${errores.length} con error${purgados.length ? ` · ${purgados.length} borrados por no ser español` : ''}${rescatados ? ` · ${rescatados} rescatado(s) de falta de origen` : ''}`,
    ...(report.meta ? [`Meta acumulada de enviados: ${report.meta.enviados_acumulados}/${report.meta.objetivo}${report.meta.alcanzada ? ' — meta alcanzada' : ` (faltan ${report.meta.restantes}; ${report.meta.enviados_tanda} en esta tanda)`}.`] : []),
    ...(sinIntentar > 0 ? [`${sinIntentar} título(s) quedaron sin intentar.`] : []),
    ...(detenidoMsg ? [detenidoMsg] : []),
    ...(report.esperas_cupo ? [`Se esperó ${report.esperas_cupo.minutos} min a que UMBRA repusiera el cupo.`] : []),
    ...(report.sesion_renovada
      ? [`Sesión de UMBRA: ${report.sesion_renovada.ok
        ? `renovada con la cuenta (${Number(report.sesion_renovada.peticiones) || 0} petición(es)${report.sesion_renovada.ruta ? ` desde ${limpio(report.sesion_renovada.ruta, 30)}` : ''}); la cookie nueva queda guardada cifrada.`
        : `no se pudo renovar con la cuenta (${limpio(report.sesion_renovada.motivo || 'sin motivo', 40)}): se siguió con la cookie de UMBRA_COOKIE`}.`]
      : []),
    ...(cuotaLinea ? [cuotaLinea] : []),
    ...(cupoServidorLinea ? [`${cupoServidorLinea} Reparto: ${Object.entries(report.cuota?.porCategoria || {}).filter(([, n]) => n).map(([cat, n]) => `${cat} ${n}`).join(', ') || 'sin llamadas'}.`] : []),
    ...(report.episodios?.pedidos ? [`Series: ${report.episodios.pedidos} episodio(s) de ${report.episodios.series} serie(s) en esta tanda.`] : []),
    ...(Array.isArray(report.auto?.anios) && report.auto.anios.length
      ? [`Barrido de años antiguos: ${report.auto.anios.map(anio => limpio(String(anio), 4)).join(', ')} (además de los dos últimos, que ya van en el descubrimiento normal).`]
      : []),
    ...(fuentesLinea ? [fuentesLinea] : []),
    ...(respondieronLinea ? [respondieronLinea] : []),
    ...(descarteLinea ? [descarteLinea] : []),
    ...(erroresLinea ? [erroresLinea] : []),
    ...(report.audio || []).filter(item => item.consultas || item.apagada).map(({ fuente, consultas, fallos, apagada }) => `${limpio(fuente, 20)}: ${consultas} título(s) consultados${fallos ? `, ${fallos} sin respuesta` : ''}${apagada ? `; se dejó de usar (${limpio(apagada, 60)})` : ''}.`),
    ...(cuello?.consejo || cuello?.detalle || topProv.length ? [`Diagnóstico Pro: ${[cuello?.motivo ? `cuello de botella (${limpio(cuello.motivo, 40)}): ${limpio(cuello.consejo || cuello.detalle, 120)}` : (cuello?.consejo || cuello?.detalle ? limpio(cuello.consejo || cuello.detalle, 120) : ''), topProv.length ? `mejores fuentes = ${topProv.map(p => `${limpio(p.nombre || p.proveedor, 24)} (${Math.round((p.tasaEspanol ?? p.tasa ?? 0) * (p.tasaEspanol <= 1 ? 100 : 1))}% español)`).join(', ')}` : ''].filter(Boolean).join(' · ')}.`] : []), '',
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
