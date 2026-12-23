#!/usr/bin/env node
/**
 * Sonda de una página de UMBRA (por defecto `https://umbra-lat.org/aportar`)
 * para conocer su estructura real desde GitHub Actions, donde sí hay salida a
 * internet y a la cookie del secreto.
 *
 * Escribe `umbra-sonda.json` con lo necesario para ajustar el aportador:
 * cadena de redirecciones, estado, tipo de contenido, título, formularios
 * (action, método, enctype, campos, opciones de cada `select`) y enlaces de
 * aporte. **Nunca** guarda la cookie, los valores de los campos ocultos ni el
 * token CSRF: solo si existen. El HTML en crudo es opcional
 * (`UMBRA_GUARDAR_HTML=1`) porque el repositorio es público.
 *
 * Variables: UMBRA_URL, UMBRA_COOKIE, UMBRA_JSON_PATH, UMBRA_GUARDAR_HTML,
 * UMBRA_HTML_PATH, GITHUB_STEP_SUMMARY.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { conSesion, crearSesionGuardada } from '../addon/umbra-sesion.js';
import {
  DEFAULT_USER_AGENT, findCsrfToken, looksLikeLogin, parseHtmlForms, redactSecrets, safeUrlForReport, sanitizeCookie
} from '../addon/umbra-aportar.js';
import { DEFAULT_BUNDLES, discoverApiRoutes, extractSnippets } from '../addon/umbra-rutas.js';

const URL_TARGET = String(process.env.UMBRA_URL || 'https://umbra-lat.org/aportar').trim();
const JSON_PATH = String(process.env.UMBRA_JSON_PATH || 'umbra-sonda.json');
const HTML_PATH = String(process.env.UMBRA_HTML_PATH || 'umbra-aportar-page.html');
const SAVE_HTML = String(process.env.UMBRA_GUARDAR_HTML || '').trim() === '1';
// Rutas adicionales para distinguir «sesión caducada» de «ruta equivocada»:
// si la raíz abre pero /aportar no, la cookie vale y lo que falla es la ruta.
const EXTRA_PATHS = String(process.env.UMBRA_RUTAS_EXTRA ?? '/,/perfil')
  .split(',')
  .map(value => value.trim())
  .filter(value => value.startsWith('/'))
  .slice(0, 4);
// Bundles cuyo JavaScript enumera las rutas `/api/…` del sitio. Se pueden
// sustituir con UMBRA_BUNDLES (lista separada por comas) y saltar con
// UMBRA_SALTAR_BUNDLES=1.
const BUNDLES = String(process.env.UMBRA_BUNDLES || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
const SCAN_BUNDLES = String(process.env.UMBRA_SALTAR_BUNDLES || '').trim() !== '1';
// Fragmentos de código alrededor de las llamadas de escritura: así se conoce el
// cuerpo exacto de las peticiones. Son bundles públicos; se recortan.
const CAPTURE_CONTEXT = String(process.env.UMBRA_CONTEXTO || '1').trim() === '1';
const NEEDLES = String(process.env.UMBRA_AGUJAS || '/submit,create_key,revision,function post(,function api(')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean)
  .slice(0, 8);
// Prueba de sesión contra la API (solo lecturas): confirma cookie + CSRF de una
// vez, en lugar de deducirlo del HTML.
const API_PROBE = String(process.env.UMBRA_API_SONDA || '').trim() === '1';
const API_QUERY = String(process.env.UMBRA_API_Q || 'El protegido').trim().slice(0, 80);
const SNIPPET_WINDOW = Number(process.env.UMBRA_CONTEXTO_VENTANA || 600) || 600;
const SNIPPET_LIMIT = Number(process.env.UMBRA_CONTEXTO_LIMITE || 14) || 14;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_HOPS = 6;
const USER_AGENT = String(process.env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT).trim().slice(0, 250) || DEFAULT_USER_AGENT;
const secrets = [];
// La sesión que el sitio renueve se guarda, igual que en el aportador: si se
// perdiera aquí, la tanda siguiente no podría entrar.
const galletas = new Map();
const sesion = crearSesionGuardada();
const ocultar = () => secrets.push(...[...galletas.values()].filter(valor => valor.length >= 6));
const conGalletas = conSesion(runtimeFetch, galletas, () => {
  ocultar();
  sesion.guardar(galletas);
});

function log(message = '') {
  console.log(redactSecrets(message, ...secrets));
}

async function fetchWithHops(url, cookieHeader) {
  const hops = [];
  let current = url;
  let response = null;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const headers = {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
      'User-Agent': USER_AGENT
    };
    // La cookie solo acompaña al origen de partida: la sonda no la reparte.
    if (cookieHeader && new URL(current).origin === new URL(url).origin) headers.Cookie = cookieHeader;
    response = await (headers.Cookie ? conGalletas : runtimeFetch)(current, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    hops.push({
      url: safeUrlForReport(current),
      status: response.status,
      ...(response.headers.get('location') ? { location: safeUrlForReport(new URL(response.headers.get('location'), current)) } : {})
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      current = new URL(response.headers.get('location'), current).href;
      if (new URL(current).origin !== new URL(url).origin) break;
      continue;
    }
    break;
  }
  return { response, hops, finalUrl: current };
}

function summarizeHeaders(headers) {
  const out = {};
  for (const key of ['content-type', 'server', 'x-powered-by', 'content-language', 'cache-control', 'location']) {
    const value = headers.get(key);
    if (value) out[key] = value.slice(0, 200);
  }
  const cookies = headers.getSetCookie?.() || [];
  // Solo los nombres de las cookies: los valores son credenciales.
  if (cookies.length) out['set-cookie-nombres'] = cookies.map(value => String(value).split('=')[0].slice(0, 40));
  return out;
}

function pageTitle(html) {
  return (String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function formSummary(form) {
  return {
    action: safeUrlForReport(form.action),
    action_cruda: form.actionRaw || form.action || '(sin action: se envía a la página)',
    method: form.method,
    enctype: form.enctype,
    archivo: form.fileField || null,
    campos: form.fields.map(field => ({
      nombre: field.name,
      tipo: field.type,
      obligatorio: field.required,
      ...(field.type === 'hidden' ? { valor: '[oculto]' } : field.value ? { valor: field.value.slice(0, 80) } : {}),
      ...(field.type === 'select' ? { opciones: (field.options || []).slice(0, 30) } : {})
    }))
  };
}

function linksOf(html, base) {
  const out = [];
  for (const match of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = String(match[1]).match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    const raw = href?.[1] ?? href?.[2] ?? href?.[3] ?? '';
    if (!raw || /^(?:javascript:|mailto:|#)/i.test(raw)) continue;
    let absolute = '';
    try { absolute = new URL(raw, base).href; } catch { /* enlace inválido */ }
    if (!absolute) continue;
    const text = String(match[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (out.length < 60) out.push({ texto: text, href: safeUrlForReport(absolute), aporte: /\/(?:aport|subir|upload|nuevo)/i.test(absolute) });
  }
  return out;
}

