import { isLiveFetcher } from './compat.js';
import { requireArray, collectResults, sourceUnavailable, checkCancellation, requireSearchPage, isAntiBotHtml } from './provider-support.js';
import { getRequestSignal, waitForAbort } from './errors.js';
import { createDecipheriv, createHash } from 'node:crypto';
import {
  PUBLIC_TRACKERS, comparableTitle, decodeXml, hashOf, htmlHref, htmlText, impliesAnotherMovie,
  magnetUri, matches, normalize, parseSize, sanitizeTrackers, text, urlWith
} from './common.js';
import { registerGate } from './provider-gates.js';
import { withMirrorFailover } from './providers/support.js';
import { readTorrent, selectVideoFile } from './torrent-file.js';
import { queryCineCalidad } from './cinecalidad.js';
import { languagesOf } from './languages.js';
import { hasTmdbCredentials, requestTmdb } from './platforms.js';
import { esPackDePeliculas } from './release-sanity.js';
import { pareceOtraSerie } from './series-title.js';

const MEJORTORRENT_BASES = [
  'https://www48.mejortorrent.eu',
  'https://www47.mejortorrent.eu',
  'https://www46.mejortorrent.eu',
  'https://www45.mejortorrent.eu'
];
const DIVXTOTAL_BASES = [
  'https://divxtotal.foo',
  'https://www.divxtotal.ms',
  'https://www.divxtotal.fi'
];
const HACKTORRENT_BASES = ['https://hacktorrent.cc'];
const PELISPANDA_BASES = ['https://pelispanda.org'];
const ELITETORRENT_BASES = ['https://www.elitetorrent.wf'];
const PASATEATORRENT_BASES = ['https://pasateatorrent.org'];
const ACORTALINK_SECRET = Buffer.from('fee631d2cffda38a78b96ee6d2dfb43a', 'utf8');
const PASATEATORRENT_LEGACY_HOSTS = new Set(['dl.grantorrent.wf', 'files.pasateatorrent.org', 'grantorrent.mov']);
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const COOLDOWN_MS = 10 * 60_000;
const MAX_SEARCH_QUERIES = 3;
const MAX_DETAILS_PER_SITE = 4;
const MAX_TORRENTS_PER_SITE = 4;

const SPANISH_COUNTRIES = new Set([
  'ES', 'MX', 'AR', 'CO', 'CL', 'PE', 'VE', 'UY', 'BO', 'PY', 'EC',
  'GT', 'CR', 'PA', 'DO', 'HN', 'NI', 'SV', 'PR', 'CU'
]);

function createObjectCache({ maxEntries }) {
  const cache = new Map();
  const inflight = new Map();
  const store = (key, entry, now) => {
    cache.delete(key);
    if (cache.size >= maxEntries) {
      for (const [k, item] of cache) {
        if (item.expires <= now) cache.delete(k);
      }
      while (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
    }
    cache.set(key, entry);
  };
  return (key, ttlMs, errorTtlMs, task) => {
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expires > now) {
      cache.delete(key);
      cache.set(key, hit);
      return hit.error ? Promise.reject(hit.error) : Promise.resolve(hit.value);
    }
    if (hit) cache.delete(key);
    if (inflight.has(key)) return waitForAbort(inflight.get(key), getRequestSignal());
    if (inflight.size >= maxEntries) return Promise.reject(sourceUnavailable());
    const pending = (async () => {
      try {
        checkCancellation();
        const value = await task();
        checkCancellation();
        const completedAt = Date.now();
        store(key, { value, expires: completedAt + ttlMs }, completedAt);
        return value;
      } catch (error) {
        checkCancellation();
        const completedAt = Date.now();
        store(key, { error, expires: completedAt + errorTtlMs }, completedAt);
        throw error;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, pending);
    return pending;
  };
}

export const SPANISH_PROVIDERS = ['mejortorrent', 'divxtotal', 'elitetorrent', 'hacktorrent', 'pelispanda', 'pasateatorrent', 'cinecalidad'];

const akaCache = createObjectCache({ maxEntries: 500 });
const akaByFetcher = new WeakMap();
const torrentCache = createObjectCache({ maxEntries: 300 });
const spanishGates = new Map(
  SPANISH_PROVIDERS.map(provider => [
    provider,
    registerGate(provider, { ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 1000, maxEntries: 200 })
  ])
);

function httpsBases(configured, fallbacks) {
  const bases = [];
  for (const candidate of configured ? [configured] : fallbacks) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port && !bases.includes(url.origin)) bases.push(url.origin);
    } catch { /* dominio inválido */ }
  }
  return bases;
}

// Extrae títulos alternativos en España y Latinoamérica del JSON __NEXT_DATA__ público de IMDb.
export function parseImdbSpanishTitles(html) {
  const match = String(html || '').match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!match || match[1].length > 1_800_000) return { originalTitle: '', spanishTitles: [] };
  let data;
  try { data = JSON.parse(match[1]); } catch { return { originalTitle: '', spanishTitles: [] }; }
  const titleData = data?.props?.pageProps?.contentData?.data?.title;
  if (!titleData || typeof titleData !== 'object') return { originalTitle: '', spanishTitles: [] };
  const originalTitle = String(titleData.originalTitleText?.text || '').trim();
  const prioritized = [];
  const others = [];
  const edges = Array.isArray(titleData.akas?.edges) ? titleData.akas.edges : [];
  for (const edge of edges.slice(0, 300)) {
    const node = edge?.node;
    if (!node || typeof node !== 'object') continue;
    const title = String(node.text || node.displayableProperty?.value?.plainText || '').trim();
    if (title.length < 2 || title.length > 140) continue;
    const country = String(node.country?.id || '').toUpperCase();
    const language = String(node.language?.id || '').toLowerCase();
    if (language && language !== 'es') continue;
    if (!language && !SPANISH_COUNTRIES.has(country)) continue;
    const qualifiers = JSON.stringify([node.attributes || '', node.displayableProperty?.qualifiersInMarkdownList || '']);
    if (/working title|festival|literal title|bootleg/i.test(qualifiers)) continue;
    if (country === 'ES' || country === 'MX' || language === 'es') prioritized.push(title);
    else others.push(title);
  }
  const seen = new Set();
  const spanishTitles = [];
  for (const title of [...prioritized, ...others]) {
    const key = normalize(title);
    if (!key || seen.has(key) || (originalTitle && key === normalize(originalTitle))) continue;
    seen.add(key);
    spanishTitles.push(title);
    if (spanishTitles.length >= 6) break;
  }
  return { originalTitle, spanishTitles };
}

const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';

/** Título original y nombre en español de Wikidata; sin alias, que son muy laxos («Amigos» por «Friends»). */
export function parseWikidataSpanishTitles(data) {
  const filas = Array.isArray(data?.results?.bindings) ? data.results.bindings : [];
  const limpio = valor => String(valor || '').replace(/\s*\((?:serie|pel[ií]cula|programa|telenovela|anime|miniserie)[^)]*\)\s*$/i, '').replace(/\s+/g, ' ').trim();
  const unicos = campo => [...new Map(filas.map(fila => limpio(fila?.[campo]?.value))
    .filter(titulo => titulo.length >= 2 && titulo.length <= 140 && !/^Q\d+$/.test(titulo)).map(titulo => [normalize(titulo), titulo])).values()];
  const [originalTitle = ''] = unicos('original');
  return { originalTitle, spanishTitles: unicos('titulo').filter(titulo => normalize(titulo) !== normalize(originalTitle)).slice(0, 3) };
}

async function fetchWikidataTitles(fetcher, imdb) {
  if (!/^tt\d{5,12}$/.test(String(imdb || ''))) return null;
  const sparql = `SELECT ?original ?titulo WHERE { ?obra wdt:P345 "${imdb}". OPTIONAL { ?obra wdt:P1476 ?original } OPTIONAL { ?obra rdfs:label ?titulo FILTER(LANG(?titulo) IN ("es", "es-419", "es-mx")) } } LIMIT 12`;
  const cuerpo = await text(fetcher, `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(sparql)}`, 'application/sparql-results+json', 3500, { 'User-Agent': 'torrent-pro/1.0 (+https://github.com/noe359866-code/streamflix-web123)' }, 200_000);
  return parseWikidataSpanishTitles(JSON.parse(cuerpo));
}

const conTitulos = parsed => Boolean(parsed?.originalTitle || parsed?.spanishTitles?.length);

/**
 * Títulos en español desde TMDb (`/find` por IMDb y `alternative_titles`).
 *
 * Es la tercera vía de `loadTitleCandidates`, después de IMDb y Wikidata. En los
 * runners de Actions IMDb suele contestar con su comprobación (202, sin títulos)
 * y Wikidata responde 403 o se agota; sin alias en español, un release llamado
 * «Matrix.1999…Dual-Latino-Castellano» se descartaba como otra película aunque
 * viniera de Torrentio o FreeClaw. Solo se usa si hay credencial de TMDb.
 */
