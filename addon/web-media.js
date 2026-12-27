import { runtimeFetch } from './compat.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { sendJsonPayload } from './http-payload.js';

/*
 * Buscador de metadatos y portadas para las categorías que no son torrents.
 * Las llamadas se hacen en el servidor: el navegador sólo consulta esta API y
 * las imágenes se cargan desde los dominios públicos de cada proveedor. No se
 * copian adaptadores de otros proyectos ni se exponen credenciales.
 */

export const MEDIA_CATEGORIES = Object.freeze(['games', 'music', 'audio', 'books']);
const RESULT_LIMIT = 12;
const PROVIDER_LIMIT = 8;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const PROVIDER_WINDOW_MS = 60_000;
const PROVIDER_LIMITS_PER_MIN = Object.freeze({ itunes: 18, steam: 30, openlibrary: 30 });
const cache = new Map();
const inflight = new Map();
const providerWindows = new Map();

const HOSTS = Object.freeze({
  appleImages: ['mzstatic.com'],
  appleLinks: ['apple.com', 'itunes.apple.com'],
  steamImages: ['steamstatic.com', 'akamaihd.net'],
  steamLinks: ['steampowered.com'],
  openLibraryImages: ['covers.openlibrary.org'],
  openLibraryLinks: ['openlibrary.org']
});

function text(value, max = 200) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function yearFromDate(value) {
  const match = /^(\d{4})/.exec(String(value || ''));
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1000 && year <= 9999 ? year : null;
}

