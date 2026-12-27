// Opciones compartidas de catálogos (IMDb/Cinemeta, Nuvio, TMDb), pósters
// (RPDB / BetterPosters / OpenPosterDB) y credenciales de puntuaciones (MDBList).
// Las claves privadas viajan únicamente en el token personal; OpenPosterDB usa
// exclusivamente la clave pública documentada por el servicio alojado.

export const CATALOG_SOURCE_IDS = Object.freeze(['imdb', 'nuvio', 'tmdb']);
export const DEFAULT_CATALOG_SOURCES = Object.freeze({ imdb: true, nuvio: true, tmdb: false });
export const DEFAULT_TMDB_PROVIDER_LIMIT = 5;
export const MAX_TMDB_PROVIDERS = 12;

export const POSTER_PROVIDERS = Object.freeze(['none', 'rpdb', 'betterposters', 'openposterdb', 'keyless']);
export const BETTER_POSTER_SOURCES = Object.freeze(['avg', 'IM', 'TM', 'RT', 'MC', 'TR', 'LB', 'RE']);
export const BETTER_POSTERS_ORIGIN = 'https://btttr.cc';
// Subconjunto contrastado con OpenPosterDB (docs/api.md; defaults curados por
// tipo de imagen en la instancia pública v1.12: póster bc/h/3 y backdrop tr/v/5).
// `backdrops` es una opción local de Magnetar, no un parámetro upstream.
export const OPEN_POSTERDB_ORIGIN = 'https://openposterdb.com';
export const OPEN_POSTERDB_PUBLIC_KEY = 't0-free-rpdb';
export const OPEN_POSTERDB_POSITIONS = Object.freeze(['bc', 'tc', 'l', 'r', 'tl', 'tr', 'bl', 'br']);
export const OPEN_POSTERDB_BADGE_STYLES = Object.freeze(['d', 'h', 'v']);
export const OPEN_POSTERDB_LABEL_STYLES = Object.freeze(['t', 'i', 'o']);
export const OPEN_POSTERDB_BADGE_SIZES = Object.freeze(['xs', 's', 'm', 'l', 'xl']);
export const OPEN_POSTERDB_BADGE_SHAPES = Object.freeze(['r', 'p']);
export const OPEN_POSTERDB_BADGE_BACKGROUNDS = Object.freeze(['d', 'k', 't', 'n']);
export const DEFAULT_OPEN_POSTERDB_OPTIONS = Object.freeze({
  position: 'bc',
  badgeStyle: 'h',
  labelStyle: 'o',
  badgeSize: 'm',
  badgeShape: 'r',
  badgeBackground: 'd',
  ratingsLimit: 3,
  backdrops: false
});
// Diseños curados de OpenPosterDB por tipo de imagen (los de sus propios
// ejemplos): el póster lleva una fila inferior centrada de 3 badges y el
// backdrop una columna superior derecha. `fit=blur` garantiza el marco 2:3
// exacto para que los contenedores fijos no recorten el arte ni los badges;
// los insets del backdrop evitan que el recorte del cliente muerda las
// esquinas. Son valores fijos del builder, no opciones del token.
export const OPEN_POSTERDB_POSTER_DESIGN = Object.freeze({
  position: 'bc', badgeStyle: 'h', labelStyle: 'o', badgeSize: 'm',
  badgeShape: 'r', badgeBackground: 'd', fontSize: 'm', ratingsLimit: 3,
  fit: 'blur', imageSize: 'medium'
});
export const OPEN_POSTERDB_BACKDROP_DESIGN = Object.freeze({
  position: 'tr', badgeStyle: 'v', labelStyle: 'o', badgeSize: 'm',
  badgeShape: 'r', badgeBackground: 'd', fontSize: 'm', ratingsLimit: 5,
  imageSize: 'medium', edgeInsetX: 2, edgeInsetY: 5
});
// Claves de Magnetar -> claves ratings_order/ratings_exclude de OpenPosterDB.
// Metacritic User y FilmAffinity no están entre las claves admitidas por el proveedor.
export const OPEN_POSTERDB_RATING_SOURCES = Object.freeze({
  imdb: 'imdb',
  tomatoes: 'rt',
  popcorn: 'rta',
  metacritic: 'mc',
  letterboxd: 'lb',
  trakt: 'trakt',
  tmdb: 'tmdb',
  rogerebert: 'ebert',
  mal: 'mal',
  mdblist: 'mdblist'
});
const OPEN_POSTERDB_SOURCE_KEYS = Object.freeze([...new Set(Object.values(OPEN_POSTERDB_RATING_SOURCES))]);