export async function fetchTmdbSpanishTitles(fetcher, imdb, env = process.env) {
  if (!/^tt\d{5,12}$/.test(String(imdb || '')) || !hasTmdbCredentials(env)) return null;
  const encontrado = await requestTmdb(`/find/${imdb}?external_source=imdb_id&language=es-ES`, fetcher, env).catch(() => null);
  const pelicula = encontrado?.movie_results?.[0];
  const serie = encontrado?.tv_results?.[0];
  const tipo = pelicula?.id ? 'movie' : serie?.id ? 'tv' : null;
  const id = pelicula?.id || serie?.id || null;
  if (!tipo || !id) return null;
  const datos = await requestTmdb(`/${tipo}/${id}/alternative_titles`, fetcher, env).catch(() => null);
  const originalTitle = String(pelicula?.original_title || serie?.original_name || '').trim();
  const titulos = [];
  const visto = new Set();
  for (const fila of Array.isArray(datos?.titles) ? datos.titles.slice(0, 200) : []) {
    const titulo = String(fila?.title || '').trim();
    if (titulo.length < 2 || titulo.length > 140) continue;
    const pais = String(fila?.iso_3166_1 || '').toUpperCase();
    if (pais && !SPANISH_COUNTRIES.has(pais)) continue;
    if (/working title|workingtitle/i.test(String(fila?.type || ''))) continue;
    const clave = normalize(titulo);
    if (!clave || visto.has(clave)) continue;
    visto.add(clave);
    titulos.push(titulo);
    if (titulos.length >= 6) break;
  }
  const spanishTitles = titulos.filter(titulo => normalize(titulo) !== normalize(originalTitle));
  return spanishTitles.length ? { originalTitle, spanishTitles } : null;
}

function fetchImdbAkasCoalesced(fetcher, imdb) {
  const url = `https://www.imdb.com/title/${imdb}/releaseinfo/`;
  const task = async () => {
    const imdbTitles = await text(fetcher, url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 3500, {
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      'User-Agent': BROWSER_UA
    }).then(parseImdbSpanishTitles).catch(() => null);
    if (conTitulos(imdbTitles)) return imdbTitles;
    // IMDb responde a los servidores con una comprobación (202) y sin títulos: sin
    // Wikidata, «La casa de papel» solo se buscaba como «Money Heist».
    const wikidata = await fetchWikidataTitles(fetcher, imdb).catch(() => null);
    if (conTitulos(wikidata)) return wikidata;
    // Tercera vía: TMDb, cuando su credencial está configurada. En los runners
    // de Actions IMDb y Wikidata suelen fallar a la vez, y sin alias en español
    // los releases con el título localizado se descartaban como otra obra.
    const tmdb = await fetchTmdbSpanishTitles(fetcher, imdb).catch(() => null);
    return conTitulos(tmdb) ? tmdb : (wikidata || imdbTitles);
  };
  if (isLiveFetcher(fetcher)) {
    return waitForAbort(akaCache(imdb, 24 * 3_600_000, 30 * 60_000, task).catch(() => null), getRequestSignal());
  }
  if (typeof fetcher !== 'function') return task().catch(() => null);
  let perImdb = akaByFetcher.get(fetcher);
  if (!perImdb) {
    perImdb = new Map();
    akaByFetcher.set(fetcher, perImdb);
  }
  const key = String(imdb || '');
  let pending = perImdb.get(key);
  if (!pending) {
    pending = task().catch(() => null);
    perImdb.set(key, pending);
  }
  return waitForAbort(pending, getRequestSignal());
}

