import { AddonError, getRequestSignal } from './errors.js';
import { matches } from './common.js';

export function declaredGenres(meta) {
  const list = Array.isArray(meta?.genres) ? meta.genres : String(meta?.genres || '').split(/[,/|]/);
  return list.map(genre => String(genre || '').trim()).filter(Boolean);
}

/** IMDb canónico cuando el proveedor publica un ID completo; vacío si no es utilizable. */
export function normalizeImdbId(value) {
  const match = String(value ?? '').trim().match(/^(tt\d{1,12})$/i);
  return match ? match[1].toLowerCase() : '';
}

export function isAnimationMeta(meta) {
  return declaredGenres(meta).some(genre => /\b(?:animation|anime|animaci[oó]n)\b/i.test(genre));
}

/** Solo excluye fuentes exclusivas de anime cuando Cinemeta declara otros géneros. */
export function isKnownNonAnimationMeta(meta) {
  return declaredGenres(meta).length > 0 && !isAnimationMeta(meta);
}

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

const ANTI_BOT_RE = /ddos-guard|just a moment|cf-chl|_cf_chl_opt|checking your browser|verifica que eres humano|attention required!\s*\|\s*cloudflare|captcha-delivery\.com|sucuri website firewall|making sure you['’]?re not a bot|you are being rate limited|\berror\s+1015\b/i;

export function isAntiBotHtml(body, headChars = 6000) {
  return typeof body === 'string' && ANTI_BOT_RE.test(body.slice(0, headChars));
}

export function requireRss(body) {
  if (typeof body !== 'string' || !/<rss\b/i.test(body) || !/<\/rss\s*>/i.test(body)
    || /<error\b/i.test(body.slice(0, 6000)) || isAntiBotHtml(body, 6000)) {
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

/**
 * Adaptadores cuya ficha solo aporta el magnet y conservan `row.name` como título:
 * si la fila ya no pasa `matches`, abrir su ficha nunca puede producir un stream.
 * Filtrar antes ahorra hasta 11 peticiones por búsqueda y protege el cupo horario.
 * Sin `meta` (llamadas directas/scripts) se mantiene la priorización por episodio/año.
 */
export function selectDetailRows(rows, { type, query = '', meta = null, season, episode, maxDetails = 12, matchesEpisodeTag = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (meta?.name) {
    return list.filter(row => matches(meta.name, row.name, type, season ?? meta.season, episode ?? meta.episode, meta.year)).slice(0, maxDetails);
  }
  const tag = String(query).match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  const wantedYear = type !== 'series' ? String(query).match(/\b((?:19|20)\d{2})\b/)?.[1] : '';
  const hasExplicitEpisode = name => /\bS\d{1,3}[\s._-]*E\d{1,3}(?!\d)|\b\d{1,3}x\d{1,3}(?!\d)/i.test(String(name || ''));
  const eligible = list.filter(row => {
    if (type !== 'series' && (hasExplicitEpisode(row.name) || /\bS\d{1,2}\b|\bseason\s+\d{1,2}\b/i.test(row.name))) return false;
    if (wantedYear) {
      const years = String(row.name).match(/\b(?:19|20)\d{2}\b/g);
      if (years && !years.includes(wantedYear)) return false;
    }
    return true;
  });
  if (!tag || type !== 'series') return eligible.slice(0, maxDetails);
  const prefer = matchesEpisodeTag || (name => new RegExp(`\\bS0?${Number(tag[1])}[\\s._-]*E0?${Number(tag[2])}(?!\\d)`, 'i').test(String(name || '')));
  const exact = eligible.filter(row => prefer(row.name));
  // Con episodios explícitos que coinciden no se abren otros capítulos de relleno.
  if (exact.length) return exact.slice(0, maxDetails);
  return eligible.filter(row => !hasExplicitEpisode(row.name)).slice(0, maxDetails);
}

// Las páginas de mantenimiento/aparcadas no son una búsqueda válida sin coincidencias.
export function requireSearchPage(body, hasRows, emptyMarker = /<table\b|no (?:results|torrents)|aucun (?:résultat|torrent)|sin resultados|no se (?:han )?encontra/i) {
  if (typeof body !== 'string' || isAntiBotHtml(body, 6000)
    || (!hasRows && !emptyMarker.test(body))) throw new SyntaxError('Página de búsqueda no reconocida');
}
