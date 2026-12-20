// Integración opt-in con una instancia pública del operador de PencariMovie.
// Las instancias privadas ponen el token administrador en las URLs de vídeo:
// no se aceptan ni credenciales en la configuración ni rutas con token.
import { runtimeFetch } from './compat.js';
import { isPublicHttpUrl } from './destinations.js';
import { budgetMs, validStreamId } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';

export const PENCARIMOVIE_STREAM_NAME = 'Telegram · Directo';
export const MAX_PENCARIMOVIE_STREAMS = 5;
export const PENCARIMOVIE_PROVIDER = Object.freeze({ id: 'pencarimovie', urlEnv: 'PENCARIMOVIE_URL', label: 'Telegram' });

/** Solo el origen HTTPS público, sin rutas, tokens, consulta ni fragmento. */
export function validPencariMovieBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !isPublicHttpUrl(url)) return null;
    return url;
  } catch { return null; }
}

export function isPencariMovieConfigured(env = process.env) {
  return Boolean(validPencariMovieBaseUrl(env?.[PENCARIMOVIE_PROVIDER.urlEnv]));
}

function safeText(value, limit = 1200) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim().slice(0, limit);
}

// Solo los enlaces públicos de vídeo del mismo origen configurado. Nunca se
// envía al cliente /<token>/api/download/... ni una URL de otro addon/nodo.
function safePlaybackUrl(value, base) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== base.origin || url.username || url.password || url.search || url.hash || !isPublicHttpUrl(url)) return null;
    if (!/^\/api\/download\/[A-Za-z0-9_-]+\/[^/]+$/.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}

function safeHints(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const hints = {};
  const filename = safeText(value.filename, 255).replace(/[\r\n]/g, ' ');
  const bingeGroup = safeText(value.bingeGroup, 128).replace(/[\r\n]/g, ' ');
  if (filename) hints.filename = filename;
  if (bingeGroup) hints.bingeGroup = bingeGroup;
  if (Number.isSafeInteger(value.videoSize) && value.videoSize > 0) hints.videoSize = value.videoSize;
  if (value.notWebReady === true) hints.notWebReady = true;
  return Object.keys(hints).length ? hints : undefined;
}

export function parsePencariMovieStreams(data, base) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.streams)) {
    throw new SyntaxError('Respuesta de PencariMovie inválida');
  }
  const origin = base instanceof URL ? validPencariMovieBaseUrl(base.href) : validPencariMovieBaseUrl(base);
  if (!origin) return [];
  const seen = new Set();
  const streams = [];
  for (const item of data.streams.slice(0, 100)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const url = safePlaybackUrl(item.url, origin);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    // El proveedor identifica sus calidades como «PencariMovie 1080p»;
    // conservar el detalle sin mostrar otra marca como nombre de la fuente.
    const label = safeText(item.name, 180).replace(/pencarimovie/gi, 'Telegram');
    const details = safeText(item.description ?? item.title);
    const description = ['🇬🇧 Inglés · audio sin verificar', label, details].filter(Boolean).join('\n');
    const behaviorHints = safeHints(item.behaviorHints);
    streams.push({ name: PENCARIMOVIE_STREAM_NAME, description, url, ...(behaviorHints ? { behaviorHints } : {}) });
    if (streams.length >= MAX_PENCARIMOVIE_STREAMS) break;
  }
  return streams;
}

export async function getPencariMovieStreams(type, id, fetcher = runtimeFetch, env = process.env) {
  const base = validPencariMovieBaseUrl(env?.[PENCARIMOVIE_PROVIDER.urlEnv]);
  if (!base || !validStreamId(type, id)) return [];
  const target = new URL(`/stream/${type}/${encodeURIComponent(id)}.json`, base);
  const response = await fetchUpstream(fetcher, target, {
    signal: AbortSignal.timeout(Math.max(1, budgetMs(6500))),
    maxBytes: 512 * 1024,
    redirect: 'error',
    headers: { Accept: 'application/json' }
  });
  assertCompleteResponse(response, 'PencariMovie');
  let data;
  try { data = await response.json(); }
  catch { throw new SyntaxError('JSON de PencariMovie inválido'); }
  return parsePencariMovieStreams(data, base);
}
