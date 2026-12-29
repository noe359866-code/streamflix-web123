import { getStreams } from './index.js';
import { defaults, serverConfig, serverProviders, TORZNAB_PROVIDERS } from './config.js';
import { isLiveFetcher } from './compat.js';
import { PUBLIC_TRACKERS, comparableTitle, createRequestGate, hashOf, magnetUri, normalize } from './common.js';
import { AddonError, budgetMs, classifyError, getRequestSignal, waitForAbort, withDeadline } from './errors.js';
import { retryAfterSeconds, sendJsonPayload } from './http-payload.js';
import { cinemetaMetaGate } from './provider-gates.js';
import { checkCancellation } from './provider-support.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { SPANISH_AUDIO } from './languages.js';
import {
  OPEN_POSTERDB_BACKDROP_DESIGN, OPEN_POSTERDB_ORIGIN, OPEN_POSTERDB_POSTER_DESIGN,
  OPEN_POSTERDB_PUBLIC_KEY
} from './catalog-options.js';

// Buscador de la web principal (`/`): identifica la obra SOLO por nombre, ID TMDb
// e ID IMDb (sin tokens, debrid ni parámetros de proveedores) y reutiliza el motor
// de torrents con los filtros estrictos de título/año/episodio.
// Archive/LOC/NASA/Europeana entregan archivos directos, no torrents: no se invocan aquí.
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const NON_TORRENT_PROVIDERS = new Set(['archive', 'loc', 'nasa', 'europeana']);
const MAX_TMDb_ID = 2_147_483_647;
const MAX_NAME = 120;
const MAX_SUGGESTIONS = 8;
const MAX_TORRENTS = 50;
const MAX_TORRENTS_RESTRINGIDO = 120;
// Política fija de la web pública: no es una preferencia ni un parámetro de URL.
// `unknown` queda deliberadamente fuera; solo entra audio español detectado.
export const WEB_SPANISH_AUDIO = Object.freeze(['latino', 'castellano', 'espanol']);

export function hasDetectedSpanishAudio(torrent) {
  return (Array.isArray(torrent?.languages) ? torrent.languages : []).some(entry => {
    const id = String(typeof entry === 'string' ? entry : entry?.id || '').trim().toLowerCase();
    return SPANISH_AUDIO.has(id);
  });
}
// Calidades que una búsqueda puede acotar antes de aplicar el cupo: el
// aportador por API solo admite 2160p/1080p por defecto, y sin recortar
// aquí los 720p llenaban el cupo y un 1080p/4K en español con pocas
// semillas quedaba fuera antes del ranking. Se acota solo cuando quien
// llama pasa `qualities` (o fija `UMBRA_CALIDADES` pidiendo idioma): la
// CLI local de aportes, sin esa política, conserva cualquier calidad.
const CALIDADES_BUSCADOR = ['2160p', '1080p', '720p', 'other'];
const calidadesValidas = valores => [...new Set((Array.isArray(valores) ? valores : [])
  .map(v => String(v).trim().toLowerCase()).filter(v => CALIDADES_BUSCADOR.includes(v)))];
const STREAM_CACHE_CONTROL = 'public, max-age=0, s-maxage=900, stale-while-revalidate=900';
const EMPTY_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120';
const TITLES_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=900';
const STREAM_CACHE_TTL_MS = 15 * 60_000;
const EMPTY_CACHE_TTL_MS = 60_000;
const LEADING_ARTICLE = /^(?:the|a|an|el|la|los|las|lo)\s+/;

const catalogSearchGate = createRequestGate({ propagateErrors: true, ttlMs: 10 * 60_000, emptyTtlMs: 60_000, minIntervalMs: 250, maxEntries: 400 });
const tmdbLookupGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 300, maxEntries: 400 });

class WebSearchError extends AddonError {
  constructor(code, message, status = 400, extra = null) {
    super(code, message, status);
    if (extra && typeof extra === 'object') this.extra = extra;
  }
}

const cleanSpace = value => String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

