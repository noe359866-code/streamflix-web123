#!/usr/bin/env node
/**
 * Panel de estado y mantenimiento ligero del Aportador UMBRA Pro (`npm run umbra:estado`).
 *
 * Muestra en claro qué hay en `.umbra-estado.json`: aportes hechos, series en curso,
 * borradores pendientes/bloqueados, títulos aplazados, backoff de «sin torrent»,
 * estado del cupo UMBRA, ranking de proveedores y cuello de botella.
 *
 *   node scripts/umbra-estado.js [--json] [--estado .umbra-estado.json]
 *   node scripts/umbra-estado.js --limpiar-sin-torrent
 *   node scripts/umbra-estado.js --reanudar-cupo
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  readAutoState, readDeferred, readDraftMemory, readSeries, readReplacements
} from './umbra-aportar-api.js';
import { crearCacheUmbra } from '../addon/umbra-cache.js';
import { cupoDelServidor, estadoCooldown, formatearEspera } from '../addon/umbra-cuota.js';
import { crearTelemetria } from '../addon/umbra-telemetria.js';

function leerEstadoObj(texto) {
  if (!texto) return {};
  try {
    const parsed = JSON.parse(texto);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Construye un resumen estructurado del estado persistente sin secretos.
 */
export function resumirEstadoUmbra(estadoObj = {}, options = {}) {
  const now = options.now || Date.now;
  const ahora = now();

  const hechasMap = readAutoState(JSON.stringify(estadoObj));
  const aplazadasRaw = estadoObj.aplazadas && typeof estadoObj.aplazadas === 'object' ? Object.entries(estadoObj.aplazadas) : [];
  const { revisar, bloqueados } = readDraftMemory(JSON.stringify(estadoObj));
  const seriesMap = readSeries(JSON.stringify(estadoObj));
  const sustituir = readReplacements(JSON.stringify(estadoObj));
  const pendientes = Array.isArray(estadoObj.pendientes) ? estadoObj.pendientes : [];

  const cache = crearCacheUmbra({ raw: estadoObj.cache, now });
  const statsCache = cache.estadisticas();
  const telemetria = crearTelemetria({ raw: estadoObj.telemetria, now });
  const resumenTel = telemetria.resumen();
  const cupo = estadoCooldown(estadoObj, ahora);
  // Lo que UMBRA declaró con `X-RateLimit-*`: la tanda siguiente recorta su
  // presupuesto con este dato (y se salta si no queda nada).
  const cupoServidor = cupoDelServidor(estadoObj, ahora);

  // Clasificar hechas (películas vs series)
  let hechasSeries = 0;
  let hechasOtras = 0;
  for (const clave of hechasMap) {
    if (/\|\d+x\d+$/.test(clave) || seriesMap.has(clave)) hechasSeries += 1;
    else hechasOtras += 1;
  }

  // Clasificar aplazadas (activas vs vencidas listas para reintentar)
  const aplazadasActivas = [];
  const aplazadasVencidas = [];
  for (const [clave, iso] of aplazadasRaw) {
    const ts = Date.parse(iso);
    const venceEnMs = Number.isFinite(ts) ? (ts + 7 * 86_400_000) - ahora : 0;
    if (venceEnMs > 0) aplazadasActivas.push({ clave, fecha: iso, vuelve_en_dias: Math.ceil(venceEnMs / 86_400_000) });
    else aplazadasVencidas.push({ clave, fecha: iso });
  }
  aplazadasActivas.sort((a, b) => a.vuelve_en_dias - b.vuelve_en_dias);

  // Clasificar sinTorrent (activos vs vencidos y motivos)
  const sinTorrentRaw = estadoObj.cache?.sinTorrent && typeof estadoObj.cache.sinTorrent === 'object' ? estadoObj.cache.sinTorrent : {};
  let sinTorrentActivos = 0;
  let sinTorrentVencidos = 0;
  const motivosSinTorrent = {};
  for (const [, entrada] of Object.entries(sinTorrentRaw)) {
    const ts = Date.parse(entrada?.hasta || '');
    const motivo = String(entrada?.motivo || 'sin_fuente');
    if (Number.isFinite(ts) && ts > ahora) {
      sinTorrentActivos += 1;
      motivosSinTorrent[motivo] = (motivosSinTorrent[motivo] || 0) + 1;
    } else {
      sinTorrentVencidos += 1;
    }
  }

  const debiles = telemetria.proveedoresDebiles();
  const rescatesRaw = estadoObj.cache?.rescates && typeof estadoObj.cache.rescates === 'object' ? estadoObj.cache.rescates : {};
  const metaEnviados = Math.max(0, Number(estadoObj.meta?.enviados) || 0);

  return {
    generado: new Date(ahora).toISOString(),
    meta: { enviados: metaEnviados },
    aportes: {
      total_hechas: hechasMap.size,
      pelicas_y_obras: hechasOtras,
      series_en_seguimiento: seriesMap.size,
      claves_series: hechasSeries
    },
    borradores: {
      pendientes: pendientes.length,
      revisar_mano: revisar.size,
      bloqueados: Object.keys(bloqueados || {}).length,
      en_sustitucion: sustituir.length,
      lista_pendientes: pendientes.slice(0, 20).map(p => ({ id: p.id, titulo: p.titulo || '' }))
    },
    aplazadas: {
      total: aplazadasRaw.length,
      activas: aplazadasActivas.length,
      vencidas_listas: aplazadasVencidas.length,
      proximas: aplazadasActivas.slice(0, 10)
    },
    sin_torrent: {
      total: Object.keys(sinTorrentRaw).length,
      activos: sinTorrentActivos,
      vencidos_listos: sinTorrentVencidos,
      motivos: motivosSinTorrent
    },
    cupo: { ...cupo, servidor: cupoServidor },
    cache: { ...statsCache, rescates: Object.keys(rescatesRaw).length },
    telemetria: { ...resumenTel, debiles }
  };
}

