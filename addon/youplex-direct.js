// Adaptador opcional de una instancia Youplex operada o autorizada por el usuario.
// No consulta addons ni instala scrapers; solo consume el contrato JSON de la instancia.
import { runtimeFetch } from './compat.js';
import { isPublicHttpUrl } from './destinations.js';
import { budgetMs, validStreamId } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';

export const YOUPLEX_STREAM_NAME = 'Youplex · Directo';
export const MAX_YOUPLEX_STREAMS = 5;
export const YOUPLEX_PROVIDER = Object.freeze({ id: 'youplex_direct', urlEnv: 'YOUPLEX_URL', label: 'Youplex' });

export function validYouplexBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !isPublicHttpUrl(url)) return null;
    return url;
  } catch { return null; }
}

export function isYouplexConfigured(env = process.env) {
  return Boolean(validYouplexBaseUrl(env?.YOUPLEX_URL));
}

function safeText(value, limit = 120) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

function safePlaybackUrl(raw, base) {
  if (typeof raw !== 'string' || !raw || raw.length > 8192) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || url.username || url.password || !isPublicHttpUrl(url)) return null;
    // La ruta de proxy pertenece solo al origen que el operador autorizó.
    if (url.origin === base.origin && url.pathname === '/api/hls') {
      const nested = url.searchParams.get('url');
      if (!nested) return null;
      const target = new URL(nested);
      if (target.protocol !== 'https:' || !isPublicHttpUrl(target)) return null;
    } else if (!/\.(?:m3u8|mp4)$/i.test(url.pathname)) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function safeHeaders(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const allowed = new Map([['accept', 'Accept'], ['accept-language', 'Accept-Language'], ['origin', 'Origin'], ['referer', 'Referer'], ['user-agent', 'User-Agent']]);
  const result = {};
  for (const [name, value] of Object.entries(raw).slice(0, 20)) {
    const key = allowed.get(name.toLowerCase());
    if (!key || typeof value !== 'string' || value.length > 512 || /[\r\n\x00-\x1f\x7f]/.test(value)) return null;
    if (key === 'Origin' || key === 'Referer') {
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || !isPublicHttpUrl(url)) return null;
      } catch { return null; }
    }
    result[key] = value;
  }
  return result;
}

export function parseYouplexStreams(data, rawBase) {
  const base = validYouplexBaseUrl(rawBase instanceof URL ? rawBase.href : rawBase);
  if (!base) return [];
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.sources)) throw new SyntaxError('Respuesta Youplex inválida');
  if (data.success === false) return [];
  const seen = new Set();
  const result = [];
  for (const item of data.sources.slice(0, 50)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const url = safePlaybackUrl(item.url, base);
    const headers = safeHeaders(item.headers);
    if (!url || !headers || seen.has(url)) continue;
    seen.add(url);
    const quality = safeText(item.quality, 40);
    result.push({
      name: YOUPLEX_STREAM_NAME,
      title: ['🇬🇧 Inglés · audio sin verificar', quality].filter(Boolean).join(' · '),
      url,
      ...(Object.keys(headers).length ? { behaviorHints: { proxyHeaders: { request: headers } } } : {})
    });
    if (result.length >= MAX_YOUPLEX_STREAMS) break;
  }
  return result;
}

export async function getYouplexStreams(type, id, fetcher = runtimeFetch, env = process.env) {
  const base = validYouplexBaseUrl(env?.YOUPLEX_URL);
  if (!base || !validStreamId(type, id)) return [];
  const match = String(id).match(/^(tt\d+|tmdb:([1-9]\d*))(?::(\d+):(\d+))?$/);
  if (!match || !['movie', 'series'].includes(type) || (type === 'series' && (!match[3] || !match[4] || +match[3] < 1 || +match[4] < 1 || +match[3] > 999 || +match[4] > 999)) || (type === 'movie' && match[3])) return [];
  let tmdbId = match[2];
  if (!tmdbId) {
    if (!hasTmdbCredentials(env)) return [];
    const metadata = await requestTmdb(`/find/${encodeURIComponent(match[1])}?external_source=imdb_id`, fetcher, env);
    const matches = type === 'movie' ? metadata.movie_results : metadata.tv_results;
    const idValue = Array.isArray(matches) && matches.length === 1 ? Number(matches[0]?.id) : NaN;
    if (!Number.isSafeInteger(idValue) || idValue < 1) return [];
    tmdbId = String(idValue);
  }
  const target = new URL('/api/scrape', base);
  target.searchParams.set('type', type === 'series' ? 'tv' : 'movie');
  target.searchParams.set('id', tmdbId);
  if (type === 'series') {
    target.searchParams.set('season', match[3]);
    target.searchParams.set('episode', match[4]);
  }
  const response = await fetchUpstream(fetcher, target, {
    signal: AbortSignal.timeout(Math.max(1, budgetMs(6500))),
    maxBytes: 512 * 1024,
    redirect: 'error',
    headers: { Accept: 'application/json' }
  });
  assertCompleteResponse(response, 'Youplex');
  let data;
  try { data = await response.json(); } catch { throw new SyntaxError('JSON de Youplex inválido'); }
  return parseYouplexStreams(data, base);
}