export function parseImdbInput(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value.length > 220) throw new WebSearchError('INVALID_IMDB_ID', 'El ID de IMDb es demasiado largo.', 400, { field: 'imdb' });
  const direct = value.match(/^tt(\d{1,14})$/i);
  if (direct) return `tt${direct[1]}`;
  const link = value.match(/^https?:\/\/(?:www\.)?imdb\.com\/title\/(tt\d{1,14})(?:[/?#][^\s]*)?$/i);
  if (link) return link[1].toLowerCase();
  throw new WebSearchError('INVALID_IMDB_ID', 'Usa un ID de IMDb como tt0133093 o su enlace imdb.com/title/tt…', 400, { field: 'imdb' });
}

export function parseTmdbInput(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value.length > 220) throw new WebSearchError('INVALID_TMDB_ID', 'El ID de TMDb es demasiado largo.', 400, { field: 'tmdb' });
  let digits = '';
  let hint = null;
  const prefixed = value.match(/^(?:(movie|tv|series)[:\s/]+)?(\d{1,10})$/i);
  if (prefixed) {
    hint = prefixed[1] ? (prefixed[1].toLowerCase() === 'movie' ? 'movie' : 'series') : null;
    digits = prefixed[2];
  } else {
    const link = value.match(/^https?:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/(\d{1,10})(?:[-/?#][^\s]*)?$/i);
    if (!link) throw new WebSearchError('INVALID_TMDB_ID', 'Usa un ID numérico de TMDb (p. ej. 603) o su enlace themoviedb.org/movie/… o /tv/…', 400, { field: 'tmdb' });
    hint = link[1].toLowerCase() === 'movie' ? 'movie' : 'series';
    digits = link[2];
  }
  const id = Number(digits);
  if (!Number.isSafeInteger(id) || id < 1 || id > MAX_TMDb_ID) {
    throw new WebSearchError('INVALID_TMDB_ID', 'El ID de TMDb debe ser un entero positivo válido.', 400, { field: 'tmdb' });
  }
  return { id, hint };
}

function positivePart(raw, fallback, field) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const text = String(raw).trim();
  if (!/^\d{1,3}$/.test(text)) {
    throw new WebSearchError('INVALID_EPISODE', 'Temporada y episodio deben ser enteros entre 1 y 999.', 400, { field });
  }
  const n = Number(text);
  if (n < 1 || n > 999) throw new WebSearchError('INVALID_EPISODE', 'Temporada y episodio deben ser enteros entre 1 y 999.', 400, { field });
  return n;
}

export function splitNameYear(raw) {
  const name = cleanSpace(raw);
  const match = name.match(/^(.*?)\s*\(?\b((?:19|20)\d{2})\b\)?$/);
  if (match && match[1].trim()) return { title: match[1].trim(), year: Number(match[2]) };
  return { title: name, year: null };
}

function withoutArticle(value) {
  return comparableTitle(value).replace(LEADING_ARTICLE, '').trim();
}

// «Matrix» y «The Matrix» son el mismo título; «Dune» y «Dune: Part Two» nunca lo son.
export function sameWorkTitle(a, b) {
  const left = comparableTitle(a);
  const right = comparableTitle(b);
  if (!left || !right) return false;
  return left === right || (withoutArticle(a) !== '' && withoutArticle(a) === withoutArticle(b));
}

export function parseWebSearchParams(params) {
  const rawName = params.get('name') ?? params.get('q') ?? '';
  if (String(rawName).length > 240) throw new WebSearchError('INVALID_NAME', 'El nombre es demasiado largo.', 400, { field: 'name' });
  const { title: name, year: nameYear } = splitNameYear(rawName);
  if (name.length > MAX_NAME) throw new WebSearchError('INVALID_NAME', `El nombre no puede superar ${MAX_NAME} caracteres.`, 400, { field: 'name' });
  const imdbId = parseImdbInput(params.get('imdb'));
  const tmdb = parseTmdbInput(params.get('tmdb'));
  if (!name && !imdbId && !tmdb) {
    throw new WebSearchError('MISSING_QUERY', 'Indica el nombre, el ID de TMDb o el ID de IMDb.', 400, { field: 'name' });
  }
  if (name && !comparableTitle(name)) {
    throw new WebSearchError('INVALID_NAME', 'El nombre no contiene letras ni números válidos.', 400, { field: 'name' });
  }
  const rawType = (params.get('type') || '').trim().toLowerCase();
  if (rawType && !['movie', 'series', 'auto'].includes(rawType)) {
    throw new WebSearchError('INVALID_TYPE', 'El tipo debe ser movie o series.', 400, { field: 'type' });
  }
  if (tmdb?.hint && rawType && rawType !== 'auto' && rawType !== tmdb.hint) {
    throw new WebSearchError('TYPE_MISMATCH', 'El enlace de TMDb y el tipo elegido no coinciden.', 400, { field: 'type' });
  }
  const type = rawType || tmdb?.hint || (imdbId ? 'auto' : 'movie');
  const hasSeason = params.has('season') && String(params.get('season')).trim() !== '';
  const hasEpisode = params.has('episode') && String(params.get('episode')).trim() !== '';
  const season = positivePart(params.get('season'), 1, 'season');
  const episode = positivePart(params.get('episode'), 1, 'episode');
  if (type === 'movie' && (hasSeason || hasEpisode)) {
    throw new WebSearchError('INVALID_EPISODE', 'Temporada y episodio solo aplican a series.', 400, { field: hasSeason ? 'season' : 'episode' });
  }
  // Filtros opcionales del cliente: solo se aplican si el usuario los pide.
  // `languages` acepta valores repetidos o separados por comas/barras; `qualities`
  // sigue el mismo formato. Vacíos = sin filtro (todos los resultados).
  const languages = [...params.getAll('languages'), ...String(params.get('languages') || '').split(/[,\s|]+/)]
    .map(v => String(v).trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);
  const qualities = [...params.getAll('qualities'), ...String(params.get('qualities') || '').split(/[,\s|]+/)]
    .map(v => String(v).trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);
  return { name, nameYear, imdbId, tmdbId: tmdb?.id ?? null, tmdbHint: tmdb?.hint ?? null, type, season, episode, languages, qualities };
}

function safeTmdbId(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_TMDb_ID ? n : null;
}

function safeYear(meta) {
  const raw = meta?.year ?? meta?.releaseInfo ?? meta?.released ?? '';
  const found = String(raw).match(/\b((?:19|20)\d{2})\b/)?.[1];
  return found ? Number(found) : null;
}

export function safePosterUrl(value) {
  if (typeof value !== 'string' || value.length > 400) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.hostname === 'images.metahub.space') {
      return url.href.replace('/poster/small/', '/poster/medium/');
    }
    if (url.hostname === 'image.tmdb.org' && /^\/t\/p\/(?:w185|w342|w500|w780|w1280|original)\/[A-Za-z0-9._-]+$/.test(url.pathname)) return url.href;
    return null;
  } catch { return null; }
}

// La ficha de una serie trae todos sus episodios: las de miles de capítulos
// («Sesame Street», telenovelas, anime largo) pasan de sobra los 750 KB.
const MAX_SERIES_META_BYTES = 4_000_000;

async function readJson(fetcher, url, timeoutMs = 6000, maxBytes = 750_000) {
  const response = await fetchUpstream(fetcher, url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs))),
    maxBytes
  });
  if (response.status === 404) return null;
  assertCompleteResponse(response);
  let data;
  try { data = await response.json(); } catch { throw new SyntaxError('JSON de metadatos inválido'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new SyntaxError('Respuesta de metadatos inválida');
  return data;
}

function previewOf(raw, type) {
  if (!raw || typeof raw !== 'object') return null;
  const imdbId = String(raw.imdb_id || raw.id || '').toLowerCase();
  if (!/^tt\d{1,14}$/.test(imdbId)) return null;
  if (raw.type && raw.type !== type) return null;
  const name = cleanSpace(raw.name).slice(0, 200);
  if (!name) return null;
  return {
    type,
    name,
    year: safeYear(raw),
    imdbId,
    tmdbId: safeTmdbId(raw.moviedb_id ?? raw.tmdb_id),
    poster: safePosterUrl(raw.poster)
  };
}

/**
 * Póster tipo Netflix para la ficha: OpenPosterDB (clave pública, sin
 * credenciales) con sus diseños curados por tipo de imagen — fila inferior
 * centrada (bc/h) en el póster y columna superior derecha (tr/v) en el
 * backdrop — en vez de heredar los defaults del operador público, cuyo
 * orden de fuentes empieza en `mal`: cinco plataformas en el póster
 * (IMDb→TMDb→RT→Metacritic→Letterboxd) y el resto excluido; `fit=blur`
 * fija el marco 2:3 del póster y el backdrop se pide en `small`
 * (1280×720, suficiente para la tarjeta y más ligero), con solo tres
 * badges en su columna para que el recorte `cover` no los ampute. La
 * disponibilidad de cada nota depende de la instancia y del título: si
 * una fuente no trae nota, OpenPosterDB simplemente dibuja menos badges.
 * El póster prefiere IMDb y el backdrop TMDb, con el otro ID como respaldo,
 * igual que en el addon. TMDb/MetaHub quedan como fallback en el cliente
 * si la imagen de OpenPosterDB no carga. Devuelve `{ poster, backdrop }`
 * o null.
 */
const WEB_POSTER_RATING_ORDER = 'imdb,tmdb,rt,mc,lb';
const WEB_POSTER_RATING_EXCLUDE = 'rta,trakt,mal,mdblist,ebert';

export function openPosterDbWorkImages(work) {
  if (!work || typeof work !== 'object') return null;
  const imdbId = /^tt\d{5,12}$/.test(String(work.imdbId || '').toLowerCase())
    ? String(work.imdbId).toLowerCase() : null;
  const tmdbId = Number.isSafeInteger(work.tmdbId) && work.tmdbId > 0 ? work.tmdbId : null;
  if (!imdbId && !tmdbId) return null;
  const tmdbType = work.type === 'series' || work.type === 'tv' ? 'series' : 'movie';
  const identityFor = kind => {
    const preferTmdb = kind === 'backdrop';
    if (preferTmdb && tmdbId) return { idType: 'tmdb', idValue: `${tmdbType}-${tmdbId}` };
    if (!preferTmdb && imdbId) return { idType: 'imdb', idValue: imdbId };
    if (tmdbId) return { idType: 'tmdb', idValue: `${tmdbType}-${tmdbId}` };
    return { idType: 'imdb', idValue: imdbId };
  };
  const build = kind => {
    const design = kind === 'poster' ? OPEN_POSTERDB_POSTER_DESIGN : OPEN_POSTERDB_BACKDROP_DESIGN;
    const { idType, idValue } = identityFor(kind);
    const path = [
      OPEN_POSTERDB_ORIGIN,
      encodeURIComponent(OPEN_POSTERDB_PUBLIC_KEY),
      idType,
      `${kind}-default`,
      `${encodeURIComponent(idValue)}.jpg`
    ].join('/');
    const query = new URLSearchParams({
      position: design.position,
      badge_style: design.badgeStyle,
      label_style: design.labelStyle,
      badge_size: design.badgeSize,
      badge_shape: design.badgeShape,
      badge_background: design.badgeBackground,
      font_size: design.fontSize,
      // El póster lleva las cinco plataformas en su fila inferior; el
      // backdrop se queda en tres para que el recorte `cover` de la
      // tarjeta ancha o el hero no ampute la columna superior derecha.
      ratings_limit: kind === 'poster' ? '5' : '3',
      ratings_order: WEB_POSTER_RATING_ORDER,
      ratings_exclude: WEB_POSTER_RATING_EXCLUDE
    });
    if (kind === 'poster') {
      query.set('fit', design.fit);
      query.set('imageSize', design.imageSize);
      query.set('lang', 'es');
    } else {
      query.set('imageSize', 'small');
      query.set('edge_inset_x', String(design.edgeInsetX));
      query.set('edge_inset_y', String(design.edgeInsetY));
    }
    return `${path}?${query.toString()}`;
  };
  return { poster: build('poster'), backdrop: build('backdrop') };
}

async function fetchCinemetaMeta(fetcher, type, imdbId) {
  const load = async () => {
    const data = await readJson(fetcher, `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`, 6000, type === 'series' ? MAX_SERIES_META_BYTES : undefined);
    const raw = data?.meta;
    if (!raw || typeof raw !== 'object' || !cleanSpace(raw.name)) return [];
    const echoed = String(raw.imdb_id || raw.id || imdbId).toLowerCase();
    if (echoed !== imdbId) return [];
    return [raw];
  };
  const rows = isLiveFetcher(fetcher)
    ? await cinemetaMetaGate(`${type}:${imdbId}`, load)
    : await load();
  return rows[0] || null;
}

async function searchCinemetaType(fetcher, type, query) {
  const load = async () => {
    const data = await readJson(fetcher, `${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`, 5000);
    if (!data) return [];
    if (!Array.isArray(data.metas)) throw new SyntaxError('Búsqueda de Cinemeta inválida');
    const seen = new Set();
    const out = [];
    for (const raw of data.metas.slice(0, 40)) {
      const item = previewOf(raw, type);
      if (!item || seen.has(item.imdbId)) continue;
      seen.add(item.imdbId);
      out.push(item);
      if (out.length >= 20) break;
    }
    return out;
  };
  return isLiveFetcher(fetcher) ? catalogSearchGate(`${type}:${normalize(query)}`, load) : load();
}

function targetTypes(input) {
  if (input.tmdbHint) return [input.tmdbHint];
  if (input.type === 'auto') return ['movie', 'series'];
  return [input.type];
}

async function searchCinemeta(fetcher, types, query) {
  const groups = await Promise.all(types.map(type => searchCinemetaType(fetcher, type, query)));
  const seen = new Set();
  const merged = [];
  // Intercala películas y series conservando el ranking de Cinemeta dentro de cada tipo.
  for (let i = 0; i < 20; i++) {
    for (const group of groups) {
      const item = group[i];
      if (!item) continue;
      const key = `${item.type}:${item.imdbId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

function rankSuggestions(items, query) {
  const needle = comparableTitle(splitNameYear(query).title);
  const shortNeedle = withoutArticle(splitNameYear(query).title);
  return items
    .map((item, index) => {
      const candidate = comparableTitle(item.name);
      const rank = candidate === needle ? 0
        : withoutArticle(item.name) === shortNeedle ? 1
          : candidate.startsWith(`${needle} `) ? 2 : 3;
      return { item, rank, index };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(entry => entry.item)
    .slice(0, MAX_SUGGESTIONS);
}

function workFromMeta(meta, type, imdbId, fallbackPoster = null) {
  const genres = Array.isArray(meta.genres) ? meta.genres : Array.isArray(meta.genre) ? meta.genre : [];
  const description = cleanSpace(meta.description || meta.overview || '').slice(0, 1200);
  const work = {
    type,
    name: cleanSpace(meta.name).slice(0, 200),
    year: safeYear(meta),
    imdbId,
    tmdbId: safeTmdbId(meta.moviedb_id),
    poster: safePosterUrl(meta.poster) || fallbackPoster,
    backdrop: safePosterUrl(meta.background || meta.backdrop) || null,
    genres: genres.filter(g => typeof g === 'string').map(g => cleanSpace(g).slice(0, 40)).filter(Boolean).slice(0, 5),
    description
  };
  // Reparto simple si la fuente ya lo trae como nombres (sin foto ni
  // personaje): la clave solo aparece con datos, nunca vacía.
  if (Array.isArray(meta.cast)) {
    const cast = meta.cast
      .filter(name => typeof name === 'string')
      .map(name => ({ name: cleanSpace(name).slice(0, 80), character: '', photo: null, personId: null }))
      .filter(person => person.name)
      .slice(0, 12);
    if (cast.length) work.cast = cast;
  }
  return work;
}

async function fetchTmdbWork(fetcher, env, tmdbId, types) {
  const live = isLiveFetcher(fetcher);
  for (const type of types) {
    checkCancellation();
    const tmdbType = type === 'series' ? 'tv' : 'movie';
    const load = () => requestTmdb(`/${tmdbType}/${tmdbId}?append_to_response=external_ids,credits`, fetcher, env);
    try {
      const data = live ? await tmdbLookupGate(`${tmdbType}:${tmdbId}`, load) : await load();
      return { type, data };
    } catch (error) {
      if (error?.status === 404) continue;
      throw error;
    }
  }
  return null;
}

function nameMatchOf(inputName, ...canonicalNames) {
  if (!inputName) return null;
  const { title } = splitNameYear(inputName);
  return canonicalNames.some(candidate => sameWorkTitle(title, candidate)) ? 'exact' : 'id-authoritative';
}

async function enrichCandidates(fetcher, candidates, limit = 4) {
  const head = candidates.slice(0, limit);
  const metas = await Promise.allSettled(head.map(item => fetchCinemetaMeta(fetcher, item.type, item.imdbId)));
  return candidates.map((item, index) => {
    const settled = index < limit ? metas[index] : null;
    const meta = settled?.status === 'fulfilled' ? settled.value : null;
    if (!meta) return item;
    return { ...item, tmdbId: safeTmdbId(meta.moviedb_id) ?? item.tmdbId, poster: safePosterUrl(meta.poster) || item.poster };
  });
}

export async function resolveWebWork(input, fetcher, env = process.env) {
  const types = targetTypes(input);
  const tmdbAvailable = hasTmdbCredentials(env);

  // 1) IMDb explícito: es autoritativo; si también llega TMDb se cruzan ambos IDs.
  if (input.imdbId) {
    let found = null;
    for (const type of types) {
      const meta = await fetchCinemetaMeta(fetcher, input.type === 'auto' ? type : input.type, input.imdbId);
      if (meta) { found = { type, meta }; break; }
    }
    if (!found) throw new WebSearchError('TITLE_NOT_FOUND', 'No se encontró ese ID de IMDb en el catálogo para el tipo indicado.', 404, { tmdbLookup: tmdbAvailable });
    const work = workFromMeta(found.meta, found.type, input.imdbId);
    if (input.tmdbId) {
      if (work.tmdbId) {
        if (work.tmdbId !== input.tmdbId) {
          throw new WebSearchError('ID_MISMATCH', `Los IDs no apuntan a la misma obra: IMDb ${work.imdbId} es «${work.name}»${work.year ? ` (${work.year})` : ''}, TMDb ${work.tmdbId}.`, 409, { tmdbLookup: tmdbAvailable });
        }
      } else if (tmdbAvailable) {
        const tmdbHit = await fetchTmdbWork(fetcher, env, input.tmdbId, [found.type]);
        const tmdbImdb = String(tmdbHit?.data?.external_ids?.imdb_id || tmdbHit?.data?.imdb_id || '').toLowerCase();
        if (tmdbImdb !== work.imdbId) {
          throw new WebSearchError('ID_MISMATCH', 'El ID de TMDb y el ID de IMDb pertenecen a títulos distintos.', 409, { tmdbLookup: tmdbAvailable });
        }
        work.tmdbId = input.tmdbId;
      } else {
        throw new WebSearchError('ID_CROSSCHECK_UNAVAILABLE', 'Cinemeta no declara el ID de TMDb de esta obra y el servidor no tiene credencial de TMDb para cruzarlo. Busca con un solo ID o con el nombre.', 409, { tmdbLookup: false });
      }
    }
    if (found.type === 'movie' && (input.type === 'movie') && input.nameYear && work.year && input.nameYear !== work.year) {
      // El ID manda, pero se señala en la ficha para no ocultar una discrepancia de año en el nombre.
      work.yearNote = `El nombre llevaba el año ${input.nameYear}; la ficha de IMDb indica ${work.year}.`;
    }
    work.nameMatch = nameMatchOf(input.name, work.name);
    if (found.type === 'series') { work.season = input.season; work.episode = input.episode; }
    return { kind: 'work', work, metadata: found.meta };
  }

  // 2) Solo TMDb (o TMDb + nombre): con credencial de servidor se resuelve en TMDb;
  //    sin ella, nombre + `moviedb_id` de Cinemeta permite cruzarlo sin clave.
  if (input.tmdbId) {
    if (tmdbAvailable) {
      const hit = await fetchTmdbWork(fetcher, env, input.tmdbId, types);
      if (!hit) throw new WebSearchError('TITLE_NOT_FOUND', 'TMDb no encontró ese ID para el tipo indicado.', 404, { tmdbLookup: true });
      const imdbId = String(hit.data?.external_ids?.imdb_id || hit.data?.imdb_id || '').toLowerCase();
      if (!/^tt\d{1,14}$/.test(imdbId)) {
        throw new WebSearchError('NO_IMDB_ID', 'Esa ficha de TMDb no tiene un ID de IMDb asociado; prueba a buscar por nombre.', 422, { tmdbLookup: true });
      }
      const meta = await fetchCinemetaMeta(fetcher, hit.type, imdbId);
      if (!meta) throw new WebSearchError('TITLE_NOT_FOUND', 'El título existe en TMDb pero no tiene metadatos en Cinemeta.', 404, { tmdbLookup: true });
      const work = { ...workFromMeta(meta, hit.type, imdbId), tmdbId: input.tmdbId };
      if (!work.poster) work.poster = safePosterUrl(hit.data?.poster_path ? `https://image.tmdb.org/t/p/w342${hit.data.poster_path}` : '');
      const tmdbTitles = [hit.data?.title, hit.data?.name, hit.data?.original_title, hit.data?.original_name];
      work.nameMatch = nameMatchOf(input.name, work.name, ...tmdbTitles);
      if (hit.type === 'series') { work.season = input.season; work.episode = input.episode; }
      return { kind: 'work', work, metadata: meta };
    }
    if (!input.name) {
      throw new WebSearchError('TMDB_LOOKUP_UNAVAILABLE', 'Para buscar solo con un ID de TMDb el servidor necesita TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN. Añade también el nombre o usa el ID de IMDb.', 400, { field: 'tmdb', tmdbLookup: false });
    }
    const matches = await exactNameMatches(fetcher, types, input.name, input.nameYear);
    if (!matches.exact.length) {
      throw new WebSearchError('TITLE_NOT_FOUND', 'No hay una coincidencia exacta de nombre para cruzar ese ID de TMDb.', 404, { candidates: matches.suggestions, tmdbLookup: false });
    }
    const enriched = await enrichCandidates(fetcher, matches.exact, 4);
    const chosen = enriched.find(item => item.tmdbId === input.tmdbId);
    if (!chosen) {
      const knownOther = enriched.some(item => item.tmdbId && item.tmdbId !== input.tmdbId);
      throw new WebSearchError(
        knownOther ? 'ID_MISMATCH' : 'ID_CROSSCHECK_UNAVAILABLE',
        knownOther
          ? 'El nombre y el ID de TMDb no corresponden a la misma obra.'
          : 'No se pudo confirmar ese ID de TMDb sin credencial de TMDb en el servidor; elige la ficha por nombre o aporta el ID de IMDb.',
        409,
        { candidates: enriched, tmdbLookup: false }
      );
    }
    const meta = await fetchCinemetaMeta(fetcher, chosen.type, chosen.imdbId);
    const work = { ...(meta ? workFromMeta(meta, chosen.type, chosen.imdbId, chosen.poster) : { ...chosen, genres: [] }), tmdbId: input.tmdbId, nameMatch: 'exact' };
    if (work.type === 'series') { work.season = input.season; work.episode = input.episode; }
    return { kind: 'work', work, metadata: meta };
  }

  // 3) Solo nombre: nunca se elige una secuela ni un título parecido en silencio.
  const { title } = splitNameYear(input.name);
  if (title.length < 2 && !/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title)) {
    throw new WebSearchError('INVALID_NAME', 'Escribe al menos 2 caracteres del nombre o indica un ID.', 400, { field: 'name' });
  }
  const { exact, all } = await exactNameMatches(fetcher, types, input.name, input.nameYear);
  const suggestions = rankSuggestions(all, input.name);
  if (!exact.length) {
    throw new WebSearchError(
      'TITLE_NOT_FOUND',
      input.nameYear
        ? `No se encontró «${title}» (${input.nameYear}) con ese año exacto.`
        : `No se encontró una coincidencia exacta para «${title}». Elige una sugerencia o aporta su ID.`,
      404,
      { candidates: suggestions, tmdbLookup: tmdbAvailable }
    );
  }
  if (exact.length > 1) {
    return { kind: 'disambiguation', candidates: await enrichCandidates(fetcher, exact, 4), tmdbLookup: tmdbAvailable };
  }
  const [only] = exact;
  const meta = await fetchCinemetaMeta(fetcher, only.type, only.imdbId);
  if (!meta) throw new WebSearchError('TITLE_NOT_FOUND', 'No se pudieron cargar los metadatos completos de ese título.', 404, { tmdbLookup: tmdbAvailable });
  const work = { ...workFromMeta(meta, only.type, only.imdbId, only.poster), nameMatch: 'exact' };
  if (work.type === 'series') { work.season = input.season; work.episode = input.episode; }
  return { kind: 'work', work, metadata: meta };
}