function safeUrl(value, allowedHosts) {
  if (typeof value !== 'string' || value.length > 1200) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const hostname = url.hostname.toLowerCase();
    const allowed = allowedHosts.some(host => hostname === host || hostname.endsWith(`.${host}`));
    if (!allowed) return null;
    // No transportamos parámetros de credenciales aunque el upstream los
    // devuelva; las imágenes públicas sólo necesitan sus parámetros de tamaño.
    if (/[?&](?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|refresh[-_]?token|token|secret|passkey|password|signature|sig|key)=/i.test(url.search)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function appleArtwork(raw) {
  for (const value of [raw?.artworkUrl600, raw?.artworkUrl100, raw?.artworkUrl60, raw?.artworkUrl30]) {
    const original = safeUrl(value, HOSTS.appleImages);
    if (!original) continue;
    const parsed = new URL(original);
    // Apple publica los mismos assets en varias resoluciones. Probamos 600 px
    // y conservamos el URL original como fallback si no está disponible.
    parsed.pathname = parsed.pathname.replace(/\/\d+x\d+bb\.jpg$/i, '/600x600bb.jpg');
    const large = safeUrl(parsed.href, HOSTS.appleImages);
    return [...new Set([large, original].filter(Boolean))];
  }
  return [];
}

function appleItem(raw, category) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = String(raw.kind || raw.collectionType || raw.wrapperType || '').toLowerCase();
  const isAlbum = category === 'music' && (kind.includes('album') || raw.collectionType === 'Album');
  const isPodcast = category === 'audio' && kind.includes('podcast');
  const isAudiobook = category === 'audio' && (kind.includes('audiobook') || raw.wrapperType === 'audiobook');
  if (!isAlbum && !isPodcast && !isAudiobook) return null;
  const title = text(isAlbum || isAudiobook ? raw.collectionName : (raw.collectionName || raw.trackName));
  const subtitle = text(raw.artistName || raw.collectionArtistName, 160);
  const link = safeUrl(raw.collectionViewUrl || raw.trackViewUrl, HOSTS.appleLinks);
  const artwork = appleArtwork(raw);
  if (!title || !link || !artwork.length) return null;
  const id = text(raw.collectionId || raw.trackId || link, 100);
  const date = text(raw.releaseDate, 30);
  const trackCount = Number(raw.trackCount);
  const meta = [
    text(raw.primaryGenreName, 80),
    Number.isSafeInteger(trackCount) && trackCount > 0
      ? `${trackCount} ${isPodcast ? 'episodios' : 'pistas'}`
      : ''
  ].filter(Boolean);
  return {
    id: `itunes:${id}`,
    title,
    subtitle,
    kind: isAlbum ? 'Álbum' : isPodcast ? 'Pódcast' : 'Audiolibro',
    year: yearFromDate(date),
    date,
    meta: meta.join(' · '),
    coverUrl: artwork[0],
    coverFallbackUrl: artwork[1] || null,
    url: link,
    source: 'Apple iTunes'
  };
}

function steamItem(raw) {
  if (!raw || raw.type !== 'app') return null;
  const id = Number(raw.id);
  const title = text(raw.name);
  if (!Number.isSafeInteger(id) || id <= 0 || !title) return null;
  const coverUrl = safeUrl(raw.header_image || raw.tiny_image || raw.logo, HOSTS.steamImages);
  const url = safeUrl(`https://store.steampowered.com/app/${id}/`, HOSTS.steamLinks);
  if (!coverUrl || !url) return null;
  const platforms = raw.platforms && typeof raw.platforms === 'object'
    ? [
        raw.platforms.windows ? 'Windows' : '',
        raw.platforms.mac ? 'macOS' : '',
        raw.platforms.linux ? 'Linux' : ''
      ].filter(Boolean).join(' · ')
    : '';
  const score = Number(raw.metascore);
  return {
    id: `steam:${id}`,
    title,
    subtitle: platforms || 'Steam',
    kind: 'Juego',
    year: null,
    date: '',
    meta: platforms,
    rating: Number.isFinite(score) && score > 0 ? score : null,
    coverUrl,
    url,
    source: 'Steam Store · endpoint no oficial'
  };
}

function bookItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title);
  const coverId = Number(raw.cover_i);
  if (!title || !Number.isSafeInteger(coverId) || coverId <= 0) return null;
  let key = text(raw.key, 100);
  if (/^OL\d+W$/i.test(key)) key = `/works/${key}`;
  if (!/^\/works\/OL\d+W$/i.test(key)) return null;
  const authors = Array.isArray(raw.author_name)
    ? raw.author_name.map(author => text(author, 120)).filter(Boolean).slice(0, 3)
    : [];
  const year = Number(raw.first_publish_year);
  const coverUrl = safeUrl(`https://covers.openlibrary.org/b/id/${coverId}-M.jpg`, HOSTS.openLibraryImages);
  const url = safeUrl(`https://openlibrary.org${key}`, HOSTS.openLibraryLinks);
  if (!coverUrl || !url) return null;
  return {
    id: `openlibrary:${key}`,
    title,
    subtitle: authors.join(', '),
    kind: 'Libro',
    year: Number.isSafeInteger(year) && year > 0 ? year : null,
    date: '',
    meta: authors.join(' · '),
    coverUrl,
    url,
    source: 'Open Library'
  };
}

function consumeProviderQuota(url) {
  const provider = url.hostname === 'itunes.apple.com' ? 'itunes'
    : url.hostname === 'store.steampowered.com' ? 'steam'
      : url.hostname === 'openlibrary.org' ? 'openlibrary' : null;
  if (!provider) return;
  const now = Date.now();
  const windowIndex = Math.floor(now / PROVIDER_WINDOW_MS);
  for (const key of providerWindows.keys()) {
    if (Number(key.split(':').pop()) < windowIndex - 1) providerWindows.delete(key);
  }
  const key = `${provider}:${windowIndex}`;
  const entry = providerWindows.get(key) || { count: 0 };
  const limit = PROVIDER_LIMITS_PER_MIN[provider];
  if (entry.count >= limit) {
    throw Object.assign(new Error('Cuota del proveedor agotada'), {
      status: 429,
      retryAfterMs: Math.max(1, (windowIndex + 1) * PROVIDER_WINDOW_MS - now)
    });
  }
  entry.count += 1;
  providerWindows.set(key, entry);
}