const TMDB_KEY_RE = /^[A-Za-z0-9._-]{16,512}$/;
const RPDB_KEY_RE = /^[A-Za-z0-9_-]{4,128}$/;
const MDBLIST_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function isValidTmdbKey(raw) {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  return Boolean(value) && TMDB_KEY_RE.test(value);
}

export function isValidRpdbKey(raw) {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  return Boolean(value) && RPDB_KEY_RE.test(value);
}

export function isValidMdblistKey(raw) {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  return Boolean(value) && MDBLIST_KEY_RE.test(value);
}

export function normalizePosterProvider(raw) {
  if (typeof raw !== 'string') return null;
  return POSTER_PROVIDERS.includes(raw) ? raw : null;
}

export function normalizePosterRatingSource(raw) {
  if (typeof raw !== 'string') return null;
  return BETTER_POSTER_SOURCES.includes(raw) ? raw : null;
}

const OPEN_POSTERDB_ENUM_OPTIONS = Object.freeze({
  position: OPEN_POSTERDB_POSITIONS,
  badgeStyle: OPEN_POSTERDB_BADGE_STYLES,
  labelStyle: OPEN_POSTERDB_LABEL_STYLES,
  badgeSize: OPEN_POSTERDB_BADGE_SIZES,
  badgeShape: OPEN_POSTERDB_BADGE_SHAPES,
  badgeBackground: OPEN_POSTERDB_BADGE_BACKGROUNDS
});

export function normalizeOpenPosterDbOptions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const allowedKeys = new Set([...Object.keys(DEFAULT_OPEN_POSTERDB_OPTIONS)]);
  for (const key of Object.keys(raw)) if (!allowedKeys.has(key)) return null;
  const normalized = { ...DEFAULT_OPEN_POSTERDB_OPTIONS };
  for (const [key, allowed] of Object.entries(OPEN_POSTERDB_ENUM_OPTIONS)) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'string' || !allowed.includes(raw[key])) return null;
    normalized[key] = raw[key];
  }
  if (raw.ratingsLimit !== undefined) {
    if (!Number.isInteger(raw.ratingsLimit) || raw.ratingsLimit < 0 || raw.ratingsLimit > 10) return null;
    normalized.ratingsLimit = raw.ratingsLimit;
  }
  if (raw.backdrops !== undefined) {
    if (typeof raw.backdrops !== 'boolean') return null;
    normalized.backdrops = raw.backdrops;
  }
  return normalized;
}

export function isValidTmdbProviderId(raw) {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id >= 1 && id <= 999_999;
}

export function normalizeCatalogSources(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!CATALOG_SOURCE_IDS.includes(key) || typeof raw[key] !== 'boolean') return null;
  }
  return {
    imdb: raw.imdb !== false,
    nuvio: raw.nuvio !== false,
    tmdb: raw.tmdb === true
  };
}

export function effectiveCatalogSources(config) {
  if (!config?.catalogSources) return { ...DEFAULT_CATALOG_SOURCES };
  return {
    imdb: config.catalogSources.imdb !== false,
    nuvio: config.catalogSources.nuvio !== false,
    tmdb: config.catalogSources.tmdb === true
  };
}

// Los tokens v4 de TMDb son JWT (`eyJ...` con puntos); las claves v3 son hexadecimales cortas.
export function effectiveTmdbEnv(config, baseEnv = process.env) {
  const key = typeof config?.tmdbKey === 'string' ? config.tmdbKey.trim() : '';
  if (!key || !isValidTmdbKey(key)) return baseEnv;
  if (key.startsWith('eyJ') || key.includes('.') || key.length >= 80) {
    return { TMDB_READ_ACCESS_TOKEN: key };
  }
  return { TMDB_API_KEY: key };
}

export function betterPosterUrlForMeta(meta, ratingSource = 'avg') {
  if (!meta || typeof meta !== 'object') return null;
  const source = BETTER_POSTER_SOURCES.includes(ratingSource) ? ratingSource : 'avg';
  const query = source !== 'avg' ? `?rs=${encodeURIComponent(source)}` : '';
  const candidates = [meta.id, meta.imdb_id, meta.imdbId, meta.imdb];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const match = candidate.match(/(?:^|[^a-z0-9])(tt\d{5,12})(?=$|[^0-9])/i);
    if (match) {
      return `${BETTER_POSTERS_ORIGIN}/poster/imdb/poster-default/${match[1].toLowerCase()}.jpg${query}`;
    }
  }
  if (typeof meta.id === 'string') {
    const tmdbMatch = meta.id.match(/^tmdb:(\d{1,12})$/i);
    if (tmdbMatch) {
      const kind = meta.type === 'series' || meta.type === 'tv' ? 'series' : meta.type === 'movie' ? 'movie' : null;
      if (kind) return `${BETTER_POSTERS_ORIGIN}/poster/tmdb/poster-default/${kind}-${tmdbMatch[1]}.jpg${query}`;
    }
  }
  return null;
}