async function exactNameMatches(fetcher, types, rawName, wantedYear) {
  const { title } = splitNameYear(rawName);
  const all = await searchCinemeta(fetcher, types, title);
  const exactTitle = all.filter(item => sameWorkTitle(item.name, title));
  const exact = wantedYear ? exactTitle.filter(item => item.year === wantedYear) : exactTitle;
  return { exact, all };
}

function fallbackTorrent(stream) {
  const infoHash = hashOf(stream.infoHash || '');
  if (!infoHash) return null;
  const name = String(stream.title || '').split('\n')[0].trim().slice(0, 300) || infoHash;
  const tr = (Array.isArray(stream.sources) ? stream.sources : [])
    .filter(value => typeof value === 'string' && value.startsWith('tracker:'))
    .map(value => value.slice(8));
  return {
    infoHash,
    name,
    magnet: magnetUri(infoHash, name, [...tr, ...PUBLIC_TRACKERS]),
    quality: /\b(?:2160p?|4k|uhd)\b/i.test(name) ? '2160p' : /\b1080[pi]?\b/i.test(name) ? '1080p' : /\b720[pi]?\b/i.test(name) ? '720p' : 'other',
    sizeBytes: null,
    totalSizeBytes: null,
    seeders: null,
    leechers: null,
    publishedAt: null,
    ageText: null,
    languages: [],
    subtitles: [],
    source: null,
    fileIdx: Number.isInteger(stream.fileIdx) ? stream.fileIdx : null
  };
}

