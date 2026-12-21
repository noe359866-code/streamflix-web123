import { isLiveFetcher } from './compat.js';
import { manifest } from './config.js';
import { tvmazeGate, wikipediaGate } from './provider-gates.js';
import { json } from './providers/support.js';

// Proveedor de pósters sin clave (`posterProvider: 'keyless'`):
// - Series con IMDb: póster vertical de TVmaze (`/lookup/shows?imdb=…`, sin clave;
//   imágenes CC BY-SA, se acredita a TVmaze como fuente al enlazarlas vía API).
// - Resto (y series sin coincidencia): Wikipedia como respaldo SOLO cuando la
//   meta no trae póster, porque sus miniaturas fair-use suelen ser pequeñas.
// Los demás proveedores reescriben URLs sin tocar la red; este necesita una
// consulta por meta, así que vive en la capa async de http.js con gate/caché
// propios, presupuesto de consultas por respuesta y las mismas fronteras de
// privacidad que `applyPosterProvider` (modo local y modo sólo-info: nada sale).
const TVMAZE_LOOKUP = 'https://api.tvmaze.com/lookup/shows';
const WIKIPEDIA_SUMMARY = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const USER_AGENT = `Magnetar/${manifest.version} (+https://github.com/noe359866-code/streamflix-web123)`;
const MAX_KEYLESS_LOOKUPS = 60;
const IMDB_ID_RE = /tt\d{7,8}/i;
const YEAR_RE = /\b(19|20)\d{2}\b/;

function safeHttpsImage(value) {
  if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value)) return null;
  return value.startsWith('https://') ? value : null;
}

function imdbIdOf(meta) {
  for (const candidate of [meta?.id, meta?.imdb_id, meta?.imdbId]) {
    if (typeof candidate !== 'string') continue;
    const match = candidate.match(IMDB_ID_RE);
    if (match) return match[0].toLowerCase();
  }
  return null;
}

function isSeriesMeta(meta) {
  return meta?.type === 'series' || meta?.type === 'tv';
}

function metaYear(meta) {
  const year = Number(meta?.year) || Number(String(meta?.releaseInfo || '').match(YEAR_RE)?.[0]);
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null;
}

/** Póster TVmaze de una respuesta de `/lookup/shows` si externals.imdb coincide. */
export function tvmazePosterFromLookup(data, imdb) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const declared = typeof data.externals?.imdb === 'string' ? data.externals.imdb.toLowerCase() : null;
  if (declared && imdb && declared !== String(imdb).toLowerCase()) return null;
  return safeHttpsImage(data.image?.original);
}

export async function queryTvmazePoster(fetcher, imdb) {
  const id = String(imdb || '').trim().toLowerCase();
  if (!/^tt\d{7,8}$/.test(id)) return null;
  const data = await json(fetcher, `${TVMAZE_LOOKUP}?imdb=${id}`, { headers: { 'User-Agent': USER_AGENT } });
  return tvmazePosterFromLookup(data, id);
}

/**
 * Póster Wikipedia de una summary. Con `strictYear` (título a secas) se exige que
 * la descripción mencione el año —o, sin año conocido, que sea un film/serie— para
 * no pegar el póster de otra obra homónima. El candidato con año en el título ya
 * viene desambiguado por la propia URL del artículo.
 */
export function wikipediaPosterFromSummary(data, meta, { strictYear = true } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const image = safeHttpsImage(data.originalimage?.source);
  if (!image) return null;
  if (!strictYear) return image;
  const description = String(data.description || '');
  const year = metaYear(meta);
  if (year) return description.includes(String(year)) ? image : null;
  return (isSeriesMeta(meta) ? /(?:series|telenovela)/i : /\bfilm\b/i).test(description) ? image : null;
}

export function wikipediaCandidates(meta) {
  const name = String(meta?.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!name) return [];
  const year = metaYear(meta);
  const candidates = [];
  if (isSeriesMeta(meta)) candidates.push({ title: `${name} (TV series)`, strictYear: false });
  else if (year) candidates.push({ title: `${name} (${year} film)`, strictYear: false });
  candidates.push({ title: name, strictYear: true });
  return candidates;
}

export async function queryWikipediaPoster(fetcher, meta) {
  for (const candidate of wikipediaCandidates(meta)) {
    const title = encodeURIComponent(candidate.title.replace(/ /g, '_'));
    let data;
    try {
      data = await json(fetcher, `${WIKIPEDIA_SUMMARY}${title}`, { headers: { 'User-Agent': USER_AGENT } });
    } catch { continue; }
    const image = wikipediaPosterFromSummary(data, meta, candidate);
    if (image) return image;
  }
  return null;
}

async function viaGate(fetcher, gate, key, task) {
  return isLiveFetcher(fetcher) ? gate(key, task) : task();
}

async function posterForMeta(meta, fetcher) {
  const imdb = imdbIdOf(meta);
  if (isSeriesMeta(meta) && imdb) {
    try {
      const poster = await viaGate(fetcher, tvmazeGate, imdb, () => queryTvmazePoster(fetcher, imdb));
      if (poster) return poster;
    } catch { /* sin coincidencia o fallo: se prueba Wikipedia si falta póster */ }
  }
  // Wikipedia es respaldo: sólo rellena metas sin póster (miniaturas fair-use pequeñas).
  if (typeof meta.poster === 'string' && meta.poster) return null;
  const candidates = wikipediaCandidates(meta);
  if (!candidates.length) return null;
  return viaGate(fetcher, wikipediaGate, candidates[0].title, () => queryWikipediaPoster(fetcher, meta));
}

/**
 * Enriquece los pósters de las metas cuando `posterProvider === 'keyless'`.
 * Nunca lanza: cualquier fallo deja la meta como estaba. Acota las consultas
 * por respuesta para no bloquear el catálogo (la caché del gate cubre el resto).
 */
export async function applyKeylessPosters(metas, config, fetcher) {
  if (!Array.isArray(metas) || config?.posterProvider !== 'keyless') return metas;
  if (config.ratings?.offline === true || config.displayMode === 'info') return metas;
  const out = [];
  let lookups = 0;
  for (const meta of metas) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
      out.push(meta);
      continue;
    }
    const needsLookup = (isSeriesMeta(meta) && imdbIdOf(meta)) || !(typeof meta.poster === 'string' && meta.poster);
    if (!needsLookup || lookups >= MAX_KEYLESS_LOOKUPS) {
      out.push(meta);
      continue;
    }
    lookups++;
    let poster = null;
    try {
      poster = await posterForMeta(meta, fetcher);
    } catch { poster = null; }
    out.push(poster ? { ...meta, poster, posterShape: meta.posterShape || 'poster' } : meta);
  }
  return out;
}
