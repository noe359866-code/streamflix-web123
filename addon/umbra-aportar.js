/**
 * Aportador de torrents hacia UMBRA (https://umbra-lat.org).
 *
 * El sitio no publica API ni documentación de su formulario de aporte, y todo
 * vive detrás del login. Este módulo NO adivina el endpoint: lee la página de
 * aporte con la cookie del operador, extrae el `<form>` real (action, método,
 * enctype, campos ocultos y CSRF), rellena por sinónimos los campos que
 * reconoce y deja en el informe los que no pudo mapear. Así el primer job
 * («descubrir») siempre produce un informe útil aunque el formulario cambie.
 *
 * Reglas de seguridad que se aplican aquí y no en el script:
 * - Solo HTTPS, sin credenciales en la URL y solo hosts públicos.
 * - La cookie del operador nunca se registra: cualquier texto que salga de este
 *   módulo pasa por `redactSecrets()`.
 * - Nada se envía sin un plan explícito; `planAporte()` es puro y el envío vive
 *   en `submitAporte()`, que el script solo invoca en modo «publicar».
 */
import { decodeXml } from './common.js';
import { SPANISH_AUDIO, normalizarIdiomaUmbra } from './languages.js';
import { parseTorrent } from './torrent-file.js';

export const DEFAULT_UMBRA_BASE = 'https://umbra-lat.org';
// Algunos sitios invalidan la sesión si cambia el User-Agent: se usa uno de
// navegador real y se puede sobreescribir con UMBRA_USER_AGENT.
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// Rutas candidatas cuando el operador no fija `UMBRA_APORTAR_PATH`. Se prueban
// en orden y se acepta la primera que devuelva un formulario con method=post.
export const DEFAULT_APORTAR_PATHS = ['/aportar', '/aporte', '/subir', '/upload', '/nuevo'];
export const DEFAULT_LOGIN_PATHS = ['/acceso', '/login', '/entrar', '/iniciar-sesion'];
export const MAX_HTML_BYTES = 2 * 1024 * 1024;
export const MAX_COOKIE_LENGTH = 32 * 1024;
export const MAX_FIELDS = 120;
// Cachés públicas de .torrent por info-hash. Se validan con `parseTorrent()`
// (el hash calculado debe coincidir) antes de adjuntar nada a un aporte.
export const DEFAULT_TORRENT_CACHES = [
  'https://itorrents.org/torrent/{HASH}.torrent',
  'https://itorrents.net/torrent/{HASH}.torrent'
];

const FIELD_NAME = /^[A-Za-z0-9_.[\]-]{1,80}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HIDDEN_TYPES = new Set(['hidden']);
const SKIPPED_INPUT_TYPES = new Set(['submit', 'button', 'image', 'reset']);

const cleanSpace = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
// La sinopsis sí conserva saltos de línea: el sitio los muestra como párrafos.
const cleanMultiline = value => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
  .replace(/[ \t]+\n/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

function isPublicHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.') || host.includes(':')) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  if (/(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)) return false;
  return /^[a-z0-9.-]+$/.test(host);
}

