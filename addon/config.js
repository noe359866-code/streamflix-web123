import { isValidStreamStyle } from './presentation.js';
import { cinemetaCatalogs } from './catalog.js';
import {
  MAX_TMDB_PROVIDERS,
  isValidMdblistKey,
  isValidRpdbKey,
  isValidTmdbKey,
  isValidTmdbProviderId,
  normalizeCatalogSources,
  normalizeOpenPosterDbOptions,
  normalizePosterProvider,
  normalizePosterRatingSource
} from './catalog-options.js';
import { normalizeRatingsConfig } from './ratings.js';
import { DEBRID_SERVICE_IDS, MAX_DEBRID_SERVICES, isValidDebridCredential } from './debrid.js';
import { TUNGTUBE_PROVIDER, isTungTubeConfigured } from './tungtube.js';
import { PENCARIMOVIE_PROVIDER, isPencariMovieConfigured } from './pencarimovie.js';
import { YOUPLEX_PROVIDER, isYouplexConfigured } from './youplex-direct.js';
import { STREMIO_ADDON_PROVIDERS, validStremioBase } from './providers/stremio-addon.js';

// FanPelis es la única fuente externa activada por defecto; PencariMovie es opt-in del operador.
export const DEFAULT_HLS_PROVIDERS = Object.freeze(['fanpelis']);
export const OPEN_MEDIA_PROVIDERS = Object.freeze(['archive', 'loc', 'nasa', 'europeana']);
export const LINK_MODES = Object.freeze(['both', 'torrents', 'hls']);
export const DEFAULT_LINK_MODE = 'both';

// Torznab ya existía; Prowlarr y Jackett son fuentes opcionales del mismo
// protocolo. No se activan peticiones nuevas si el operador no configura URL.
export const TORZNAB_PROVIDERS = Object.freeze({
  torznab: Object.freeze({ urlEnv: 'TORZNAB_URL', keyEnv: 'TORZNAB_API_KEY', label: 'Torznab' }),
  prowlarr: Object.freeze({ urlEnv: 'PROWLARR_URL', keyEnv: 'PROWLARR_API_KEY', label: 'Prowlarr' }),
  jackett: Object.freeze({ urlEnv: 'JACKETT_URL', keyEnv: 'JACKETT_API_KEY', label: 'Jackett' }),
  damagnet: Object.freeze({ urlEnv: 'DAMAGNET_URL', keyEnv: 'DAMAGNET_API_KEY', label: 'DaMagNet' }),
  magnetdownload: Object.freeze({ urlEnv: 'MAGNETDOWNLOAD_URL', keyEnv: 'MAGNETDOWNLOAD_API_KEY', label: 'MagnetDownload' }),
  megapeer: Object.freeze({ urlEnv: 'MEGAPEER_URL', keyEnv: 'MEGAPEER_API_KEY', label: 'MegaPeer' }),
  newstudio: Object.freeze({ urlEnv: 'NEWSTUDIO_URL', keyEnv: 'NEWSTUDIO_API_KEY', label: 'NewStudio' }),
  magnetissimo: Object.freeze({ urlEnv: 'MAGNETISSIMO_URL', keyEnv: 'MAGNETISSIMO_API_KEY', label: 'Magnetissimo' }),
  torrentindexer: Object.freeze({ urlEnv: 'TORRENT_INDEXER_URL', keyEnv: 'TORRENT_INDEXER_API_KEY', label: 'Torrent Indexer' }),
  bitmagnet: Object.freeze({ urlEnv: 'BITMAGNET_URL', keyEnv: 'BITMAGNET_API_KEY', label: 'Bitmagnet' })
});

// tpb-api/api documenta un servidor HTTP propio, no un servicio público permanente.
// Se registra como opcional para no activar el endpoint rhcloud antiguo sin konfigurarlo.
export const TPB_PROVIDER = Object.freeze({ id: 'tpb', urlEnv: 'TPB_API_URL', label: 'The Pirate Bay API' });
export const CPASBIEN_PROVIDER = Object.freeze({ id: 'cpasbien', urlEnv: 'CPASBIEN_BASE_URL', label: 'Cpasbien' });