export function formatearEstadoTexto(resumen) {
  const lineas = [
    `# Estado del Aportador UMBRA Pro · ${resumen.generado}`,
    '',
    `## Meta de aportes enviados`,
    `- Enviados acumulados (entre tandas): ${resumen.meta?.enviados ?? 0}`,
    '',
    `## Memoria de aportes`,
    `- Títulos/obras aportados: ${resumen.aportes.total_hechas} (${resumen.aportes.pelicas_y_obras} obras, ${resumen.aportes.series_en_seguimiento} series en seguimiento)`,
    `- Borradores pendientes: ${resumen.borradores.pendientes} · a revisar a mano: ${resumen.borradores.revisar_mano} · bloqueados: ${resumen.borradores.bloqueados} · en sustitución: ${resumen.borradores.en_sustitucion}`,
    `- Aplazados: ${resumen.aplazadas.activas} en espera, ${resumen.aplazadas.vencidas_listas} listos para reintentar`,
    `- Backoff «sin torrent»: ${resumen.sin_torrent.activos} activos, ${resumen.sin_torrent.vencidos_listos} vencidos listos`,
    '',
    '## Cupo UMBRA',
    resumen.cupo.activo
      ? `- En pausa hasta ${resumen.cupo.hasta} (${formatearEspera(resumen.cupo.restanteMs)} restantes; ${resumen.cupo.motivo})`
      : '- Sin pausa de cupo activa: listo para ejecutar.',
    ...(resumen.cupo.servidor?.conocido
      ? [`- UMBRA declaró ${resumen.cupo.servidor.restante} llamada(s) restantes${resumen.cupo.servidor.limite ? ` de ${resumen.cupo.servidor.limite}` : ''}; la ventana se renueva el ${resumen.cupo.servidor.reset}${resumen.cupo.servidor.agotado ? ' (la tanda se salta hasta entonces)' : ''}.`]
      : []),
    ...(resumen.cupo.servidor?.restante !== null && !resumen.cupo.servidor?.conocido
      ? [`- Cupo guardado del sitio: ${resumen.cupo.servidor.restante} llamada(s); ${resumen.cupo.servidor.motivo || 'no se aplica'}.`]
      : []),
    '',
    '## Caché Pro',
    `- Obras: ${resumen.cache.obras} · Inspecciones: ${resumen.cache.inspecciones} · Duplicados: ${resumen.cache.duplicados} · SinTorrent activos: ${resumen.cache.sinTorrent} · Audio: ${resumen.cache.audio} · Rescates: ${resumen.cache.rescates} (ahorros: ${resumen.cache.aciertos})`,
    '',
    '## Proveedores y diagnóstico',
    `- Tandas registradas: ${resumen.telemetria.totales.tandas} · API llamadas: ${resumen.telemetria.totales.llamadasApi} · Ahorros caché: ${resumen.telemetria.totales.ahorrosCache} · Golpes 429: ${resumen.telemetria.totales.golpes429}`,
    `- Cuello de botella: ${resumen.telemetria.cuelloDeBotella?.motivo ? `${resumen.telemetria.cuelloDeBotella.motivo} (${Math.round(resumen.telemetria.cuelloDeBotella.proporcion * 100)}%) — ` : ''}${resumen.telemetria.cuelloDeBotella?.consejo || 'sin datos'}`
  ];

  const rk = resumen.telemetria.ranking || [];
  if (rk.length) {
    lineas.push('- Ranking de proveedores:');
    for (const p of rk.slice(0, 8)) {
      lineas.push(`  · ${p.nombre}: ${Math.round((p.tasaEspanol || 0) * 100)}% español · ${p.exitos} éxitos / ${p.fallos} fallos (${p.busquedas} búsquedas)`);
    }
  }
  const debiles = resumen.telemetria.debiles || [];
  if (debiles.length) {
    lineas.push(`- Proveedores débiles (fallos repetidos): ${debiles.join(', ')}`);
  }
  if (resumen.aplazadas.proximas.length) {
    lineas.push('', '## Próximos reintentos de aplazados');
    for (const item of resumen.aplazadas.proximas.slice(0, 8)) {
      lineas.push(`- ${item.clave} (en ${item.vuelve_en_dias} d)`);
    }
  }
  lineas.push('');
  return lineas.join('\n');
}

