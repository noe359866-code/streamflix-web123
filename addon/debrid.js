import { createHash } from 'node:crypto';
import { AddonError, classifyError } from './errors.js';
import { fetchUpstream } from './request.js';
import { isPublicHttpUrl } from './destinations.js';
import { consistentHash } from './common.js';

/*
 * Servicios debrid configurados por el usuario (su propia cuenta, su clave
 * viaja en el token de instalación del addon, como la clave Torznab).
 *
 * Dos estrategias según el servicio:
 * - Con comprobación previa (probe): TorBox, Premiumize, OffCloud,
 *   EasyDebrid, Debrider y Torrin permiten preguntar qué hashes ya están en
 *   caché sin tocar la cuenta. IDS revisa hasta 100 candidatos elegibles,
 *   promueve los hits, anota [TAG+] y resuelve los mejores.
 * - Sin comprobación previa: Real-Debrid retiró /torrents/instantAvailability
 *   en 2024 (error 37), AllDebrid retiró /magnet/instant, Debrid-Link retiró
 *   /seedbox/cached y Put.io/Seedr/PikPak tampoco ofrecen una sonda pública.
 *   Para esos se usa la vía optimista de otros addons: añadir el magnet a la
 *   nube del usuario y aceptar el resultado solo si queda listo al instante
 *   (descargado/cached). Nunca se espera a que descargue un torrent nuevo.
 *
 * Los fallos de un servicio nunca rompen los streams torrent: la mejora es
 * opcional y se degrada en silencio (queda en diagnostics.debrid).
 * Put.io, Seedr y PikPak van marcados como experimentales: su API pública
 * es OAuth/credenciales y no se han verificado con una cuenta real.
 */
export const DEBRID_SERVICES = [
  { id: 'realdebrid', name: 'Real-Debrid', tag: 'RD', credential: 'apiKey', probe: false, keyHint: 'real-debrid.com/apitoken' },
  { id: 'alldebrid', name: 'AllDebrid', tag: 'AD', credential: 'apiKey', probe: false, keyHint: 'alldebrid.com → tu cuenta → claves API' },
  { id: 'premiumize', name: 'Premiumize', tag: 'PM', credential: 'apiKey', probe: true, keyHint: 'premiumize.me/account' },
  { id: 'torbox', name: 'TorBox', tag: 'TB', credential: 'apiKey', probe: true, keyHint: 'torbox.app → ajustes → API' },
  { id: 'debridlink', name: 'Debrid-Link', tag: 'DL', credential: 'apiKey', probe: false, keyHint: 'debrid-link.com → cuenta → API' },
  { id: 'offcloud', name: 'OffCloud', tag: 'OC', credential: 'apiKey', probe: true, keyHint: 'offcloud.com → cuenta' },
  { id: 'easydebrid', name: 'EasyDebrid', tag: 'ED', credential: 'apiKey', probe: true, keyHint: 'easydebrid.com → panel → API' },
  { id: 'debrider', name: 'Debrider', tag: 'DR', credential: 'apiKey', probe: true, keyHint: 'debrider.app → ajustes → API' },
  { id: 'torrin', name: 'Torrin', tag: 'TN', credential: 'apiKey', probe: true, keyHint: 'torrin.app → claves API' },
  { id: 'putio', name: 'Put.io', tag: 'PU', credential: 'oauthToken', probe: false, experimental: true, keyHint: 'put.io → ajustes → token OAuth de la API' },
  { id: 'seedr', name: 'Seedr', tag: 'SR', credential: 'emailPassword', probe: false, experimental: true, keyHint: 'email:contraseña de tu cuenta Seedr' },
  { id: 'pikpak', name: 'PikPak', tag: 'PP', credential: 'usernamePassword', probe: false, experimental: true, keyHint: 'usuario:contraseña de tu cuenta PikPak' }
];

export const DEBRID_SERVICE_IDS = new Set(DEBRID_SERVICES.map(service => service.id));
export const MAX_DEBRID_SERVICES = 3;
export const MAX_DEBRID_RESOLVES_PER_SERVICE = 3;
/** IDS amplía la comprobación de caché más allá del cupo visible, con un tope para acotar API y latencia. */
export const MAX_DEBRID_SEARCH_STREAMS = 100;
const MIN_DEBRID_SEARCH_STREAMS = 20;
const DEBRID_SEARCH_MULTIPLIER = 2;

export function debridSearchCandidateLimit(resultLimit) {
  const limit = Number.isInteger(resultLimit) && resultLimit > 0 ? resultLimit : 1;
  return Math.min(MAX_DEBRID_SEARCH_STREAMS, Math.max(limit, MIN_DEBRID_SEARCH_STREAMS, limit * DEBRID_SEARCH_MULTIPLIER));
}

/** Mejoras por credencial y servicio en ventana deslizante: protege la cuota de la cuenta si el enlace se comparte o abusa. */
export const MAX_DEBRID_ENHANCEMENTS_PER_MINUTE = 30;
const DEBRID_USAGE_WINDOW_MS = 60_000;
const DEBRID_USAGE_MAX_KEYS = 1000;

const debridUsageByCredential = new Map();

function debridUsageExceeded(serviceId, apiKey) {
  const now = Date.now();
  const key = createHash('sha256').update(`${serviceId}:${apiKey}`).digest('hex');
  let stamps = debridUsageByCredential.get(key);
  if (!stamps) {
    if (debridUsageByCredential.size >= DEBRID_USAGE_MAX_KEYS) debridUsageByCredential.delete(debridUsageByCredential.keys().next().value);
    stamps = [];
    debridUsageByCredential.set(key, stamps);
  }
  while (stamps.length && stamps[0] <= now - DEBRID_USAGE_WINDOW_MS) stamps.shift();
  if (stamps.length >= MAX_DEBRID_ENHANCEMENTS_PER_MINUTE) return true;
  stamps.push(now);
  return false;
}