export async function loadTitleCandidates(fetcher, imdb, meta) {
  const parsed = imdb ? await fetchImdbAkasCoalesced(fetcher, imdb) : null;
  checkCancellation();
  const titles = [];
  const seen = new Set();
  for (const candidate of [meta.name, parsed?.originalTitle, ...(parsed?.spanishTitles || [])]) {
    const clean = String(candidate || '').trim();
    const key = normalize(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    titles.push(clean);
    if (titles.length >= 4) break;
  }
  return titles;
}

// «Saga completa El Padrino (1972-1990)» no es una película: se vería otra.
const SAGA = /(?<![\p{L}\p{N}])(?:saga|trilog[ií]a|tetralog[ií]a|colecci[oó]n|filmograf[ií]a|pack)(?![\p{L}\p{N}])|(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}/iu;

/**
 * Busca también con el título en español: «Juego de Tronos S08E06 Audio Español»
 * no aparece pidiendo «Game of Thrones». Lo que devuelve ya está comprobado
 * contra ese título, porque el de la ficha no figura en el nombre.
 */
export async function queryBySpanishTitle(fetcher, { type, imdb, meta, season, episode }, search) {
  const propio = ` ${comparableTitle(meta.name)} `;
  const titulos = (await loadTitleCandidates(fetcher, imdb, meta))
    // Una sola palabra corta («Élite», «Amigos») casa con demasiadas cosas.
    .filter(titulo => { const otro = comparableTitle(titulo); return otro.length >= 6 && !` ${otro} `.includes(propio) && !propio.includes(` ${otro} `) && /[a-z]/.test(otro); })
    .slice(0, 2);
  const cola = type === 'series' ? ` S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
  const listas = await Promise.all(titulos.map(async titulo => {
    const items = await search(`${titulo}${cola}`).catch(() => []);
    return items.filter(item => typeof item?.name === 'string' && matches(titulo, item.name, type, season, episode, meta.year)
      && (type === 'series' ? !pareceOtraSerie(item.name, titulo) : !SAGA.test(item.name) && !esPackDePeliculas(item.name, titulo))).map(item => ({ ...item, titulo, verified: true }));
  }));
  return listas.flat();
}

function resolveSameSite(rawHref, base, { torrentOnly = false } = {}) {
  if (!rawHref) return null;
  let url;
  try { url = new URL(decodeXml(rawHref), base); } catch { return null; }
  if (url.protocol === 'http:' && url.hostname === new URL(base).hostname) url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const stripWww = hostname => hostname.replace(/^www\d*\./i, '').replace(/^www\./i, '');
  if (stripWww(url.hostname) !== stripWww(new URL(base).hostname)) return null;
  if (torrentOnly && !/\.torrent$/i.test(url.pathname)) return null;
  return url;
}

function stripEditionTags(title) {
  return String(title || '')
    .replace(/\[(?:4K|2160p|1080p|720p|UHD|HDR10?\+?|HDR|DV|3D|SBS|MicroHD|BDremux|BluRay|HDTV|DVDRip|HDRip|WEB-?DL|WEBRip)[^\]]*\]/gi, ' ')
    .replace(/\((?:4K(?:-UHD)?|2160p|1080p|720p|Trial[^)]*|DUAL|Extendida|V\.\s*Extendida|Edici[oó]n[^)]*|HD-CAM|DVD\s*R\d|DVD9|DVD5|PAL|NTSC|Español|Castellano|Latino|Subtitulado|Subs?\.?\s*Integrados|(?:4K|2160p|1080p|720p|UHD|MicroHD|BDremux|BluRay|Bluray|HDTV|DVDRip|HDRip|WEB-?DL|WEBRip)[^()]{0,30})\)/gi, ' ')
    .replace(/\s+4K$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim();
}

function yearsIn(value) {
  return [...String(value || '').matchAll(/\b(?:19|20)\d{2}\b/g)].map(match => Number(match[0]));
}

function seriesMatchTitle(title) {
  return baseSeriesTitle(title)
    .replace(/\s*[-–]?\s*\(?\bS\d{1,2}[\s._-]*E\d{1,3}\b.*$/i, ' ')
    .replace(/\s*[-–]?\s*\(?\b\d{1,2}x\d{1,3}\b.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function candidateMatches(rowTitle, acceptedTitles, { type = 'movie', year } = {}) {
  const stripped = stripEditionTags(rowTitle);
  // En series se compara el título base, pero el episodio/temporada se valida
  // después contra la solicitud. Así «Example 2» no suplanta a «Example».
  const comparisonRelease = type === 'series' ? seriesMatchTitle(stripped) : stripped;
  const comparableRelease = comparableTitle(comparisonRelease);
  const normStripped = ` ${comparableRelease} `;
  if (!comparableRelease) return false;
  const requestedYear = Number(year);
  return acceptedTitles.some(title => {
    const norm = comparableTitle(title);
    if (!norm || !normStripped.includes(` ${norm} `)) return false;
    if (type === 'movie') {
      if (/\bS\d{1,2}(?:[\s._-]*E\d{1,3})?(?!\d)|\b\d{1,2}x\d{1,3}(?!\d)|\b(?:temporada|season)\s*\d{1,2}\b|\b\d{1,2}[ªº]?\s+temporada\b/i.test(stripped)) return false;
      if (Number.isInteger(requestedYear) && requestedYear >= 1900 && requestedYear <= 2100) {
        const years = yearsIn(stripped);
        if (years.length && !years.some(value => Math.abs(value - requestedYear) <= 1)) return false;
      }
    }
    if (impliesAnotherMovie(comparisonRelease, norm, comparableRelease)) return false;
    // «Lost in Oz» no es «Lost» ni «House of cards» es «House».
    return type !== 'series' || !pareceOtraSerie(comparisonRelease, title);
  });
}

function seasonOfRow(title) {
  const match = String(title || '').match(/(\d{1,2})[ªº]?\s*Temporada\b/i) || String(title || '').match(/\bTemporada\s+(\d{1,2})\b/i);
  return match ? Number(match[1]) : null;
}

function baseSeriesTitle(title) {
  return String(title || '').split(/\s+[-–]\s+\d{1,2}[ªº]?\s*Temporada/i)[0].replace(/\s*[-–]?\s*Temporada\s+\d{1,2}.*$/i, '').trim();
}

function qualityRank(text) {
  const value = String(text || '');
  if (/\b(?:2160p|4k)\b/i.test(value)) return 4;
  if (/1080p/i.test(value)) return 3;
  if (/720p/i.test(value)) return 2;
  return 1;
}

function qualityLabel(rowTitle, rowQuality = '') {
  const combined = `${stripEditionTags(rowTitle)} ${rowTitle} ${rowQuality}`;
  if (/\b2160p\b/i.test(combined) || /\b4k\b/i.test(combined)) return '2160p';
  if (/1080p/i.test(combined) || /BDremux/i.test(combined)) return '1080p';
  if (/720p/i.test(combined)) return '720p';
  return '';
}

function spanishLanguageTag(rowTitle, detailHint = '', torrentName = '') {
  const raw = `${rowTitle} ${detailHint} ${torrentName}`;
  const norm = normalize(raw);
  const dualLat = /\bdual\s+(?:lat(?:ino|am|in)?|la|mx|419|neutro|hispano)\b/.test(norm) || /\bdual(?:latino|latam|lat)\b/i.test(raw);
  const dualCast = /\bdual\s+(?:cast(?:ellano|ilian|iliano|izo)?|cas|iberico|peninsular|espana)\b/.test(norm) || /\bdual(?:castellano|castilian|castiliano|castizo|cast|cas)\b/i.test(raw);
  const dualLatCast = /\bdual\s+(?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas)\s+(?:y\s+)?(?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas)\b/.test(norm);
  const negatedLat = /\b(?:no|sin)\s+(?:audio\s+)?(?:latino|lat|latam)\b/.test(norm);
  const negatedCast = /\b(?:no|sin)\s+(?:audio\s+)?(?:castellano|cast|cas)\b/.test(norm);
  const esNeutro = /\b(?:espanol|spanish|latino)\s+neutro\b/.test(norm);
  const latino = !negatedLat && !dualLatCast && (dualLat || esNeutro
    || /\b(?:latino|latina|latam|latinoamericano|latinoamerica|hispanoamericano|hispanoamerica|latin\s+american(?:\s+spanish)?|espanol\s+(?:latino(?:america)?|de\s+latinoamerica|neutro|(?:de\s+)?mexico|mexicano)|spanish\s+(?:latin(?:\s+america)?|latam|mexico|neutro)|doblaje\s+(?:latino|mexicano)|es\s+(?:419|la|mx|lat)|esp\s+(?:la|mx|lat)|spa\s+(?:la|mx|419|lat)|espa\s+(?:la|mx|lat)|spl|snl)\b/.test(norm)
    || /\bdual\s+(?:espanol|spanish|esp|spa|espa|es)\s+(?:lat(?:ino)?|la|mx|419)\b/.test(norm)
    || /\[\s*(?:es[-_](?:419|la|mx|lat)|esp[-_](?:la|mx|lat)|spa[-_](?:419|la|mx|lat)|spl|snl|lat|latam)\s*\]/i.test(raw)
    || /\b(?:audio|idioma)\s+(?:lat|latam|es[-_](?:419|la|mx))\b/.test(norm)
    || /\b(?:lat|latam|es[-_](?:419|la|mx))\s+(?:audio|idioma)\b/.test(norm)
    || /(?:^|[\s._\-[(])lat(?=$|[\s._\-\])])/.test(String(torrentName || rowTitle).replace(/\.(?:mkv|mp4|avi)$/i, '')));
  const cast = !negatedCast && !esNeutro && !dualLatCast && (dualCast
    || /\b(?:castellano|castiliano|castizo|iberico|peninsular|castilian(?:\s+spanish)?|iberian\s+spanish|european\s+spanish|spanish\s+(?:spain|european|castizo|castilian)|espana\s+spanish|espanol\s+(?:castellano|iberico|peninsular|europeo|(?:de\s+)?espana|castizo)|castellano\s+(?:iberico|peninsular|castizo|neutro|europeo|(?:de\s+)?espana)|doblaje\s+(?:castellano|espanol|espana|iberico)|es\s+es|esp\s+(?:es|cast|cas)|spa\s+(?:es|cast|cas)|espa\s+(?:es|cast|cas)|sca)\b/.test(norm)
    || /\bespanol\b/.test(norm)
    || (/\bspanish\b/.test(norm) && !/\bthe\s+spanish\b/.test(norm))
    || /\bes\s+png\b/.test(norm)
    || /\[\s*(?:es[-_](?:es|cas|cast)|esp[-_](?:es|cas|cast)|spa[-_](?:es|cas|cast)|sca|es|spa|esp|espa|spn|cast|cas)\s*\]/i.test(raw)
    || /\b(?:audio|idioma)\s+(?:es|spa|esp|espa|cast|cas|sca)\b/.test(norm)
    || /\b(?:es|spa|esp|espa|cast|cas|sca)\s+(?:audio|idioma)\b/.test(norm)
    || /(?:^|[\s._\-[(])(?:cast|cas)(?=$|[\s._\-\])])/.test(String(torrentName || rowTitle).replace(/\.(?:mkv|mp4|avi)$/i, '')));
  const bothLatCast = dualLatCast || (latino && cast);
  const english = /\b(?:ingles|english|eng|en png)\b/.test(norm);
  const japanese = /\b(?:japones|japanese|jpn|ja)\b/.test(norm);
  const dual = /\bdual\b/.test(norm);
  const explicitDub = /\b(?:dual|trial|doblado|doblaje)\b/.test(norm);
  const subtitleOnly = /\b(?:vose|v o s e|subtitulado|subtitulada|v o)\b/.test(norm);
  if (/\btrial\b/.test(norm)) return '[Castellano] [Latino] [English]';
  // VOSE y «subtitulado» describen pistas, no doblaje. Una etiqueta de español
  // junto a ellos puede ser el subtítulo; sólo conserva audio inglés explícito
  // o un «Dual-Lat» / «Dual-Cast» explícito.
  if (subtitleOnly && !explicitDub) {
    const detected = languagesOf(`${rowTitle} ${detailHint} ${torrentName}`);
    return detected.includes('ingles') ? '[English]' : '';
  }
  if (bothLatCast) return english ? '[Castellano] [Latino] [English]' : '[Castellano] [Latino]';
  if (latino && japanese && !cast) return '[Latino] [Japanese]';
  if (latino && (dual || english) && !cast) return '[Latino] [English]';
  if (cast && japanese && !latino) return '[Castellano] [Japanese]';
  if (cast && (dual || english) && !latino) return '[Castellano] [English]';
  if (dual) return '[Castellano] [English]';
  if (latino) return '[Latino]';
  if (cast) return '[Castellano]';
  if (english && japanese) return '[English] [Japanese]';
  if (english) return '[English]';
  if (japanese) return '[Japanese]';
  // La web está en español, pero eso no prueba el idioma del audio. Sin una
  // declaración explícita se deja `unknown` en lugar de inventar `[Castellano]`.
  return '';
}

function anchorTags(html) {
  const out = [];
  for (const match of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = htmlHref(match[1]);
    if (href) out.push({ href, inner: match[2], text: htmlText(match[2]), raw: match[0] });
  }
  return out;
}

export function parseMejorTorrentSearch(html, base = 'https://www48.mejortorrent.eu') {
  const rows = [];
  const seen = new Set();
  for (const anchor of anchorTags(html)) {
    const url = resolveSameSite(anchor.href, base);
    if (!url) continue;
    const kind = url.pathname.match(/^\/(pelicula|serie|documental)\/\d+\//i)?.[1]?.toLowerCase();
    if (!kind || seen.has(url.href)) continue;
    const qualityMatch = anchor.text.match(/\(([^()]{1,40})\)\s*$/);
    const quality = qualityMatch ? qualityMatch[1].trim() : '';
    const title = (qualityMatch ? anchor.text.slice(0, qualityMatch.index) : anchor.text).replace(/[.\s]+$/, '').trim();
    if (!title) continue;
    seen.add(url.href);
    rows.push({ title, quality, category: kind === 'pelicula' ? 'movie' : 'series', url: url.href });
  }
  return rows;
}

function parseEpisodeLabel(label) {
  const textValue = String(label || '').trim();
  const pairs = [...textValue.matchAll(/(\d{1,2})x(\d{1,3})(?!\d)/gi)].map(m => ({ season: Number(m[1]), episode: Number(m[2]) }));
  if (pairs.length > 1) return { pairs, isRange: true };
  if (pairs.length === 1) {
    const tail = textValue.replace(/^.*?(\d{1,2})x(\d{1,3})/i, '').trim();
    const range = tail.match(/^(?:al|-|a)\s*(?:(\d{1,2})x)?(\d{1,3})\b\.?$/i);
    if (range) {
      const endSeason = range[1] ? Number(range[1]) : pairs[0].season;
      const endEpisode = Number(range[2]);
      if (endSeason !== pairs[0].season || endEpisode !== pairs[0].episode) {
        return { pairs: [pairs[0], { season: endSeason, episode: endEpisode }], isRange: true };
      }
    }
  }
  return { pairs, isRange: false };
}

export function parseMejorTorrentDetail(html, base = 'https://www48.mejortorrent.eu') {
  const raw = String(html || '');
  const year = Number(raw.match(/\/year\/((?:19|20)\d{2})\b/i)?.[1] || raw.match(/\bA[ñn]o:\s*(?:<[^>]*>\s*)*((?:19|20)\d{2})\b/i)?.[1]) || undefined;
  const quality = decodeXml(raw.match(/\/quality\/[^"']*["'][^>]*>([^<]+)</i)?.[1] || '').trim();
  const downloads = [];
  const seen = new Set();
  const addDownload = (torrentUrl, label = '') => {
    if (!torrentUrl || seen.has(torrentUrl)) return;
    seen.add(torrentUrl);
    const parsed = parseEpisodeLabel(label || decodeURIComponent(torrentUrl.split('/').pop() || ''));
    downloads.push({ torrentUrl, ...parsed });
  };
  let matchedRows = false;
  for (const [, row] of raw.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchors = anchorTags(row);
    const torrentAnchor = anchors.find(a => resolveSameSite(a.href, base, { torrentOnly: true }));
    if (!torrentAnchor) continue;
    matchedRows = true;
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map(m => htmlText(m[1]));
    const label = cells.find(cell => /\d{1,2}x\d{1,3}/i.test(cell)) || '';
    addDownload(resolveSameSite(torrentAnchor.href, base, { torrentOnly: true })?.href, label);
  }
  if (!matchedRows) {
    for (const anchor of anchorTags(raw)) {
      const url = resolveSameSite(anchor.href, base, { torrentOnly: true });
      if (url && /\/torrents\//i.test(url.pathname)) addDownload(url.href, anchor.text);
    }
  }
  return { year, quality, originalTitle: '', languageHint: '', downloads };
}

function resolveDivxTorrent(href, base) {
  const raw = decodeXml(href || '');
  if (!raw) return null;
  let url;
  try { url = new URL(raw, base); } catch { return null; }
  if (/download_tt\.php$/i.test(url.pathname)) {
    const encoded = url.searchParams.get('u') || '';
    if (!/^[A-Za-z0-9+/=_-]{8,2048}$/.test(encoded)) return null;
    let decoded;
    try { decoded = Buffer.from(encoded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { return null; }
    return resolveSameSite(decoded, base, { torrentOnly: true })?.href || null;
  }
  return resolveSameSite(raw, base, { torrentOnly: true })?.href || null;
}

export function parseDivxTotalSearch(html, base = 'https://divxtotal.foo') {
  const raw = String(html || '');
  const scoped = raw.match(/<table\b[^>]*class=["'][^"']*\btable\b[^"']*"[^>]*>([\s\S]*?)<\/table\s*>/i)?.[1]
    ?? raw.match(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/i)?.[1]
    ?? raw;
  const rows = [];
  const seen = new Set();
  for (const [, row] of scoped.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchors = anchorTags(row);
    let picked = null, subcat = '';
    for (const anchor of anchors) {
      const url = resolveSameSite(anchor.href, base);
      const match = url?.pathname.match(/^\/(peliculas|peliculas-hd|peliculas-3-d|peliculas-dvdr|series)\/[^/]+\/?$/i);
      if (match) { picked = { anchor, url }; subcat = match[1].toLowerCase(); break; }
    }
    if (!picked || seen.has(picked.url.href)) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => htmlText(m[1]));
    const sizeText = (cells.at(-1) || '').replace(/(\d),(\d)/g, '$1.$2');
    const size = parseSize(sizeText);
    seen.add(picked.url.href);
    rows.push({
      title: picked.anchor.text.replace(/[.\s]+$/, '').trim(),
      quality: '',
      category: subcat === 'series' ? 'series' : 'movie',
      subcat,
      size,
      url: picked.url.href
    });
  }
  return rows;
}

export function parseDivxTotalDetail(html, base = 'https://divxtotal.foo') {
  const raw = String(html || '');
  const head = raw.slice(0, 40_000);
  const originalTitle = decodeXml(head.match(/T[íi]tulo original\s*(?:<[^>]+>\s*)*([^<\n]{2,160})/i)?.[1] || '').trim();
  const year = Number(head.match(/\bA[ñn]o\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})\b/i)?.[1]) || undefined;
  const flags = [...new Set([...raw.matchAll(/\/images\/(ES|ES-ES|ES-CAS|ES-CAST|SCA|LA|LAT|LATAM|MX|EN|US|GB)\.png/gi)].map(m => m[1].toUpperCase()))];
  const idioma = head.match(/\bIdioma:\s*(?:<[^>]+>\s*)*([^<\n]{1,80})/i)?.[1]?.trim() || '';
  const languageHint = [
    idioma,
    flags.some(f => ['ES', 'ES-ES', 'ES-CAS', 'ES-CAST', 'SCA'].includes(f)) ? 'Castellano' : '',
    flags.some(f => ['LA', 'LAT', 'LATAM', 'MX'].includes(f)) ? 'Latino' : '',
    flags.some(f => ['EN', 'US', 'GB'].includes(f)) ? 'English' : ''
  ].filter(Boolean).join(' ');
  const downloads = [];
  const seen = new Set();
  let currentSeason = null;
  // Recorre encabezados "Temporada N" y filas de episodios en orden de aparición.
  const tokens = raw.matchAll(/Temporada\s+(\d{1,2})\b|<tr\b[^>]*>([\s\S]*?)<\/tr\s*>|(<a\b[^>]*download_tt\.php[^>]*>[\s\S]*?<\/a\s*>)/gi);
  for (const match of tokens) {
    if (match[1]) { currentSeason = Number(match[1]); continue; }
    const fragment = match[2] ?? match[3] ?? '';
    const anchors = anchorTags(fragment);
    let torrentUrl = null;
    for (const anchor of anchors) {
      torrentUrl = resolveDivxTorrent(anchor.href, base);
      if (torrentUrl) break;
    }
    if (!torrentUrl || seen.has(torrentUrl)) continue;
    const labelAnchor = anchors.find(a => /\d{1,2}x\d{1,3}/i.test(a.text));
    const label = labelAnchor?.text || htmlText(fragment);
    seen.add(torrentUrl);
    const parsed = parseEpisodeLabel(label);
    if (!parsed.pairs.length && currentSeason) {
      const ep = label.match(/(?:cap[ií]tulo|episodio|ep)?\s*0*(\d{1,3})(?!\d)/i);
      if (ep) parsed.pairs.push({ season: currentSeason, episode: Number(ep[1]) });
    }
    downloads.push({ torrentUrl, titleHint: label, ...parsed });
  }
  return { year, quality: '', originalTitle, languageHint, downloads };
}

const isAntiBot = html => isAntiBotHtml(html, 6000);

function evpBytesToKey(password, salt, keyLen = 32, ivLen = 16) {
  let derived = Buffer.alloc(0);
  let block = Buffer.alloc(0);
  while (derived.length < keyLen + ivLen) {
    block = createHash('md5').update(Buffer.concat([block, password, salt])).digest();
    derived = Buffer.concat([derived, block]);
  }
  return { key: derived.subarray(0, keyLen), iv: derived.subarray(keyLen, keyLen + ivLen) };
}

export function decryptAcortalink(encoded) {
  const token = String(encoded || '').trim();
  if (!token || token.length > 8192 || !/^[A-Za-z0-9+/=_-]+$/.test(token)) return '';
  try {
    const inner = Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('ascii').trim();
    if (!inner || !/^[A-Za-z0-9+/=]+$/.test(inner)) return '';
    const raw = Buffer.from(inner, 'base64');
    if (raw.length < 32 || raw.subarray(0, 8).toString('ascii') !== 'Salted__') return '';
    const salt = raw.subarray(8, 16);
    const ciphertext = raw.subarray(16);
    if (ciphertext.length % 16 !== 0) return '';
    const { key, iv } = evpBytesToKey(ACORTALINK_SECRET, salt);
    const decipher = createDecipheriv('aes-256-cbc', key, iv);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim();
    return /^magnet:\?/i.test(decrypted) ? decrypted : '';
  } catch {
    return '';
  }
}

function enrichMagnet(rawMagnet, fallbackName = '') {
  const magnet = decodeXml(String(rawMagnet || '').trim());
  const hash = hashOf(magnet);
  if (!hash) return null;
  let existingTrackers = [];
  let dn = fallbackName;
  try {
    const parsed = new URL(magnet);
    dn = parsed.searchParams.get('dn') || fallbackName;
    existingTrackers = parsed.searchParams.getAll('tr');
  } catch { /* conservar trackers públicos si el magnet trae un parámetro malformado */ }
  const mergedTrackers = sanitizeTrackers([...PUBLIC_TRACKERS, ...existingTrackers]);
  return { hash, magnet: magnetUri(hash, dn, mergedTrackers) };
}

export function parseHackTorrentSerieHtml(html) {
  const downloads = [];
  const seen = new Set();
  for (const [, row] of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchors = anchorTags(row);
    const player = anchors.map(a => a.href.match(/\/player\/(\d{1,2})\/(\d{1,3})\/?(?:[?#]|$)/i)).find(Boolean);
    const shortener = anchors.find(a => /acortalink\.net\/s\.php/i.test(a.href));
    const directMagnet = anchors.find(a => /^magnet:\?/i.test(a.href));
    let magnet = directMagnet?.href || '';
    if (!magnet && shortener) {
      try {
        const param = new URL(shortener.href, 'https://acortalink.net').searchParams.get('i') || '';
        magnet = decryptAcortalink(param);
      } catch { magnet = ''; }
    }
    if (!magnet) continue;
    let season = player ? Number(player[1]) : null;
    let episode = player ? Number(player[2]) : null;
    if (!season || !episode) {
      const dnMatch = magnet.match(/\bS(\d{1,2})E(\d{1,3})(?!\d)/i) || magnet.match(/\b(\d{1,2})x(\d{1,3})(?!\d)/i);
      if (dnMatch) { season = Number(dnMatch[1]); episode = Number(dnMatch[2]); }
    }
    if (!season || !episode) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => htmlText(m[1]));
    const quality = cells[1] || '';
    const size = parseSize((cells[2] || '').replace(/(\d),(\d)/g, '$1.$2'));
    const language = cells[4] || '';
    const key = `${season}:${episode}:${hashOf(magnet) || magnet}`;
    if (seen.has(key)) continue;
    seen.add(key);
    downloads.push({ season, episode, quality, size, language, magnet });
  }
  return downloads;
}

function hackTorrentTypeMatches(entryType, requestedType) {
  const clean = String(entryType || '').toLowerCase();
  if (requestedType === 'movie') return clean === 'pelicula' || clean === 'movie';
  return clean === 'serie' || clean === 'series' || clean === 'anime';
}

function hackTorrentEntryMatches(entry, requestedType, meta, acceptedTitles) {
  if (!entry?.slug || !hackTorrentTypeMatches(entry.type, requestedType)) return false;
  const metaTmdb = Number(meta?.moviedb_id || meta?.tmdb_id);
  const entryTmdb = Number(entry.tmdb_id);
  if (Number.isInteger(metaTmdb) && metaTmdb > 0 && Number.isInteger(entryTmdb) && entryTmdb > 0) {
    return metaTmdb === entryTmdb;
  }
  const entryYear = Number(entry.year || String(entry.years || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1]) || undefined;
  if (requestedType === 'movie' && !yearAcceptable(meta?.year, entryYear)) return false;
  return candidateMatches(entry.title, acceptedTitles, { type: requestedType, year: meta?.year })
    || candidateMatches(entry.original_title, acceptedTitles, { type: requestedType, year: meta?.year });
}

async function queryWpReactSite({
  fetcher, live, configured, fallbacks, cooldowns, providerKey, providerName, type, season, episode, meta, acceptedTitles
}) {
  return withSiteFallback(fetcher, configured, fallbacks, cooldowns, live, async base => {
    const queries = [];
    const seenQueries = new Set();
    for (const title of acceptedTitles) {
      const cleaned = String(title || '').replace(/['’ʼ`´]/g, '').replace(/\s+/g, ' ').trim();
      const key = normalize(cleaned);
      if (!key || seenQueries.has(key)) continue;
      seenQueries.add(key);
      queries.push(cleaned);
      if (queries.length >= MAX_SEARCH_QUERIES) break;
    }
    const matchedEntries = [];
    const seenSlugs = new Set();
    for (const query of queries) {
      const body = await text(fetcher, urlWith(`${base}/wp-json/wpreact/v1/search`, { query }), 'application/json, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
      if (isAntiBot(body)) return null;
      const parsed = JSON.parse(body);
      const results = requireArray(parsed?.results);
      for (const entry of results) {
        const slugKey = `${entry.type}:${entry.slug}`;
        if (seenSlugs.has(slugKey) || !hackTorrentEntryMatches(entry, type, meta, acceptedTitles)) continue;
        seenSlugs.add(slugKey);
        matchedEntries.push(entry);
      }
      if (matchedEntries.length > 0) break;
    }
    if (!matchedEntries.length) return [];
    const details = await collectResults(matchedEntries.slice(0, MAX_DETAILS_PER_SITE).map(async entry => {
      const entryType = String(entry.type || '').toLowerCase();
      const displayTitle = stripEditionTags(entry.title || entry.original_title || meta.name) || meta.name;
      const entryYear = Number(entry.year || String(entry.years || '').match(/\b(19\d{2}|20\d{2})\b/)?.[1]) || meta.year;
      if (entryType === 'pelicula' || entryType === 'movie') {
        const raw = await text(fetcher, `${base}/wp-json/wpreact/v1/movie/${encodeURIComponent(entry.slug)}`, 'application/json, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
        if (isAntiBot(raw)) throw new SyntaxError('Desafío de acceso');
        const data = JSON.parse(raw);
        const downloads = requireArray(data?.downloads);
        return downloads.map(dl => {
          const enriched = enrichMagnet(dl.download_link, displayTitle);
          if (!enriched) return null;
          const q = qualityLabel(`${dl.quality || ''} ${dl.download_link || ''}`);
          const lang = spanishLanguageTag(displayTitle, `${dl.language || ''} ${data.language || entry.language || ''}`, dl.download_link || '');
          const name = [displayTitle, entryYear ? String(entryYear) : '', q, lang].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          return {
            provider: providerKey,
            source: providerName,
            verified: true,
            name,
            hash: enriched.hash,
            magnet: enriched.magnet,
            size: parseSize(String(dl.size || '').replace(/(\d),(\d)/g, '$1.$2'))
          };
        }).filter(Boolean);
      }
      if (entryType === 'anime') {
        const raw = await text(fetcher, `${base}/wp-json/wpreact/v1/anime/${encodeURIComponent(entry.slug)}`, 'application/json, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
        if (isAntiBot(raw)) throw new SyntaxError('Desafío de acceso');
        const data = JSON.parse(raw);
        const downloads = requireArray(data?.downloads)
          .filter(dl => Number(dl.season) === season && Number(dl.episode) === episode);
        return downloads.map(dl => {
          const enriched = enrichMagnet(dl.download_link, displayTitle);
          if (!enriched) return null;
          const q = qualityLabel(`${dl.quality || ''} ${dl.download_link || ''}`);
          const lang = spanishLanguageTag(displayTitle, `${dl.language || ''} ${data.language || entry.language || ''}`, dl.download_link || '');
          const epTag = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
          const name = [displayTitle, epTag, q, lang].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          return {
            provider: providerKey,
            source: providerName,
            verified: true,
            name,
            hash: enriched.hash,
            magnet: enriched.magnet,
            size: parseSize(String(dl.size || '').replace(/(\d),(\d)/g, '$1.$2'))
          };
        }).filter(Boolean);
      }
      const html = await text(fetcher, `${base}/serie/${encodeURIComponent(entry.slug)}/`, 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA, Referer: `${base}/` });
      if (isAntiBot(html)) throw new SyntaxError('Desafío de acceso');
      return parseHackTorrentSerieHtml(html)
        .filter(dl => dl.season === season && dl.episode === episode)
        .map(dl => {
          const enriched = enrichMagnet(dl.magnet, displayTitle);
          if (!enriched) return null;
          const q = qualityLabel(`${dl.quality || ''} ${dl.magnet || ''}`);
          const lang = spanishLanguageTag(displayTitle, `${dl.language || ''} ${entry.language || ''}`, dl.magnet || '');
          const epTag = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
          const name = [displayTitle, epTag, q, lang].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          return {
            provider: providerKey,
            source: providerName,
            verified: true,
            name,
            hash: enriched.hash,
            magnet: enriched.magnet,
            size: dl.size
          };
        }).filter(Boolean);
    }));
    const seenHashes = new Set();
    return details.flat().filter(item => item && !seenHashes.has(item.hash) && seenHashes.add(item.hash));
  });
}