export async function searchWebTorrents(input, fetcher, {
  cache = null, env = process.env, runShared = task => task(), providers: forcedProviders = null, languages = null, qualities = null,
  strictSpanish = false
} = {}) {
  const tmdbLookup = hasTmdbCredentials(env);
  const resolved = await resolveWebWork(input, fetcher, env);
  checkCancellation();
  if (resolved.kind === 'disambiguation') {
    return {
      status: 200,
      body: JSON.stringify({ ok: true, status: 'choose', work: null, candidates: resolved.candidates, torrents: [], tmdbLookup }),
      ttlMs: 60_000,
      cacheControl: TITLES_CACHE_CONTROL
    };
  }
  const { work, metadata: resolvedMetadata } = resolved;
  // Enriquecimiento de la ficha: el póster principal es OpenPosterDB (clave
  // pública, diseños curados); el fondo NO se pide a OpenPosterDB: se conserva
  // el de Cinemeta ya resuelto (MetaHub por IMDb) y, si no existe, el oficial
  // de TMDb. Las demás carátulas reales (MetaHub/Cinemeta y TMDb) viajan como
  // cadena de fallbacks para que el cliente las pruebe una tras otra si la
  // imagen principal no carga (antes solo había un reintento y la ficha se
  // quedaba sin póster). Sin credenciales ni red adicional salvo el cruce
  // TMDb ya previsto.
  const posterCandidates = [work.poster || null];
  const backdropCandidates = [work.backdrop || null];
  const opdb = openPosterDbWorkImages(work);
  if (opdb?.poster) {
    work.poster = opdb.poster;
    work.posterSource = 'openposterdb';
  } else if (work.poster) {
    work.posterSource = String(work.poster).includes('images.metahub.space') ? 'cinemeta' : 'tmdb';
  }
  if (work.backdrop) {
    // El fondo que trae `work` viene de la meta de Cinemeta (workFromMeta).
    work.backdropSource = 'cinemeta';
  } else {
    work.backdrop = null;
    delete work.backdropSource;
  }
  // Con credencial de servidor, TMDb completa la ficha: póster/fondo oficiales
  // y descripción. El póster de TMDb solo manda si OpenPosterDB no cubre la
  // imagen; su fondo manda solo si Cinemeta no trajo ninguno. En ambos casos
  // las URLs de TMDb quedan en la cadena de fallbacks.
  if (tmdbLookup && work.tmdbId) {
    try {
      const tmdbType = work.type === 'series' ? 'tv' : 'movie';
      const hit = await fetchTmdbWork(fetcher, env, work.tmdbId, [work.type]);
      const data = hit?.data;
      if (data) {
        const tmdbPoster = data.poster_path ? safePosterUrl(`https://image.tmdb.org/t/p/w342${data.poster_path}`) : null;
        const tmdbPosterLarge = data.poster_path ? safePosterUrl(`https://image.tmdb.org/t/p/w500${data.poster_path}`) : null;
        const tmdbBackdrop = data.backdrop_path ? safePosterUrl(`https://image.tmdb.org/t/p/w780${data.backdrop_path}`) : null;
        const tmdbBackdropLarge = data.backdrop_path ? safePosterUrl(`https://image.tmdb.org/t/p/w1280${data.backdrop_path}`) : null;
        if (tmdbPoster) posterCandidates.push(tmdbPoster);
        if (tmdbPosterLarge) posterCandidates.push(tmdbPosterLarge);
        if (tmdbBackdrop) backdropCandidates.push(tmdbBackdrop);
        if (tmdbBackdropLarge) backdropCandidates.push(tmdbBackdropLarge);
        if (!work.poster && tmdbPoster) {
          work.poster = tmdbPoster;
          work.posterSource = 'tmdb';
        }
        if (!work.backdrop && tmdbBackdrop) {
          work.backdrop = tmdbBackdrop;
          work.backdropSource = 'tmdb';
        }
        if (!work.description && data.overview) {
          work.description = cleanSpace(data.overview).slice(0, 1200);
        }
        if (!work.year && data.release_date) {
          const yd = String(data.release_date).match(/^\d{4}/);
          if (yd) work.year = Number(yd[0]);
        }
        // Ficha completa solo con datos reales de TMDb: reparto con foto,
        // duración y fecha de estreno. Sin datos TMDB estas claves no
        // aparecen y la ficha queda como estaba.
        if (!Array.isArray(work.cast) && Array.isArray(data.credits?.cast)) {
          const cast = data.credits.cast.slice(0, 12).map(person => ({
            name: cleanSpace(person?.name || '').slice(0, 80),
            character: cleanSpace(person?.character || '').slice(0, 80),
            photo: typeof person?.profile_path === 'string'
              ? safePosterUrl(`https://image.tmdb.org/t/p/w185${person.profile_path}`)
              : null,
            personId: Number.isSafeInteger(person?.id) && person.id > 0 ? person.id : null
          })).filter(person => person.name);
          if (cast.length) work.cast = cast;
        }
        const runtimeRaw = Number(data.runtime) || (Array.isArray(data.episode_run_time) ? Number(data.episode_run_time[0]) : 0);
        if (!work.runtimeMinutes && Number.isFinite(runtimeRaw) && runtimeRaw > 0) {
          work.runtimeMinutes = Math.round(runtimeRaw);
        }
        const releaseDate = String(data.release_date || data.first_air_date || '').slice(0, 10);
        if (!work.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) work.releaseDate = releaseDate;
        if ((!work.genres || !work.genres.length) && Array.isArray(data.genres)) {
          const genres = data.genres.map(genre => cleanSpace(genre?.name || '').slice(0, 40)).filter(Boolean).slice(0, 5);
          if (genres.length) work.genres = genres;
        }
      }
    } catch { /* sin credencial o sin red: la ficha conserva lo ya resuelto */ }
  }
  // Cadena de fallbacks (únicas, sin la imagen principal): el cliente las
  // prueba en orden ante cada error de carga antes de ocultar la carátula.
  const finalizeFallbacks = (primary, candidates) => [...new Set(
    candidates.map(value => safePosterUrl(value || '')).filter(Boolean)
  )].filter(url => url !== primary);
  const posterChain = finalizeFallbacks(work.poster, posterCandidates);
  if (posterChain.length) {
    work.posterFallback = posterChain[0];
    work.posterFallbacks = posterChain;
  } else {
    delete work.posterFallback;
    delete work.posterFallbacks;
  }
  const backdropChain = finalizeFallbacks(work.backdrop, backdropCandidates);
  if (backdropChain.length) {
    work.backdropFallback = backdropChain[0];
    work.backdropFallbacks = backdropChain;
  } else {
    delete work.backdropFallback;
    delete work.backdropFallbacks;
  }
  if (!work.poster) delete work.posterSource;
  if (!work.backdrop) {
    work.backdrop = null;
    delete work.backdropSource;
  }
  const streamId = work.type === 'series' ? `${work.imdbId}:${work.season}:${work.episode}` : work.imdbId;
  const produce = async () => {
    const baseProviders = Array.isArray(forcedProviders) ? forcedProviders : serverProviders(env);
    const providers = baseProviders.filter(id => !NON_TORRENT_PROVIDERS.has(id));
    const restringido = Array.isArray(languages) && languages.length > 0;
    const calidadBusqueda = calidadesValidas(qualities).length
      ? calidadesValidas(qualities)
      : (restringido && String(env?.UMBRA_CALIDADES || '').trim()
        ? calidadesValidas(String(env.UMBRA_CALIDADES).split(/[^a-z0-9]+/i))
        : []);
    const config = {
      ...serverConfig(env),
      providers,
      hlsProviders: [],
      debrid: [],
      // Con idioma pedido (aportador) el cupo es mayor: el límite de 50 ya
      // no lo ocupan releases que luego se rechazan por idioma o calidad.
      limit: restringido ? MAX_TORRENTS_RESTRINGIDO : Math.min(MAX_TORRENTS, Math.max(1, defaults.limit)),
      ...(restringido ? { languages } : {}),
      ...(calidadBusqueda.length ? { qualities: calidadBusqueda } : {})
    };
    const diagnostics = { errors: [], webItems: [] };
    const streams = await getStreams(work.type, streamId, fetcher, config, diagnostics, { metadata: resolvedMetadata });
    const byHash = new Map(diagnostics.webItems.map(item => [item.infoHash, item]));
    const mappedTorrents = streams
      .filter(stream => hashOf(stream.infoHash || ''))
      .map(stream => byHash.get(stream.infoHash) || fallbackTorrent(stream))
      .filter(Boolean);
    // Defensa en profundidad además del filtro del motor: una respuesta antigua,
    // un fallback sin metadatos o un proveedor que mienta no puede colar audio
    // desconocido/otro idioma cuando la política pedida es exclusivamente ES.
    // La política estricta pertenece a la entrada web. Los scripts internos de
    // Umbra conservan sus opciones, incluida la búsqueda específica de `unknown`.
    const spanishStrict = strictSpanish === true;
    const torrents = spanishStrict ? mappedTorrents.filter(hasDetectedSpanishAudio) : mappedTorrents;
    const languageStats = spanishStrict ? {
      audioFilter: 'spanish-strict',
      excludedByLanguage: mappedTorrents.length - torrents.length
    } : {};
    const failures = (Array.isArray(diagnostics.errors) ? diagnostics.errors : []).slice(0, 80).map(entry => {
      const rawCode = typeof entry?.code === 'string' ? entry.code : classifyError(entry).code;
      return {
        source: String(entry?.source || 'unknown').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'unknown',
        code: /^[A-Z][A-Z0-9_]{1,40}$/.test(rawCode) ? rawCode : 'UPSTREAM_UNAVAILABLE'
      };
    });
    const byCode = {};
    for (const entry of failures) byCode[entry.code] = (byCode[entry.code] || 0) + 1;
    const succeeded = Number.isInteger(diagnostics.successes) ? diagnostics.successes : 0;
    const skipped = (Array.isArray(diagnostics.skipped) ? diagnostics.skipped : []).map(id => String(id).slice(0, 40)).slice(0, 80);
    const degraded = failures.length > 0;
    // Cuántos torrents devolvió cada fuente que respondió (antes de filtrar por
    // idioma/calidad): distingue «no se consultó» de «se consultó y no sirvió».
    const respondieron = Object.entries(diagnostics.proveedores || {})
      .filter(([, cuantos]) => Number.isFinite(Number(cuantos)) && Number(cuantos) > 0)
      .sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])))
      .slice(0, 40)
      .reduce((acc, [id, cuantos]) => ({ ...acc, [String(id).slice(0, 40)]: Number(cuantos) }), {});
    if (!torrents.length && degraded && succeeded === 0) {
      const timedOut = failures.some(entry => entry.code === 'UPSTREAM_TIMEOUT');
      return {
        status: timedOut ? 504 : 503,
        body: JSON.stringify({
          ok: false,
          code: timedOut ? 'UPSTREAM_TIMEOUT' : 'SOURCES_UNAVAILABLE',
          error: 'Ninguna fuente de torrents pudo responder. Inténtalo de nuevo en unos segundos.',
          work,
          torrents: [],
          tmdbLookup,
          stats: { total: 0, succeeded, failed: failures.length, skipped: skipped.length, degraded: true, byCode, respondieron, ...languageStats }
        }),
        ttlMs: 0,
        cacheControl: 'no-store',
        retryAfter: Number(retryAfterSeconds(diagnostics.retryAfterMs))
      };
    }
    const parcial = degraded || diagnostics.pendiente === true;
    // Qué fuente encontró cada torrent ya seleccionado. El informe del aportador
    // y el resumen del PR lo usan para enseñar «torrentio: 3, freeclaw: 2» en vez
    // de una lista vacía: sin esto no había forma de ver si una fuente se consulta.
    const porFuente = {};
    for (const torrent of torrents) {
      const ids = Array.isArray(torrent.providers) && torrent.providers.length
        ? torrent.providers
        : (torrent.provider ? [torrent.provider] : []);
      for (const id of ids) porFuente[id] = (porFuente[id] || 0) + 1;
    }
    return {
      status: 200,
      body: JSON.stringify({
        ok: true,
        status: torrents.length ? 'results' : 'empty',
        work,
        torrents,
        tmdbLookup,
        stats: {
          total: torrents.length,
          succeeded,
          failed: failures.length,
          skipped: skipped.length,
          degraded,
          failures,
          byCode,
          providers: porFuente,
          respondieron,
          ...languageStats
        }
      }),
      ttlMs: parcial ? 0 : torrents.length ? STREAM_CACHE_TTL_MS : EMPTY_CACHE_TTL_MS,
      cacheControl: parcial ? 'no-store' : torrents.length ? STREAM_CACHE_CONTROL : EMPTY_CACHE_CONTROL
    };
  };

  if (isLiveFetcher(fetcher) && cache && !forcedProviders) {
    const torznabProviders = serverProviders(env).filter(provider => TORZNAB_PROVIDERS[provider]);
    // La clave incluye los idiomas pedidos: la segunda búsqueda del aportador
    // pide solo `unknown` y no debe recibir la respuesta cacheada de la primera.
    const key = `web-torrent-search\n${work.type}\n${streamId}\n${torznabProviders.join(',') || 'public'}\n${Array.isArray(languages) && languages.length ? languages.join(',') : 'all'}\n${calidadesValidas(qualities).join(',') || 'all'}\n${strictSpanish ? 'spanish-strict' : 'internal'}`;
    return waitForAbort(cache.get(key, () => runShared(produce)), getRequestSignal());
  }
  return produce();
}