/** Solo para pruebas: limpia el limitador por credencial del proceso. */
export function resetDebridUsageLimiter() {
  debridUsageByCredential.clear();
}

/**
 * Formato mínimo de una credencial debrid: 1–512 caracteres tras recortar,
 * sin espacios ni caracteres de control. Seedr y PikPak usan
 * `usuario:contraseña` (ambas partes no vacías; la contraseña puede contener
 * dos puntos). Lo aplican tanto el token como la mejora, en defensa en profundidad.
 */
export function isValidDebridCredential(serviceId, apiKey) {
  if (!DEBRID_SERVICE_IDS.has(serviceId) || typeof apiKey !== 'string') return false;
  const credential = apiKey.trim();
  if (!credential || credential.length > 512 || /[\s\u0000-\u001f\u007f]/.test(credential)) return false;
  const service = DEBRID_SERVICES.find(candidate => candidate.id === serviceId);
  if (service.credential === 'emailPassword' || service.credential === 'usernamePassword') {
    const separator = credential.indexOf(':');
    if (separator <= 0 || separator === credential.length - 1) return false;
  }
  return true;
}

const VIDEO_EXT = /\.(mkv|mp4|avi|mov|webm|m4v|mpg|mpeg|ts|m2ts|wmv|flv|3gp|ogv)$/i;
const isVideoName = name => VIDEO_EXT.test(String(name || ''));
export const baseName = value => String(value || '').split(/[\\/]/).filter(Boolean).pop() || '';
/** Nombre de archivo seguro para `title` y `behaviorHints`: sin ruta, controles ni saltos de línea. */
export function cleanDebridFilename(value, fallback = '') {
  const clean = baseName(String(value ?? '')).replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
  return clean || String(fallback || '').replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
}
const sizeOf = value => {
  const size = Number(value);
  return Number.isSafeInteger(size) && size > 0 ? size : 0;
};
const magnetFor = hash => `magnet:?xt=urn:btih:${hash}`;

const safeDecode = value => { try { return decodeURIComponent(value); } catch { return value; } };
const base64Variants = value => {
  const standard = Buffer.from(value, 'utf8').toString('base64');
  return [...new Set([standard, standard.replace(/=+$/, ''), standard.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')])];
};

/**
 * Nunca entregar al cliente una URL que incluya la clave, `usuario:contraseña`,
 * su contraseña o usuario (en claro, URL-encoded o ya decodificada) ni un token
 * Base64/Base64URL de la credencial completa.
 */
export function urlEmbedsCredential(rawUrl, credential) {
  const secret = String(credential || '').trim();
  if (!secret || typeof rawUrl !== 'string' || !rawUrl) return false;
  const decoded = safeDecode(rawUrl);
  const parts = secret.includes(':') ? secret.split(':') : [];
  const user = parts[0] || '';
  const password = parts.slice(1).join(':');
  const literals = [secret, ...(user.length >= 4 ? [user] : []), ...(password.length >= 3 ? [password] : [])];
  for (const part of literals) {
    if (rawUrl.includes(part) || rawUrl.includes(encodeURIComponent(part)) || decoded.includes(part)) return true;
  }
  try {
    const parsed = new URL(rawUrl);
    for (const value of [...parsed.searchParams.values(), safeDecode(parsed.username), safeDecode(parsed.password)]) {
      if (!value) continue;
      if (literals.some(part => value.includes(part))) return true;
    }
  } catch { /* safeDownloadUrl ya valida antes; aquí solo defensa adicional */ }
  if (secret.length >= 6) {
    for (const variant of base64Variants(secret)) {
      if (rawUrl.includes(variant) || decoded.includes(variant) || rawUrl.includes(encodeURIComponent(variant))) return true;
    }
  }
  return false;
}

/** Solo destinos HTTP(S) públicos, sin userinfo ni redes internas/loopback/reservadas. */
function safeDownloadUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 8192) return null;
  try {
    const url = new URL(value.trim());
    if (!isPublicHttpUrl(url)) return null;
    return url.href;
  } catch { return null; }
}

/** Elige el archivo que corresponde al stream: tamaño exacto, luego fileIdx, luego el vídeo mayor. */
export function pickDebridFile(files, hint = {}) {
  const list = (Array.isArray(files) ? files : []).filter(file => file && typeof file === 'object');
  if (!list.length) return null;
  const wantedSize = sizeOf(hint.size);
  if (wantedSize) {
    const bySize = list.find(file => sizeOf(file.size) === wantedSize);
    if (bySize) return bySize;
  }
  if (Number.isInteger(hint.fileIdx) && hint.fileIdx >= 0 && hint.fileIdx < list.length) return list[hint.fileIdx];
  const videos = list.filter(file => isVideoName(file.name || file.path));
  const pool = videos.length ? videos : list;
  return pool.reduce((best, file) => (sizeOf(file.size) > sizeOf(best?.size) ? file : best), pool[0]);
}

function formBody(form) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(form || {})) {
    if (Array.isArray(value)) value.forEach(entry => params.append(key, String(entry)));
    else if (value !== undefined && value !== null) params.set(key, String(value));
  }
  return params.toString();
}

/**
 * Petición JSON a un servicio debrid. Los mensajes de error son genéricos:
 * ninguna URL ni clave llega a logs, diagnósticos ni respuestas.
 */