export function applyBetterPosters(metas, ratingSource = 'avg') {
  if (!Array.isArray(metas)) return metas;
  return metas.map(meta => {
    const poster = betterPosterUrlForMeta(meta, ratingSource);
    return poster ? { ...meta, poster, posterShape: meta.posterShape || 'poster' } : meta;
  });
}

export function applyRpdbPosters(metas, rpdbKey) {
  if (!Array.isArray(metas) || !isValidRpdbKey(rpdbKey)) return metas;
  const safeKey = encodeURIComponent(rpdbKey.trim());
  return metas.map(meta => {
    if (!meta || typeof meta !== 'object' || typeof meta.id !== 'string' || !/^tt\d+$/.test(meta.id)) return meta;
    return {
      ...meta,
      poster: `https://api.ratingposterdb.com/${safeKey}/imdb/poster-default/${meta.id}.jpg`
    };
  });
}

function openPosterDbIdentity(meta, preferTmdb = false) {
  if (!meta || typeof meta !== 'object') return null;
  const imdbIdentity = () => {
    for (const candidate of [meta.id, meta.imdb_id, meta.imdbId]) {
      if (typeof candidate !== 'string') continue;
      const match = candidate.match(/(?:^|[^a-z0-9])(tt\d{5,12})(?=$|[^0-9])/i);
      if (match) return { idType: 'imdb', idValue: match[1].toLowerCase() };
    }
    return null;
  };
  const tmdbIdentity = () => {
    const type = meta.type === 'series' || meta.type === 'tv'
      ? 'series'
      : meta.type === 'movie' ? 'movie' : null;
    if (!type) return null;
    for (const candidate of [meta.id, meta.moviedb_id, meta.tmdb_id, meta.tmdbId]) {
      const raw = typeof candidate === 'string' && candidate.startsWith('tmdb:')
        ? candidate.slice(5)
        : candidate;
      if ((typeof raw !== 'string' && typeof raw !== 'number') || !/^\d{1,12}$/.test(String(raw))) continue;
      const id = Number(raw);
      if (!Number.isSafeInteger(id) || id < 1) continue;
      return { idType: 'tmdb', idValue: `${type}-${id}` };
    }
    return null;
  };
  return preferTmdb
    ? (tmdbIdentity() || imdbIdentity())
    : (imdbIdentity() || tmdbIdentity());
}

function openPosterDbSourcePreferences(config) {
  const configured = Array.isArray(config?.ratings?.sources) && config.ratings.sources.length
    ? config.ratings.sources
    : Object.keys(OPEN_POSTERDB_RATING_SOURCES);
  const order = configured
    .map(source => OPEN_POSTERDB_RATING_SOURCES[source])
    .filter(Boolean);
  const included = new Set(order);
  const exclude = OPEN_POSTERDB_SOURCE_KEYS.filter(key => !included.has(key));
  return { order, exclude };
}