export function limpiarSinTorrent(estadoObj = {}) {
  const copia = { ...estadoObj, cache: { ...(estadoObj.cache || {}) } };
  const borrados = Object.keys(copia.cache.sinTorrent || {}).length;
  copia.cache.sinTorrent = {};
  return { estado: copia, borrados };
}

export function reanudarCupo(estadoObj = {}) {
  const copia = { ...estadoObj, cupo_hasta: null, cupo_motivo: '' };
  // También el cupo que el sitio declaró: si era un dato viejo o mal leído,
  // dejaría la tanda siguiente recortada (o saltada) sin motivo.
  for (const campo of ['cupo_restante', 'cupo_limite', 'cupo_reset']) delete copia[campo];
  return { estado: copia };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.includes('--ayuda')) {
    console.log('Uso: node scripts/umbra-estado.js [--json] [--estado .umbra-estado.json] [--limpiar-sin-torrent] [--reanudar-cupo]');
    process.exit(0);
  }
  const idxEstado = args.indexOf('--estado');
  const ruta = idxEstado >= 0 && args[idxEstado + 1] ? args[idxEstado + 1] : (process.env.UMBRA_ESTADO || '.umbra-estado.json');
  const texto = existsSync(ruta) ? readFileSync(ruta, 'utf8') : '';
  let estadoObj = leerEstadoObj(texto);

  if (args.includes('--limpiar-sin-torrent')) {
    const { estado, borrados } = limpiarSinTorrent(estadoObj);
    writeFileSync(ruta, JSON.stringify(estado, null, 2));
    console.log(`Se han limpiado ${borrados} entrada(s) de backoff «sin torrent» en ${ruta}.`);
    process.exit(0);
  }
  if (args.includes('--reanudar-cupo')) {
    const { estado } = reanudarCupo(estadoObj);
    writeFileSync(ruta, JSON.stringify(estado, null, 2));
    console.log(`Se ha levantado la pausa de cupo en ${ruta}.`);
    process.exit(0);
  }

  const resumen = resumirEstadoUmbra(estadoObj);
  if (args.includes('--json')) {
    console.log(JSON.stringify(resumen, null, 2));
  } else {
    console.log(formatearEstadoTexto(resumen));
  }
}
