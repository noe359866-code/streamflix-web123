/**
 * Telemetría persistente, ranking de proveedores y diagnóstico de cuellos de botella.
 *
 * Guarda un historial compacto (últimas 20 tandas y agregados de los últimos 30 días)
 * dentro de `.umbra-estado.json` sin datos sensibles, para que cada tanda sea más
 * inteligente que la anterior y el operador sepa exactamente qué funciona y qué falla.
 */

const MAX_TANDAS = 20;
const MAX_MOTIVOS = 30;

const limpio = (txt, max = 120) => String(txt ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function leerTelemetria(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    version: 1,
    actualizado: String(data.actualizado || ''),
    totales: {
      tandas: Number(data.totales?.tandas) || 0,
      enviados: Number(data.totales?.enviados) || 0,
      borradores: Number(data.totales?.borradores) || 0,
      borradoresEnviados: Number(data.totales?.borradoresEnviados) || 0,
      borradoresPurgados: Number(data.totales?.borradoresPurgados) || 0,
      omitidos: Number(data.totales?.omitidos) || 0,
      errores: Number(data.totales?.errores) || 0,
      llamadasApi: Number(data.totales?.llamadasApi) || 0,
      ahorrosCache: Number(data.totales?.ahorrosCache) || 0,
      golpes429: Number(data.totales?.golpes429) || 0
    },
    motivos: data.motivos && typeof data.motivos === 'object' ? { ...data.motivos } : {},
    fuentes: data.fuentes && typeof data.fuentes === 'object' ? { ...data.fuentes } : {},
    tandas: Array.isArray(data.tandas) ? data.tandas.filter(item => item && typeof item === 'object').slice(-MAX_TANDAS) : []
  };
}