async function apiJson(fetcher, url, { method = 'GET', headers = {}, form, json, redirect } = {}) {
  const options = { method, headers: { Accept: 'application/json', ...headers } };
  if (form) {
    options.body = formBody(form);
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
  } else if (json !== undefined) {
    options.body = JSON.stringify(json);
    options.headers['Content-Type'] = 'application/json';
  }
  if (redirect) options.redirect = redirect;
  const response = await fetchUpstream(fetcher, url, options);
  if (redirect === 'manual') return response;
  if (!response.ok) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid no respondió correctamente.', response.status >= 500 ? 503 : 502);
  let data;
  try { data = await response.json(); } catch { throw new AddonError('INVALID_RESPONSE', 'Respuesta inválida del servicio debrid.', 502); }
  if (!data || typeof data !== 'object') throw new AddonError('INVALID_RESPONSE', 'Respuesta inválida del servicio debrid.', 502);
  return data;
}

const bearer = apiKey => ({ Authorization: `Bearer ${apiKey}` });
const chunksOf = (values, size) => {
  const chunks = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
};

function requireStatus(data, okValues = ['success']) {
  if (data?.status && !okValues.includes(String(data.status).toLowerCase())) {
    throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
  }
  return data;
}

/* ---------- Real-Debrid (sin sonda desde 2024: añadir y mirar si queda downloaded) ---------- */
const realDebrid = {
  async resolve(hint, apiKey, fetcher) {
    const base = 'https://api.real-debrid.com/rest/1.0';
    const added = await apiJson(fetcher, `${base}/torrents/addMagnet`, { method: 'POST', headers: bearer(apiKey), form: { magnet: magnetFor(hint.hash) } });
    if (added?.error || !added?.id) return null;
    const info = await apiJson(fetcher, `${base}/torrents/info/${encodeURIComponent(added.id)}`, { headers: bearer(apiKey) });
    const files = (Array.isArray(info?.files) ? info.files : []).map(file => ({ ...file, name: file.path, size: file.bytes }));
    const picked = pickDebridFile(files, hint);
    if (!picked?.id) return null;
    await apiJson(fetcher, `${base}/torrents/selectFiles/${encodeURIComponent(added.id)}`, { method: 'POST', headers: bearer(apiKey), form: { files: String(picked.id) } });
    const ready = await apiJson(fetcher, `${base}/torrents/info/${encodeURIComponent(added.id)}`, { headers: bearer(apiKey) });
    if (ready?.status !== 'downloaded' || !Array.isArray(ready?.links) || !ready.links.length) return null;
    const unlocked = await apiJson(fetcher, `${base}/unrestrict/link`, { method: 'POST', headers: bearer(apiKey), form: { link: ready.links[0] } });
    const url = safeDownloadUrl(unlocked?.download);
    return url ? { url, filename: unlocked.filename || baseName(picked.path), size: sizeOf(unlocked.filesize) || sizeOf(picked.bytes) } : null;
  }
};

/* ---------- AllDebrid (sin /magnet/instant: el upload dice ready si está en caché) ---------- */
function flattenAllDebridFiles(nodes, out = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (Array.isArray(node?.e)) flattenAllDebridFiles(node.e, out);
    else if (node?.l) out.push({ name: node.n || '', size: node.s || 0, link: node.l });
  }
  return out;
}

const allDebrid = {
  async resolve(hint, apiKey, fetcher) {
    const uploaded = requireStatus(await apiJson(fetcher, 'https://api.alldebrid.com/v4/magnet/upload', {
      method: 'POST', headers: bearer(apiKey), form: { 'magnets[]': magnetFor(hint.hash) }
    }));
    const entry = uploaded?.data?.magnets?.[0];
    if (!entry || entry.error || !entry.ready || !entry.id) return null;
    const filesData = requireStatus(await apiJson(fetcher, `https://api.alldebrid.com/v4/magnet/files?id[]=${encodeURIComponent(entry.id)}`, { headers: bearer(apiKey) }));
    const files = flattenAllDebridFiles(filesData?.data?.magnets?.[0]?.files);
    const picked = pickDebridFile(files, hint);
    if (!picked?.link) return null;
    const unlocked = requireStatus(await apiJson(fetcher, `https://api.alldebrid.com/v4/link/unlock?link=${encodeURIComponent(picked.link)}`, { headers: bearer(apiKey) }));
    if (unlocked?.data?.delayed) return null;
    const url = safeDownloadUrl(unlocked?.data?.link);
    return url ? { url, filename: unlocked.data.filename || picked.name, size: sizeOf(unlocked.data.filesize) || sizeOf(picked.size) } : null;
  }
};