export const manifest = {
  id: 'app.magnetar.stremio', version: '0.0.10', name: 'Magnetar',
  description: 'Catálogos de Cinemeta y Nuvio, FanPelis HLS, torrents en varios idiomas y MP4 de Internet Archive.',
  behaviorHints: { configurable: true, p2p: true },
  // El servidor añade los catálogos descubiertos en Nuvio a estas listas base de Cinemeta.
  resources: ['stream', 'catalog'], types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:'], catalogs: cinemetaCatalogs()
};

export const defaults = {
  providers: [
    'knaben', 'blackhole', 'torrentscsv', 'apibay', 'yts', 'solid', 'bitsearch', 'archive', 'loc', 'nasa', 'europeana', 'yggmy',
    'eztv', 'therarbg', 'bt4g', 'torrentdownload', 'torrentdownloads', 'limetorrents',
    'yourbittorrent', 'torrentfunk', 'torrentela', 'rutor',
    'nyaa', 'nekobt', 'animetosho', 'subsplease', 'tokyotosho', 'anirena', 'acgrip', 'acgnx', 'dmhy', 'animegarden', 'tsukihime', 'youplex',
    'frozenlayer', 'torrent9', 'uindex', 'torrentsome', 'torlock', 'rargb', 'showrss', 'trove',
    'kickass', 'btsow', 'torrentkitty', 'mikan', '1337x', 'tpbrun',
    'torrentgalaxy', 'extratorrent', 'hdrtorrent', 'torrenttip',
    'bangumimoe', 'anilibria', 'anibt', 'shanaproject', 'seadex',
    'zamundalife', 'filemood', 'sktorrent', 'btdirectory',
    'bigfangroup', 'comando', 'bt1lou', 'nnmclub',
    'mejortorrent', 'divxtotal', 'elitetorrent', 'hacktorrent', 'pelispanda', 'pasateatorrent', 'cinecalidad',
    'torrentsdb', 'freeclaw', 'magnetio', 'latinobox'
  ],
  languages: ['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino',
    'turco', 'arabe', 'polaco', 'hungaro', 'tailandes', 'holandes', 'sueco', 'danes', 'noruego',
    'finlandes', 'griego', 'hebreo', 'ucraniano', 'rumano', 'checo', 'tamil', 'hindi',
    'unknown'],
  qualities: ['2160p', '1080p', '720p', 'other'],
  sort: 'seeders',
  limit: 50
};
// Los cuatro addons de Stremio apagados por defecto en el código (26-dic-2026):
// Peerflix (HTTP 524), Torrentio (inestable, 502; casi siempre desde runners de
// GitHub), Comet (la instancia pública de ElfHosted devuelve sobre todo debrid) y
// MediaFusion (P2P según el perfil). Siguen siendo IDs conocidos para no invalidar
// tokens guardados y se reactivan con su `*_BASE_URL` (URL HTTPS válida).
export const LEGACY_PROVIDERS = ['btdig', 'bt52', 'dontorrent', 'tamilmv', 'rutrackerru', 'torrentby', 'torz', 'pipe', 'torrentio', 'peerflix', 'comet', 'mediafusion'];
const KNOWN_PROVIDERS = [...defaults.providers, ...LEGACY_PROVIDERS, ...Object.keys(TORZNAB_PROVIDERS), TPB_PROVIDER.id, CPASBIEN_PROVIDER.id];

export function validTorznabUrl(raw) {
  if (!raw) return null;
  try {
    const endpoint = new URL(String(raw).trim());
    if (!['http:', 'https:'].includes(endpoint.protocol) || !endpoint.hostname || endpoint.username || endpoint.password) return null;
    return endpoint;
  } catch { return null; }
}

export function validTpbApiUrl(raw) {
  if (!raw) return null;
  try {
    const endpoint = new URL(String(raw).trim());
    if (endpoint.protocol !== 'https:' || !endpoint.hostname || endpoint.username || endpoint.password) return null;
    return endpoint;
  } catch { return null; }
}

