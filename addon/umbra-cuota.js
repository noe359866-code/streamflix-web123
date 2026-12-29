/**
 * Gobernador de cupo y ritmo adaptativo para la API de UMBRA.
 *
 * En las ejecuciones reales (PR #80, dic. 2026) UMBRA devolvió 429 con
 * `Retry-After` de 22–23 horas nada más empezar el primer título, cortando 149
 * títulos seguidos. Las causas eran:
 *   - Sin persistir `cupo_hasta`: la siguiente tanda volvía a chocar contra el 429.
 *   - Sin presupuesto por tanda: el barrido de borradores quemaba el cupo
 *     recorriendo páginas de `/api/aportes` antes de crear aportes nuevos.
 *   - Sin reutilizar sesión/CSRF ni respetar `X-RateLimit-*` ni ritmo entre llamadas.
 *
 * Este módulo es puro y recibe `now`/`sleep`/`state` para probarlo sin esperas reales.
 */

const CATEGORIAS = ['sesion', 'catalogo', 'inspeccion', 'borradores', 'escritura'];
const DEFAULT_PRESUPUESTO = {
  escritura: 0.45,
  catalogo: 0.28,
  inspeccion: 0.20,
  borradores: 0.07,
  sesion: 0.10
};
const MARGEN_COOLDOWN_MS = 120_000;
// Reserva mínima de llamadas que nunca se gastan: si el sitio dice que quedan
// pocas, se para antes de provocar el 429.
const RESERVA_MINIMA = 5;
// Una ventana de cupo de más de una semana no es creíble: se ignora el `reset`
// antes que quedarse una semana sin aportar por un dato mal leído.
const VENTANA_MAXIMA_MS = 7 * 86_400_000;
// Menos de esto no merece saltarse la tanda: se sondea y se espera al 429.
const MARGEN_SALTO_MS = 10 * 60_000;

const numPos = (valor, fallback) => {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Qué categoría del presupuesto consume una llamada a UMBRA.
 *
 * Antes se clasificaba solo por ruta, así que `POST /api/aportes` (crear el
 * borrador), `PUT /api/aportes/<id>` (guardarlo) y `DELETE` caían en
 * `borradores` —el cubo más pequeño, reservado al barrido—: las escrituras se
 * comían el presupuesto del barrido y el informe culpaba a la categoría
 * equivocada. La comprobación de duplicados tampoco es una escritura: valida la
 * fuente antes de gastar el aporte.
 */
export function categoriaDeLlamada(pathname, method = 'GET') {
  const ruta = String(pathname || '');
  const verbo = String(method || 'GET').toUpperCase();
  if (ruta === '/aportar' || ruta === '/api/sesion' || ruta.includes('/sesion')) return 'sesion';
  const soloApunte = ruta === '/api/aportes' || /^\/api\/aportes\/\d+$/.test(ruta);
  if (/\/submit$/.test(ruta)) return 'escritura';
  if (soloApunte && verbo !== 'GET' && verbo !== 'HEAD') return 'escritura';
  if (ruta.includes('/fuente/verificar') || ruta.includes('/torrent/trabajos') || ruta.includes('/torrent/inspecciones') || ruta.includes('/duplicados')) return 'inspeccion';
  if (soloApunte) return 'borradores';
  return 'catalogo';
}

/**
 * Normaliza `X-RateLimit-Reset` a milisegundos. El sitio puede mandar una fecha
 * ISO, una marca epoch (segundos o milisegundos) o los segundos que faltan.
 */
export function normalizarReset(valor, now = Date.now()) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  const texto = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(texto)) {
    const ms = Date.parse(texto);
    return Number.isFinite(ms) ? ms : null;
  }
  const n = Number(texto);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n > 1e12) return Math.round(n); // epoch en milisegundos
  if (n > 1e9) return Math.round(n * 1000); // epoch en segundos
  return Math.round(now + n * 1000); // segundos que faltan
}

/**
 * Lee el cupo que UMBRA declaró en la tanda anterior (`cupo_restante`,
 * `cupo_limite`, `cupo_reset` de `.umbra-estado.json`) y calcula el presupuesto
 * de esta tanda.
 *
 * Antes esas cabeceras solo vivían en memoria: cada ejecución volvía a empezar
 * con sus 220 llamadas aunque el sitio acabara de decir que quedaban cuatro, y
 * el 429 llegaba a mitad de tanda. Ahora el presupuesto se recorta al cupo
 * declarado menos una reserva, y si no queda nada se salta la tanda hasta que
 * el sitio renueve la ventana.
 */