/* ---------- Premiumize (sonda /cache/check + /transfer/directdl) ---------- */
const premiumize = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 50)) {
      const data = requireStatus(await apiJson(fetcher, 'https://www.premiumize.me/api/cache/check', {
        method: 'POST', headers: bearer(apiKey), form: { 'items[]': chunk }
      }));
      (Array.isArray(data?.response) ? data.response : []).forEach((hit, index) => { if (hit && chunk[index]) cached.add(chunk[index]); });
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const data = requireStatus(await apiJson(fetcher, 'https://www.premiumize.me/api/transfer/directdl', {
      method: 'POST', headers: bearer(apiKey), form: { src: magnetFor(hint.hash) }
    }));
    const files = (Array.isArray(data?.content) ? data.content : []).map(file => ({ ...file, name: file.path }));
    const picked = pickDebridFile(files, hint);
    const url = safeDownloadUrl(picked?.link);
    return url ? { url, filename: baseName(picked.path) || picked.path, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- TorBox (sonda checkcached + createtorrent/requestdl) ---------- */
const torbox = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 100)) {
      const data = await apiJson(fetcher, 'https://api.torbox.app/v1/api/torrents/checkcached?format=list&list_files=true', {
        method: 'POST', headers: bearer(apiKey), json: { hashes: chunk }
      });
      if (data?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
      for (const item of Array.isArray(data?.data) ? data.data : []) {
        if (item?.hash) cached.add(String(item.hash).toLowerCase());
      }
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const created = await apiJson(fetcher, 'https://api.torbox.app/v1/api/torrents/createtorrent', {
      method: 'POST', headers: bearer(apiKey), form: { magnet: magnetFor(hint.hash), add_only_if_cached: 'true', allow_zip: 'false' }
    });
    if (created?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const torrentId = created?.data?.torrent_id;
    if (!torrentId) return null;
    const mine = await apiJson(fetcher, `https://api.torbox.app/v1/api/torrents/mylist?id=${encodeURIComponent(torrentId)}`, { headers: bearer(apiKey) });
    if (mine?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const torrent = Array.isArray(mine?.data) ? mine.data[0] : mine?.data;
    const files = Array.isArray(torrent?.files) ? torrent.files : [];
    const picked = pickDebridFile(files, hint);
    if (!picked?.id) return null;
    // El token viaja solo en esta petición servidor→TorBox; el enlace CDN devuelto no lo contiene.
    const linkData = await apiJson(fetcher, `https://api.torbox.app/v1/api/torrents/requestdl?token=${encodeURIComponent(apiKey)}&torrent_id=${encodeURIComponent(torrentId)}&file_id=${encodeURIComponent(picked.id)}&zip_link=false`, {});
    if (linkData?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const url = safeDownloadUrl(linkData?.data);
    return url ? { url, filename: picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- Debrid-Link (sin sonda: /seedbox/add y, si está descargado, downloadUrl directo) ---------- */
const debridLink = {
  async resolve(hint, apiKey, fetcher) {
    const data = await apiJson(fetcher, 'https://debrid-link.com/api/v2/seedbox/add', {
      method: 'POST', headers: bearer(apiKey), json: { url: magnetFor(hint.hash) }
    });
    if (data?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const torrent = data?.value;
    const files = (Array.isArray(torrent?.files) ? torrent.files : []).filter(file => file?.downloadUrl && file.downloaded !== false);
    const picked = pickDebridFile(files, hint);
    const url = safeDownloadUrl(picked?.downloadUrl);
    return url ? { url, filename: picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- OffCloud (sonda /api/cache/info + nube /api/cloud) ---------- */
function offcloudItems(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.result)) return data.result;
  return [];
}

const offcloud = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 50)) {
      const magnets = chunk.map(magnetFor);
      const data = await apiJson(fetcher, 'https://offcloud.com/api/cache/info', {
        method: 'POST', headers: bearer(apiKey), json: { urls: magnets, includeFiles: false }
      });
      if (data?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
      offcloudItems(data).forEach((item, index) => { if (item?.cached && chunk[index]) cached.add(chunk[index]); });
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const added = await apiJson(fetcher, 'https://offcloud.com/api/cloud', {
      method: 'POST', headers: bearer(apiKey), json: { url: magnetFor(hint.hash) }
    });
    if (added?.error || added?.not_available || !added?.requestId) return null;
    const explored = await apiJson(fetcher, `https://offcloud.com/api/cloud/explore/${encodeURIComponent(added.requestId)}?format=detailed`, { headers: bearer(apiKey) });
    if (explored?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const files = (Array.isArray(explored?.files) ? explored.files : []).map(file => ({ ...file, name: file.path || file.name }));
    const picked = pickDebridFile(files, hint);
    const url = safeDownloadUrl(picked?.url);
    return url ? { url, filename: baseName(picked.path || picked.name) || picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- EasyDebrid (sonda lookupdetails + generate) ---------- */
const easyDebrid = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 50)) {
      const data = await apiJson(fetcher, 'https://easydebrid.com/api/v1/link/lookupdetails', {
        method: 'POST', headers: bearer(apiKey), json: { urls: chunk.map(magnetFor) }
      });
      if (data?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
      (Array.isArray(data?.result) ? data.result : []).forEach((item, index) => { if (item?.cached && chunk[index]) cached.add(chunk[index]); });
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const data = await apiJson(fetcher, 'https://easydebrid.com/api/v1/link/generate', {
      method: 'POST', headers: bearer(apiKey), json: { url: magnetFor(hint.hash) }
    });
    if (data?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const files = (Array.isArray(data?.files) ? data.files : []).map(file => ({ ...file, name: file.filename }));
    const picked = pickDebridFile(files, hint);
    const url = safeDownloadUrl(picked?.url);
    return url ? { url, filename: picked.filename, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- Debrider (dlookup: lo cacheado ya trae download_link por archivo) ---------- */
const debrider = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 50)) {
      const data = await apiJson(fetcher, 'https://debrider.app/api/v1/link/dlookup', {
        method: 'POST', headers: bearer(apiKey), json: { data: chunk.map(magnetFor) }
      });
      if (data?.error || data?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
      (Array.isArray(data?.result) ? data.result : []).forEach((item, index) => { if (item?.cached && chunk[index]) cached.add(chunk[index]); });
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const data = await apiJson(fetcher, 'https://debrider.app/api/v1/link/dlookup', {
      method: 'POST', headers: bearer(apiKey), json: { data: [magnetFor(hint.hash)] }
    });
    if (data?.error || data?.success === false) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const item = (Array.isArray(data?.result) ? data.result : []).find(entry => entry?.cached);
    const files = (Array.isArray(item?.files) ? item.files : []).map(file => ({ ...file, link: file.download_link }));
    const picked = pickDebridFile(files, hint);
    const url = safeDownloadUrl(picked?.link);
    return url ? { url, filename: baseName(picked.name) || picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- Torrin (API v0/store: check devuelve archivos con enlace si está cached) ---------- */
const TORRIN_READY = new Set(['cached', 'downloaded', 'ready', 'completed']);
function torrinPicked(item, hint) {
  if (!item || !TORRIN_READY.has(String(item.status || '').toLowerCase())) return null;
  const files = (Array.isArray(item.files) ? item.files : []).map(file => ({ ...file, name: file.path || file.name }));
  const picked = pickDebridFile(files, hint);
  const url = safeDownloadUrl(picked?.link);
  return url ? { url, filename: baseName(picked.path || picked.name) || picked.name, size: sizeOf(picked.size) } : null;
}

const torrin = {
  async checkCached(hashes, apiKey, fetcher) {
    const cached = new Set();
    for (const chunk of chunksOf(hashes, 20)) {
      const query = chunk.map(hash => `magnet=${encodeURIComponent(magnetFor(hash))}`).join('&');
      const data = await apiJson(fetcher, `https://api.torrin.app/v0/store/magnets/check?${query}`, { headers: bearer(apiKey) });
      if (data?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
      for (const item of Array.isArray(data?.data?.items) ? data.data.items : []) {
        const hash = String(item?.hash || '').toLowerCase();
        if (hash && TORRIN_READY.has(String(item.status || '').toLowerCase())) cached.add(hash);
      }
    }
    return cached;
  },
  async resolve(hint, apiKey, fetcher) {
    const checked = await apiJson(fetcher, `https://api.torrin.app/v0/store/magnets/check?magnet=${encodeURIComponent(magnetFor(hint.hash))}`, { headers: bearer(apiKey) });
    if (checked?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const fromCheck = torrinPicked((checked?.data?.items || []).find(item => String(item?.hash || '').toLowerCase() === hint.hash), hint);
    if (fromCheck) return fromCheck;
    const added = await apiJson(fetcher, 'https://api.torrin.app/v0/store/magnets', {
      method: 'POST', headers: bearer(apiKey), json: { magnet: magnetFor(hint.hash) }
    });
    if (added?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    return torrinPicked(added?.data, hint);
  }
};

/* ---------- Put.io (experimental, OAuth token; sin sonda: transfers/add + files/list) ---------- */
const putio = {
  async resolve(hint, apiKey, fetcher) {
    const base = 'https://api.put.io/v2';
    const auth = `oauth_token=${encodeURIComponent(apiKey)}`;
    const added = await apiJson(fetcher, `${base}/transfers/add?${auth}`, {
      method: 'POST', headers: bearer(apiKey), form: { url: magnetFor(hint.hash) }
    });
    if (added?.error || added?.status === 'ERROR') throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const transfer = added?.transfer;
    if (transfer && !['COMPLETED', 'SEEDING', 'AVAILABLE'].includes(String(transfer.status || '').toUpperCase())) return null;
    const listed = await apiJson(fetcher, `${base}/files/list?parent_id=-1&per_page=1000&stream_url=true&${auth}`, { headers: bearer(apiKey) });
    if (listed?.error) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
    const files = (Array.isArray(listed?.files) ? listed.files : [])
      .filter(file => file?.content_type !== 'application/x-directory')
      .map(file => ({ ...file, name: file.name, size: file.size }));
    const byHash = files.filter(file => String(file.hash || '').toLowerCase() === hint.hash);
    // Sin hash coincidente solo se acepta un archivo del tamaño exacto del torrent:
    // nunca el archivo más grande de la cuenta, que podría ser de otro contenido.
    const pool = byHash.length ? byHash : files.filter(file => sizeOf(hint.size) && sizeOf(file.size) === sizeOf(hint.size));
    const picked = pickDebridFile(pool, hint);
    if (!picked?.id) return null;
    const direct = safeDownloadUrl(picked.stream_url);
    if (direct) return { url: direct, filename: picked.name, size: sizeOf(picked.size) };
    const urlData = await apiJson(fetcher, `${base}/files/${encodeURIComponent(picked.id)}/url?${auth}`, { headers: bearer(apiKey) });
    const url = safeDownloadUrl(urlData?.url || urlData?.file?.url);
    return url ? { url, filename: picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- Seedr (experimental, REST v1 oficial con Basic email:password) ---------- */
const seedrBasic = apiKey => ({ Authorization: `Basic ${Buffer.from(apiKey, 'utf8').toString('base64')}` });

const seedr = {
  async resolve(hint, apiKey, fetcher) {
    if (!apiKey.includes(':')) return null;
    const base = 'https://www.seedr.cc/rest';
    const headers = seedrBasic(apiKey);
    const added = await apiJson(fetcher, `${base}/transfer/magnet`, { method: 'POST', headers, form: { magnet: magnetFor(hint.hash) } });
    if (added?.result === false || added?.error) return null;
    const torrentId = added?.user_torrent_id || added?.torrent_id || added?.id || added?.transfer?.id;
    if (!torrentId) return null;
    const info = await apiJson(fetcher, `${base}/torrent/${encodeURIComponent(torrentId)}`, { headers });
    const torrent = info?.torrent || info;
    const progress = Number(torrent?.progress);
    if (progress && progress < 100) return null;
    let folderId = torrent?.folder_id || torrent?.folderId;
    if (!folderId) {
      const root = await apiJson(fetcher, `${base}/folder`, { headers });
      const folder = (Array.isArray(root?.folders) ? root.folders : []).find(entry => entry?.name && torrent?.name && entry.name === torrent.name);
      folderId = folder?.id;
    }
    if (!folderId) return null;
    const listing = await apiJson(fetcher, `${base}/folder/${encodeURIComponent(folderId)}`, { headers });
    const files = (Array.isArray(listing?.files) ? listing.files : []).map(file => ({ ...file, name: file.name, size: file.size }));
    const picked = pickDebridFile(files, hint);
    if (!picked?.id) return null;
    const response = await apiJson(fetcher, `${base}/file/${encodeURIComponent(picked.id)}`, { headers, redirect: 'manual' });
    const location = typeof response?.headers?.get === 'function' ? response.headers.get('location') : null;
    const url = safeDownloadUrl(location);
    return url ? { url, filename: picked.name, size: sizeOf(picked.size) } : null;
  }
};

/* ---------- PikPak (experimental: login usuario:contraseña + captcha de la API) ---------- */
const PIKPAK_CLIENT_ID = 'YNxT9w7GMdWvEOKa';
const PIKPAK_CLIENT_SECRET = 'dbw2OtmVEeuUvIptb1Coyg';
const PIKPAK_CLIENT_VERSION = '1.47.1';
const PIKPAK_PACKAGE = 'com.pikcloud.pikpak';
const PIKPAK_MD5_SALTS = [
  'Gez0T9ijiI9WCeTsKSg3SMlx', 'zQdbalsolyb1R/', 'ftOjr52zt51JD68C3s',
  'yeOBMH0JkbQdEFNNwQ0RI9T3wU/v', 'BRJrQZiTQ65WtMvwO', 'je8fqxKPdQVJiy1DM6Bc9Nb1',
  'niV', '9hFCW2R1', 'sHKHpe2i96', 'p7c5E6AcXQ/IJUuAEC9W6', '', 'aRv9hjc9P+Pbn+u3krN6',
  'BzStcgE8qVdqjEH16l4', 'SqgeZvL5j9zoHP95xWHt', 'zVof5yaJkPe3VFpadPof'
];
const pikpakMd5 = value => createHash('md5').update(value).digest('hex');
const pikpakSha1 = value => createHash('sha1').update(value).digest('hex');

function pikpakDeviceId(credential) {
  const digest = createHash('sha256').update(credential).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString('hex');
}

function pikpakCaptchaSign(deviceId, timestamp) {
  let sign = `${PIKPAK_CLIENT_ID}${PIKPAK_CLIENT_VERSION}${PIKPAK_PACKAGE}${deviceId}${timestamp}`;
  for (const salt of PIKPAK_MD5_SALTS) sign = pikpakMd5(sign + salt);
  return `1.${sign}`;
}

const pikpakTokenCache = new Map(); // sha256(credencial) -> { accessToken, userId, expiresAt } solo en memoria del proceso

async function pikpakCaptcha(fetcher, { action, deviceId, userId = '', meta = {}, signed = true }) {
  const timestamp = String(Date.now());
  const body = {
    action,
    client_id: PIKPAK_CLIENT_ID,
    device_id: deviceId,
    meta: signed
      ? { timestamp, captcha_sign: pikpakCaptchaSign(deviceId, timestamp), client_version: PIKPAK_CLIENT_VERSION, package_name: PIKPAK_PACKAGE, user_id: userId, ...meta }
      : meta
  };
  const data = await apiJson(fetcher, 'https://user.mypikpak.com/v1/shield/captcha/init', { method: 'POST', json: body });
  if (data?.error || !data?.captcha_token) throw new AddonError('UPSTREAM_UNAVAILABLE', 'El servicio debrid rechazó la consulta.', 502);
  return data.captcha_token;
}

async function pikpakLogin(fetcher, credential) {
  const cacheKey = createHash('sha256').update(credential).digest('hex');
  const cached = pikpakTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return { ...cached, deviceId: pikpakDeviceId(credential) };
  const separator = credential.indexOf(':');
  if (separator <= 0) return null;
  const username = credential.slice(0, separator);
  const password = credential.slice(separator + 1);
  if (!password) return null;
  const deviceId = pikpakDeviceId(credential);
  const meta = /^\S+@\S+\.\S+$/.test(username) ? { email: username } : /^\d{11,18}$/.test(username) ? { phone_number: username } : { username };
  const captchaToken = await pikpakCaptcha(fetcher, {
    action: 'POST:https://user.mypikpak.com/v1/auth/signin', deviceId, meta, signed: false
  });
  const data = await apiJson(fetcher, 'https://user.mypikpak.com/v1/auth/signin', {
    method: 'POST',
    headers: { 'User-Agent': `ANDROID-${PIKPAK_PACKAGE}/${PIKPAK_CLIENT_VERSION} protocolVersion/200 accesstype/ clientid/${PIKPAK_CLIENT_ID} clientversion/${PIKPAK_CLIENT_VERSION} deviceid/${deviceId} providername/NONE devicesign/div101.${deviceId}${pikpakMd5(pikpakSha1(`${deviceId}${PIKPAK_PACKAGE}1appkey`))} sdkversion/2.0.4.204000 platformversion/10` },
    form: { captcha_token: captchaToken, client_id: PIKPAK_CLIENT_ID, client_secret: PIKPAK_CLIENT_SECRET, password, username }
  });
  if (data?.error || !data?.access_token) return null;
  const session = {
    accessToken: data.access_token,
    userId: data.sub || data.user_id || '',
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
  // Acotar la memoria: primero caducadas, luego las más antiguas.
  for (const [key, value] of pikpakTokenCache) {
    if (value.expiresAt <= Date.now()) pikpakTokenCache.delete(key);
  }
  while (pikpakTokenCache.size >= 100) pikpakTokenCache.delete(pikpakTokenCache.keys().next().value);
  pikpakTokenCache.set(cacheKey, session);
  return { ...session, deviceId };
}

async function pikpakDrive(fetcher, session, action, url, options = {}) {
  const captchaToken = await pikpakCaptcha(fetcher, { action, deviceId: session.deviceId, userId: session.userId });
  return apiJson(fetcher, url, {
    ...options,
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      'X-Device-Id': session.deviceId,
      'X-Captcha-Token': captchaToken,
      ...(options.headers || {})
    }
  });
}

const pikpak = {
  async resolve(hint, apiKey, fetcher) {
    const session = await pikpakLogin(fetcher, apiKey);
    if (!session) return null;
    const added = await pikpakDrive(fetcher, session, 'POST:/drive/v1/files', 'https://api-drive.mypikpak.com/drive/v1/files', {
      method: 'POST',
      json: { kind: 'drive#file', name: '', upload_type: 'UPLOAD_TYPE_URL', url: { url: magnetFor(hint.hash) }, folder_type: 'DOWNLOAD' }
    });
    if (added?.error) return null;
    const task = added?.task || added;
    if (task?.phase !== 'PHASE_TYPE_COMPLETE' || !task?.file_id) return null;
    const listing = await pikpakDrive(fetcher, session, 'POST:/config/v1/basic', `https://api-drive.mypikpak.com/drive/v1/files?parent_id=${encodeURIComponent(task.file_id)}&limit=100&thumbnail_size=SIZE_MEDIUM`);
    if (listing?.error) return null;
    const files = (Array.isArray(listing?.files) ? listing.files : []).map(file => ({ ...file, name: file.name, size: file.size }));
    const picked = pickDebridFile(files, hint);
    if (!picked?.id) return null;
    const detail = await pikpakDrive(fetcher, session, 'POST:/config/v1/basic', `https://api-drive.mypikpak.com/drive/v1/files/${encodeURIComponent(picked.id)}?usage=FETCH`);
    if (detail?.error) return null;
    const url = safeDownloadUrl(detail?.medias?.[0]?.link?.url || detail?.web_content_link);
    return url ? { url, filename: picked.name, size: sizeOf(picked.size) } : null;
  }
};

export const DEBRID_ADAPTERS = {
  realdebrid: realDebrid,
  alldebrid: allDebrid,
  premiumize,
  torbox,
  debridlink: debridLink,
  offcloud,
  easydebrid: easyDebrid,
  debrider,
  torrin,
  putio,
  seedr,
  pikpak
};

/** Mapa hash -> datos fusionados del enjambre (nombre más rico, tamaño y fileIdx verificado) para elegir archivo en el debrid. */
export function candidateInfoByHash(candidates) {
  const byHash = new Map();
  for (const item of Array.isArray(candidates) ? candidates : []) {
    const hash = consistentHash(item?.hash, item?.magnet);
    if (!hash) continue;
    const name = typeof item.name === 'string' ? item.name : '';
    const size = sizeOf(item.size);
    const hasFileIdx = Number.isInteger(item.fileIdx) && item.fileIdx >= 0;
    const previous = byHash.get(hash);
    if (!previous) {
      byHash.set(hash, {
        name,
        size,
        ...(hasFileIdx ? { fileIdx: item.fileIdx } : {})
      });
      continue;
    }
    if (hasFileIdx && previous.fileIdx === undefined) {
      previous.fileIdx = item.fileIdx;
      if (size > 0) previous.size = size;
      if (name) previous.name = name;
      continue;
    }
    if (previous.fileIdx === undefined) {
      if (size > previous.size) previous.size = size;
      if (name.length > previous.name.length) previous.name = name;
    }
  }
  return byHash;
}

function cachePrioritizedStreams(selected, searchCandidates, cachedHashes) {
  const ordered = [];
  const seen = new Set();
  const append = (items, predicate) => {
    for (const stream of items) {
      const hash = stream?.infoHash;
      if (!hash || seen.has(hash) || !predicate(stream)) continue;
      seen.add(hash);
      ordered.push(stream);
    }
  };
  // Los candidatos de caché se ordenan con los mismos filtros/calidad/seeders;
  // los no cacheados solo rellenan los huecos que dejan los resultados visibles.
  append(searchCandidates, stream => cachedHashes.has(stream.infoHash));
  append(selected, stream => cachedHashes.has(stream.infoHash));
  append(selected, stream => !cachedHashes.has(stream.infoHash));
  return ordered.slice(0, selected.length);
}

/**
 * Anota [TAG+] en los streams en caché y antepone los enlaces directos
 * resueltos (máx. 3 por servicio). IDS comprueba hasta 100 torrents elegibles
 * y promueve los que están en caché, sin ampliar las altas en servicios que
 * no ofrecen una sonda previa. Nunca lanza: ante cualquier fallo devuelve
 * los streams tal cual.
 */
export async function enhanceStreamsWithDebrid({ streams, searchStreams, candidates, debrid, fetcher, diagnostics, webUrl = '' } = {}) {
  const list = Array.isArray(streams) ? streams : [];
  // Defensa en profundidad: aunque la configuración llegue por otra vía, máx. 3 servicios,
  // sin duplicados y solo con credenciales de formato válido.
  const seenServices = new Set();
  const entries = (Array.isArray(debrid) ? debrid : []).filter(entry => {
    if (!entry || !DEBRID_ADAPTERS[entry.service] || seenServices.has(entry.service)) return false;
    if (!isValidDebridCredential(entry.service, entry.apiKey)) return false;
    seenServices.add(entry.service);
    return true;
  }).slice(0, MAX_DEBRID_SERVICES);
  if (!list.length || !entries.length) return list;
  const searchPool = (Array.isArray(searchStreams) && searchStreams.length ? searchStreams : list)
    .filter(stream => stream && typeof stream.infoHash === 'string')
    .slice(0, MAX_DEBRID_SEARCH_STREAMS);
  const infoByHash = candidateInfoByHash(candidates);
  const hashes = [...new Set(searchPool.map(stream => stream.infoHash).filter(Boolean))];
  if (!hashes.length) return list;

  const perService = await Promise.all(entries.map(async entry => {
    const adapter = DEBRID_ADAPTERS[entry.service];
    const service = DEBRID_SERVICES.find(candidate => candidate.id === entry.service);
    try {
      if (debridUsageExceeded(entry.service, entry.apiKey)) {
        if (diagnostics && typeof diagnostics === 'object') {
          (diagnostics.debrid ||= {})[entry.service] = { error: 'RATE_LIMITED' };
        }
        return { service, resolved: [], cachedSet: new Set() };
      }
      const hasCacheProbe = typeof adapter.checkCached === 'function';
      const cached = hasCacheProbe ? await adapter.checkCached(hashes, entry.apiKey, fetcher) : new Set();
      // Con sonda se resuelven los mejores hits de toda la ventana IDS. Sin sonda,
      // solo se prueban los resultados que ya habría mostrado la búsqueda normal:
      // añadir más magnets podría alterar la nube/cupo del usuario.
      const resolvePool = hasCacheProbe
        ? searchPool.filter(stream => cached.has(stream.infoHash))
        : list;
      const toResolve = resolvePool.slice(0, MAX_DEBRID_RESOLVES_PER_SERVICE);
      const settled = await Promise.allSettled(toResolve.map(async stream => {
        const hint = { hash: stream.infoHash, ...(infoByHash.get(stream.infoHash) || {}) };
        const result = await adapter.resolve(hint, entry.apiKey, fetcher);
        return result?.url && !urlEmbedsCredential(result.url, entry.apiKey) ? { stream, hint, ...result } : null;
      }));
      const resolved = settled.filter(item => item.status === 'fulfilled' && item.value).map(item => item.value);
      const cachedSet = new Set(cached);
      resolved.forEach(result => cachedSet.add(result.stream.infoHash));
      if (diagnostics && typeof diagnostics === 'object') {
        (diagnostics.debrid ||= {})[entry.service] = { cached: cachedSet.size, resolved: resolved.length };
      }
      return { service, resolved, cachedSet };
    } catch (error) {
      if (diagnostics && typeof diagnostics === 'object') {
        (diagnostics.debrid ||= {})[entry.service] = { error: classifyError(error).code };
      }
      return { service, resolved: [], cachedSet: new Set() };
    }
  }));

  const tagsByHash = new Map();
  const allCachedHashes = new Set();
  for (const { service, cachedSet } of perService) {
    for (const hash of cachedSet) {
      allCachedHashes.add(hash);
      if (!tagsByHash.has(hash)) tagsByHash.set(hash, []);
      tagsByHash.get(hash).push(service.tag);
    }
  }
  const displayStreams = cachePrioritizedStreams(list, searchPool, allCachedHashes);
  for (const stream of displayStreams) {
    const tags = tagsByHash.get(stream.infoHash);
    if (tags?.length && typeof stream.title === 'string') stream.title = `${stream.title}\n${tags.map(tag => `[${tag}+]`).join(' ')}`;
  }

  const seenResolvedUrls = new Set();
  const resolvedStreams = perService.flatMap(({ service, resolved }) => resolved.flatMap(result => {
    if (!result?.url || seenResolvedUrls.has(result.url)) return [];
    seenResolvedUrls.add(result.url);
    const filename = cleanDebridFilename(result.filename, cleanDebridFilename(result.hint.name, service.name));
    const size = sizeOf(result.size) || sizeOf(result.hint.size);
    const resTag = /\b(2160[pi]?|4k|uhd)\b/i.test(filename)
      ? '2160p'
      : /\b1080[pi]?\b/i.test(filename)
        ? '1080p'
        : /\b720[pi]?\b/i.test(filename)
          ? '720p'
          : 'other';
    const sizeLabel = size > 0 ? `💾 ${(size / 1073741824).toFixed(2)} GB` : '';
    // Un enlace desbloqueado no trae ficha propia en la app: se ofrece la
    // misma obra en la web para revisar sinopsis, reparto o episodios.
    const webLink = /^https?:\/\//i.test(String(webUrl || ''))
      ? `[Ver en la web](${webUrl})`
      : '';
    return [{
      name: service.name,
      title: [filename, [`☁️ ${service.name} · [${service.tag}+]`, sizeLabel].filter(Boolean).join(' · ')].filter(Boolean).join('\n'),
      ...(webLink ? { description: webLink } : {}),
      url: result.url,
      behaviorHints: {
        bingeGroup: `magnetar-${service.id}-${resTag}`,
        ...(filename ? { filename } : {}),
        ...(size ? { videoSize: size } : {})
      }
    }];
  }));

  return [...resolvedStreams, ...displayStreams];
}