export async function lookupWebTitles(params, fetcher, env = process.env) {
  const rawQuery = params.get('q') ?? params.get('name') ?? '';
  if (String(rawQuery).length > 160) throw new WebSearchError('INVALID_NAME', 'La búsqueda es demasiado larga.', 400, { field: 'name' });
  const query = cleanSpace(rawQuery).slice(0, 100);
  const rawType = (params.get('type') || 'auto').trim().toLowerCase();
  if (!['movie', 'series', 'auto'].includes(rawType)) throw new WebSearchError('INVALID_TYPE', 'Tipo inválido.', 400, { field: 'type' });
  const tmdbLookup = hasTmdbCredentials(env);
  if (query.length < 2 || !comparableTitle(query)) {
    return { status: 200, body: JSON.stringify({ ok: true, query, titles: [], tmdbLookup }), cacheControl: 'no-store' };
  }
  const { title } = splitNameYear(query);
  const types = rawType === 'auto' ? ['movie', 'series'] : [rawType];
  const items = await withDeadline(() => searchCinemeta(fetcher, types, title), Math.max(1, budgetMs(6500)));
  return {
    status: 200,
    body: JSON.stringify({ ok: true, query, titles: rankSuggestions(items, query), tmdbLookup }),
    cacheControl: TITLES_CACHE_CONTROL
  };
}

