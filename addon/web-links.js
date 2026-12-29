/*
 * Enlaces de vuelta a la web pública desde las respuestas del addon.
 *
 * Los streams que un servicio debrid ya ha desbloqueado se sirven con una URL
 * directa, así que el usuario podía ver el título sin forma de abrir su ficha
 * en la web. Aquí se construye ese enlace con el mismo buscador real de
 * /search (acepta IMDb, TMDb, título y episodio), sin inventar rutas nuevas.
 */

/** Origen público por defecto: el dominio que sirve el sitio (apex, sin `www`). */
export const DEFAULT_WEB_ORIGIN = 'https://torrent-pro.top';

/**
 * Origen público de la web. `MAGNETAR_WEB_ORIGIN`/`PUBLIC_ORIGIN` mandan
 * cuando son HTTPS (o un localhost de desarrollo); cualquier otro valor cae al
 * origen por defecto para no publicar enlaces a un host ajeno.
 */
export function resolveWebOrigin(env = process.env) {
  const candidate = String(env?.MAGNETAR_WEB_ORIGIN || env?.PUBLIC_ORIGIN || '').trim();
  if (/^https:\/\/[a-z\d.-]+(:\d{1,5})?\/?$/i.test(candidate)) return candidate.replace(/\/+$/, '');
  if (/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/i.test(candidate)) return candidate.replace(/\/+$/, '');
  return DEFAULT_WEB_ORIGIN;
}

/**
 * URL del buscador web para una obra concreta. Sólo se acepta identidad
 * validada (IMDb `tt…`, TMDb numérico) o un título con texto real; sin nada de
 * eso devuelve cadena vacía y no se publica enlace.
 */
export function webSearchUrl({ origin = DEFAULT_WEB_ORIGIN, type = 'movie', imdbId = '', tmdbId = '', title = '', season, episode } = {}) {
  const base = /^https?:\/\/[a-z\d.-]+(?::\d{1,5})?$/i.test(String(origin || '').trim())
    ? String(origin).trim().replace(/\/+$/, '')
    : DEFAULT_WEB_ORIGIN;
  const imdb = /^tt\d{1,12}$/i.test(String(imdbId || '').trim()) ? String(imdbId).trim().toLowerCase() : '';
  const tmdb = /^\d{1,10}$/.test(String(tmdbId ?? '').trim()) ? String(tmdbId).trim() : '';
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const hasTitle = /[\p{L}\p{N}]/u.test(cleanTitle);
  if (!imdb && !tmdb && !hasTitle) return '';
  const isSeries = type === 'series' || type === 'tv';
  const params = new URLSearchParams();
  params.set('type', isSeries ? 'series' : 'movie');
  if (imdb) params.set('imdb', imdb);
  if (tmdb) params.set('tmdb', tmdb);
  if (!imdb && !tmdb && hasTitle) params.set('q', cleanTitle);
  if (isSeries) {
    const seasonNumber = Number(season);
    const episodeNumber = Number(episode);
    if (Number.isSafeInteger(seasonNumber) && seasonNumber > 0 && seasonNumber <= 999) params.set('season', String(seasonNumber));
    if (Number.isSafeInteger(episodeNumber) && episodeNumber > 0 && episodeNumber <= 999) params.set('episode', String(episodeNumber));
  }
  return `${base}/search?${params.toString()}`;
}

/** Enlace markdown «Ver en la web», o cadena vacía si no hay obra que abrir. */
export function webSearchLink(options = {}) {
  const url = webSearchUrl(options);
  return url ? `[Ver en la web](${url})` : '';
}