/** Origen HTTPS válido para hablar con el sitio; `null` si el valor no sirve. */
export function normalizeUmbraBase(raw) {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  try {
    const url = new URL(raw.trim().replace(/\/+$/, ''));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.search || url.hash) return null;
    if (!isPublicHost(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function cookieError(error, extra = {}) {
  return { header: '', pairs: [], format: extra.format || '', skipped: extra.skipped || [], error };
}

function domainMatches(cookieDomain, host) {
  if (!host) return true;
  const domain = String(cookieDomain || '').toLowerCase().replace(/^#httponly_/i, '').replace(/^\./, '').replace(/\.$/, '');
  if (!domain) return true;
  const target = String(host).toLowerCase();
  return target === domain || target.endsWith(`.${domain}`);
}

function normalizePair(name, value, { domain, expires, host, now, skipped }) {
  const cookieName = String(name ?? '').trim();
  const cookieValue = String(value ?? '').trim();
  if (!cookieName || !cookieValue) { skipped.push({ nombre: cookieName.slice(0, 40), motivo: 'sin nombre o sin valor' }); return null; }
  if (!COOKIE_NAME.test(cookieName)) { skipped.push({ nombre: cookieName.slice(0, 40), motivo: 'nombre inválido' }); return null; }
  if (CONTROL_CHARS.test(cookieValue)) { skipped.push({ nombre: cookieName.slice(0, 40), motivo: 'valor con caracteres de control' }); return null; }
  if (!domainMatches(domain, host)) { skipped.push({ nombre: cookieName.slice(0, 40), motivo: `dominio ${String(domain).slice(0, 60)}` }); return null; }
  const expiry = Number(expires);
  if (Number.isFinite(expiry) && expiry > 0 && expiry * 1000 < now) {
    skipped.push({ nombre: cookieName.slice(0, 40), motivo: 'caducada' });
    return null;
  }
  return { name: cookieName, value: cookieValue };
}

function parseHeaderFormat(text, context) {
  const pairs = [];
  for (const part of text.split(';')) {
    const item = part.trim();
    if (!item) continue;
    const eq = item.indexOf('=');
    if (eq <= 0) return cookieError('La cookie no tiene el formato nombre=valor; copia la cabecera completa, un JSON o un cookies.txt.', { format: 'header', skipped: context.skipped });
    const rawValue = item.slice(eq + 1).trim();
    if (!rawValue) return cookieError('Algún valor de la cookie está vacío o mal formado.', { format: 'header', skipped: context.skipped });
    const pair = normalizePair(item.slice(0, eq), rawValue, context);
    if (!pair) continue;
    if (/=/.test(pair.value.split('=').slice(0, -1).join('='))) return cookieError('Algún valor de la cookie está mal formado.', { format: 'header', skipped: context.skipped });
    pairs.push(pair);
  }
  return { pairs, format: 'header' };
}

function parseJsonFormat(text, context) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return cookieError('El valor parece JSON pero no se pudo interpretar. Copia el array completo de cookies o usa la cabecera Cookie.', { format: 'json', skipped: context.skipped });
  }
  const rows = Array.isArray(data) ? data : Array.isArray(data?.cookies) ? data.cookies : [data];
  const pairs = [];
  for (const row of rows.slice(0, 400)) {
    if (!row || typeof row !== 'object') continue;
    const pair = normalizePair(row.name, row.value, {
      ...context,
      domain: row.domain || row.host || '',
      expires: row.expirationDate ?? row.expires ?? row.expiry ?? 0
    });
    if (pair) pairs.push(pair);
  }
  if (!pairs.length) {
    return cookieError(
      context.skipped.length
        ? `Ninguna cookie del JSON sirve para ${context.host || 'el sitio'}: ${context.skipped.slice(0, 3).map(item => `${item.nombre} (${item.motivo})`).join(', ')}.`
        : 'El JSON no contiene cookies con name/value.',
      { format: 'json', skipped: context.skipped }
    );
  }
  return { pairs, format: 'json' };
}

// Formato Netscape (`cookies.txt`): domain, flag, path, secure, expiry, name, value,
// separados por tabuladores. Las líneas `#HttpOnly_<dominio>` son cookies normales.
function parseNetscapeFormat(text, context) {
  const pairs = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw) continue;
    if (/^#(?!HttpOnly_)/i.test(raw)) continue;
    const fields = raw.split('\t');
    if (fields.length < 7) continue;
    const pair = normalizePair(fields[5], fields.slice(6).join('\t'), {
      ...context,
      domain: fields[0],
      expires: Number(fields[4]) || 0
    });
    if (pair) pairs.push(pair);
  }
  if (!pairs.length) {
    const hint = context.skipped.length
      ? `Ninguna cookie del archivo sirve para ${context.host || 'el sitio'}: ${context.skipped.slice(0, 3).map(item => `${item.nombre} (${item.motivo})`).join(', ')}.`
      : 'No se reconoció ninguna línea del formato Netscape (dominio, flag, ruta, secure, caducidad, nombre, valor).';
    return cookieError(hint, { format: 'netscape', skipped: context.skipped });
  }
  return { pairs, format: 'netscape' };
}

/**
 * Normaliza la cookie del operador. Acepta los tres formatos habituales y los
 * detecta solo:
 *
 * - **Cabecera**: `name=value; name2=value2` (lo que copia DevTools en
 *   *Request Headers → Cookie*).
 * - **JSON**: el array de EditThisCookie / Cookie-Editor o
 *   `{ "cookies": [...] }`; se filtra por `domain` y por caducidad.
 * - **Netscape**: el `cookies.txt` de curl/yt-dlp, con `#HttpOnly_` incluido.
 *
 * Con `host` se descartan las cookies de otros dominios (un `cookies.txt` suele
 * traer decenas) y las caducadas, para no enviar basura en la cabecera.
 */
export function sanitizeCookie(raw, { host = '', now = Date.now() } = {}) {
  const original = String(raw ?? '').trim();
  if (!original) return cookieError('Falta la cookie de sesión (secreto UMBRA_COOKIE).');
  if (original.length > MAX_COOKIE_LENGTH) return cookieError(`La cookie supera ${MAX_COOKIE_LENGTH} caracteres; pega solo las cookies de umbra-lat.org.`);
  const skipped = [];
  const context = { host, now, skipped };
  const body = original.replace(/^cookie\s*:\s*/i, '');
  let parsed;
  if (body.startsWith('[') || body.startsWith('{')) {
    parsed = parseJsonFormat(body, context);
  } else if (/\t/.test(body) && /	netscape\b|#HttpOnly_/i.test(body)) {
    parsed = parseNetscapeFormat(original, context);
  } else if (/\t/.test(body) && body.split(/\r?\n/).some(line => line.split('\t').length >= 7)) {
    parsed = parseNetscapeFormat(original, context);
  } else {
    if (CONTROL_CHARS.test(body)) return cookieError('La cookie contiene saltos de línea o caracteres de control; pega la cabecera en una sola línea o usa JSON/Netscape.');
    parsed = parseHeaderFormat(body, context);
  }
  if (parsed.error) return parsed;
  return {
    header: parsed.pairs.map(pair => `${pair.name}=${pair.value}`).join('; '),
    pairs: parsed.pairs,
    format: parsed.format,
    skipped: skipped.slice(0, 20),
    error: null
  };
}

/** Sustituye la cookie (y sus valores por separado) por `[oculto]` en cualquier texto. */
export function redactSecrets(text, ...secrets) {
  let out = String(text ?? '');
  const targets = new Set();
  for (const secret of secrets) {
    if (!secret) continue;
    const raw = String(secret).trim();
    if (raw.length >= 4) targets.add(raw);
    const normalized = raw.replace(/^cookie\s*:\s*/i, '');
    if (normalized.length >= 4) targets.add(normalized);
    for (const part of normalized.split(';')) {
      const value = part.slice(part.indexOf('=') + 1).trim();
      if (value.length >= 6) targets.add(value);
    }
  }
  // Más largos primero: un valor contenido en otro no debe dejar restos.
  for (const target of [...targets].sort((a, b) => b.length - a.length)) {
    out = out.split(target).join('[oculto]');
  }
  return out;
}

/** Copia segura de una URL para el informe (sin query ni credenciales). */
export function safeUrlForReport(value) {
  try {
    const url = new URL(String(value || ''));
    return `${url.origin}${url.pathname}`;
  } catch {
    return '';
  }
}

function pathOf(value) {
  try {
    return new URL(String(value || '')).pathname;
  } catch {
    return String(value || '');
  }
}

/**
 * Señales de sesión válida en una página de UMBRA. La app marca `body` con
 * `data-authenticated="true"` y, sobre todo, solo un usuario logueado recibe el
 * formulario de salida (`action="/salir"` con su `csrf_token`). Ese formulario
 * es la prueba fuerte: un modal de «cambiar contraseña» también trae un campo
 * de contraseña en páginas privadas, así que no sirve como criterio de login.
 */
export function detectSession(html) {
  const body = String(html || '');
  const senales = [];
  if (/<body\b[^>]*\bdata-authenticated\s*=\s*["']?true/i.test(body)) senales.push('body[data-authenticated]');
  if (/<form\b[^>]*\baction\s*=\s*["']?[^"'\s>]*\/salir\b/i.test(body)) senales.push('formulario /salir');
  if (/<a\b[^>]*\bhref\s*=\s*["']?\/perfil\b/i.test(body)) senales.push('enlace /perfil');
  return { autenticada: senales.length > 0, senales };
}

/** ¿La respuesta es la pantalla de login? (cookie caducada o sin permisos) */
export function looksLikeLogin(html, finalUrl = '') {
  const path = pathOf(finalUrl).toLowerCase();
  if (DEFAULT_LOGIN_PATHS.some(login => path === login || path.startsWith(`${login}/`))) return true;
  const body = String(html || '');
  // Si la página ya muestra la sesión iniciada, un campo de contraseña es un
  // formulario de cambio de contraseña, no la pantalla de acceso.
  if (detectSession(body).autenticada) return false;
  return /<input\b[^>]*\btype\s*=\s*["']?password/i.test(body);
}

/**
 * Fichas del catálogo enlazadas desde una página (`/titulo/<slug>`). El aporte
 * normalmente se asocia a una ficha existente, así que conviene saber cuáles
 * ofrece la propia página y con qué título.
 */
export function findWorkLinks(html, { limit = 8 } = {}) {
  const body = String(html || '');
  const found = [];
  const seen = new Set();
  for (const match of body.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = String(parseAttributes(match[1]).href || '').trim();
    if (!/^\/titulo\/[^?#\s]+/i.test(href)) continue;
    const clean = href.split(/[?#]/)[0];
    if (seen.has(clean)) continue;
    const titulo = cleanSpace(String(match[2] || '').replace(/<[^>]*>/g, ' '));
    seen.add(clean);
    found.push({ href: clean, titulo: titulo || clean.replace(/^\/titulo\//, '') });
    if (found.length >= limit) break;
  }
  return found;
}

function parseAttributes(raw) {
  const attributes = {};
  // Los atributos booleanos (`required`, `checked`, `selected`) llegan sin `=`;
  // se guardan como cadena vacía y se detectan con `Object.hasOwn`.
  const pattern = /([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>=]+)))?/g;
  for (const match of String(raw || '').matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = decodeXml(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

function resolveUrl(action, base, formMethod) {
  const value = String(action || '').trim();
  const candidate = value && value !== '#' ? value : (formMethod === 'post' ? base : '');
  try {
    const url = new URL(candidate, base);
    if (url.protocol !== 'https:') return '';
    return url.href;
  } catch {
    return '';
  }
}

/**
 * Extrae los formularios del HTML sin dependencias: action/método/enctype y los
 * campos que un envío multipart necesita (hidden, text, file, textarea, select).
 */
export function parseHtmlForms(html, baseUrl = DEFAULT_UMBRA_BASE) {
  const body = String(html || '');
  if (body.length > MAX_HTML_BYTES) return [];
  const forms = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi;
  for (const match of body.matchAll(formRe)) {
    if (forms.length >= 12) break;
    const attributes = parseAttributes(match[1]);
    const method = String(attributes.method || 'get').toLowerCase() === 'post' ? 'post' : 'get';
    const action = resolveUrl(attributes.action, baseUrl, method);
    const inner = match[2];
    const enctype = /multipart\/form-data/i.test(attributes.enctype || '')
      ? 'multipart/form-data'
      : /text\/plain/i.test(attributes.enctype || '') ? 'text/plain' : 'application/x-www-form-urlencoded';
    const fields = [];
    let fileField = null;
    const pushField = field => {
      if (fields.length >= MAX_FIELDS) return;
      if (!field.name || !FIELD_NAME.test(field.name)) return;
      fields.push(field);
    };
    for (const input of inner.matchAll(/<input\b([^>]*?)\/?>/gi)) {
      const attrs = parseAttributes(input[1]);
      const type = String(attrs.type || 'text').toLowerCase();
      if (!attrs.name) continue;
      if (type === 'file') {
        if (!fileField) fileField = attrs.name;
        continue;
      }
      if (SKIPPED_INPUT_TYPES.has(type)) continue;
      const checked = Object.hasOwn(attrs, 'checked');
      if ((type === 'checkbox' || type === 'radio') && !checked) continue;
      pushField({
        name: attrs.name,
        type,
        value: attrs.value ?? (type === 'checkbox' ? '1' : ''),
        required: Object.hasOwn(attrs, 'required') || HIDDEN_TYPES.has(type),
        tag: 'input'
      });
    }
    for (const area of inner.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea\s*>/gi)) {
      const attrs = parseAttributes(area[1]);
      pushField({
        name: attrs.name,
        type: 'textarea',
        value: decodeXml(area[2] || '').trim(),
        required: Object.hasOwn(attrs, 'required'),
        tag: 'textarea'
      });
    }
    for (const select of inner.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select\s*>/gi)) {
      const attrs = parseAttributes(select[1]);
      const options = [];
      for (const option of select[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option\s*>/gi)) {
        const optionAttrs = parseAttributes(option[1]);
        options.push({
          value: optionAttrs.value ?? decodeXml(option[2] || '').trim(),
          label: cleanSpace(decodeXml(option[2] || '')),
          selected: Object.hasOwn(optionAttrs, 'selected')
        });
      }
      const selected = options.find(option => option.selected) || options[0] || null;
      pushField({
        name: attrs.name,
        type: 'select',
        value: selected ? selected.value : '',
        required: Object.hasOwn(attrs, 'required'),
        tag: 'select',
        options
      });
    }
    forms.push({ index: forms.length, action, actionRaw: String(attributes.action || '').trim(), method, enctype, fields, fileField });
  }
  return forms;
}

function formScore(form) {
  let score = 0;
  if (form.method === 'post') score += 4; else score -= 6;
  if (form.fileField) score += 5;
  if (form.enctype === 'multipart/form-data') score += 2;
  if (/\/(?:aport|subir|upload|nuevo|crear|publicar)/i.test(pathOf(form.action))) score += 3;
  if (form.fields.some(field => field.type === 'textarea')) score += 2;
  if (form.fields.some(field => /^(?:magnet|magnet_uri|torrent)$/i.test(field.name))) score += 2;
  if (form.fields.some(field => /^(?:nombre|name|titulo|title)$/i.test(field.name))) score += 1;
  if (form.fields.some(field => /^(?:password|correo|email)$/i.test(field.name))) score -= 8;
  return score;
}

/** Elige el formulario con más pinta de aporte; `null` si ninguno sirve. */
export function chooseAportarForm(forms) {
  const candidates = (Array.isArray(forms) ? forms : [])
    .filter(form => form && form.action && (form.fileField || form.fields.length))
    .map(form => ({ form, score: formScore(form) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return candidates.length ? candidates[0].form : null;
}

/**
 * Token CSRF declarado fuera del formulario (`<meta name="csrf-token">`), que
 * muchos frameworks esperan en la cabecera `X-CSRF-TOKEN` además del campo
 * oculto. Devuelve '' si no hay ninguno.
 */
export function findCsrfToken(html) {
  const body = String(html || '');
  for (const meta of body.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = parseAttributes(meta[1]);
    const name = String(attrs.name || '').toLowerCase();
    if (name === 'csrf-token' || name === '_token' || name === 'csrf') {
      const token = String(attrs.content || '').trim();
      if (token && token.length <= 512 && !CONTROL_CHARS.test(token)) return token;
    }
  }
  return '';
}

/** Enlaces a la página de aporte dentro de una página ya autenticada. */
export function findAportarLink(html, baseUrl = DEFAULT_UMBRA_BASE) {
  const body = String(html || '');
  for (const match of body.matchAll(/<a\b([^>]*)>/gi)) {
    const href = parseAttributes(match[1]).href;
    if (!href || /^(?:javascript:|mailto:|#)/i.test(href)) continue;
    if (!/\/(?:aport|subir|upload|nuevo)/i.test(href)) continue;
    const resolved = resolveUrl(href, baseUrl, 'get');
    if (resolved) return resolved;
  }
  return '';
}

/**
 * Rellena el formulario con los datos del torrent. Los campos ocultos (CSRF,
 * `_token`, `authenticity_token`) se conservan intactos; los que no se
 * reconocen quedan listados para que el informe de descubrimiento los muestre.
 */
export function planAporte(form, datos = {}) {
  if (!form || !form.action) throw new Error('No hay un formulario de aporte para rellenar.');
  const values = {
    title: cleanSpace(datos.title),
    description: cleanMultiline(datos.description),
    category: cleanSpace(datos.category),
    magnet: String(datos.magnet || '').trim(),
    imdb: cleanSpace(datos.imdb),
    tmdb: cleanSpace(datos.tmdb),
    type: cleanSpace(datos.type),
    year: cleanSpace(datos.year),
    season: cleanSpace(datos.season),
    episode: cleanSpace(datos.episode),
    poster: cleanSpace(datos.poster),
    source: cleanSpace(datos.source),
    quality: cleanSpace(datos.quality),
    size: cleanSpace(datos.sizeBytes),
    infoHash: cleanSpace(datos.infoHash),
    originalTitle: cleanSpace(datos.originalTitle)
  };
  const entries = [];
  const filled = [];
  const warnings = [];
  const unknownRequired = [];
  for (const field of form.fields) {
    const key = field.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (field.type === 'hidden') {
      entries.push({ name: field.name, value: field.value ?? '' });
      continue;
    }
    if (field.type === 'select') {
      const value = selectValueForKey(key, values, field);
      if (value === null) {
        if (field.value) entries.push({ name: field.name, value: field.value });
        else if (field.required) unknownRequired.push(field.name);
        continue;
      }
      entries.push({ name: field.name, value });
      filled.push({ name: field.name, value: valueSummary(value) });
      continue;
    }
    if (!['text', 'textarea', 'search', 'url', 'checkbox', 'email'].includes(field.type)) {
      if (field.value) entries.push({ name: field.name, value: field.value });
      continue;
    }
    const value = fieldValueForKey(key, values);
    if (value === null || value === '') {
      if (field.value) entries.push({ name: field.name, value: field.value });
      else if (field.required) unknownRequired.push(field.name);
      continue;
    }
    const resolved = withLinks(key, value, values);
    entries.push({ name: field.name, value: resolved });
    filled.push({ name: field.name, value: valueSummary(resolved) });
  }
  const fileField = form.fileField || '';
  if (fileField) filled.push({ name: fileField, value: '[archivo .torrent]' });
  if (!values.magnet && !fileField) warnings.push('El formulario no tiene campo de magnet ni de archivo: no se enviaría ningún torrent.');
  if (!values.title) warnings.push('Falta el nombre del aporte.');
  return {
    action: form.action,
    method: form.method,
    enctype: form.enctype,
    entries,
    fileField,
    filled,
    missing: unknownRequired,
    warnings
  };
}

function valueSummary(value) {
  const text = String(value ?? '');
  if (text.length <= 80) return text;
  return `${text.slice(0, 77)}…`;
}

const METADATA_RULES = [
  [/^(?:magnet|magnet_uri|magnet_link|enlace_magnet|torrent_magnet|torrent_url|enlace)$/, 'magnet'],
  [/^(?:imdb|imdb_id|imdbid|url_imdb|enlace_imdb|imdb_url)$/, 'imdb'],
  [/^(?:tmdb|tmdb_id|tmdbid|url_tmdb|tmdb_url|themoviedb|themoviedb_id)$/, 'tmdb'],
  [/^(?:categoria|categorias|category|category_id|categoria_id|cat|tipo|tipo_contenido|type)$/, 'category'],
  [/^(?:sinopsis|descripcion|descripcion_corta|description|synopsis|detalles|detalle|info|body|mensaje|argumento)$/, 'description'],
  [/^(?:nombre|nombre_aporte|name|titulo|title|release|release_name|nombre_release|titulo_aporte)$/, 'title'],
  [/^(?:titulo_original|original_title|nombre_original|original_name)$/, 'originalTitle'],
  [/^(?:anio|ano|year|año|estreno|release_year)$/, 'year'],
  [/^(?:temporada|season|temporada_num|season_number|temporada_id)$/, 'season'],
  [/^(?:episodio|episode|episodio_num|episode_number|episodio_id)$/, 'episode'],
  [/^(?:poster|imagen|image|caratula|cover|portada)$/, 'poster'],
  [/^(?:fuente|source|origen|indexer)$/, 'source'],
  [/^(?:calidad|quality|resolucion|resolution)$/, 'quality'],
  [/^(?:tamano|tamaño|size|bytes|peso|peso_bytes)$/, 'size'],
  [/^(?:info_hash|infohash|hash|btih)$/, 'infoHash']
];

// Los formularios piden «ID» o «enlace» según el campo: con `url_imdb` se envía
// la ficha completa, con `imdb_id` solo el tt… El nombre del campo manda.
function withLinks(key, value, values) {
  if (!value) return value;
  const wantsLink = /(?:^|_)(?:url|enlace|link)(?:_|$)/.test(key);
  if (!wantsLink) return value;
  if (/imdb/.test(key) && /^tt\d{1,14}$/i.test(value)) return `https://www.imdb.com/title/${value.toLowerCase()}/`;
  if (/(?:tmdb|themoviedb)/.test(key) && /^\d{1,10}$/.test(value)) {
    return `https://www.themoviedb.org/${values.type === 'series' ? 'tv' : 'movie'}/${value}`;
  }
  return value;
}

function fieldValueForKey(key, values) {
  for (const [pattern, name] of METADATA_RULES) {
    if (pattern.test(key)) return values[name] || '';
  }
  return null;
}

function selectValueForKey(key, values, field) {
  const tag = key.replace(/_?id$/, '');
  let wanted = '';
  for (const [pattern, name] of METADATA_RULES) {
    if (pattern.test(key) || pattern.test(tag)) { wanted = values[name] || ''; break; }
  }
  if (!wanted) return null;
  const options = Array.isArray(field.options) ? field.options : [];
  if (!options.length) return wanted;
  const normalizedWanted = wanted.toLowerCase();
  const exact = options.find(option => String(option.value).toLowerCase() === normalizedWanted);
  if (exact) return exact.value;
  const byLabel = options.find(option => cleanSpace(option.label).toLowerCase() === normalizedWanted);
  if (byLabel) return byLabel.value;
  // Categorías del sitio: si el valor del operador aparece dentro de una etiqueta
  // («Películas» ⊃ «pelicula») se usa esa opción en vez de inventar un id.
  const partial = options.find(option => cleanSpace(option.label).toLowerCase().includes(normalizedWanted));
  if (partial) return partial.value;
  return null;
}

/** Cuerpo multipart listo para `fetch` (sin dependencias de FormData). */
export function buildMultipart(entries, file = null, boundary = null) {
  const token = boundary || `----umbra${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const parts = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !FIELD_NAME.test(String(entry.name || ''))) continue;
    const value = String(entry.value ?? '');
    parts.push(Buffer.from(`--${token}\r\nContent-Disposition: form-data; name="${entry.name}"\r\n\r\n${value}\r\n`, 'utf8'));
  }
  if (file && file.buffer) {
    const name = String(file.name || 'archivo.torrent').replace(/["\r\n]/g, '');
    parts.push(Buffer.from(`--${token}\r\nContent-Disposition: form-data; name="${file.field || 'torrent'}"; filename="${name}"\r\nContent-Type: application/x-bittorrent\r\n\r\n`, 'utf8'));
    parts.push(file.buffer);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${token}--\r\n`, 'utf8'));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${token}`, boundary: token };
}

/** Codifica el plan según el enctype real del formulario. */
export function encodePlan(plan, file = null) {
  if (plan.enctype === 'multipart/form-data' || file) {
    return { kind: 'multipart', ...buildMultipart(plan.entries, file ? { ...file, field: plan.fileField || 'torrent' } : null) };
  }
  const params = new URLSearchParams();
  for (const entry of plan.entries) params.append(entry.name, String(entry.value ?? ''));
  return { kind: 'urlencoded', body: Buffer.from(params.toString(), 'utf8'), contentType: 'application/x-www-form-urlencoded' };
}

/**
 * Envía el plan. `fetcher` se inyecta para poder probar sin red y para reutilizar
 * el mismo transporte (undici) que el addon.
 */
export async function submitAporte({
  fetcher, plan, cookie, referer = '', file = null, csrf = '', xsrf = '', timeoutMs = 60_000,
  userAgent = DEFAULT_USER_AGENT
}) {
  const encoded = encodePlan(plan, file);
  const headers = {
    Cookie: cookie,
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Content-Type': encoded.contentType,
    'User-Agent': userAgent
  };
  if (referer) {
    headers.Referer = referer;
    // Mismo origen declarado: algunos frameworks lo comprueban junto al token.
    try { headers.Origin = new URL(plan.action).origin; } catch { /* sin origen */ }
  }
  // Frameworks tipo Laravel esperan el token también en cabecera; enviarlo no
  // estorba a los que solo validan el campo oculto.
  if (csrf) headers['X-CSRF-TOKEN'] = csrf;
  if (xsrf) headers['X-XSRF-TOKEN'] = xsrf;
  const response = await fetcher(plan.action, {
    method: 'POST',
    headers,
    body: encoded.body,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = typeof response.text === 'function' ? await response.text() : '';
  return { status: response.status, ok: response.ok, url: safeUrlForReport(response.url || plan.action), text };
}

/**
 * Interpreta la respuesta del sitio. Un `200` en la misma URL no confirma nada:
 * se busca redirección a una ficha, mensajes de éxito o de rechazo.
 */
export function classifyResult({ status, url = '', text = '' }) {
  const body = String(text || '');
  const path = pathOf(url).toLowerCase();
  if (status >= 300 && status < 400) return { outcome: 'publicado', reason: `redirección ${status} a ${path || 'la ficha'}` };
  if (/ya existe|duplicad|duplicate|already exists/i.test(body)) return { outcome: 'rechazado', reason: 'el sitio indica que el aporte ya existe' };
  if (/(?:no se pudo|inv[áa]lid|rechazad|error al|debes|no tienes permiso|prohibid)/i.test(body)) return { outcome: 'rechazado', reason: 'el sitio devolvió un mensaje de error' };
  if (/\/(?:t|torrent|torrents|aporte|aportes|detalle|ficha)\/[\w-]+/i.test(path)) return { outcome: 'publicado', reason: `ficha en ${path}` };
  if (/(?:publicad[oa]|aportad[oa]|subid[oa]|cread[oa]|correctamente|éxito|exito|gracias por (?:tu|el) aporte)/i.test(body)) {
    return { outcome: 'publicado', reason: 'el sitio confirma el aporte' };
  }
  if (status >= 400) return { outcome: 'rechazado', reason: `HTTP ${status}` };
  return { outcome: 'desconocido', reason: 'respuesta sin confirmación explícita' };
}

const QUALITY_ORDER = ['2160p', '1080p', '720p', 'other'];
// Etiquetas que no identifican un idioma: «multi audio» puede incluir español,
// así que se tratan como idioma no declarado, no como idioma extranjero.
export const NON_LANGUAGE_BADGES = new Set(['unknown', 'multi-audio', 'multi-language']);

/**
 * Ordena los torrents que devuelve el buscador del addon para elegir el aporte:
 * idioma declarado, calidad pedida, seeders reales y nada duplicado por hash.
 *
 * Con `spanishOnly` (modo estricto de UMBRA) nada que declare otro idioma sin
 * español pasa, aunque no se haya pedido filtro de idiomas: sin esa guarda, un
 * `UMBRA_IDIOMAS` vacío dejaba entrar cualquier audio.
 */
export function rankTorrents(torrents, {
  qualities = QUALITY_ORDER,
  languages = [],
  // Con idioma pedido, `requireLanguage` exige que el release lo declare: los
  // que no traen etiqueta (o solo «desconocido») quedan fuera.
  requireLanguage = false,
  spanishOnly = false,
  minSeeders = 0,
  allowUnknownSeeders = false,
  max = 1
} = {}) {
  const wantedQualities = new Set((qualities.length ? qualities : QUALITY_ORDER).map(value => String(value).toLowerCase()));
  const wantedLanguages = new Set(languages.map(value => normalizarIdiomaUmbra(value)));
  const rejected = [];
  const seen = new Set();
  const accepted = [];
  for (const torrent of Array.isArray(torrents) ? torrents : []) {
    const hash = String(torrent?.infoHash || '').toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(hash)) { rejected.push({ name: torrent?.name, reason: 'sin info-hash válido' }); continue; }
    if (seen.has(hash)) { rejected.push({ name: torrent?.name, reason: 'duplicado en la misma búsqueda' }); continue; }
    const seeders = Number.isFinite(torrent?.seeders) ? torrent.seeders : null;
    if (seeders === null && !allowUnknownSeeders) { rejected.push({ name: torrent?.name, reason: 'sin dato de seeders' }); continue; }
    if (seeders !== null && seeders < minSeeders) { rejected.push({ name: torrent?.name, reason: `${seeders} seeders < ${minSeeders}` }); continue; }
    const quality = String(torrent?.quality || 'other').toLowerCase();
    if (wantedQualities.size && !wantedQualities.has(quality)) { rejected.push({ name: torrent?.name, reason: `calidad ${quality} no pedida` }); continue; }
    const badgeIds = (Array.isArray(torrent?.languages) ? torrent.languages : [])
      .map(item => String(item?.id || '').toLowerCase())
      .filter(id => id && !NON_LANGUAGE_BADGES.has(id));
    // Modo estricto: lo que declara otro idioma sin español no entra, pida lo
    // que pida el filtro. Un dual (latino + inglés) sí tiene español y pasa.
    if (spanishOnly && badgeIds.length && !badgeIds.some(id => SPANISH_AUDIO.has(id))) {
      rejected.push({ name: torrent?.name, reason: `audio no español (${badgeIds.join(', ')})` });
      continue;
    }
    if (wantedLanguages.size) {
      if (badgeIds.length) {
        if (!badgeIds.some(id => wantedLanguages.has(id))) {
          rejected.push({ name: torrent?.name, reason: `idioma no pedido (${badgeIds.join(', ')})` });
          continue;
        }
      } else if (requireLanguage) {
        rejected.push({ name: torrent?.name, reason: 'sin idioma declarado' });
        continue;
      }
    } else if (spanishOnly && requireLanguage && !badgeIds.length) {
      rejected.push({ name: torrent?.name, reason: 'sin idioma declarado' });
      continue;
    }
    seen.add(hash);
    accepted.push({ ...torrent, quality, seeders, sortSeeders: seeders ?? -1 });
  }
  accepted.sort((a, b) => b.sortSeeders - a.sortSeeders
    || QUALITY_ORDER.indexOf(a.quality) - QUALITY_ORDER.indexOf(b.quality)
    || (b.sizeBytes || 0) - (a.sizeBytes || 0));
  const limit = Number.isInteger(max) && max > 0 ? max : 1;
  return { chosen: accepted.slice(0, limit), rest: accepted.slice(limit), rejected };
}

/** Descarga un .torrent de las cachés públicas y verifica que el hash coincide. */
export async function fetchTorrentFile(fetcher, infoHash, { caches = DEFAULT_TORRENT_CACHES, timeoutMs = 20_000 } = {}) {
  const hash = String(infoHash || '').toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(hash)) throw new Error('Info-hash inválido para descargar el .torrent.');
  const tried = [];
  for (const template of caches) {
    const url = String(template).replace('{HASH}', hash.toUpperCase()).replace('{hash}', hash);
    let parsed;
    try {
      const response = await fetcher(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) { tried.push(`${safeUrlForReport(url)} → HTTP ${response.status}`); continue; }
      const buffer = Buffer.from(await response.arrayBuffer());
      parsed = parseTorrent(buffer);
      if (String(parsed.infoHash).toLowerCase() !== hash) { tried.push(`${safeUrlForReport(url)} → info-hash distinto`); continue; }
      return { buffer, name: parsed.name, size: parsed.size, source: safeUrlForReport(url) };
    } catch (error) {
      tried.push(`${safeUrlForReport(template)} → ${error?.name || 'error'}`);
    }
  }
  throw new Error(`No se pudo obtener el .torrent del info-hash ${hash}. Probado: ${tried.join(' | ') || 'ninguna caché'}`);
}

/** Resumen legible para logs y `GITHUB_STEP_SUMMARY`. */
export function describePlan(plan) {
  const lines = [];
  lines.push(`Acción: ${plan.method.toUpperCase()} ${plan.action}`);
  lines.push(`Enctype: ${plan.enctype}`);
  lines.push(`Campos que se rellenan (${plan.filled.length}):`);
  for (const field of plan.filled) lines.push(`  · ${field.name} = ${field.value}`);
  if (plan.fileField) lines.push(`Archivo: ${plan.fileField}`);
  if (plan.missing.length) lines.push(`Campos obligatorios sin mapear (${plan.missing.length}): ${plan.missing.join(', ')}`);
  for (const warning of plan.warnings) lines.push(`Aviso: ${warning}`);
  return lines.join('\n');
}