/** Maneja `/api/torrent-search` y `/api/torrent-search/titles`; devuelve false para otras rutas. */
export async function handleWebTorrentSearch(req, res, url, { fetcher, cache = null, runShared = task => task(), env = process.env } = {}) {
  const isTitles = url.pathname === '/api/torrent-search/titles';
  if (!isTitles && url.pathname !== '/api/torrent-search') return false;
  const method = req.method || 'GET';
  const base = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
  if (method === 'OPTIONS') {
    await sendJsonPayload(req, res, 204, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, '', method);
    return true;
  }
  if (!['GET', 'HEAD'].includes(method)) {
    await sendJsonPayload(req, res, 405, { ...base, Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: 'Método no permitido', code: 'METHOD_NOT_ALLOWED' }), method);
    return true;
  }
  try {
    const parsed = parseWebSearchParams(url.searchParams);
    const result = isTitles
      ? await lookupWebTitles(url.searchParams, fetcher, env)
      : await searchWebTorrents(parsed, fetcher, {
        cache,
        env,
        runShared,
        // Filtros opcionales del cliente: sin selección se devuelven todos los
        // resultados (no hay política de idioma fija). Si el cliente pide
        // idiomas o calidades, se recortan en el motor con cupo ampliado.
        ...(parsed.languages.length ? { languages: parsed.languages } : {}),
        ...(parsed.qualities.length ? { qualities: parsed.qualities } : {})
      });
    if (getRequestSignal()?.aborted) return true;
    await sendJsonPayload(req, res, result.status || 200, {
      ...base,
      'Cache-Control': result.cacheControl || 'no-store',
      ...(result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {})
    }, result.body, method);
  } catch (error) {
    if (getRequestSignal()?.aborted && !(error instanceof WebSearchError)) {
      if (!res.headersSent) {
        const safe = classifyError(error);
        await sendJsonPayload(req, res, safe.status === 504 ? 504 : 503, { ...base, 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: 'La búsqueda agotó su tiempo disponible.', code: 'UPSTREAM_TIMEOUT' }), method);
      }
      return true;
    }
    const safe = classifyError(error);
    const status = error instanceof WebSearchError ? error.status : safe.status;
    const payload = {
      ok: false,
      error: error instanceof WebSearchError ? error.message : safe.message,
      code: error instanceof WebSearchError ? error.code : safe.code,
      ...(error instanceof WebSearchError && error.extra ? error.extra : {})
    };
    await sendJsonPayload(req, res, status, {
      ...base,
      'Cache-Control': 'no-store',
      ...(status === 503 || status === 504 ? { 'Retry-After': retryAfterSeconds(safe.retryAfterMs) } : {})
    }, JSON.stringify(payload), method);
  }
  return true;
}