export function cupoDelServidor(raw, now = Date.now(), { maxLlamadas = 220, reserva = null } = {}) {
  const tope = Math.max(10, Math.floor(numPos(maxLlamadas, 220)));
  const limiteNum = Number(raw?.cupo_limite);
  const limite = Number.isFinite(limiteNum) && limiteNum > 0 ? Math.floor(limiteNum) : null;
  const resetMs = normalizarReset(raw?.cupo_reset, now);
  const base = {
    conocido: false, restante: null, limite,
    reset: resetMs !== null ? new Date(resetMs).toISOString() : null,
    reserva: 0, presupuesto: null, agotado: false, hasta: null, motivo: ''
  };
  const crudo = raw?.cupo_restante;
  const restanteNum = Number(crudo);
  if (crudo === null || crudo === undefined || String(crudo).trim() === '' || !Number.isFinite(restanteNum) || restanteNum < 0) return base;
  const restante = Math.floor(restanteNum);
  // Sin fecha de renovación no se puede saber si el dato sigue vigente (y los
  // estados de versiones anteriores guardaban `cupo_restante: 0` por un fallo
  // de lectura de cabeceras): se informa, pero no se recorta la tanda.
  if (resetMs === null) return { ...base, restante, motivo: 'sin fecha de renovación del cupo' };
  // La ventana ya se renovó: el dato guardado no dice nada del cupo de ahora.
  if (resetMs <= now) {
    return { ...base, conocido: false, restante, motivo: 'la ventana de cupo guardada ya venció' };
  }
  if (resetMs - now > VENTANA_MAXIMA_MS) {
    return { ...base, conocido: false, restante, motivo: 'la ventana de cupo declarada no es creíble' };
  }
  const reservaPedida = reserva === null || reserva === undefined || String(reserva).trim() === '' ? NaN : Number(reserva);
  const reservaFinal = Number.isFinite(reservaPedida)
    ? Math.max(0, Math.floor(reservaPedida))
    : Math.max(RESERVA_MINIMA, Math.floor(tope * 0.1));
  const disponible = Math.max(0, restante - reservaFinal);
  // Si la ventana se renueva enseguida, no se salta la tanda: se sondea con lo
  // mínimo y el propio 429 se encarga de esperar la renovación.
  const agotado = disponible <= 0 && resetMs - now > MARGEN_SALTO_MS;
  const presupuesto = agotado ? 0 : disponible > 0 ? Math.min(tope, disponible) : Math.min(tope, RESERVA_MINIMA);
  return {
    conocido: true,
    restante,
    limite,
    reset: new Date(resetMs).toISOString(),
    reserva: reservaFinal,
    presupuesto,
    agotado,
    hasta: agotado ? new Date(resetMs).toISOString() : null,
    motivo: agotado ? `UMBRA declaró ${restante} llamada(s) restantes: la tanda espera a que renueve la ventana de cupo` : ''
  };
}

/** ¿El estado persistido indica que UMBRA pidió esperar hasta una fecha futura? */
export function estadoCooldown(raw, now = Date.now()) {
  const hastaMs = Date.parse(raw?.cupo_hasta || '');
  if (!Number.isFinite(hastaMs) || hastaMs <= now) {
    return { activo: false, hasta: null, restanteMs: 0, motivo: '' };
  }
  return {
    activo: true,
    hasta: new Date(hastaMs).toISOString(),
    restanteMs: hastaMs - now,
    motivo: String(raw?.cupo_motivo || 'cupo de UMBRA agotado')
  };
}

/** ¿Debe saltarse la tanda por estar aún dentro de la ventana de `Retry-After`? */
export function debeSaltarPorCooldown(raw, now = Date.now(), { forzar = false, margenMs = MARGEN_COOLDOWN_MS } = {}) {
  if (forzar) return { saltar: false, cooldown: estadoCooldown(raw, now) };
  const estado = estadoCooldown(raw, now);
  return { saltar: estado.activo && estado.restanteMs > margenMs, cooldown: estado };
}