async function getJson(fetcher, url, maxBytes = 1_500_000) {
  consumeProviderQuota(url);
  const response = await fetchUpstream(fetcher, url, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    hopMs: 7000,
    maxBytes
  });
  assertCompleteResponse(response, url.hostname);
  let data;
  try {
    data = await response.json();
  } catch {
    const error = new Error('JSON no válido');
    error.status = 502;
    throw error;
  }
  if (!data || typeof data !== 'object') {
    const error = new Error('Respuesta no válida');
    error.status = 502;
    throw error;
  }
  return data;
}

async function itunesSearch(query, entity, fetcher) {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', query);
  url.searchParams.set('entity', entity);
  url.searchParams.set('limit', String(PROVIDER_LIMIT));
  url.searchParams.set('country', 'ES');
  const data = await getJson(fetcher, url);
  const category = entity === 'album' ? 'music' : 'audio';
  return (Array.isArray(data.results) ? data.results : [])
    .map(raw => appleItem(raw, category))
    .filter(Boolean)
    .slice(0, PROVIDER_LIMIT);
}

async function searchGames(query, fetcher) {
  const url = new URL('https://store.steampowered.com/api/storesearch/');
  url.searchParams.set('term', query);
  url.searchParams.set('l', 'spanish');
  url.searchParams.set('cc', 'NI');
  const data = await getJson(fetcher, url);
  return (Array.isArray(data.items) ? data.items : [])
    .map(steamItem)
    .filter(Boolean)
    .slice(0, RESULT_LIMIT);
}

async function searchMusic(query, fetcher) {
  return itunesSearch(query, 'album', fetcher);
}

async function searchAudio(query, fetcher) {
  // Pódcasts y audiolibros son entidades distintas en iTunes. Si una falla,
  // conservamos la otra; si ambas fallan, se propaga el error al handler.
  const [podcasts, audiobooks] = await Promise.allSettled([
    itunesSearch(query, 'podcast', fetcher),
    itunesSearch(query, 'audiobook', fetcher)
  ]);
  const items = [
    ...(podcasts.status === 'fulfilled' ? podcasts.value : []),
    ...(audiobooks.status === 'fulfilled' ? audiobooks.value : [])
  ];
  const failures = [podcasts, audiobooks].filter(result => result.status === 'rejected');
  if (!items.length && failures.length) throw failures[0].reason;
  const seen = new Set();
  return {
    items: items.filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).slice(0, RESULT_LIMIT),
    partial: failures.length > 0
  };
}

async function searchBooks(query, fetcher) {
  const url = new URL('https://openlibrary.org/search.json');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', String(RESULT_LIMIT));
  url.searchParams.set('fields', 'key,title,author_name,first_publish_year,cover_i');
  const data = await getJson(fetcher, url);
  return (Array.isArray(data.docs) ? data.docs : [])
    .map(bookItem)
    .filter(item => item && item.url)
    .slice(0, RESULT_LIMIT);
}

function validate(category, query) {
  if (!MEDIA_CATEGORIES.includes(category)) {
    throw Object.assign(new Error('Categoría de contenido no válida'), {
      code: 'INVALID_MEDIA_CATEGORY', status: 400
    });
  }
  const normalized = text(query, 121);
  if (!normalized || normalized.length > 120 || /[\u0000-\u001f\u007f]/.test(String(query || ''))) {
    throw Object.assign(new Error('Escribe una búsqueda de entre 1 y 120 caracteres'), {
      code: 'INVALID_MEDIA_QUERY', status: 400
    });
  }
  return normalized;
}

async function searchUncached(category, query, fetcher) {
  if (category === 'games') {
    return { source: 'Steam Store · endpoint no oficial', items: await searchGames(query, fetcher) };
  }
  if (category === 'music') {
    return { source: 'Apple iTunes', items: await searchMusic(query, fetcher) };
  }
  if (category === 'audio') {
    const result = await searchAudio(query, fetcher);
    return { source: 'Apple iTunes', ...result };
  }
  return { source: 'Open Library', items: await searchBooks(query, fetcher) };
}

