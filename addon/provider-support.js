import { AddonError, getRequestSignal } from './errors.js';

export function requireArray(value) {
  if (!Array.isArray(value)) throw new SyntaxError('Formato de respuesta inesperado');
  return value;
}

// Una fila dañada no debe descartar las filas válidas de una respuesta JSON.
export function objectRows(value, limit = 100) {
  const rows = requireArray(value).slice(0, limit);
  const valid = rows.filter(row => row && typeof row === 'object' && !Array.isArray(row));
  if (rows.length && !valid.length) throw new SyntaxError('Filas JSON inválidas');
  return valid;
}

export function requireRss(body) {
  if (typeof body !== 'string' || !/<rss\b/i.test(body) || !/<\/rss\s*>/i.test(body)
    || /<error\b|ddos-guard|just a moment|cf-chl|checking your browser/i.test(body.slice(0, 6000))) {
    throw new SyntaxError('Respuesta RSS inválida');
  }
  return body;
}

/** Preserva resultados parciales; si no queda ninguno no oculta fallos de fichas/descargas. */
export async function collectResults(jobs) {
  const settled = await Promise.allSettled(jobs);
  getRequestSignal()?.throwIfAborted();
  const values = settled.flatMap(result => result.status === 'fulfilled' ? result.value : []).filter(value => value != null);
  if (!values.length) {
    const failed = settled.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return values;
}

export function sourceUnavailable() {
  return new AddonError('UPSTREAM_UNAVAILABLE', 'La fuente no está disponible temporalmente.', 503);
}

export function checkCancellation() { getRequestSignal()?.throwIfAborted(); }

// Las páginas de mantenimiento/aparcadas no son una búsqueda válida sin coincidencias.
export function requireSearchPage(body, hasRows, emptyMarker = /<table\b|no (?:results|torrents)|aucun (?:résultat|torrent)|sin resultados|no se (?:han )?encontra/i) {
  if (typeof body !== 'string' || /ddos-guard|just a moment|cf-chl|checking your browser|verifica que eres humano/i.test(body.slice(0, 6000))
    || (!hasRows && !emptyMarker.test(body))) throw new SyntaxError('Página de búsqueda no reconocida');
}
