/**
 * Control de errores «de tamaño industrial»: clasificar, reintentar solo lo que
 * se puede reintentar, no gastar la tanda en fallos repetidos y contarlo.
 *
 * `apiRequest` ya reintenta GET y 5xx; esto va por encima y añade lo que faltaba:
 *   - una clase por error (`red`, `timeout`, `sitio`, `sesion`, `cupo`,
 *     `validacion`, `duplicado`, `upstream`, `desconocido`) para decidir y contar;
 *   - reintentos con espera exponencial y desfase aleatorio, solo cuando la
 *     operación es repetible (crear borrador con `request_key`, consultar, enviar);
 *   - un presupuesto por clase y total: al agotarse, la tanda se cierra en orden
 *     en vez de encadenar 30 timeouts de 180 s;
 *   - un resumen agrupado para el informe del PR.
 */

export const CLASES = Object.freeze([
  'red', 'timeout', 'sitio', 'sesion', 'cupo', 'validacion', 'duplicado', 'upstream', 'desconocido'
]);

const MENSAJES = Object.freeze({
  red: 'fallo de red',
  timeout: 'tiempo agotado',
  sitio: 'error del sitio (5xx o Cloudflare)',
  sesion: 'sesión caducada',
  cupo: 'cupo o límite de peticiones',
  validacion: 'payload rechazado por validación',
  duplicado: 'duplicado',
  upstream: 'la fuente externa no respondió',
  desconocido: 'error no clasificado'
});

/** Clase, si se puede repetir y qué hacer con la tanda. */
export function clasificarError(error) {
  const status = Number(error?.status) || 0;
  const texto = [error?.message, error?.serverMessage, error?.code].filter(Boolean).join(' ').toLowerCase();
  const base = { status, mensaje: String(error?.message || '').slice(0, 300) };
  if (error?.session || status === 401 || status === 403 && /sesi[oó]n/i.test(texto) || /sesión no es válida/.test(texto)) {
    return { ...base, clase: 'sesion', reintentable: false, cortaTanda: true };
  }
  if (error?.cf || /cloudflare|reto anti-bot/.test(texto)) return { ...base, clase: 'sitio', reintentable: true, cortaTanda: true, esperaMs: 60_000 };
  if (status === 429 || error?.retryAfterMs || /cupo|l[ií]mite de peticiones|too many requests/.test(texto)) {
    return { ...base, clase: 'cupo', reintentable: false, cortaTanda: true, esperaMs: Number(error?.retryAfterMs) || 60_000 };
  }
  if (status === 409 || /duplicad|duplicate/.test(texto)) return { ...base, clase: 'duplicado', reintentable: false, cortaTanda: false };
  if (status === 400 || status === 422) return { ...base, clase: 'validacion', reintentable: false, cortaTanda: false };
  if (status >= 500) return { ...base, clase: 'sitio', reintentable: true, cortaTanda: false, esperaMs: 2_000 };
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || /timed? ?out|timeout|abort/i.test(texto)) {
    return { ...base, clase: 'timeout', reintentable: true, cortaTanda: false, esperaMs: 1_500 };
  }
  if (/fetch failed|network|econn|enotfound|socket|other side closed|eof/i.test(texto)) {
    return { ...base, clase: 'red', reintentable: true, cortaTanda: false, esperaMs: 1_000 };
  }
  if (/no respondi|no devolvi|fuente|provider|addon/i.test(texto)) return { ...base, clase: 'upstream', reintentable: true, cortaTanda: false, esperaMs: 500 };
  return { ...base, clase: 'desconocido', reintentable: false, cortaTanda: false };
}

/**
 * Reintenta `fn` con espera exponencial y desfase aleatorio mientras el error sea
 * repetible. Devuelve el resultado o relanza el último error (con `.intentos`).
 */
export async function reintentar(fn, {
  intentos = 3, baseMs = 600, maxMs = 15_000, factor = 2, desfase = 0.35,
  dormir = ms => new Promise(resolve => setTimeout(resolve, ms)),
  puedeReintentar = error => clasificarError(error).reintentable,
  alReintentar = null
} = {}) {
  let ultimo = null;
  for (let intento = 1; intento <= Math.max(1, intentos); intento += 1) {
    try {
      return await fn(intento);
    } catch (error) {
      ultimo = error;
      if (intento >= intentos || !puedeReintentar(error)) break;
      const clase = clasificarError(error);
      const espera = Math.min(maxMs, Math.max(baseMs, clase.esperaMs || baseMs) * factor ** (intento - 1));
      const conDesfase = Math.round(espera * (1 - desfase + Math.random() * desfase * 2));
      if (typeof alReintentar === 'function') alReintentar({ intento, espera: conDesfase, error, clase });
      await dormir(conDesfase);
    }
  }
  if (ultimo && typeof ultimo === 'object') ultimo.intentos = Math.max(1, intentos);
  throw ultimo;
}

/**
 * Presupuesto de fallos: cuántos se toleran por clase y en total antes de cerrar
 * la tanda. Sin esto, un sitio caído se lleva por delante 150 minutos de cron.
 */
export function crearPresupuestoErrores({ maxPorClase = {}, maxTotal = 12 } = {}) {
  const porClase = new Map();
  let total = 0;
  const registros = [];
  return {
    anotar(errorOClase, contexto = '') {
      const clase = typeof errorOClase === 'string' ? errorOClase : clasificarError(errorOClase).clase;
      porClase.set(clase, (porClase.get(clase) || 0) + 1);
      total += 1;
      registros.push({ clase, contexto: String(contexto || '').slice(0, 120) });
      return clase;
    },
    agotado(clase = null) {
      if (total >= maxTotal) return true;
      const limiteDe = nombre => (maxPorClase[nombre] != null ? (porClase.get(nombre) || 0) >= maxPorClase[nombre] : false);
      if (clase != null) return limiteDe(clase);
      // Una sesión inválida o el cupo agotado bastan con uno: no se insiste.
      if ((porClase.get('sesion') || 0) >= 1) return true;
      if ((porClase.get('cupo') || 0) >= 1) return true;
      // Cualquier clase que llegue a su tope también cierra la tanda.
      return Object.keys(maxPorClase).some(nombre => limiteDe(nombre));
    },
    get total() { return total; },
    clases() { return Object.fromEntries([...porClase.entries()].sort((a, b) => b[1] - a[1])); },
    registros() { return registros.slice(); },
    resumen({ max = 8 } = {}) {
      if (!total) return null;
      return {
        total,
        por_clase: this.clases(),
        muestra: registros.slice(-max).reverse()
      };
    }
  };
}

/** Texto para el informe: «red 3 · timeout 2 · validación 1». */
export function describirErrores(resumen) {
  if (!resumen || !resumen.total) return '';
  const partes = Object.entries(resumen.por_clase || {}).map(([clase, cuantos]) => `${MENSAJES[clase] || clase} ${cuantos}`);
  return `${resumen.total} fallo(s): ${partes.join(' · ')}`;
}
