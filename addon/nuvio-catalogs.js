import { createHash } from 'node:crypto';
import { isLiveFetcher, runtimeFetch } from './compat.js';
import { fetchUpstream } from './request.js';
import { budgetMs, getRequestSignal } from './errors.js';

export const NUVIO_MANIFEST_URL = 'https://catalog.nuvio.tv/manifest.json';
const NUVIO_ORIGIN = new URL(NUVIO_MANIFEST_URL).origin;
const MANIFEST_TTL_MS = 5 * 60_000;
const CATALOG_TTL_MS = 5 * 60_000;
const MAX_CATALOGS = 100;
const MAX_METAS = 100;
let manifestEntry = null;
let manifestPending = null;
let manifestGeneration = 0;
const catalogCache = new Map();
const catalogPending = new Map();

function aliasId(type, sourceId) {
  const digest = createHash('sha256').update(`${type}\n${sourceId}`).digest('hex').slice(0, 24);
  return `nuvio_${digest}`;
}

function safeCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = raw.type;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!['movie', 'series'].includes(type) || !id || id.length > 200 || /[\/\\\u0000-\u001f]/.test(id) || !name) return null;
  const extra = Array.isArray(raw.extra) ? raw.extra.slice(0, 20).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || typeof item.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(item.name)) return [];
    const value = { name: item.name, isRequired: item.isRequired === true };
    if (Array.isArray(item.options)) {
      value.options = item.options.filter(option => typeof option === 'string' && option.length <= 100).slice(0, 100);
    }
    if (typeof item.optionsLimit === 'number' && Number.isInteger(item.optionsLimit) && item.optionsLimit > 0) {
      value.optionsLimit = Math.min(item.optionsLimit, 100);
    }
    return [value];
  }) : [];
  // Stremio solo pide más resultados si el manifiesto anuncia `skip`. Nuvio no
  // siempre lo incluye, así que lo exponemos en todas las listas y lo reenviamos
  // al catálogo remoto en getNuvioCatalog().
  const skip = extra.find(item => item.name === 'skip');
  if (skip) skip.isRequired = false;
  else extra.push({ name: 'skip', isRequired: false });
  return { type, id, name: name.slice(0, 200), extra };
}