function eliteLanguageHint(rawHtml) {
  const src = String(rawHtml || '');
  if (/latino\.png|idioma\/espanol-latino|espa[ñn]ol\s+(?:latino|neutro|de\s+m[eé]xico)|\b(?:dual[-_ ]lat(?:ino)?|latam|latino\s+neutro|es[-_]?(?:419|la|mx)|spl)\b/i.test(src)) return 'Latino';
  if (/vose\.png|idioma\/vose|\bvose\b|subtitulad/i.test(src) && !/\bdual[-_ ](?:lat|cast)/i.test(src)) return 'VOSE';
  if (/ingles\.png|idioma\/ingles|original\s+ingles/i.test(src)) return 'English';
  if (/espanol\.png|idioma\/espanol|\b(?:castellano|castizo|ib[eé]rico|peninsular|dual[-_ ]cast(?:ellano)?|es[-_]?es|sca)\b|\bespa[ñn]ol\b/i.test(src)) return 'Castellano';
  return '';
}

function parseEliteEpisodeTitle(rawTitle) {
  const normalized = String(rawTitle || '').replace(/×/g, 'x');
  const parsed = parseEpisodeLabel(normalized);
  if (parsed.pairs.length) {
    const clean = normalized
      .replace(/\s*[-–]?\s*\(?\bTemporada\s+\d{1,2}[^)]*\)?/gi, ' ')
      .replace(/\s*[-–]?\s*\(?\d{1,2}x\d{1,3}(?:\s*(?:al|-|a)\s*(?:\d{1,2}x)?\d{1,3})?[^)]*\)?/gi, ' ')
      .replace(/\b(?:FINAL|VOSE)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { cleanTitle: stripEditionTags(clean) || clean, ...parsed };
  }
  const capMatch = normalized.match(/\bTemporada\s+(\d{1,2})\s+Cap[íi]tulo\s+(\d{1,3})\b/i);
  if (capMatch) {
    const clean = normalized.replace(capMatch[0], ' ').replace(/\s+/g, ' ').trim();
    return { cleanTitle: stripEditionTags(clean) || clean, pairs: [{ season: Number(capMatch[1]), episode: Number(capMatch[2]) }], isRange: false };
  }
  return { cleanTitle: baseSeriesTitle(stripEditionTags(normalized)), pairs: [], isRange: false };
}

