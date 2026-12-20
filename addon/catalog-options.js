// Opciones compartidas de catálogos (IMDb/Cinemeta, Nuvio, TMDb), pósters (RPDB / BetterPosters)
// y credenciales de puntuaciones (MDBList). Las claves del usuario viajan únicamente en su token
// personal y nunca se registran ni se reenvían a terceros no autorizados.

export const CATALOG_SOURCE_IDS = Object.freeze(['imdb', 'nuvio', 'tmdb']);
export const DEFAULT_CATALOG_SOURCES = Object.freeze({ imdb: true, nuvio: true, tmdb: false });
export const DEFAULT_TMDB_PROVIDER_LIMIT = 5;
export const MAX_TMDB_PROVIDERS = 12;

export const POSTER_PROVIDERS = Object.freeze(['none', 'rpdb', 'betterposters']);
export const BETTER_POSTER_SOURCES = Object.freeze(['avg', 'IM', 'TM', 'RT', 'MC', 'TR', 'LB', 'RE']);
export const BETTER_POSTERS_ORIGIN = 'https://btttr.cc';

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

export function applyPosterProvider(metas, config) {
  if (!Array.isArray(metas) || !config) return metas;
  if (config.posterProvider === 'betterposters') {
    return applyBetterPosters(metas, config.posterRatingSource || 'avg');
  }
  if (config.posterProvider === 'none') return metas;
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
