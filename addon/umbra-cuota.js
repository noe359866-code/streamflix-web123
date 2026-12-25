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

const numPos = (valor, fallback) => {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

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
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  const limite = Math.max(10, Math.floor(numPos(maxLlamadas, 220)));
  const usados = Object.fromEntries(CATEGORIAS.map(cat => [cat, 0]));
  const topes = Object.fromEntries(CATEGORIAS.map(cat => [cat, Math.max(cat === 'sesion' ? 6 : 10, Math.floor(limite * (porcentajes[cat] ?? 0.2)))]));
  let total = 0;
  let ahorradasCache = 0;
  let cupoRestante = null;
  let cupoLimite = null;
  let cupoReset = null;
  let cupoHastaMs = Date.parse(state?.cupo_hasta || '') || 0;
  let cupoMotivo = String(state?.cupo_motivo || '');
  let ultimo429Ms = 0;

  const normalizarCat = cat => (CATEGORIAS.includes(cat) ? cat : 'catalogo');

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
        if (Number.isFinite(rateLimit.reset)) cupoReset = rateLimit.reset;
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
    /** ¿Queda presupuesto global y de esta categoría? */
    hayPresupuesto(categoria = 'catalogo', { prioridad = false } = {}) {
      if (total >= limite) return false;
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
    resumen() {
      return {
        llamadas: total,
        limite,
        porCategoria: { ...usados },
        ahorradasCache,
        cupoRestante,
        cupoLimite,
        cupoReset,
        cupoHasta: cupoHastaMs > now() ? new Date(cupoHastaMs).toISOString() : null,
        enCooldown: cupoHastaMs > now()
      };
    }
  };
}