function pruneCache(now) {
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
  while (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
}

/** Busca y normaliza resultados reales; no devuelve datos de demostración. */
export async function searchMedia({ category, query, fetcher = runtimeFetch } = {}) {
  const normalizedCategory = String(category || '').toLowerCase();
  const normalizedQuery = validate(normalizedCategory, query);
  const key = `${normalizedCategory}\u0000${normalizedQuery.toLocaleLowerCase('es')}`;
  const now = Date.now();
  const withQuery = value => ({ ...value, query: normalizedQuery });
  const hit = cache.get(key);
  if (hit && hit.expires > now) return withQuery(hit.value);
  if (hit) cache.delete(key);
  if (inflight.has(key)) return inflight.get(key).then(withQuery);
  const pending = (async () => {
    const result = await searchUncached(normalizedCategory, normalizedQuery, fetcher);
    const value = {
      ok: true,
      category: normalizedCategory,
      query: normalizedQuery,
      source: result.source,
      items: result.items,
      count: result.items.length,
      ...(result.partial ? { partial: true } : {})
    };
    pruneCache(Date.now());
    cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
    return value;
  })().finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

export function resetMediaSearchCacheForTests() {
  cache.clear();
  inflight.clear();
  providerWindows.clear();
}

function errorResponse(error) {
  const publicCode = ['INVALID_MEDIA_CATEGORY', 'INVALID_MEDIA_QUERY'].includes(error?.code)
    ? error.code
    : error?.status === 429 ? 'MEDIA_RATE_LIMITED'
      : error?.status === 504 || error?.name === 'TimeoutError' ? 'MEDIA_TIMEOUT'
        : 'MEDIA_UPSTREAM_ERROR';
  const status = publicCode.startsWith('INVALID_') ? 400
    : publicCode === 'MEDIA_RATE_LIMITED' ? 429
      : publicCode === 'MEDIA_TIMEOUT' ? 504 : 502;
  const messages = {
    INVALID_MEDIA_CATEGORY: 'Categoría no disponible.',
    INVALID_MEDIA_QUERY: 'Escribe una búsqueda de entre 1 y 120 caracteres.',
    MEDIA_RATE_LIMITED: 'La fuente está limitando las consultas. Inténtalo más tarde.',
    MEDIA_TIMEOUT: 'La fuente tardó demasiado en responder.',
    MEDIA_UPSTREAM_ERROR: 'No se pudo obtener el catálogo de la fuente.'
  };
  return { status, body: { ok: false, error: messages[publicCode], code: publicCode }, retryAfterMs: error?.retryAfterMs };
}

/** Maneja `GET /api/media-search`; devuelve false para otras rutas. */
export async function handleWebMediaSearchRequest(req, res, url, { fetcher = runtimeFetch } = {}) {
  if (url.pathname !== '/api/media-search') return false;
  const method = req.method || 'GET';
  const base = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff'
  };
  if (method === 'OPTIONS') {
    await sendJsonPayload(req, res, 204, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, '', method);
    return true;
  }
  if (!['GET', 'HEAD'].includes(method)) {
    await sendJsonPayload(req, res, 405, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: 'Método no permitido', code: 'METHOD_NOT_ALLOWED' }), method);
    return true;
  }
  try {
    const data = await searchMedia({
      category: url.searchParams.get('category') || '',
      query: url.searchParams.get('q') || '',
      fetcher
    });
    await sendJsonPayload(req, res, 200, {
      ...base,
      // Las consultas pueden contener texto personal: sólo caché privada del
      // navegador; la caché compartida del proceso evita repetir upstreams.
      'Cache-Control': 'private, max-age=60'
    }, JSON.stringify(data), method);
  } catch (error) {
    const failure = errorResponse(error);
    const headers = { ...base, 'Cache-Control': 'no-store' };
    if (failure.retryAfterMs) headers['Retry-After'] = String(Math.max(1, Math.ceil(failure.retryAfterMs / 1000)));
    await sendJsonPayload(req, res, failure.status, headers, JSON.stringify(failure.body), method);
  }
  return true;
}