function parseManifest(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.catalogs)) {
    throw new SyntaxError('Manifiesto de catálogo Nuvio inválido');
  }
  const seen = new Set();
  const catalogs = [];
  for (const item of data.catalogs.slice(0, MAX_CATALOGS * 4)) {
    const source = safeCatalog(item);
    if (!source) continue;
    const key = `${source.type}:${source.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    catalogs.push({
      type: source.type,
      id: aliasId(source.type, source.id),
      name: source.name,
      extra: source.extra,
      sourceId: source.id
    });
    if (catalogs.length >= MAX_CATALOGS) break;
  }
  if (!catalogs.length) throw new SyntaxError('El manifiesto Nuvio no anuncia catálogos movie/series utilizables');
  return catalogs;
}

async function fetchManifestOnce(fetcher) {
  const response = await fetchUpstream(fetcher, NUVIO_MANIFEST_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(Math.max(1, budgetMs(8000)))
  });
  if (!response.ok) throw new Error(`Nuvio manifest HTTP ${response.status}`);
  let data;
  try { data = await response.json(); }
  catch { throw new SyntaxError('JSON del manifiesto Nuvio inválido'); }
  return parseManifest(data);
}

async function loadManifest(fetcher) {
  try {
    return await fetchManifestOnce(fetcher);
  } catch (error) {
    // En arranque en frío en Beamup, la caché nginx puede retener respuestas
    // 200 según sus cabeceras (el fallback de la plantilla es dos horas),
    // un tropiezo puntual de red o HTTP 5xx contra Nuvio merece un único reintento rápido.
    const transient = isLiveFetcher(fetcher)
      && !(error instanceof SyntaxError)
      && !/HTTP 4\d\d/.test(String(error?.message || ''))
      && !getRequestSignal()?.aborted
      && budgetMs(1500) >= 600;
    if (!transient) throw error;
    await new Promise(resolve => setTimeout(resolve, 200));
    if (getRequestSignal()?.aborted) throw error;
    return fetchManifestOnce(fetcher);
  }
}

export async function getNuvioCatalogs(fetcher = runtimeFetch) {
  if (manifestEntry && manifestEntry.expires > Date.now()) return manifestEntry.catalogs;
  const staleCatalogs = manifestEntry?.catalogs || null;
  if (!manifestPending) {
    const generation = manifestGeneration;
    let pending;
    pending = loadManifest(fetcher).then(catalogs => {
      if (generation === manifestGeneration) manifestEntry = { catalogs, expires: Date.now() + MANIFEST_TTL_MS };
      return catalogs;
    }).catch(error => {
      // Tras el primer éxito, conservar el último manifiesto válido si Nuvio falla temporalmente.
      if (manifestEntry) return manifestEntry.catalogs;
      throw error;
    }).finally(() => {
      if (manifestPending === pending) manifestPending = null;
    });
    manifestPending = pending;
  }
  // Con una copia anterior disponible, no bloqueamos el catálogo por la renovación:
  // el manifiesto se actualiza en segundo plano y el último valor sigue siendo válido.
  return staleCatalogs || manifestPending;
}

export function isNuvioCatalog(type, localId) {
  return !!manifestEntry?.catalogs.some(catalog => catalog.type === type && catalog.id === localId);
}

function forwardedExtras(pathExtras, searchParams, catalog) {
  const allowed = new Set(catalog.extra.map(item => item.name));
  allowed.add('skip');
  const values = new URLSearchParams();
  const add = (key, value) => {
    if (!allowed.has(key) || values.has(key) || typeof value !== 'string' || value.length > 200) return;
    values.set(key, value);
  };
  for (const [key, value] of new URLSearchParams(pathExtras || '')) add(key, value);
  for (const [key, value] of searchParams.entries()) add(key, value);
  return values;
}

function safeMetaRows(data, type) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.metas)) {
    throw new SyntaxError('Respuesta de catálogo Nuvio inválida');
  }
  return data.metas.slice(0, MAX_METAS)
    .filter(meta => meta && typeof meta === 'object' && !Array.isArray(meta)
      && typeof meta.id === 'string' && /^tt\d+$/.test(meta.id) && typeof meta.name === 'string'
      && (!meta.type || meta.type === type))
    .map(meta => ({ ...meta, type: meta.type || type }));
}

export async function getNuvioCatalog(type, localId, pathExtras = '', searchParams = new URLSearchParams(), fetcher = runtimeFetch) {
  const catalogs = await getNuvioCatalogs(fetcher);
  const catalog = catalogs.find(item => item.type === type && item.id === localId);
  if (!catalog) return null;
  const extras = forwardedExtras(pathExtras, searchParams, catalog);
  const extraPath = extras.size ? `/${extras.toString().replaceAll('+', '%20')}` : '';
  const target = new URL(`/catalog/${type}/${encodeURIComponent(catalog.sourceId)}${extraPath}.json`, NUVIO_ORIGIN);
  const key = target.href;
  const now = Date.now();
  const cached = catalogCache.get(key);
  if (cached && cached.expires > now) {
    catalogCache.delete(key);
    catalogCache.set(key, cached);
    return cached.metas;
  }
  if (cached) catalogCache.delete(key);
  if (catalogPending.has(key)) return catalogPending.get(key);
  const pending = (async () => {
    const response = await fetchUpstream(fetcher, target, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(Math.max(1, budgetMs(10_000)))
    });
    if (!response.ok) throw new Error(`Nuvio catalog HTTP ${response.status}`);
    let data;
    try { data = await response.json(); }
    catch { throw new SyntaxError('JSON del catálogo Nuvio inválido'); }
    const metas = safeMetaRows(data, type);
    const completedAt = Date.now();
    catalogCache.delete(key);
    if (catalogCache.size >= 500) {
      for (const [k, item] of catalogCache) {
        if (item.expires <= completedAt) catalogCache.delete(k);
      }
      while (catalogCache.size >= 500) catalogCache.delete(catalogCache.keys().next().value);
    }
    catalogCache.set(key, { metas, expires: completedAt + CATALOG_TTL_MS });
    return metas;
  })().finally(() => catalogPending.delete(key));
  catalogPending.set(key, pending);
  return pending;
}

export function clearNuvioCatalogCache() {
  manifestGeneration++;
  manifestEntry = null;
  manifestPending = null;
  catalogCache.clear();
  catalogPending.clear();
}