export function parseEliteTorrentSearch(html, base = 'https://www.elitetorrent.wf') {
  const rows = [];
  const seen = new Set();
  for (const [, li] of String(html || '').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)) {
    const anchors = anchorTags(li);
    let pageUrl = null;
    let title = '';
    for (const anchor of anchors) {
      const resolved = resolveSameSite(anchor.href, base);
      if (!resolved) continue;
      if (!/^\/(?:peliculas|series)\/[^/]+\/?$/i.test(resolved.pathname)) continue;
      pageUrl = resolved;
      const attrTitle = decodeXml(anchor.raw.match(/\btitle\s*=\s*(["'])(.*?)\1/i)?.[2] || '').trim();
      title = anchor.text || attrTitle;
      if (anchor.text) break;
    }
    if (!pageUrl || !title || seen.has(pageUrl.href)) continue;
    seen.add(pageUrl.href);
    const epInfo = parseEliteEpisodeTitle(title);
    const isSeriesByPath = /^\/series\//i.test(pageUrl.pathname);
    const category = isSeriesByPath || epInfo.pairs.length > 0 ? 'series' : 'movie';
    const italicMatches = [...li.matchAll(/<i\b[^>]*>([\s\S]*?)<\/i\s*>/gi)].map(m => htmlText(m[1])).filter(t => t && t !== '---');
    const quality = italicMatches.at(-1) || '';
    const sizeRaw = htmlText(li.match(/class=["'][^"']*\bdig1\b[^"']*["'][^>]*>([\s\S]*?)<\//i)?.[1] || li)
      .match(/(\d[\d.,]*\s*(?:[KMGT]i?Bs?|Bytes?))\b/i)?.[1] || '';
    const size = parseSize(sizeRaw.replace(/s$/i, '').replace(/(\d),(\d{3})\b/g, '$1$2'));
    let languageHint = eliteLanguageHint(li);
    if (/\bvose\b/i.test(title) || /-vose(?:-|\/|$)/i.test(pageUrl.pathname)) languageHint = 'VOSE';
    rows.push({
      title,
      cleanTitle: category === 'series' ? epInfo.cleanTitle : stripEditionTags(title),
      quality,
      size,
      languageHint,
      category,
      url: pageUrl.href,
      pairs: epInfo.pairs,
      isRange: epInfo.isRange
    });
  }
  return rows;
}

export function parseEliteTorrentDetail(html, base = 'https://www.elitetorrent.wf') {
  const raw = String(html || '');
  const head = raw.slice(0, 45_000);
  const year = Number(
    head.match(/\bFecha:\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})\b/i)?.[1]
    || head.match(/\bA[ñn]o:\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})\b/i)?.[1]
  ) || undefined;
  const sizeRaw = htmlText(head.match(/\bTama[ñn]o:\s*(?:<[^>]+>\s*)*([^<\n]{1,40})/i)?.[1] || '');
  const size = parseSize(sizeRaw.replace(/s$/i, '').replace(/(\d),(\d{3})\b/g, '$1$2'));
  const quality = htmlText(head.match(/\bCalidad:\s*(?:<[^>]+>\s*)*([^<\n]{1,40})/i)?.[1] || '').replace(/^---+$/, '').trim();
  const idiomaRaw = htmlText(head.match(/\bIdioma:\s*(?:<[^>]+>\s*)*([^<\n]{1,60})/i)?.[1] || '');
  let magnet = '';
  let torrentUrl = '';
  for (const anchor of anchorTags(raw)) {
    if (!magnet && /^magnet:\?/i.test(anchor.href)) magnet = anchor.href;
    if (!torrentUrl) {
      const sameTorrent = resolveSameSite(anchor.href, base, { torrentOnly: true });
      if (sameTorrent) torrentUrl = sameTorrent.href;
    }
  }
  return {
    year,
    size,
    quality,
    languageHint: idiomaRaw || eliteLanguageHint(head),
    magnet,
    torrentUrl
  };
}

async function queryEliteTorrent({ fetcher, live, configured, cooldowns, type, season, episode, meta, acceptedTitles }) {
  return withSiteFallback(fetcher, configured, ELITETORRENT_BASES, cooldowns, live, async base => {
    const queries = [];
    const seenQueries = new Set();
    const addQuery = value => {
      const cleaned = String(value || '').replace(/['’ʼ`´]/g, '').replace(/[&+:]/g, ' ').replace(/\s+/g, ' ').trim();
      const key = normalize(cleaned);
      if (!key || seenQueries.has(key)) return;
      seenQueries.add(key);
      queries.push(cleaned);
    };
    for (const title of acceptedTitles) {
      if (type === 'series') {
        addQuery(`${title} ${season}x${episode}`);
        if (episode < 10) addQuery(`${title} ${season}x0${episode}`);
      }
      addQuery(title);
      if (queries.length >= MAX_SEARCH_QUERIES + 1) break;
    }
    const candidates = [];
    const seenUrls = new Set();
    for (const query of queries.slice(0, MAX_SEARCH_QUERIES + 1)) {
      const html = await text(fetcher, urlWith(`${base}/`, { s: query }), 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
      if (isAntiBot(html)) throw new SyntaxError('Desafío de acceso');
      const rows = parseEliteTorrentSearch(html, base);
      requireSearchPage(html, rows.length > 0);
      for (const row of rows) {
        if (row.category !== type || seenUrls.has(row.url)) continue;
        if (!candidateMatches(row.cleanTitle || row.title, acceptedTitles, { type, year: meta?.year })) continue;
        if (type === 'series') {
          if (row.pairs.length > 0) {
            if (row.isRange) continue; // Sin fileIdx en magnet, evitar rangos multi-episodio salvo .torrent.
            if (row.pairs[0].season !== season || row.pairs[0].episode !== episode) continue;
          } else {
            const rowSeason = seasonOfRow(row.title);
            if (rowSeason !== null && rowSeason !== season) continue;
          }
        }
        seenUrls.add(row.url);
        candidates.push(row);
      }
      if (candidates.length > 0) break;
    }
    if (!candidates.length) return [];
    candidates.sort((a, b) => qualityRank(`${b.title} ${b.quality || ''}`) - qualityRank(`${a.title} ${a.quality || ''}`));
    const items = await collectResults(candidates.slice(0, MAX_DETAILS_PER_SITE).map(async row => {
      const html = await text(fetcher, row.url, 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA, Referer: `${base}/` });
      if (isAntiBot(html)) throw new SyntaxError('Desafío de acceso');
      const detail = parseEliteTorrentDetail(html, base);
      if (type === 'movie' && !yearAcceptable(meta.year, detail.year, ...yearsIn(row.title))) return null;
      const langHint = row.languageHint === 'VOSE' ? 'VOSE' : (row.languageHint || detail.languageHint);
      const enriched = detail.magnet ? enrichMagnet(detail.magnet, row.cleanTitle || meta.name) : null;
      if (enriched && (type === 'movie' || row.pairs.length === 1)) {
        const q = qualityLabel(`${row.title} ${detail.quality || ''}`, row.quality || '');
        const lang = langHint === 'English' ? '[English]' : spanishLanguageTag(row.title, langHint, detail.magnet);
        const epPart = type === 'series'
          ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
          : String(detail.year || meta.year || '').trim();
        const name = [row.cleanTitle || row.title, epPart, q, lang].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        return {
          provider: 'elitetorrent',
          source: 'EliteTorrent',
          verified: true,
          name,
          hash: enriched.hash,
          magnet: enriched.magnet,
          size: detail.size || row.size || 0
        };
      }
      if (detail.torrentUrl) {
        const torrent = await loadTorrent(fetcher, detail.torrentUrl, live);
        if (!torrent) return null;
        const selection = selectVideoFile(torrent, { type, season, episode, year: meta?.year });
        if (!selection) return null;
        return buildItem({
          providerName: 'EliteTorrent',
          providerKey: 'elitetorrent',
          row,
          detail: { ...detail, languageHint: langHint },
          torrent,
          selection,
          type,
          season,
          episode,
          meta,
          acceptedTitles
        });
      }
      return null;
    }));
    const seenHashes = new Set();
    return items.filter(item => item && !seenHashes.has(item.hash) && seenHashes.add(item.hash));
  });
}

export function resolvePasateaTorrentUrl(rawHref, base = 'https://pasateatorrent.org') {
  const raw = decodeXml(String(rawHref || '').trim());
  if (!raw) return null;
  let url;
  try { url = new URL(raw, base); } catch { return null; }
  const baseOrigin = new URL(base);
  const stripWww = host => host.replace(/^www\./i, '').toLowerCase();
  const host = stripWww(url.hostname);
  if (PASATEATORRENT_LEGACY_HOSTS.has(host) && /^\/(?:wp-content\/uploads\/)?torrents\/.+\.torrent$/i.test(url.pathname)) {
    return `${baseOrigin.origin}/files${url.pathname}`;
  }
  const sameSite = resolveSameSite(raw, base, { torrentOnly: true });
  return sameSite ? sameSite.href : null;
}

export function parsePasateaTorrentDetail(html, base = 'https://pasateatorrent.org') {
  const raw = String(html || '');
  const head = raw.slice(0, 40_000);
  const originalRaw = decodeXml(head.match(/T[íi]tulo original:\s*(?:<[^>]+>\s*)*([^<\n]{0,160})/i)?.[1] || '').replace(/\.$/, '').trim();
  const year = Number(
    head.match(/\bEstreno:\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})\b/i)?.[1]
    || head.match(/\bA[ñn]o:\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})\b/i)?.[1]
    || head.match(/<h1\b[^>]*>[^<]*\(((?:19|20)\d{2})\)/i)?.[1]
  ) || undefined;
  const formato = decodeXml(head.match(/\bFormato:\s*(?:<[^>]+>\s*)*([^<\n]{1,60})/i)?.[1] || '').trim();
  const downloads = [];
  const seen = new Set();
  for (const [, row] of raw.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchors = anchorTags(row);
    let torrentUrl = null;
    for (const anchor of anchors) {
      torrentUrl = resolvePasateaTorrentUrl(anchor.href, base);
      if (torrentUrl) break;
    }
    if (!torrentUrl || seen.has(torrentUrl)) continue;
    seen.add(torrentUrl);
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => htmlText(m[1]));
    const iconAlt = decodeXml(row.match(/\b(?:title|alt)=["']([^"']+)["']/i)?.[1] || '');
    const epCell = cells.find(cell => /\d{1,2}\s*[x×]\s*\d{1,3}/i.test(cell)) || '';
    const normalizedEp = epCell.replace(/×/g, 'x');
    const parsed = parseEpisodeLabel(normalizedEp || decodeURIComponent(torrentUrl.split('/').pop() || ''));
    const qualityCell = cells.find(cell => /\b(?:4k|2160p|1080p|720p|bluray|bdremux|microhd|hdrip|web|mp4|hdtv)\b/i.test(cell)) || '';
    downloads.push({
      torrentUrl,
      quality: qualityCell,
      languageHint: iconAlt,
      ...parsed
    });
  }
  return {
    year,
    quality: formato || downloads[0]?.quality || '',
    originalTitle: originalRaw,
    languageHint: downloads.map(d => d.languageHint).filter(Boolean).join(' '),
    downloads
  };
}