function sanitizedHtml(html) {
  return String(html || '')
    // Valores de campos ocultos (CSRF incluido) y del meta token.
    .replace(/(<input\b[^>]*type\s*=\s*["']?hidden["']?[^>]*value\s*=\s*)(["'])([\s\S]*?)\2/gi, '$1$2[oculto]$2')
    .replace(/(<meta\b[^>]*(?:csrf-token|_token)["'][^>]*content\s*=\s*)(["'])([\s\S]*?)\2/gi, '$1$2[oculto]$2')
    .slice(0, MAX_BODY);
}

const report = {
  generado: new Date().toISOString(),
  objetivo: safeUrlForReport(URL_TARGET),
  // El repositorio es público: se informa si hay cookie, nunca su contenido.
  user_agent: USER_AGENT,
  cookie: { enviada: false, formato: '', cookies: 0, descartadas: 0 }
};

const cookie = sanitizeCookie(process.env.UMBRA_COOKIE || '', { host: new URL(URL_TARGET).hostname });
if (cookie.header) {
  secrets.push(cookie.header, String(process.env.UMBRA_COOKIE || ''));
  for (const { name, value } of cookie.pairs) galletas.set(name, value);
  if (sesion.recuperar(galletas)) ocultar();
  for (const pair of cookie.pairs) if (pair.value.length >= 6) secrets.push(pair.value);
  report.cookie = {
    enviada: true,
    formato: cookie.format,
    cookies: cookie.pairs.length,
    // Solo nombres, longitud y una huella truncada: permiten comparar entre
    // ejecuciones (¿cambió el secreto? ¿es la misma cookie?) sin exponer valores.
    nombres: cookie.pairs.map(pair => pair.name).slice(0, 20),
    detalle: cookie.pairs.slice(0, 20).map(pair => ({
      nombre: pair.name,
      longitud: pair.value.length,
      huella: createHash('sha256').update(pair.value).digest('hex').slice(0, 12)
    })),
    descartadas: cookie.skipped.length
  };
  log(`Cookie: formato ${cookie.format} · ${cookie.pairs.length} cookies${cookie.skipped.length ? ` · ${cookie.skipped.length} descartadas` : ''}`);
} else {
  report.cookie = { enviada: false, formato: '', cookies: 0, descartadas: 0 };
  if (process.env.UMBRA_COOKIE) report.cookie.error = cookie.error;
  log(process.env.UMBRA_COOKIE ? `Cookie inválida: ${cookie.error}` : 'Sin cookie: el secreto UMBRA_COOKIE no llegó al job. La sonda verá la página como visitante.');
}

try {
  const { response, hops, finalUrl } = await fetchWithHops(URL_TARGET, cookie.header);
  const type = response.headers.get('content-type') || '';
  const raw = await response.text();
  const body = raw.length > MAX_BODY ? raw.slice(0, MAX_BODY) : raw;
  const html = /html|xhtml/i.test(type) || body.trimStart().startsWith('<') ? body : '';
  const forms = html ? parseHtmlForms(html, finalUrl) : [];
  report.respuesta = {
    estado: response.status,
    url_final: safeUrlForReport(finalUrl),
    redirecciones: hops,
    cabeceras: summarizeHeaders(response.headers),
    bytes: raw.length,
    truncado: raw.length > MAX_BODY,
    titulo: html ? pageTitle(html) : '',
    pantalla_de_acceso: html ? looksLikeLogin(html, finalUrl) : false,
    token_en_meta: html ? Boolean(findCsrfToken(html)) : false
  };
  report.formularios = forms.map(formSummary);
  if (html) {
    report.enlaces = linksOf(html, finalUrl);
    report.scripts = [...html.matchAll(/<script\b[^>]*src\s*=\s*["']([^"']+)["']/gi)]
      .map(match => safeUrlForReport(new URL(match[1], finalUrl).href)).slice(0, 20);
  }
  if (!html) {
    // Una API JSON también es información: se guarda su forma, no el cuerpo entero.
    try {
      const data = JSON.parse(body);
      report.json = { tipo: Array.isArray(data) ? 'array' : typeof data, claves: Array.isArray(data) ? [] : Object.keys(data).slice(0, 40) };
    } catch {
      report.cuerpo = body.slice(0, 400);
    }
  }
  if (cookie.header && EXTRA_PATHS.length) {
    report.sondas = [];
    for (const extraPath of EXTRA_PATHS) {
      const target = new URL(extraPath, new URL(URL_TARGET).origin).href;
      try {
        const probe = await fetchWithHops(target, cookie.header);
        const probeType = probe.response.headers.get('content-type') || '';
        const probeText = await probe.response.text();
        const probeHtml = /html|xhtml/i.test(probeType) || probeText.trimStart().startsWith('<') ? probeText : '';
        report.sondas.push({
          ruta: extraPath,
          estado: probe.response.status,
          url_final: safeUrlForReport(probe.finalUrl),
          redirecciones: probe.hops.filter(hop => hop.status >= 300),
          titulo: probeHtml ? pageTitle(probeHtml) : '',
          pantalla_de_acceso: probeHtml ? looksLikeLogin(probeHtml, probe.finalUrl) : false,
          formularios: probeHtml ? parseHtmlForms(probeHtml, probe.finalUrl).length : 0
        });
      } catch (error) {
        report.sondas.push({ ruta: extraPath, error: redactSecrets(error?.message || 'fallo de red', ...secrets) });
      }
    }
  }

  // ¿La sesión sirve de verdad? Se pregunta a la API con la misma cookie y el
  // token de la página. Son lecturas: ni borradores ni envíos.
  if (API_PROBE && cookie.header) {
    const csrf = html ? findCsrfToken(html) : '';
    const probe = async (name, path) => {
      try {
        const response = await conGalletas(new URL(path, new URL(URL_TARGET).origin).href, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
            'User-Agent': USER_AGENT,
            ...(csrf ? { 'X-CSRF-Token': csrf } : {})
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000)
        });
        const text = (await response.text()).slice(0, 200_000);
        let data = null;
        try { data = JSON.parse(text); } catch { /* respuesta no JSON */ }
        const entry = {
          sonda: name,
          ruta: safeUrlForReport(new URL(path, new URL(URL_TARGET).origin).href),
          estado: response.status,
          ...(response.headers.get('location') ? { destino: safeUrlForReport(new URL(response.headers.get('location'), URL_TARGET).href) } : {}),
          tipo: response.headers.get('content-type') || '',
          ...(data && typeof data === 'object' && !Array.isArray(data) ? { claves: Object.keys(data).slice(0, 20) } : {})
        };
        // Listas de aportes: solo se informa si hay lista y cuántos elementos,
        // nunca su contenido (son datos de la cuenta).
        if (Array.isArray(data)) {
          entry.lista = { tipo: 'array', elementos: data.length };
        } else if (data && typeof data === 'object') {
          for (const clave of ['items', 'results', 'contributions', 'aportes', 'data']) {
            if (Array.isArray(data[clave])) { entry.lista = { clave, elementos: data[clave].length }; break; }
          }
        }
        if (Array.isArray(data?.results)) {
          entry.resultados = data.results.length;
          entry.muestra = data.results.slice(0, 5).map(work => ({
            work_id: work.id ?? work.work_id ?? null,
            titulo: String(work.title || '').slice(0, 80),
            anio: work.year ?? null,
            tipo: work.kind ?? null
          }));
        }
        return entry;
      } catch (error) {
        return { sonda: name, ruta: safeUrlForReport(path), error: redactSecrets(error?.message || 'fallo de red', ...secrets) };
      }
    };
    report.api = [
      await probe('sesion', '/api/sesion'),
      await probe('obras', `/api/aportes/obras/buscar?q=${encodeURIComponent(API_QUERY)}&page=1&locale=es&phase=fast&plots=visible`)
    ];
    // ¿Cuál de estas rutas lista de verdad los aportes propios? El aportador
    // las prueba a ciegas; aquí queda escrito cuál responde y con qué forma.
    for (const [nombre, ruta] of [
      ['aportes-borrador', '/api/aportes?estado=borrador&page=1'],
      ['aportes-draft', '/api/aportes?status=draft&page=1'],
      ['aportes-mine', '/api/aportes?mine=1&page=1'],
      ['aportes-mios', '/api/aportes/mios?estado=borrador'],
      ['aportes-sin-filtro', '/api/aportes?page=1'],
      // Un aporte concreto (el 24020 lo creó el aportador): dice si existe la
      // lectura por id, que es la que hace falta para enviar los atrasados.
      ['aporte-por-id', '/api/aportes/24020']
    ]) report.api.push(await probe(nombre, ruta));
    report.api_csrf = Boolean(csrf);
    for (const entry of report.api) log(`API ${entry.sonda}: ${entry.estado ?? entry.error}${entry.resultados !== undefined ? ` · ${entry.resultados} resultados` : ''}`);
  }

  if (SCAN_BUNDLES) {
    // Los bundles de /static son públicos: esta lectura no lleva cookie y no
    // guarda su contenido, solo las rutas /api/… que aparecen en ellos.
    const extra = Array.isArray(report.scripts)
      ? report.scripts.map(value => {
          try { return new URL(value).pathname; } catch { return ''; }
        })
      : [];
    try {
      const scanned = await discoverApiRoutes(
        async url => {
          const response = await runtimeFetch(url, {
            method: 'GET',
            headers: { Accept: '*/*', 'User-Agent': USER_AGENT },
            redirect: 'follow',
            signal: AbortSignal.timeout(30_000)
          });
          return { status: response.status, text: await response.text() };
        },
        { base: new URL(URL_TARGET).origin, bundles: BUNDLES.length ? BUNDLES : DEFAULT_BUNDLES, extraBundles: extra }
      );
      report.rutas_api = scanned;
      if (CAPTURE_CONTEXT) {
        const contextos = [];
        for (const route of ['/static/community.js', '/static/source-entry-v15.js']) {
          let text = '';
          try {
            const response = await runtimeFetch(`${new URL(URL_TARGET).origin}${route}`, {
              method: 'GET',
              headers: { Accept: '*/*', 'User-Agent': USER_AGENT },
              redirect: 'follow',
              signal: AbortSignal.timeout(30_000)
            });
            if (response.status === 200) text = (await response.text()).slice(0, 4 * 1024 * 1024);
          } catch { /* bundle no disponible */ }
          if (!text) continue;
          for (const snippet of extractSnippets(text, NEEDLES, { window: SNIPPET_WINDOW, limit: SNIPPET_LIMIT })) {
            contextos.push({ bundle: route, ...snippet });
          }
        }
        report.rutas_api.contextos = contextos;
      }
      const envio = scanned.rutas.filter(route => route.envio);
      log(`Rutas /api: ${scanned.rutas.length} en ${scanned.escaneados} bundles`);
      if (envio.length) log(`Candidatas a envío: ${envio.map(route => route.ruta).join(', ')}`);
    } catch (error) {
      report.rutas_api = { error: redactSecrets(error?.message || 'fallo de red', ...secrets), rutas: [], bundles: [] };
    }
  }

  if (SAVE_HTML && html) {
    writeFileSync(HTML_PATH, sanitizedHtml(html), 'utf8');
    log(`HTML saneado: ${HTML_PATH} (${html.length} caracteres, tokens ocultos)`);
  }
} catch (error) {
  report.error = redactSecrets(error?.message || 'fallo de red', ...secrets);
  log(`\n::error::No se pudo sondear ${safeUrlForReport(URL_TARGET)}: ${report.error}`);
  writeFileSync(JSON_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.exit(1);
}

writeFileSync(JSON_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
log(`\n${JSON.stringify(report, null, 2)}`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '# Sonda UMBRA',
    '',
    `Objetivo: ${report.objetivo}`,
    `Cookie: ${report.cookie.enviada ? `sí (${report.cookie.formato}, ${report.cookie.cookies})` : 'no'}`,
    `Estado: ${report.respuesta?.estado} · final: ${report.respuesta?.url_final}`,
    `Título: ${report.respuesta?.titulo || '(sin título)'}`,
    `Pantalla de acceso: ${report.respuesta?.pantalla_de_acceso ? 'sí' : 'no'} · token en meta: ${report.respuesta?.token_en_meta ? 'sí' : 'no'}`,
    '',
    `Formularios: ${report.formularios?.length || 0}`,
    ...(report.sondas?.length
      ? ['', '## Sondas de contexto', '', '| Ruta | Estado | Final | Login | Formularios |', '| --- | --- | --- | --- | --- |',
        ...report.sondas.map(item => `| ${item.ruta} | ${item.estado ?? item.error} | ${item.url_final || ''} | ${item.pantalla_de_acceso ? 'sí' : ''} | ${item.formularios ?? ''} |`)]
      : [])
  ];
  if (report.api?.length) {
    lines.push('', '## Sesión contra la API', '', '| Sonda | Estado | Resultados |', '| --- | --- | --- |');
    for (const entry of report.api) lines.push(`| ${entry.sonda} | ${entry.estado ?? entry.error} | ${entry.resultados ?? ''} |`);
    lines.push('', `CSRF tomado de la página: ${report.api_csrf ? 'sí' : 'no'}`);
  }
  if (report.rutas_api?.rutas?.length) {
    lines.push('', '## Rutas de la API', '', '| Ruta | Métodos | Bundle |', '| --- | --- | --- |');
    for (const route of report.rutas_api.rutas.slice(0, 80)) {
      lines.push(`| \`${route.ruta}\`${route.envio ? ' **envío**' : ''} | ${route.metodos.join(' ') || '—'} | ${route.vistas.join(', ')} |`);
    }
  }
  for (const form of report.formularios || []) {
    lines.push('', `## ${form.method.toUpperCase()} ${form.action}`, '', '| Campo | Tipo | Obligatorio |', '| --- | --- | --- |');
    for (const field of form.campos) lines.push(`| \`${field.nombre}\` | ${field.tipo} | ${field.obligatorio ? 'sí' : ''} |`);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${lines.join('\n')}\n`, 'utf8');
}