export function crearTelemetria({ raw = null, now = Date.now } = {}) {
  const datos = leerTelemetria(raw);
  let tandaActual = {
    inicio: new Date(now()).toISOString(),
    enviados: 0,
    borradores: 0,
    omitidos: 0,
    errores: 0,
    motivos: {},
    porOrigen: {}
  };

  return {
    registrarFuente(nombre, { busquedas = 0, espanol = 0, completo = 0, fallo = 0, exito = 0 } = {}) {
      const id = limpio(nombre, 40).toLowerCase();
      if (!id) return;
      const prev = datos.fuentes[id] || { nombre: limpio(nombre, 40), busquedas: 0, aciertosEspanol: 0, aprobables: 0, exitos: 0, fallos: 0, rachaFallos: 0, ultimoExito: null };
      prev.nombre = limpio(nombre, 40) || prev.nombre;
      prev.busquedas += Number(busquedas) || 0;
      prev.aciertosEspanol += Number(espanol) || 0;
      prev.aprobables += Number(completo) || 0;
      prev.exitos += Number(exito) || 0;
      prev.fallos += Number(fallo) || 0;
      if (exito > 0 || espanol > 0) {
        prev.rachaFallos = 0;
        prev.ultimoExito = new Date(now()).toISOString();
      } else if (fallo > 0) {
        prev.rachaFallos = (Number(prev.rachaFallos) || 0) + Number(fallo);
      }
      datos.fuentes[id] = prev;
    },

    registrarResultado({ origen = 'auto', enviado = false, borrador = false, omitido = false, error = false, motivo = '' } = {}) {
      const origenKey = limpio(origen || 'otro', 24);
      tandaActual.porOrigen[origenKey] = (tandaActual.porOrigen[origenKey] || 0) + 1;
      if (enviado) {
        tandaActual.enviados += 1;
        datos.totales.enviados += 1;
      } else if (borrador) {
        tandaActual.borradores += 1;
        datos.totales.borradores += 1;
      } else if (error) {
        tandaActual.errores += 1;
        datos.totales.errores += 1;
      } else if (omitido) {
        tandaActual.omitidos += 1;
        datos.totales.omitidos += 1;
      }
      const m = limpio(motivo, 48);
      if (m) {
        tandaActual.motivos[m] = (tandaActual.motivos[m] || 0) + 1;
        datos.motivos[m] = (Number(datos.motivos[m]) || 0) + 1;
      }
    },

    registrarFinTanda({ duracionMs = 0, apiLlamadas = 0, ahorrosCache = 0, cupoHit = false, sesionOk = true, borradoresEnviados = 0, borradoresPurgados = 0 } = {}) {
      const finIso = new Date(now()).toISOString();
      datos.actualizado = finIso;
      datos.totales.tandas += 1;
      datos.totales.borradoresEnviados += Number(borradoresEnviados) || 0;
      datos.totales.borradoresPurgados += Number(borradoresPurgados) || 0;
      datos.totales.llamadasApi += Number(apiLlamadas) || 0;
      datos.totales.ahorrosCache += Number(ahorrosCache) || 0;
      if (cupoHit) datos.totales.golpes429 += 1;
      const resumen = {
        inicio: tandaActual.inicio,
        fin: finIso,
        duracion_s: Math.max(0, Math.round((Number(duracionMs) || 0) / 1000)),
        enviados: tandaActual.enviados,
        borradores: tandaActual.borradores,
        borradores_enviados: Number(borradoresEnviados) || 0,
        borradores_purgados: Number(borradoresPurgados) || 0,
        omitidos: tandaActual.omitidos,
        errores: tandaActual.errores,
        api_llamadas: Number(apiLlamadas) || 0,
        ahorros_cache: Number(ahorrosCache) || 0,
        cupo_429: Boolean(cupoHit),
        sesion_ok: Boolean(sesionOk),
        motivos: Object.fromEntries(Object.entries(tandaActual.motivos).slice(0, MAX_MOTIVOS)),
        por_origen: tandaActual.porOrigen
      };
      datos.tandas.push(resumen);
      datos.tandas = datos.tandas.slice(-MAX_TANDAS);
      // Limitar claves de motivos para no crecer indefinidamente
      if (Object.keys(datos.motivos).length > MAX_MOTIVOS) {
        datos.motivos = Object.fromEntries(Object.entries(datos.motivos).sort((a, b) => b[1] - a[1]).slice(0, MAX_MOTIVOS));
      }
      return resumen;
    },

    rankingProveedores() {
      return Object.values(datos.fuentes)
        .map(item => {
          const tasa = item.busquedas > 0 ? item.aciertosEspanol / item.busquedas : 0;
          const fiabilidad = item.busquedas > 0 ? Math.max(0, 1 - item.fallos / item.busquedas) : 1;
          return { ...item, tasaEspanol: Number(tasa.toFixed(3)), fiabilidad: Number(fiabilidad.toFixed(3)) };
        })
        .sort((a, b) => (b.aprobables * 4 + b.aciertosEspanol * 2 + b.fiabilidad * 10) - (a.aprobables * 4 + a.aciertosEspanol * 2 + a.fiabilidad * 10));
    },

    proveedoresDebiles({ minFallos = 5, maxTasa = 0.02 } = {}) {
      return Object.values(datos.fuentes)
        .filter(item => item.fallos >= minFallos && (item.busquedas === 0 || item.aciertosEspanol / item.busquedas <= maxTasa))
        .map(item => item.nombre);
    },

    cuelloDeBotella() {
      const recientes = datos.tandas.slice(-6);
      if (!recientes.length && !Object.keys(datos.motivos).length) return { motivo: null, proporcion: 0, consejo: 'Aún no hay suficientes datos: ejecuta una primera tanda.' };
      const cuenta = {};
      for (const t of recientes) {
        for (const [k, v] of Object.entries(t.motivos || {})) cuenta[k] = (cuenta[k] || 0) + Number(v);
      }
      const fuente = Object.keys(cuenta).length ? cuenta : datos.motivos;
      const total = Object.values(fuente).reduce((a, b) => a + Number(b), 0);
      if (!total) return { motivo: null, proporcion: 0, consejo: 'Sin bloqueos relevantes en las últimas tandas.' };
      const [top, veces] = Object.entries(fuente).sort((a, b) => b[1] - a[1])[0];
      const consejos = {
        sin_fuente: 'La mayoría de títulos no tienen torrent español en 1080p/4K. Activa descubrimiento inteligente o añade títulos concretos en aportes.txt.',
        sin_idioma: 'Hay torrents pero sin español confirmado. Activa UMBRA_REMUXDB=1 y comprueba la clave de TorrentClaw.',
        sin_origen: 'Falta deducir WEB-DL / Blu-ray. Activa RemuxDB (ya viene activo) para identificar copias por duración.',
        sin_ficha: 'No se encuentra la ficha en UMBRA. Revisa el rango de años o usa búsqueda bilingüe.',
        duplicado: 'UMBRA ya tiene muchas versiones populares. Sube el cursor del catálogo o usa UMBRA_DESCUBRIR=smart para ir a estrenos recientes y nicho.',
        limite: 'UMBRA está aplicando límite de peticiones (429). El gobernador de cupo espacia llamadas y respeta el tiempo de espera automáticamente.',
        sesion: 'La cookie de UMBRA caducó o fue cerrada. Copia una cookie nueva en UMBRA_COOKIE.',
        grabacion_cine: 'Solo aparecen grabaciones de cine de títulos aún en cartelera: prioriza títulos ya disponibles en streaming o Blu-ray.'
      };
      return {
        motivo: top,
        veces,
        proporcion: Number((veces / total).toFixed(3)),
        consejo: consejos[top] || `El motivo más frecuente es «${top}»: revisa el informe detallado.`
      };
    },

    resumen() {
      return {
        totales: { ...datos.totales },
        ranking: this.rankingProveedores().slice(0, 10),
        cuelloDeBotella: this.cuelloDeBotella(),
        ultimasTandas: datos.tandas.slice(-5)
      };
    },

    serializar() {
      return {
        version: 1,
        actualizado: datos.actualizado || new Date(now()).toISOString(),
        totales: { ...datos.totales },
        motivos: { ...datos.motivos },
        fuentes: { ...datos.fuentes },
        tandas: datos.tandas.slice(-MAX_TANDAS)
      };
    }
  };
}