export function openPosterDbUrlForMeta(meta, imageKind, config, normalizedOptions = null) {
  if (!['poster', 'backdrop'].includes(imageKind) || config?.posterProvider !== 'openposterdb' || config.displayMode === 'info') return null;
  // El modo local no debe obtener notas externas ni siquiera mediante una imagen.
  if (config.ratings?.offline === true) return null;
  const options = normalizedOptions || normalizeOpenPosterDbOptions(config.posterOptions || {});
  if (!options) return null;
  const identity = openPosterDbIdentity(meta, imageKind === 'backdrop');
  if (!identity) return null;
  const { order, exclude } = openPosterDbSourcePreferences(config);
  // Diseño por tipo de imagen: con los valores predeterminados del póster se
  // aplica al backdrop el diseño curado de OpenPosterDB (tr/v/5) en vez de
  // estirar la fila inferior del póster sobre un fondo 16:9. Una opción
  // explícita distinta del default (posición, estilo o límite) se respeta
  // tal cual para ambas imágenes, como antes.
  const atPosterDefaults = options.position === DEFAULT_OPEN_POSTERDB_OPTIONS.position
    && options.badgeStyle === DEFAULT_OPEN_POSTERDB_OPTIONS.badgeStyle
    && options.ratingsLimit === DEFAULT_OPEN_POSTERDB_OPTIONS.ratingsLimit;
  const design = imageKind === 'backdrop' && atPosterDefaults
    ? OPEN_POSTERDB_BACKDROP_DESIGN
    : (imageKind === 'backdrop'
      ? { ...OPEN_POSTERDB_BACKDROP_DESIGN, position: options.position, badgeStyle: options.badgeStyle, ratingsLimit: options.ratingsLimit }
      : { ...OPEN_POSTERDB_POSTER_DESIGN, position: options.position, badgeStyle: options.badgeStyle, ratingsLimit: options.ratingsLimit });
  // Sin fuentes compatibles no se debe inventar un badge; límite 0 sí permite una imagen limpia.
  if (!order.length && design.ratingsLimit !== 0) return null;
  const path = [
    OPEN_POSTERDB_ORIGIN,
    encodeURIComponent(OPEN_POSTERDB_PUBLIC_KEY),
    identity.idType,
    `${imageKind}-default`,
    `${encodeURIComponent(identity.idValue)}.jpg`
  ].join('/');
  const query = new URLSearchParams({
    position: design.position,
    badge_style: design.badgeStyle,
    label_style: options.labelStyle,
    badge_size: options.badgeSize,
    badge_shape: options.badgeShape,
    badge_background: options.badgeBackground,
    font_size: design.fontSize,
    ratings_limit: String(design.ratingsLimit),
    ratings_order: order.join(','),
    // Enviarlo también vacío limpia exclusiones globales del operador público.
    ratings_exclude: exclude.join(',')
  });
  if (imageKind === 'poster') {
    query.set('fit', design.fit);
    query.set('imageSize', design.imageSize);
  } else {
    query.set('imageSize', design.imageSize);
    query.set('edge_inset_x', String(design.edgeInsetX));
    query.set('edge_inset_y', String(design.edgeInsetY));
  }
  return `${path}?${query.toString()}`;
}

export function applyOpenPosterDb(metas, config) {
  if (!Array.isArray(metas) || config?.posterProvider !== 'openposterdb' || config.displayMode === 'info') return metas;
  const options = normalizeOpenPosterDbOptions(config.posterOptions || {});
  if (!options || config.ratings?.offline === true) return metas;
  return metas.map(meta => {
    const poster = openPosterDbUrlForMeta(meta, 'poster', config, options);
    const background = options.backdrops
      ? openPosterDbUrlForMeta(meta, 'backdrop', config, options)
      : null;
    if (!poster && !background) return meta;
    return {
      ...meta,
      ...(poster ? { poster, posterShape: meta.posterShape || 'poster' } : {}),
      ...(background ? { background } : {})
    };
  });
}

export function applyPosterProvider(metas, config) {
  if (!Array.isArray(metas) || !config) return metas;
  // `displayMode` es opcional: su ausencia conserva el comportamiento legacy.
  // El modo local es una frontera de privacidad: ningún proveedor de imágenes sale en red.
  if (config.ratings?.offline === true || config.displayMode === 'info') return metas;
  if (config.posterProvider === 'openposterdb') return applyOpenPosterDb(metas, config);
  if (config.posterProvider === 'betterposters') {
    return applyBetterPosters(metas, config.posterRatingSource || 'avg');
  }
  if (config.posterProvider === 'none') return metas;
  // Sin clave: los pósters se resuelven en red (TVmaze/Wikipedia) en la capa
  // async de http.js; aquí no debe caer al fallback de RPDB por tener clave.
  if (config.posterProvider === 'keyless') return metas;
  if (config.rpdbKey) return applyRpdbPosters(metas, config.rpdbKey);
  return metas;
}

function providerIdFromCatalog(catalog) {
  const match = String(catalog?.id || '').match(/^watch_(?:movie|series)_(\d+)$/);
  return match ? Number(match[1]) : null;
}

export function selectPlatformCatalogs(catalogs, selectedProviderIds, perTypeLimit = DEFAULT_TMDB_PROVIDER_LIMIT) {
  if (!Array.isArray(catalogs) || !catalogs.length) return [];
  const chosen = Array.isArray(selectedProviderIds) && selectedProviderIds.length > 0
    ? new Set(selectedProviderIds.filter(isValidTmdbProviderId).map(Number))
    : null;
  const limit = chosen ? MAX_TMDB_PROVIDERS : perTypeLimit;
  const counts = { movie: 0, series: 0 };
  const out = [];
  for (const catalog of catalogs) {
    if (!catalog || (catalog.type !== 'movie' && catalog.type !== 'series')) continue;
    const providerId = providerIdFromCatalog(catalog);
    if (!providerId) continue;
    if (chosen && !chosen.has(providerId)) continue;
    if (counts[catalog.type] >= limit) continue;
    counts[catalog.type] += 1;
    out.push(catalog);
  }
  return out;
}