/** Formato legible en español para esperas de cupo (minutos u horas). */
export function formatearEspera(ms) {
  const totalMs = Math.max(0, Number(ms) || 0);
  if (totalMs >= 5_400_000) {
    const horas = Math.round(totalMs / 3_600_000);
    return `${horas} h`;
  }
  const mins = Math.max(1, Math.ceil(totalMs / 60_000));
  return `${mins} min`;
}

/**
 * Crea el gobernador de cupo para una tanda.
 * Mantiene contadores por categoría, lee `X-RateLimit-*`, aplica pausas
 * adaptativas y recuerca `cupo_hasta` en el objeto `state`.
 */
export function crearGobernadorCuota({
  maxLlamadas = 220,
  porcentajes = DEFAULT_PRESUPUESTO,
  minPausaMs = 250,
  maxPausaMs = 1200,
  state = {},
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  reservaServidor = null
} = {}) {
  const limite = Math.max(10, Math.floor(numPos(maxLlamadas, 220)));
  const usados = Object.fromEntries(CATEGORIAS.map(cat => [cat, 0]));
  const topes = Object.fromEntries(CATEGORIAS.map(cat => [cat, Math.max(cat === 'sesion' ? 6 : 10, Math.floor(limite * (porcentajes[cat] ?? 0.2)))]));
  const reservaPedida = reservaServidor === null || reservaServidor === undefined || String(reservaServidor).trim() === '' ? NaN : Number(reservaServidor);
  const reserva = Number.isFinite(reservaPedida)
    ? Math.max(0, Math.floor(reservaPedida))
    : Math.max(RESERVA_MINIMA, Math.floor(limite * 0.1));
  let total = 0;
  let ahorradasCache = 0;
  // Se arranca con el cupo que el sitio declaró en la tanda anterior (si la
  // ventana sigue vigente): así la tanda no vuelve a gastar lo que ya no hay.
  const inicial = cupoDelServidor(state, now(), { maxLlamadas: limite, reserva });
  let cupoRestante = inicial.conocido ? inicial.restante : null;
  let cupoLimite = inicial.conocido ? inicial.limite : null;
  let cupoReset = inicial.conocido && inicial.reset ? Date.parse(inicial.reset) : null;
  let cupoHastaMs = Date.parse(state?.cupo_hasta || '') || 0;
  let cupoMotivo = String(state?.cupo_motivo || '');
  let ultimo429Ms = 0;

  const normalizarCat = cat => (CATEGORIAS.includes(cat) ? cat : 'catalogo');
  // El cupo del sitio se renueva en menos de lo que duraría la pausa: no
  // conviene cortar la tanda, solo ir más despacio.
  const ventanaCorta = () => cupoReset !== null && cupoReset - now() <= MARGEN_SALTO_MS;

  return {
    limite,
    topes,
    enCooldown() {
      const actual = now();
      if (cupoHastaMs > actual) {
        return { activo: true, hasta: new Date(cupoHastaMs).toISOString(), restanteMs: cupoHastaMs - actual, motivo: cupoMotivo };
      }
      return { activo: false, hasta: null, restanteMs: 0, motivo: '' };
    },
    limpiarCooldown() {
      cupoHastaMs = 0;
      cupoMotivo = '';
      if (state && typeof state === 'object') {
        delete state.cupo_hasta;
        delete state.cupo_motivo;
      }
    },
    registrar429(retryAfterMs, motivo = 'UMBRA pidió esperar por límite de peticiones (429)') {
      const espera = Math.max(30_000, Number(retryAfterMs) || 60_000);
      const actual = now();
      ultimo429Ms = espera;
      cupoHastaMs = Math.max(cupoHastaMs, actual + espera);
      cupoMotivo = String(motivo || 'cupo agotado');
      if (state && typeof state === 'object') {
        state.cupo_hasta = new Date(cupoHastaMs).toISOString();
        state.cupo_motivo = cupoMotivo;
      }
      cupoRestante = 0;
      return { esperaMs: espera, hasta: new Date(cupoHastaMs).toISOString() };
    },
    registrarLlamada(categoria = 'catalogo', rateLimit = null) {
      const cat = normalizarCat(categoria);
      usados[cat] += 1;
      total += 1;
      if (rateLimit && typeof rateLimit === 'object') {
        if (Number.isFinite(rateLimit.remaining)) cupoRestante = rateLimit.remaining;
        if (Number.isFinite(rateLimit.limit)) cupoLimite = rateLimit.limit;
        const reset = normalizarReset(rateLimit.reset, now());
        if (reset !== null) cupoReset = reset;
      }
      // Si el sitio confirma margen sano de nuevo, se limpia un cooldown vencido.
      if (cupoRestante !== null && cupoRestante > 0 && cupoHastaMs && cupoHastaMs <= now()) {
        cupoHastaMs = 0;
        cupoMotivo = '';
        if (state && typeof state === 'object') {
          delete state.cupo_hasta;
          delete state.cupo_motivo;
        }
      }
      return total;
    },
    registrarAhorroCache(n = 1) {
      ahorradasCache += Math.max(1, Number(n) || 1);
    },
    /** ¿Queda presupuesto global, del sitio y de esta categoría? */
    hayPresupuesto(categoria = 'catalogo', { prioridad = false } = {}) {
      if (total >= limite) return false;
      // Lo que el sitio declara manda: si quedan menos llamadas que la reserva,
      // se corta aquí en vez de esperar el 429 a mitad de un título. Con una
      // ventana que se renueva en minutos se sigue: el 429 trae la espera.
      if (cupoRestante !== null && cupoRestante <= reserva && !ventanaCorta()) return false;
      if (prioridad || categoria === 'escritura' || categoria === 'sesion') return true;
      const cat = normalizarCat(categoria);
      // Si sobra más del 35 % del total, se permite flexibilidad entre categorías no críticas.
      if (limite - total > Math.floor(limite * 0.35)) return true;
      return usados[cat] < topes[cat];
    },
    /** Espera adaptativa antes de la siguiente llamada a UMBRA según el margen disponible. */
    async esperarTurno(categoria = 'catalogo') {
      const cat = normalizarCat(categoria);
      if (cat === 'sesion' && usados.sesion <= 2) return 0;
      let pausa = minPausaMs;
      if (cupoRestante !== null) {
        if (cupoRestante <= 5) pausa = maxPausaMs * 2;
        else if (cupoRestante <= 15) pausa = maxPausaMs;
        else if (cupoRestante >= 60) pausa = Math.floor(minPausaMs * 0.5);
      }
      if (ultimo429Ms > 0 && now() - (cupoHastaMs - ultimo429Ms) < 60_000) {
        pausa = Math.max(pausa, maxPausaMs);
      }
      pausa = Math.max(0, Math.min(maxPausaMs * 2, pausa));
      if (pausa > 0) await sleep(pausa);
      return pausa;
    },
    /**
     * Por qué `hayPresupuesto` dice que no: `tanda` (presupuesto del aportador),
     * `servidor` (cupo declarado por UMBRA) o `''` si aún queda.
     */
    motivoSinPresupuesto() {
      if (cupoRestante !== null && cupoRestante <= reserva && !ventanaCorta()) return 'servidor';
      if (total >= limite) return 'tanda';
      return '';
    },
    /** Cupo del sitio tal como quedó al final de la tanda, para `.umbra-estado.json`. */
    serializarServidor() {
      const datos = {
        ...(cupoRestante !== null ? { cupo_restante: cupoRestante } : {}),
        ...(cupoLimite !== null ? { cupo_limite: cupoLimite } : {}),
        ...(cupoReset !== null ? { cupo_reset: new Date(cupoReset).toISOString() } : {})
      };
      if (state && typeof state === 'object') Object.assign(state, datos);
      return datos;
    },
    resumen() {
      return {
        llamadas: total,
        limite,
        reserva_servidor: reserva,
        porCategoria: { ...usados },
        ahorradasCache,
        cupoRestante,
        cupoLimite,
        cupoReset: cupoReset !== null ? new Date(cupoReset).toISOString() : null,
        cupoHasta: cupoHastaMs > now() ? new Date(cupoHastaMs).toISOString() : null,
        enCooldown: cupoHastaMs > now(),
        ...(this.motivoSinPresupuesto() ? { agotado_por: this.motivoSinPresupuesto() } : {})
      };
    }
  };
}