function pasateaQueries(acceptedTitles) {
  const stopWords = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'y', 'en', 'the', 'and', 'of', 'a']);
  const queries = [];
  const seen = new Set();
  const add = value => {
    const clean = String(value || '').replace(/[&+:]/g, ' ').replace(/['’ʼ`´]/g, '').replace(/\s+/g, ' ').trim();
    const key = normalize(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    queries.push(clean);
  };
  for (const title of acceptedTitles) {
    add(title);
    const words = normalize(title).split(' ').filter(w => w.length >= 3 && !stopWords.has(w));
    if (words.length >= 2) add(words.join(' '));
  }
  return queries.slice(0, MAX_SEARCH_QUERIES + 1);
}

async function queryPasateaTorrent({ fetcher, live, configured, cooldowns, type, season, episode, meta, acceptedTitles }) {
  return withSiteFallback(fetcher, configured, PASATEATORRENT_BASES, cooldowns, live, async base => {
    const endpoint = type === 'series' ? 'series' : 'pages';
    const candidates = [];
    const seenUrls = new Set();
    for (const search of pasateaQueries(acceptedTitles)) {
      const url = urlWith(`${base}/wp-json/wp/v2/${endpoint}`, { search, per_page: '10', _fields: 'id,slug,link,title,content' });
      const raw = await text(fetcher, url, 'application/json, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
      if (isAntiBot(raw)) return null;
      const items = JSON.parse(raw);
      requireArray(items);
      for (const post of items) {
        const pageUrl = resolveSameSite(post?.link, base);
        const title = htmlText(post?.title?.rendered || '');
        if (!pageUrl || !title || seenUrls.has(pageUrl.href)) continue;
        const cleanTitle = type === 'series' ? baseSeriesTitle(title) : stripEditionTags(title);
        const contentDetail = parsePasateaTorrentDetail(post?.content?.rendered || '', base);
        const origMatches = contentDetail.originalTitle && acceptedTitles.some(t => normalize(t) === normalize(contentDetail.originalTitle));
        if (!candidateMatches(cleanTitle, acceptedTitles, { type, year: meta?.year }) && !origMatches) continue;
        if (type === 'series') {
          const rowSeason = seasonOfRow(title);
          if (rowSeason !== null && rowSeason !== season) continue;
        }
        seenUrls.add(pageUrl.href);
        candidates.push({
          title,
          quality: qualityLabel(title, contentDetail.quality),
          category: type,
          url: pageUrl.href,
          contentDetail
        });
      }
      if (candidates.length > 0) break;
    }
    if (!candidates.length) return [];
    candidates.sort((a, b) => qualityRank(`${b.title} ${b.quality || ''}`) - qualityRank(`${a.title} ${a.quality || ''}`));
    const picked = candidates.slice(0, MAX_DETAILS_PER_SITE);
    const details = await collectResults(picked.map(async row => {
      let detail = row.contentDetail;
      if (!detail.downloads.length) {
        const html = await text(fetcher, row.url, 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA, Referer: `${base}/` });
        if (!isAntiBot(html)) detail = parsePasateaTorrentDetail(html, base);
      }
      const wanted = type === 'series'
        ? detail.downloads.filter(d => downloadMatchesEpisode(d, season, episode))
        : detail.downloads;
      return wanted.slice(0, 2).map(download => ({
        row,
        detail: {
          ...detail,
          quality: download.quality || detail.quality,
          languageHint: download.languageHint || detail.languageHint
        },
        download
      }));
    }));
    const torrents = await collectTorrentResults(details.flat(), async ({ row, detail, download }) => {
      const torrent = await loadTorrent(fetcher, download.torrentUrl, live);
      if (!torrent) return null;
      const selection = selectVideoFile(torrent, { type, season, episode, year: meta?.year });
      if (!selection) return null;
      return buildItem({
        providerName: 'PasateaTorrent',
        providerKey: 'pasateatorrent',
        row,
        detail,
        torrent,
        selection,
        type,
        season,
        episode,
        meta,
        acceptedTitles
      });
    });
    const seenHashes = new Set();
    return torrents.filter(item => {
      if (!item) return false;
      const key = `${item.hash}:${item.fileIdx ?? ''}`;
      if (seenHashes.has(key)) return false;
      seenHashes.add(key);
      return true;
    });
  });
}

async function withSiteFallback(fetcher, configured, fallbacks, cooldowns, live, fn) {
  return withMirrorFailover(httpsBases(configured, fallbacks), cooldowns, live, async base => {
    const value = await fn(base);
    if (value === null) throw new Error('sitio no disponible');
    return value;
  }, { cooldownMs: COOLDOWN_MS });
}

async function loadTorrent(fetcher, url, live) {
  const task = () => readTorrent(fetcher, url, 4500);
  return live ? torrentCache(url, 6 * 3_600_000, 10 * 60_000, task) : task();
}

/**
 * Intenta las Torrent en tandas acotadas. Una descarga rota o un archivo sin el
 * episodio no consume el cupo de las alternativas válidas que vienen después.
 * Se detiene en la primera tanda con resultados; si todas fallan se conserva el
 * primer error para que el failover del sitio y los diagnósticos no lo oculten.
 */
async function collectTorrentResults(jobs, loadJob) {
  let firstError = null;
  const attempts = jobs.slice(0, MAX_TORRENTS_PER_SITE * 2);
  for (let offset = 0; offset < attempts.length; offset += MAX_TORRENTS_PER_SITE) {
    const batch = attempts.slice(offset, offset + MAX_TORRENTS_PER_SITE);
    try {
      const loaded = await collectResults(batch.map(loadJob));
      const valid = loaded.filter(Boolean);
      if (valid.length) return valid;
    } catch (error) {
      firstError ||= error;
    }
  }
  if (firstError) throw firstError;
  return [];
}

function yearAcceptable(metaYear, ...candidates) {
  if (!metaYear) return true;
  const years = candidates.filter(y => Number.isInteger(y) && y >= 1900 && y <= 2100);
  if (!years.length) return true;
  return years.some(y => Math.abs(y - metaYear) <= 1);
}

function torrentYear(torrent) {
  const sample = `${torrent.name} ${torrent.files.slice(0, 3).map(f => f.path).join(' ')}`;
  const years = [...sample.matchAll(/\b(19\d{2}|20\d{2})\b/g)].map(m => Number(m[1]));
  return years.find(y => y >= 1950 && y <= new Date().getFullYear() + 1);
}

function downloadMatchesEpisode(download, season, episode) {
  if (!download.pairs.length) return false;
  if (!download.isRange) return download.pairs[0].season === season && download.pairs[0].episode === episode;
  const [first, last] = [download.pairs[0], download.pairs.at(-1)];
  return first.season === season && last.season === season && episode >= Math.min(first.episode, last.episode) && episode <= Math.max(first.episode, last.episode);
}

function buildItem({ providerName, providerKey, row, detail, torrent, selection, type, season, episode, meta, acceptedTitles }) {
  const tYear = type === 'movie' ? torrentYear(torrent) : undefined;
  const rowYears = type === 'movie' ? yearsIn(row.title) : [];
  if (type === 'movie' && !yearAcceptable(meta.year, detail.year, tYear, ...rowYears)) return null;
  const cleanRow = type === 'series' ? baseSeriesTitle(row.title) : stripEditionTags(row.title);
  const originalOnPage = detail.originalTitle && acceptedTitles.some(t => normalize(t) === normalize(detail.originalTitle));
  const titleOk = candidateMatches(cleanRow, acceptedTitles, { type, year: meta?.year })
    || candidateMatches(torrent.name, acceptedTitles, { type, year: meta?.year }) || originalOnPage;
  if (!titleOk) return null;
  const inferredHd = row.subcat === 'peliculas-hd' || row.subcat === 'peliculas-3-d' ? '1080p' : '';
  const q = qualityLabel(`${row.title} ${detail.quality || ''}`, row.quality || '') || inferredHd;
  const lang = spanishLanguageTag(`${row.title} ${detail.languageHint || ''}`, '', `${torrent.name} ${selection.fileName}`);
  const epPart = type === 'series' ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : String(detail.year || tYear || meta.year || '').trim();
  const name = [cleanRow, epPart, q, lang].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return {
    provider: providerKey,
    source: providerName,
    verified: true,
    name,
    hash: torrent.infoHash,
    magnet: torrent.magnet,
    size: selection.size,
    totalSize: torrent.size,
    ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
    fileName: selection.fileName
  };
}

async function querySite({ fetcher, live, configured, fallbacks, cooldowns, providerKey, providerName, parseSearch, parseDetail, searchUrl, type, season, episode, meta, acceptedTitles }) {
  return withSiteFallback(fetcher, configured, fallbacks, cooldowns, live, async base => {
    const queries = [];
    const seenQueries = new Set();
    for (const title of acceptedTitles) {
      // MejorTorrent devuelve HTTP 500 con caracteres fuera de Latin-1.
      const cleaned = String(title).replace(/['’ʼ`´]/g, '').replace(/[^\u0020-\u00FF]+/g, ' ').replace(/\s+/g, ' ').trim();
      const key = normalize(cleaned);
      if (!key || seenQueries.has(key)) continue;
      seenQueries.add(key);
      queries.push(cleaned);
      if (queries.length >= MAX_SEARCH_QUERIES) break;
    }
    const candidates = [];
    const seenUrls = new Set();
    for (const query of queries) {
      const html = await text(fetcher, searchUrl(base, query), 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA });
      if (isAntiBot(html)) throw new SyntaxError('Desafío de acceso');
      const rows = parseSearch(html, base);
      requireSearchPage(html, rows.length > 0, /<table\b|w-11\/12|sin resultados|no se (?:han )?encontra|no results|Has buscado por|Se han encontrado/i);
      for (const row of rows) {
        if (row.category !== type || seenUrls.has(row.url)) continue;
        if (!candidateMatches(type === 'series' ? baseSeriesTitle(row.title) : row.title, acceptedTitles, { type, year: meta?.year })) continue;
        if (type === 'series') {
          const rowSeason = seasonOfRow(row.title);
          if (rowSeason !== null && rowSeason !== season) continue;
        }
        seenUrls.add(row.url);
        candidates.push(row);
      }
      if (candidates.length > 0) break;
    }
    if (!candidates.length) return [];
    candidates.sort((a, b) => qualityRank(`${b.title} ${b.quality || ''}`) - qualityRank(`${a.title} ${a.quality || ''}`));
    const picked = candidates.slice(0, MAX_DETAILS_PER_SITE);
    const details = await collectResults(picked.map(async row => {
      const html = await text(fetcher, row.url, 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA, Referer: `${base}/` });
      if (isAntiBot(html)) throw new SyntaxError('Desafío de acceso');
      const detail = parseDetail(html, base);
      const wanted = type === 'series'
        ? detail.downloads.filter(d => downloadMatchesEpisode(d, season, episode))
        : detail.downloads;
      return wanted.slice(0, 2).map(download => ({ row, detail, download }));
    }));
    const torrents = await collectTorrentResults(details.flat(), async ({ row, detail, download }) => {
      const torrent = await loadTorrent(fetcher, download.torrentUrl, live);
      if (!torrent) return null;
      const selection = selectVideoFile(torrent, { type, season, episode, year: meta?.year });
      if (!selection) return null;
      return buildItem({ providerName, providerKey, row, detail, torrent, selection, type, season, episode, meta, acceptedTitles });
    });
    const seenHashes = new Set();
    return torrents.filter(item => {
      if (!item) return false;
      const key = `${item.hash}:${item.fileIdx ?? ''}`;
      if (seenHashes.has(key)) return false;
      seenHashes.add(key);
      return true;
    });
  });
}

const mejorCooldown = new Map();
const divxCooldown = new Map();
const hackCooldown = new Map();
const pelispandaCooldown = new Map();
const eliteCooldown = new Map();
const pasateaCooldown = new Map();
const cineCalidadCooldown = new Map();

export async function querySpanishDirect(fetcher, { type, imdb, meta, season, episode, providers = SPANISH_PROVIDERS, env = process.env }) {
  const live = isLiveFetcher(fetcher);
  const acceptedTitles = await loadTitleCandidates(fetcher, imdb, meta);
  if (!acceptedTitles.length) return [];
  const context = { fetcher, live, type, imdb, season, episode, meta, acceptedTitles };
  const jobs = [];
  if (providers.includes('mejortorrent')) {
    jobs.push(querySite({
      ...context,
      configured: env.MEJORTORRENT_BASE_URL?.trim(),
      fallbacks: MEJORTORRENT_BASES,
      cooldowns: mejorCooldown,
      providerKey: 'mejortorrent',
      providerName: 'MejorTorrent',
      parseSearch: parseMejorTorrentSearch,
      parseDetail: parseMejorTorrentDetail,
      searchUrl: (base, q) => urlWith(`${base}/busqueda/page/1/`, { q })
    }));
  }
  if (providers.includes('divxtotal')) {
    jobs.push(querySite({
      ...context,
      configured: env.DIVXTOTAL_BASE_URL?.trim(),
      fallbacks: DIVXTOTAL_BASES,
      cooldowns: divxCooldown,
      providerKey: 'divxtotal',
      providerName: 'DivxTotal',
      parseSearch: parseDivxTotalSearch,
      parseDetail: parseDivxTotalDetail,
      searchUrl: (base, q) => urlWith(`${base}/`, { s: q })
    }));
  }
  if (providers.includes('elitetorrent')) {
    jobs.push(queryEliteTorrent({
      ...context,
      configured: env.ELITETORRENT_BASE_URL?.trim(),
      cooldowns: eliteCooldown
    }));
  }
  if (providers.includes('hacktorrent')) {
    jobs.push(queryWpReactSite({
      ...context,
      configured: env.HACKTORRENT_BASE_URL?.trim(),
      fallbacks: HACKTORRENT_BASES,
      cooldowns: hackCooldown,
      providerKey: 'hacktorrent',
      providerName: 'HackTorrent'
    }));
  }
  if (providers.includes('pelispanda')) {
    jobs.push(queryWpReactSite({
      ...context,
      configured: env.PELISPANDA_BASE_URL?.trim(),
      fallbacks: PELISPANDA_BASES,
      cooldowns: pelispandaCooldown,
      providerKey: 'pelispanda',
      providerName: 'Pelispanda'
    }));
  }
  if (providers.includes('pasateatorrent')) {
    jobs.push(queryPasateaTorrent({
      ...context,
      configured: env.PASATEATORRENT_BASE_URL?.trim(),
      cooldowns: pasateaCooldown
    }));
  }
  if (providers.includes('cinecalidad')) {
    jobs.push(withSiteFallback(
      fetcher,
      env.CINECALIDAD_BASE_URL?.trim(),
      ['https://www.cinecalidad.my'],
      cineCalidadCooldown,
      live,
      base => queryCineCalidad(fetcher, {
        type,
        imdb,
        meta,
        acceptedTitles,
        env: { ...env, CINECALIDAD_BASE_URL: base }
      })
    ));
  }
  return collectResults(jobs);
}

export function querySpanish(fetcher, context) {
  if (!isLiveFetcher(fetcher)) return querySpanishDirect(fetcher, context);
  // Cada web conserva su propio resultado/error y su propio ritmo, no una cola para las ocho.
  return collectResults(context.providers.filter(p => SPANISH_PROVIDERS.includes(p)).map(provider => {
    const key = `${context.type}:${context.imdb}:${context.season || 0}:${context.episode || 0}`;
    return spanishGates.get(provider)(key, () => querySpanishDirect(fetcher, { ...context, providers: [provider] }));
  }));
}