export function validCpasbienBaseUrl(raw) {
  if (!raw) return null;
  try {
    const endpoint = new URL(String(raw).trim());
    if (endpoint.protocol !== 'https:' || !endpoint.hostname || endpoint.username || endpoint.password
      || (endpoint.pathname !== '/' && endpoint.pathname !== '') || endpoint.search || endpoint.hash) return null;
    return endpoint;
  } catch { return null; }
}

// Todas las fuentes públicas-integradas están activas; los indexadores Torznab
// de servidor se suman sólo cuando su operador configura una URL válida.
export function serverProviders(env = process.env) {
  const optional = Object.entries(TORZNAB_PROVIDERS)
    .filter(([, settings]) => validTorznabUrl(env[settings.urlEnv]))
    .map(([id]) => id);
  if (validTpbApiUrl(env[TPB_PROVIDER.urlEnv])) optional.push(TPB_PROVIDER.id);
  if (validCpasbienBaseUrl(env[CPASBIEN_PROVIDER.urlEnv])) optional.push(CPASBIEN_PROVIDER.id);
  // Addons de Stremio inactivos por defecto (Torrentio, Peerflix, Comet, MediaFusion):
  // se suman solo si el operador fija su `*_BASE_URL` con una URL HTTPS válida.
  for (const spec of Object.values(STREMIO_ADDON_PROVIDERS)) {
    if (!defaults.providers.includes(spec.id) && validStremioBase(env[spec.urlEnv])) optional.push(spec.id);
  }
  return [...defaults.providers, ...optional];
}
/**
 * Fuentes directas disponibles en este proceso. FanPelis es la única fija;
 * TungTube y PencariMovie solo se suman con su URL HTTPS configurada.
 */
export function serverHlsProviders(env = process.env) {
  const providers = [...DEFAULT_HLS_PROVIDERS];
  if (isTungTubeConfigured(env)) providers.push(TUNGTUBE_PROVIDER.id);
  if (isPencariMovieConfigured(env)) providers.push(PENCARIMOVIE_PROVIDER.id);
  if (isYouplexConfigured(env)) providers.push(YOUPLEX_PROVIDER.id);
  return providers;
}

export function serverConfig(env = process.env) {
  return {
    ...defaults,
    providers: serverProviders(env),
    hlsProviders: serverHlsProviders(env),
    linkMode: DEFAULT_LINK_MODE
  };
}

