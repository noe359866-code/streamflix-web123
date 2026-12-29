/**
 * Descarte exhaustivo de torrents: por qué se cae cada uno y qué combinación de
 * filtros lo aceptaría.
 *
 * Antes el bot probaba tres pasadas fijas y, si no entraba nada, decía «sin
 * release que sirva» sin decir cuál de los filtros lo impedía: el dueño no podía
 * saber si sobraba el mínimo de seeders, el idioma o la calidad. Aquí se evalúan
 * **todas las combinaciones** de los filtros relajables (idioma × calidad ×
 * seeders), se cuentan los torrents que aceptaría cada una y se devuelve también
 * el motivo completo de cada descarte, no solo el primero.
 *
 * Lo que NO se relaja nunca: la obra (título/año/episodio ya filtrados antes),
 * las grabaciones de cine ni las copias de mala calidad. Eso vive en el llamador.
 */

/** Filtros que se pueden relajar, en el orden en que se relajan. */
export const DIMENSIONES = Object.freeze({
  idioma: ['exigido', 'espanol', 'cualquiera'],
  calidad: ['pedidas', 'con_720', 'cualquiera'],
  seeders: ['min', '1', '0']
});

const idsDe = torrent => (Array.isArray(torrent?.languages) ? torrent.languages : [])
  .map(item => String(item?.id || item?.label || item).toLowerCase())
  .filter(Boolean);

const ESPANOL = new Set(['latino', 'castellano', 'espanol']);
// Etiquetas que no son idioma: no deben contar como «declara otro idioma».
const NO_IDIOMA = new Set(['multi-audio', 'multi-language', 'multi-idioma', 'multi', 'unknown']);

/** Política efectiva para una combinación. */
function politicaDe(base, combinacion) {
  const pedidos = new Set((base.idiomas || []).map(id => String(id).toLowerCase()));
  const calidades = new Set((base.calidades || []).map(id => String(id).toLowerCase()));
  if (combinacion.calidad === 'con_720') calidades.add('720p');
  let seeders = Number(base.minSeeders);
  if (!Number.isFinite(seeders) || seeders < 0) seeders = 0;
  if (combinacion.seeders === '1') seeders = Math.min(seeders, 1);
  if (combinacion.seeders === '0') seeders = 0;
  return {
    idioma: combinacion.idioma,
    calidades: combinacion.calidad === 'cualquiera' ? null : calidades,
    minSeeders: seeders,
    permitirSeedersDesconocidos: combinacion.seeders !== 'min',
    pedidos,
    spanishOnly: Boolean(base.spanishOnly),
    permiteEspanolGenerico: base.permiteEspanolGenerico !== false
  };
}

/**
 * Todos los motivos por los que un torrent no entra, no solo el primero.
 * `{ acepta, fallos: [{ criterio, motivo }] }`.
 */
export function diagnosticarTorrent(torrent, politica = {}) {
  const fallos = [];
  const badges = idsDe(torrent).filter(id => !NO_IDIOMA.has(id));
  const pedidos = politica.pedidos instanceof Set ? politica.pedidos : new Set((politica.pedidos || []).map(id => String(id).toLowerCase()));
  const hayEspanol = badges.some(id => ESPANOL.has(id));

  // Idioma
  if (politica.idioma === 'cualquiera') {
    // sin restricción
  } else if (!badges.length) {
    fallos.push({ criterio: 'sin_idioma', motivo: 'sin idioma declarado' });
  } else if (politica.idioma === 'espanol') {
    if (!hayEspanol) fallos.push({ criterio: 'idioma', motivo: `audio no español (${badges.join(', ')})` });
  } else if (politica.spanishOnly && !hayEspanol) {
    fallos.push({ criterio: 'idioma', motivo: `audio no español (${badges.join(', ')})` });
  } else if (pedidos.size && !badges.some(id => pedidos.has(id))) {
    fallos.push({ criterio: 'idioma', motivo: `idioma no pedido (${badges.join(', ')})` });
  } else if (!pedidos.size && politica.spanishOnly && politica.permiteEspanolGenerico === false && !hayEspanol) {
    fallos.push({ criterio: 'idioma', motivo: 'sin español' });
  }

  // Calidad
  const calidad = String(torrent?.quality || 'other').toLowerCase();
  if (politica.calidades && politica.calidades.size && !politica.calidades.has(calidad)) {
    fallos.push({ criterio: 'calidad', motivo: `calidad ${calidad} no pedida` });
  }

  // Seeders
  const seeders = Number.isFinite(torrent?.seeders) ? torrent.seeders : null;
  const minimo = Number.isFinite(politica.minSeeders) ? politica.minSeeders : 0;
  if (seeders === null) {
    if (!politica.permitirSeedersDesconocidos) fallos.push({ criterio: 'seeders', motivo: 'sin dato de seeders' });
  } else if (seeders < minimo) {
    fallos.push({ criterio: 'seeders', motivo: `${seeders} seeders < ${minimo}` });
  }

  return { acepta: fallos.length === 0, fallos };
}

