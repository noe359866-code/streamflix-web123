/**
 * Descubre las rutas `/api/…` de UMBRA leyendo sus propios bundles públicos.
 *
 * El formulario de aporte no se envía por HTML: es un asistente que habla con
 * `/api/aportes/…` en JSON. Los nombres de esas rutas están escritos en el
 * JavaScript público del sitio, así que se pueden leer sin sesión (los bundles
 * de `/static/` no requieren cookie). Esto evita adivinar endpoints y evita
 * guardar HTML del sitio: solo se anotan las rutas y en qué archivo aparecen.
 */

export const DEFAULT_BUNDLES = [
  '/static/community.js',
  '/static/source-entry-v15.js',
  '/static/files-writing-v15.js',
  '/static/contribution-presentations.js',
  '/static/aportar-review-notice.js',
  '/static/ruta-av.js',
  '/static/language-badges.js',
  '/static/episode-selection.js',
  '/static/app.js',
  '/static/profile.js'
];

const MAX_BUNDLE_BYTES = 4 * 1024 * 1024;
const ROUTE = /\/api\/[A-Za-z0-9][A-Za-z0-9/_.-]*/g;
// `'/api/aportes/'+id+'/enviar'` o `` `/api/aportes/${id}/enviar` ``: el sufijo
// también es parte de la ruta y se perdería al cortar en la comilla.
const CONCAT = /(['"`])(\/api\/[A-Za-z0-9._/-]*?)\1\s*\+\s*[A-Za-z_$][\w$.]*\s*\+\s*(['"`])(\/[A-Za-z0-9._/-]*)\3/g;
const TEMPLATE = /`(\/api\/[A-Za-z0-9._/${}-]+)`/g;
// `'/api/aportes/'+id` sin sufijo: la ruta lleva un identificador al final.
const CONCAT_BARE = /(['"`])(\/api\/[A-Za-z0-9._/-]*\/)\1\s*\+\s*[A-Za-z_$][\w$.]*/g;
// Ventana para atribuir un método HTTP a una ruta: corta, para no mezclar
// llamadas contiguas (`post(a,'POST')` seguido de `request(b,{method:'PUT'})`).
const METHOD_WINDOW = 100;
const METHODS = ['POST', 'PATCH', 'PUT', 'DELETE'];
// Sufijos que delatan un parámetro en lugar de un segmento fijo de la ruta.
const TRAILING = /[/.]$/;

/**
 * Rutas `/api/…` mencionadas en un bundle, con el método HTTP que aparece a su
 * alrededor (ventana de 240 caracteres) y si la ruta lleva un identificador
 * interpolado (`'/api/aportes/borradores/'+id`).
 */
export function scanApiRoutes(text) {
  const body = String(text || '');
  const found = new Map();
  for (const match of body.matchAll(ROUTE)) {
    const raw = match[0];
    // Un punto final suele ser puntuación de la frase, no parte de la ruta.
    const route = raw.replace(/\.+$/, '').replace(/\/+$/, '');
    if (route.length < 6 || route.length > 160) continue;
    if (!found.has(route)) found.set(route, { ruta: route, metodos: new Set(), interpolada: false, apariciones: 0 });
    const entry = found.get(route);
    entry.apariciones += 1;
    const start = Math.max(0, match.index - METHOD_WINDOW);
    const window = body.slice(start, match.index + route.length + METHOD_WINDOW);
    for (const method of METHODS) {
      if (window.includes(`'${method}'`) || window.includes(`"${method}"`)) entry.metodos.add(method);
    }
    // `'/api/aportes/borradores/'+id` o `/…/${id}`: la ruta lleva un parámetro.
    const after = body.slice(match.index + raw.length, match.index + raw.length + 12);
    if (/^['"`]\s*\+/.test(after) || /\/$/.test(raw) || route.endsWith('/')) entry.interpolada = true;
  }
  // Sufijos concatenados: la ruta real es base + parámetro + sufijo.
  for (const match of body.matchAll(CONCAT)) {
    const base = match[2].replace(/\/+$/, '');
    const suffix = match[4];
    if (!base || !suffix) continue;
    const route = `${base}/:id${suffix}`;
    if (!found.has(route)) found.set(route, { ruta: route, metodos: new Set(), interpolada: true, apariciones: 0 });
    const entry = found.get(route);
    entry.apariciones += 1;
    entry.interpolada = true;
    const window = body.slice(Math.max(0, match.index - METHOD_WINDOW), match.index + match[0].length + METHOD_WINDOW);
    for (const method of METHODS) {
      if (window.includes(`'${method}'`) || window.includes(`"${method}"`)) entry.metodos.add(method);
    }
  }
  // `'/api/aportes/'+id` (sin sufijo): la ruta real termina en un identificador.
  for (const match of body.matchAll(CONCAT_BARE)) {
    const route = `${match[2].replace(/\/+$/, '')}/:id`;
    if (route.length < 6 || route.length > 160) continue;
    if (!found.has(route)) found.set(route, { ruta: route, metodos: new Set(), interpolada: true, apariciones: 0 });
    const entry = found.get(route);
    entry.apariciones += 1;
    entry.interpolada = true;
    const window = body.slice(Math.max(0, match.index - METHOD_WINDOW), match.index + match[0].length + METHOD_WINDOW);
    for (const method of METHODS) {
      if (window.includes(`'${method}'`) || window.includes(`"${method}"`)) entry.metodos.add(method);
    }
  }
  // Plantillas: `/api/aportes/${id}/enviar`.
  for (const match of body.matchAll(TEMPLATE)) {
    const route = match[1].replace(/\$\{[^}]*\}/g, ':id').replace(/\/+$/, '');
    if (route.length < 6 || route.length > 160) continue;
    if (!found.has(route)) found.set(route, { ruta: route, metodos: new Set(), interpolada: true, apariciones: 0 });
    const entry = found.get(route);
    entry.apariciones += 1;
    entry.interpolada = true;
    const window = body.slice(Math.max(0, match.index - METHOD_WINDOW), match.index + match[0].length + METHOD_WINDOW);
    for (const method of METHODS) {
      if (window.includes(`'${method}'`) || window.includes(`"${method}"`)) entry.metodos.add(method);
    }
  }
  return [...found.values()]
    .map(entry => ({
      ruta: entry.ruta,
      metodos: [...entry.metodos].sort(),
      interpolada: entry.interpolada,
      apariciones: entry.apariciones
    }))
    .sort((a, b) => a.ruta.localeCompare(b.ruta));
}

/** ¿La ruta parece la de envío de un aporte? Solo para priorizar el informe. */
export function looksLikeSubmitRoute(route) {
  const value = String(route || '');
  if (!/^\/api\/aportes\//.test(value)) return false;
  if (/\/(?:buscar|arte|opciones|verificar|comprobar|trabajos|inspecciones)\b/.test(value)) return false;
  return /(?:borrador|aporte|contribucion|envio|enviar|revision|submit)/i.test(value);
}

function normalizeBundle(value, base) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw, base); } catch { return ''; }
  if (new URL(base).origin !== url.origin) return '';
  if (!/^\/static\/[A-Za-z0-9._/-]+\.js$/.test(url.pathname)) return '';
  return `${url.origin}${url.pathname}`;
}

/**
 * Descarga los bundles indicados y devuelve las rutas `/api/…` encontradas.
 * Sin cookie: son archivos públicos. `fetcher` recibe una URL y devuelve
 * `{status, text}`.
 */
export async function discoverApiRoutes(fetcher, { base, bundles = DEFAULT_BUNDLES, extraBundles = [] } = {}) {
  const origin = new URL(base).origin;
  const targets = [...new Set([...bundles, ...extraBundles].map(value => normalizeBundle(value, origin)).filter(Boolean))];
  const files = [];
  const routes = new Map();
  let scanned = 0;
  for (const url of targets) {
    let page;
    try {
      page = await fetcher(url);
    } catch (error) {
      files.push({ bundle: new URL(url).pathname, error: error?.name || 'error de red' });
      continue;
    }
    const status = Number(page?.status) || 0;
    const text = typeof page?.text === 'string' ? page.text : '';
    if (status !== 200 || !text) {
      files.push({ bundle: new URL(url).pathname, estado: status, bytes: text.length });
      continue;
    }
    scanned += 1;
    const bytes = Math.min(text.length, MAX_BUNDLE_BYTES);
    const discovered = scanApiRoutes(text.slice(0, MAX_BUNDLE_BYTES));
    files.push({ bundle: new URL(url).pathname, estado: status, bytes, rutas: discovered.length });
    for (const entry of discovered) {
      if (!routes.has(entry.ruta)) {
        routes.set(entry.ruta, { ...entry, metodos: new Set(entry.metodos), vistas: new Set() });
      }
      const current = routes.get(entry.ruta);
      for (const method of entry.metodos) current.metodos.add(method);
      current.interpolada = current.interpolada || entry.interpolada;
      current.vistas.add(new URL(url).pathname);
    }
  }
  const rutas = [...routes.values()]
    .map(entry => ({
      ruta: entry.ruta,
      metodos: [...entry.metodos].sort(),
      interpolada: entry.interpolada,
      vistas: [...entry.vistas].sort(),
      envio: looksLikeSubmitRoute(entry.ruta)
    }))
    .sort((a, b) => Number(b.envio) - Number(a.envio) || a.ruta.localeCompare(b.ruta));
  return { origen: origin, bundles: files, escaneados: scanned, rutas };
}

/**
 * Fragmentos de código alrededor de unos literales concretos. Sirve para
 * revisar cómo se construye una petición (cuerpo, cabeceras) sin guardar el
 * bundle entero: son archivos públicos y se recorta a `window` caracteres.
 */
export function extractSnippets(text, needles, { window = 700, limit = 10 } = {}) {
  const body = String(text || '');
  const spans = [];
  for (const needle of needles) {
    if (!needle) continue;
    let from = 0;
    for (;;) {
      const index = body.indexOf(needle, from);
      if (index < 0) break;
      from = index + needle.length;
      if (spans.length >= limit * 4) break;
      spans.push({ needle, start: Math.max(0, index - window), end: Math.min(body.length, index + needle.length + window) });
    }
  }
  // Se fusionan los solapamientos para no repetir el mismo trozo.
  spans.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
      if (!last.agujas.includes(span.needle)) last.agujas.push(span.needle);
    } else merged.push({ agujas: [span.needle], start: span.start, end: span.end });
  }
  return merged.slice(0, limit).map(item => ({
    agujas: item.agujas,
    contexto: body.slice(item.start, item.end).replace(/\s+/g, ' ').trim()
  }));
}