export function parseConfig(token, env = process.env) {
  if (!token || token.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const c = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    const qualities = c.qualities ?? defaults.qualities, sort = c.sort ?? defaults.sort;
    const linkMode = c.linkMode ?? DEFAULT_LINK_MODE;
    const region = c.region ?? 'NI';
    let languages = c.languages ?? defaults.languages;
    if (c.languageVersion !== undefined && c.languageVersion !== 2) return null;
    if (c.languageVersion === undefined && languages.includes('portugues') && !languages.includes('portugues-br')) languages = [...languages, 'portugues-br'];
    const validList = (list, allowed, empty = false) => Array.isArray(list) && (empty || list.length > 0) && list.every(x => allowed.includes(x)) && new Set(list).size === list.length;
    // La validación srrDB viene activada por defecto: el token sólo guarda `false` al desactivarla.
    let srrdb;
    if (c.srrdb !== undefined) {
      if (typeof c.srrdb !== 'boolean') return null;
      srrdb = c.srrdb;
    }
    // Los campos heredados providers/direct/formats se aceptan, pero no seleccionan fuentes ni opciones de reproducción.
    if (c.providers !== undefined && !validList(c.providers, KNOWN_PROVIDERS, true)) return null;
    if (!LINK_MODES.includes(linkMode)) return null;
    if (!validList(qualities, defaults.qualities) || !validList(languages, defaults.languages) || !['seeders', 'quality'].includes(sort) || !/^[A-Z]{2}$/.test(region) || !Number.isInteger(c.limit) || c.limit < 1 || c.limit > 100) return null;
    if (c.streamStyle !== undefined && !isValidStreamStyle(c.streamStyle)) return null;
    let catalogSources;
    if (c.catalogs !== undefined) {
      catalogSources = normalizeCatalogSources(c.catalogs);
      if (!catalogSources) return null;
    }
    let tmdbKey = '';
    if (c.tmdbKey !== undefined) {
      if (typeof c.tmdbKey !== 'string') return null;
      const trimmed = c.tmdbKey.trim();
      if (trimmed) {
        if (!isValidTmdbKey(trimmed)) return null;
        tmdbKey = trimmed;
      }
    }
    let tmdbProviders;
    if (c.tmdbProviders !== undefined) {
      if (!Array.isArray(c.tmdbProviders) || c.tmdbProviders.length > MAX_TMDB_PROVIDERS) return null;
      const unique = [];
      const seenProviders = new Set();
      for (const rawId of c.tmdbProviders) {
        if (!isValidTmdbProviderId(rawId)) return null;
        const id = Number(rawId);
        if (seenProviders.has(id)) return null;
        seenProviders.add(id);
        unique.push(id);
      }
      if (unique.length) tmdbProviders = unique;
    }
    let rpdbKey = '';
    if (c.rpdbKey !== undefined) {
      if (typeof c.rpdbKey !== 'string') return null;
      const trimmed = c.rpdbKey.trim();
      if (trimmed) {
        if (!isValidRpdbKey(trimmed)) return null;
        rpdbKey = trimmed;
      }
    }
    let displayMode;
    if (c.displayMode !== undefined) {
      if (!['info', 'poster', 'both'].includes(c.displayMode)) return null;
      displayMode = c.displayMode;
    }
    let posterProvider;
    if (c.posterProvider !== undefined) {
      posterProvider = normalizePosterProvider(c.posterProvider);
      if (!posterProvider) return null;
    }
    let posterOptions;
    if (posterProvider === 'openposterdb' || c.posterOptions !== undefined) {
      if (posterProvider !== 'openposterdb') return null;
      posterOptions = normalizeOpenPosterDbOptions(c.posterOptions || {});
      if (!posterOptions) return null;
    }
    let posterRatingSource;
    if (c.posterRatingSource !== undefined) {
      posterRatingSource = normalizePosterRatingSource(c.posterRatingSource);
      if (!posterRatingSource) return null;
    }
    let mdblistKey = '';
    if (c.mdblistKey !== undefined) {
      if (typeof c.mdblistKey !== 'string') return null;
      const trimmed = c.mdblistKey.trim();
      if (trimmed) {
        if (!isValidMdblistKey(trimmed)) return null;
        mdblistKey = trimmed;
      }
    }
    let ratings;
    if (c.ratings !== undefined) {
      ratings = normalizeRatingsConfig(c.ratings);
      if (!ratings) return null;
    }
    let debrid = [];
    if (c.debrid !== undefined) {
      if (!Array.isArray(c.debrid) || c.debrid.length > MAX_DEBRID_SERVICES) return null;
      const seen = new Set();
      for (const entry of c.debrid) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !DEBRID_SERVICE_IDS.has(entry.s) || seen.has(entry.s)) return null;
        if (!isValidDebridCredential(entry.s, entry.k)) return null;
        seen.add(entry.s);
        debrid.push({ service: entry.s, apiKey: entry.k.trim() });
      }
    }
    return {
      providers: serverProviders(env), hlsProviders: serverHlsProviders(env), linkMode,
      qualities, languages, sort, limit: c.limit, region, debrid,
      ...(srrdb === false ? { srrdb: false } : {}),
      ...(c.streamStyle ? { streamStyle: c.streamStyle } : {}),
      ...(catalogSources ? { catalogSources } : {}),
      ...(displayMode ? { displayMode } : {}),
      ...(tmdbKey ? { tmdbKey } : {}),
      ...(tmdbProviders ? { tmdbProviders } : {}),
      ...(rpdbKey ? { rpdbKey } : {}),
      ...(posterProvider ? { posterProvider } : {}),
      ...(posterOptions ? { posterOptions } : {}),
      ...(posterRatingSource && posterRatingSource !== 'avg' ? { posterRatingSource } : {}),
      ...(mdblistKey ? { mdblistKey } : {}),
      ...(ratings ? { ratings } : {})
    };
  } catch { return null; }
}