/** Combinaciones de filtros relajables, de la más estricta a la más laxa. */
export function combinacionesDeDescarte(base = {}) {
  const idiomas = base.permiteIdiomaLibre === false ? ['exigido'] : DIMENSIONES.idioma;
  const calidades = base.permiteCalidadLibre === false ? ['pedidas'] : DIMENSIONES.calidad;
  const lista = [];
  for (const idioma of idiomas) {
    for (const calidad of calidades) {
      for (const seeders of DIMENSIONES.seeders) {
        if (idioma === 'espanol' && !base.spanishOnly) continue;
        if (calidad === 'con_720' && (base.calidades || []).some(id => String(id).toLowerCase() === '720p')) continue;
        const relajaciones = (idioma === 'exigido' ? 0 : 1) + (calidad === 'pedidas' ? 0 : 1) + (seeders === 'min' ? 0 : 1);
        lista.push({
          id: `${idioma}|${calidad}|${seeders}`,
          combinacion: { idioma, calidad, seeders },
          relajaciones,
          politica: politicaDe(base, { idioma, calidad, seeders })
        });
      }
    }
  }
  return lista.sort((a, b) => a.relajaciones - b.relajaciones
    || DIMENSIONES.idioma.indexOf(a.combinacion.idioma) - DIMENSIONES.idioma.indexOf(b.combinacion.idioma)
    || DIMENSIONES.calidad.indexOf(a.combinacion.calidad) - DIMENSIONES.calidad.indexOf(b.combinacion.calidad)
    || DIMENSIONES.seeders.indexOf(a.combinacion.seeders) - DIMENSIONES.seeders.indexOf(b.combinacion.seeders));
}

/**
 * Matriz completa: para cada combinación, cuántos torrents entran y cuántos se
 * caen por cada criterio. Incluye el resumen de bloqueos de la combinación base
 * (la que pidió el usuario) y la mejor combinación que sí aceptaría algo.
 */
export function matrizDescarte(torrents = [], base = {}) {
  const lista = Array.isArray(torrents) ? torrents : [];
  const combinaciones = combinacionesDeDescarte(base);
  const filas = combinaciones.map(({ id, combinacion, relajaciones, politica }) => {
    const aceptados = [];
    const fallos = {};
    for (const torrent of lista) {
      const { acepta, fallos: motivos } = diagnosticarTorrent(torrent, politica);
      if (acepta) { aceptados.push(torrent); continue; }
      for (const { criterio } of motivos) fallos[criterio] = (fallos[criterio] || 0) + 1;
    }
    return { id, combinacion, relajaciones, politica, acepta: aceptados.length, rechaza: lista.length - aceptados.length, fallos, aceptados };
  });
  const baseFila = filas.find(fila => fila.relajaciones === 0) || filas[0] || null;
  const conAceptados = filas.filter(fila => fila.acepta > 0)
    .sort((a, b) => a.relajaciones - b.relajaciones || b.acepta - a.acepta);
  return {
    total: lista.length,
    filas,
    base: baseFila,
    mejor: conAceptados[0] || null,
    // Escalera para probar pasadas: solo combinaciones que aceptarían algo, de la
    // menos relajada a la más relajada.
    escalera: conAceptados
  };
}

/**
 * Frase corta con los bloqueos de la combinación base: «7 con menos de 3
 * seeders · 3 sin idioma declarado». Lo que más bloquea va primero.
 */
export function mensajeDescarte(matriz, { max = 4 } = {}) {
  const fallos = matriz?.base?.fallos || {};
  const partes = Object.entries(fallos).sort((a, b) => b[1] - a[1]).slice(0, max)
    .map(([criterio, cuantos]) => `${cuantos} ${MOTIVOS[criterio] || criterio}`);
  return partes.join(' · ');
}

const MOTIVOS = {
  sin_idioma: 'sin idioma declarado',
  idioma: 'sin el español pedido',
  calidad: 'fuera de la calidad pedida',
  seeders: 'sin seeders suficientes'
};

/** Resumen para el informe: sin torrents ni objetos grandes. */
export function resumenDescarte(matriz, { maxFilas = 6 } = {}) {
  if (!matriz) return null;
  return {
    total: matriz.total,
    base: matriz.base ? { combinacion: matriz.base.combinacion, acepta: matriz.base.acepta, fallos: matriz.base.fallos } : null,
    mejor: matriz.mejor ? { combinacion: matriz.mejor.combinacion, acepta: matriz.mejor.acepta } : null,
    combinaciones: (matriz.filas || [])
      .slice()
      .sort((a, b) => a.relajaciones - b.relajaciones || b.acepta - a.acepta)
      .slice(0, maxFilas)
      .map(fila => ({ combinacion: fila.combinacion, acepta: fila.acepta, fallos: fila.fallos }))
  };
}
