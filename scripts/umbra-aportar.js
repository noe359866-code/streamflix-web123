#!/usr/bin/env node
/**
 * Aportador de torrents a UMBRA (https://umbra-lat.org) desde GitHub Actions.
 *
 *   UMBRA_MODO=descubrir  lee la página de aporte y escribe un informe con el
 *                         formulario real (action, campos, CSRF, archivo). No
 *                         envía nada. Es el primer paso obligatorio la primera vez.
 *   UMBRA_MODO=simulacro  busca el título en los proveedores del addon, elige el
 *                         mejor torrent y muestra qué se enviaría, sin POST.
 *   UMBRA_MODO=publicar   hace lo mismo y envía el aporte con la cookie del
 *                         operador (secreto UMBRA_COOKIE).
 *
 * La cookie NO se guarda en el repositorio ni en el servidor: vive solo en el
 * secreto del workflow. Todo lo que se imprime pasa por `redactSecrets()`.
 *
 * Variables: ver docs/umbra-aportar.md. Lo usa .github/workflows/aportar-umbra.yml.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { getCinemetaMetadata } from '../addon/cinemeta-meta.js';
import { parseImdbInput, parseTmdbInput, searchWebTorrents } from '../addon/web-torrents.js';
import { SPANISH_AUDIO, normalizarIdiomaUmbra } from '../addon/languages.js';
import {
  DEFAULT_TORRENT_CACHES, DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, classifyResult, chooseAportarForm, describePlan, fetchTorrentFile,
  detectSession, findAportarLink, findCsrfToken, findWorkLinks, looksLikeLogin, normalizeUmbraBase, parseHtmlForms, planAporte,
  rankTorrents, redactSecrets, NON_LANGUAGE_BADGES,
  safeUrlForReport, sanitizeCookie, submitAporte, DEFAULT_APORTAR_PATHS, MAX_HTML_BYTES
} from '../addon/umbra-aportar.js';

const USER_AGENT = String(process.env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT).trim().slice(0, 250) || DEFAULT_USER_AGENT;
const MODES = ['descubrir', 'simulacro', 'publicar'];
const MAX_ATTEMPTS = 3;
// El tracker es latino: por defecto solo se aportan releases con audio en
// castellano, español latino o español, en cualquier calidad.
const DEFAULT_LANGUAGES = ['castellano', 'latino', 'espanol'];
const DEFAULT_QUALITIES = ['2160p', '1080p', '720p', 'other'];
const secretValues = [];

function log(message = '') {
  console.log(redactSecrets(message, ...secretValues));
}

function fail(message, code = 1) {
  console.error(`\n::error::${redactSecrets(message, ...secretValues)}`);
  process.exit(code);
}

function intEnv(env, name, fallback, { min = 0, max = 100 } = {}) {
  const raw = String(env[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} debe ser un entero entre ${min} y ${max} (recibido: ${raw.slice(0, 20)}).`);
  }
  return value;
}

function listEnv(env, name) {
  return String(env[name] ?? '')
    .split(',')
    .map(value => (name === 'UMBRA_IDIOMAS' ? (normalizarIdiomaUmbra(value) || value.trim().toLowerCase()) : value.trim().toLowerCase()))
    .filter(Boolean);
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

async function fetchHtml(fetcher, url, cookie, timeoutMs = 30_000, userAgent = USER_AGENT) {
  const response = await fetcher(url, {
    method: 'GET',
    headers: {
      Cookie: cookie,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
      'User-Agent': userAgent
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  const raw = typeof response.text === 'function' ? await response.text() : '';
  const text = raw.length > MAX_HTML_BYTES ? raw.slice(0, MAX_HTML_BYTES) : raw;
  return { status: response.status, ok: response.ok, url: response.url || url, text };
}

/**
 * Recorre las rutas de aporte hasta encontrar el formulario. Devuelve también
 * los intentos para que el informe explique qué respondió el sitio.
 */
export async function discoverAportarPage({ fetcher, base, cookie, env = process.env }) {
  const attempts = [];
  const configured = String(env.UMBRA_APORTAR_PATH || '').trim();
  // La cookie solo viaja al origen configurado: un enlace absoluto a otro host
  // que contenga «subir»/«upload» no debe recibir la sesión del operador.
  const sameOrigin = value => {
    try { return new URL(value).origin === base; } catch { return false; }
  };
  const queue = (configured ? [configured] : DEFAULT_APORTAR_PATHS)
    .map(path => new URL(path, base).href)
    .filter(sameOrigin);
  queue.push(new URL('/', base).href);
  const seen = new Set();
  let followedLink = false;
  while (queue.length && attempts.length < 6) {
    const url = queue.shift();
    if (!url || seen.has(url)) continue;
    if (!sameOrigin(url)) {
      attempts.push({ url: safeUrlForReport(url), status: 0, omitido: 'otro origen', forms: 0 });
      continue;
    }
    seen.add(url);
    let page;
    try {
      page = await fetchHtml(fetcher, url, cookie);
    } catch (error) {
      attempts.push({ url: safeUrlForReport(url), status: 0, error: error?.name || 'error de red', forms: 0 });
      continue;
    }
    // El formulario manda: una página válida puede incluir un modal de
    // «cambiar contraseña» sin que la sesión esté caducada.
    const forms = parseHtmlForms(page.text, page.url);
    const form = chooseAportarForm(forms);
    attempts.push({ url: safeUrlForReport(page.url), status: page.status, forms: forms.length, elegido: Boolean(form) });
    const session = detectSession(page.text);
    if (form) {
      return {
        status: 'form', attempts, pageUrl: safeUrlForReport(page.url), page, forms, form,
        csrf: findCsrfToken(page.text), session, works: findWorkLinks(page.text)
      };
    }
    if (looksLikeLogin(page.text, page.url)) {
      attempts[attempts.length - 1].login = true;
      return { status: 'login', attempts, pageUrl: safeUrlForReport(page.url), session };
    }
    // Páginas intermedias («Aportar» en la portada): seguir un enlace una vez.
    if (!configured && !followedLink) {
      const link = findAportarLink(page.text, base);
      if (link && sameOrigin(link) && !seen.has(link)) {
        followedLink = true;
        queue.unshift(link);
      }
    }
  }
  const last = attempts[attempts.length - 1] || {};
  return { status: 'not-found', attempts, pageUrl: last.url || safeUrlForReport(base) };
}

async function resolveWork(fetcher, env, languages) {
  const input = {
    name: String(env.UMBRA_TITULO || '').trim(),
    type: String(env.UMBRA_TIPO || 'auto').trim().toLowerCase(),
    imdbId: String(env.UMBRA_IMDB || '').trim() || null,
    tmdbId: null,
    nameYear: null,
    season: 1,
    episode: 1
  };
  if (input.imdbId) {
    try { input.imdbId = parseImdbInput(input.imdbId); } catch (error) { throw new Error(`UMBRA_IMDB inválido: ${error?.message || 'usa tt1234567'}`); }
  }
  if (String(env.UMBRA_TMDB || '').trim()) {
    try { input.tmdbId = parseTmdbInput(String(env.UMBRA_TMDB).trim())?.id ?? null; } catch (error) { throw new Error(`UMBRA_TMDB inválido: ${error?.message || 'usa un número de TMDb'}`); }
  }
  if (!['auto', 'movie', 'series'].includes(input.type)) {
    throw new Error(`UMBRA_TIPO debe ser auto, movie o series (recibido: ${input.type.slice(0, 20)}).`);
  }
  if (String(env.UMBRA_ANIO || '').trim()) input.nameYear = intEnv(env, 'UMBRA_ANIO', null, { min: 1870, max: 2100 });
  if (input.type === 'series') {
    input.season = intEnv(env, 'UMBRA_TEMPORADA', 1, { min: 1, max: 999 });
    input.episode = intEnv(env, 'UMBRA_EPISODIO', 1, { min: 1, max: 999 });
  }
  if (!input.name && !input.imdbId && !input.tmdbId) throw new Error('Indica UMBRA_TITULO (nombre), UMBRA_IMDB o UMBRA_TMDB.');
  const providers = listEnv(env, 'UMBRA_PROVEEDORES');
  const result = await searchWebTorrents(input, fetcher, {
    env,
    ...(providers.length ? { providers } : {}),
    ...(Array.isArray(languages) && languages.length ? { languages: [...languages, 'unknown'] } : {})
  });
  let payload;
  try { payload = JSON.parse(result.body); } catch { throw new Error('El buscador del addon devolvió una respuesta ilegible.'); }
  return { payload, input };
}

function buildDescription({ work, torrent, env, plot }) {
  const parts = [];
  const intro = String(env.UMBRA_DESCRIPCION || '').trim();
  if (intro) parts.push(intro);
  if (plot) parts.push(String(plot).replace(/\s+/g, ' ').trim().slice(0, 1200));
  const tech = [];
  if (torrent.quality) tech.push(`Calidad: ${torrent.quality}`);
  const languages = (Array.isArray(torrent.languages) ? torrent.languages : []).map(item => item?.label).filter(Boolean);
  if (languages.length) tech.push(`Audio: ${languages.join(' · ')}`);
  const size = formatBytes(torrent.sizeBytes || torrent.totalSizeBytes);
  if (size) tech.push(`Tamaño: ${size}`);
  if (torrent.source) tech.push(`Fuente: ${torrent.source}`);
  tech.push(`Info-hash: ${torrent.infoHash}`);
  if (work.imdbId) tech.push(`IMDb: https://www.imdb.com/title/${work.imdbId}/`);
  if (work.tmdbId) tech.push(`TMDb: https://www.themoviedb.org/${work.type === 'series' ? 'tv' : 'movie'}/${work.tmdbId}`);
  parts.push(tech.join('\n'));
  if (torrent.name) parts.push(`Release: ${torrent.name}`);
  return parts.join('\n\n');
}

async function plotFor(fetcher, work) {
  try {
    const [meta] = await getCinemetaMetadata(work.type, work.imdbId, fetcher);
    const plot = String(meta?.description || '').trim();
    return plot && plot !== 'N/A' ? plot : '';
  } catch {
    return '';
  }
}

function planFieldsReport(plan) {
  return {
    action: safeUrlForReport(plan.action),
    method: plan.method,
    enctype: plan.enctype,
    archivo: plan.fileField || null,
    rellenos: plan.filled,
    sin_mapear: plan.missing,
    avisos: plan.warnings
  };
}

/**
 * Flujo completo, con dependencias inyectadas para poder probarlo sin red.
 * Devuelve el informe y el código de salida sugerido (no llama a process.exit).
 */
export async function runAportar({
  env = process.env,
  fetcher = runtimeFetch,
  writeFile = writeFileSync,
  summaryPath = env.GITHUB_STEP_SUMMARY,
  appendSummary = summaryPath ? appendFileSync : null
} = {}) {
  const mode = String(env.UMBRA_MODO || process.argv[2] || 'descubrir').trim().toLowerCase();
  if (!MODES.includes(mode)) throw new Error(`UMBRA_MODO debe ser ${MODES.join(', ')} (recibido: ${mode.slice(0, 20)}).`);
  const base = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim());
  if (!base) throw new Error('UMBRA_BASE_URL debe ser un origen HTTPS público, sin credenciales ni rutas (p. ej. https://umbra-lat.org).');
  // Con el host a mano se descartan cookies de otros dominios y las caducadas:
  // un `cookies.txt` completo trae decenas que no deben viajar al sitio.
  const cookie = sanitizeCookie(env.UMBRA_COOKIE, { host: new URL(base).hostname });
  if (cookie.error) throw new Error(cookie.error);
  secretValues.push(cookie.header);
  if (env.UMBRA_COOKIE) secretValues.push(String(env.UMBRA_COOKIE));
  for (const pair of cookie.pairs) if (pair.value.length >= 6) secretValues.push(pair.value);

  const report = {
    generado: new Date().toISOString(),
    modo: mode,
    base,
    descubrimiento: null,
    autorizacion: {
      formato: cookie.format,
      cookies: cookie.pairs.length,
      descartadas: cookie.skipped.map(item => ({ nombre: item.nombre, motivo: item.motivo }))
    },
    busqueda: null,
    aportes: []
  };

  log(`UMBRA · modo ${mode} · ${base}`);
  log(`Cookie: formato ${cookie.format} · ${cookie.pairs.length} cookies${cookie.skipped.length ? ` · ${cookie.skipped.length} descartadas` : ''}`);
  if (!cookie.pairs.length) throw new Error('No queda ninguna cookie válida para el sitio.');
  if (cookie.skipped.length) log(`Descartadas: ${cookie.skipped.slice(0, 5).map(item => `${item.nombre} (${item.motivo})`).join(', ')}`);
  const discovery = await discoverAportarPage({ fetcher, base, cookie: cookie.header, env });
  report.descubrimiento = {
    estado: discovery.status,
    pagina: discovery.pageUrl || null,
    sesion: discovery.session || { autenticada: false, senales: [] },
    titulos: (discovery.works || []).map(work => ({ ruta: work.href, titulo: work.titulo })),
    intentos: discovery.attempts,
    formulario: discovery.form
      ? {
          action: safeUrlForReport(discovery.form.action),
          method: discovery.form.method,
          enctype: discovery.form.enctype,
          archivo: discovery.form.fileField || null,
          campos: discovery.form.fields.map(field => ({
            nombre: field.name,
            tipo: field.type,
            obligatorio: field.required,
            ...(field.type === 'hidden' ? { oculto: true } : {}),
            ...(field.type === 'select' ? { opciones: (field.options || []).slice(0, 12).map(option => option.label) } : {})
          }))
        }
      : null
  };

  if (discovery.status === 'login') {
    const message = 'La cookie no tiene sesión activa: el sitio respondió con la pantalla de acceso. Copia de nuevo la cabecera Cookie estando logueado y actualiza el secreto UMBRA_COOKIE.';
    report.error = message;
    writeReport(writeFile, env, report);
    return { report, exitCode: 1, error: message };
  }
  if (discovery.status !== 'form') {
    const message = `No se encontró un formulario de aporte en ${base}. Probado: ${discovery.attempts.map(attempt => `${attempt.url} (${attempt.status || attempt.error})`).join(', ')}. Fija UMBRA_APORTAR_PATH con la ruta real (por ejemplo /aportar) y vuelve a lanzar el job.`;
    report.error = message;
    writeReport(writeFile, env, report);
    return { report, exitCode: 1, error: message };
  }

  const form = discovery.form;
  // Muchas páginas de esta app no usan <meta>: el token viaja en un campo
  // oculto (`csrf_token`) y el servidor lo exige además en `X-CSRF-Token`.
  const hiddenCsrf = form.fields.find(field => field.type === 'hidden'
    && /^(?:csrf_token|csrf-token|_token|authenticity_token|csrf)$/i.test(field.name)
    && field.value);
  const csrfToken = discovery.csrf || hiddenCsrf?.value || '';
  report.descubrimiento.csrf = { en_meta: Boolean(discovery.csrf), en_campo: Boolean(hiddenCsrf), cabecera: Boolean(csrfToken) };
  log(`Formulario: ${form.method.toUpperCase()} ${safeUrlForReport(form.action)} · ${form.fields.length} campos${form.fileField ? ` · archivo ${form.fileField}` : ''}${csrfToken ? ' · CSRF en cabecera' : ''}`);
  log(`Campos detectados: ${form.fields.map(field => `${field.name}:${field.type}`).join(', ')}`);

  if (mode === 'descubrir') {
    const sample = planAporte(form, {
      title: 'Ejemplo.2024.1080p.WEB-DL.Latino',
      description: 'Sinopsis de ejemplo.\n\nCalidad: 1080p',
      category: String(env.UMBRA_CATEGORIA || ''),
      magnet: 'magnet:?xt=urn:btih:' + '0'.repeat(40),
      imdb: 'tt0000000',
      year: 2024,
      quality: '1080p'
    });
    report.descubrimiento.plan_de_ejemplo = planFieldsReport(sample);
    log('\nPlan con datos de ejemplo (solo para ver el mapeo):');
    log(describePlan(sample));
    writeReport(writeFile, env, report);
    const summary = [
      '# UMBRA · descubrimiento',
      `Página: ${discovery.pageUrl}`,
      `Formulario: \`${form.method.toUpperCase()} ${safeUrlForReport(form.action)}\``,
      `Enctype: \`${form.enctype}\`${form.fileField ? ` · archivo: \`${form.fileField}\`` : ''}`,
      '',
      '| Campo | Tipo | Obligatorio |',
      '| --- | --- | --- |',
      ...form.fields.map(field => `| \`${field.name}\` | ${field.type} | ${field.required ? 'sí' : ''} |`),
      '',
      sample.missing.length ? `Sin mapear: ${sample.missing.map(name => `\`${name}\``).join(', ')}` : 'Todos los campos obligatorios quedaron mapeados.'
    ].join('\n');
    writeSummary(appendSummary, summaryPath, summary);
    return { report, exitCode: 0 };
  }

  // Modos con búsqueda: simulacro no toca el sitio, publicar sí.
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  const wantedLanguages = languages.length ? languages : DEFAULT_LANGUAGES;
  const requireLanguage = String(env.UMBRA_PERMITIR_SIN_IDIOMA || '0').trim() !== '1';
  // Modo estricto: nada que declare otro idioma sin español se aporta, aunque
  // no se haya pedido filtro (un `UMBRA_IDIOMAS` vacío no lo desactiva).
  const soloEspanol = String(env.UMBRA_SOLO_ESPANOL ?? '1').trim() !== '0';
  const wantedQualities = listEnv(env, 'UMBRA_CALIDADES').length ? listEnv(env, 'UMBRA_CALIDADES') : DEFAULT_QUALITIES;
  let search;
  try {
    search = await resolveWork(fetcher, env, wantedLanguages);
  } catch (error) {
    const suggestions = Array.isArray(error?.extra?.candidates) ? error.extra.candidates : [];
    const message = String(error?.message || 'No se pudo resolver el título.');
    report.busqueda = { obra: null, candidatas: suggestions };
    report.error = message;
    writeReport(writeFile, env, report);
    const hint = suggestions.length
      ? ` Candidatas: ${suggestions.slice(0, 6).map(item => `${item.name}${item.year ? ` (${item.year})` : ''} · ${item.imdbId || item.tmdbId || ''}`).join(' | ')}`
      : '';
    return { report, exitCode: 1, error: `${message}${hint}` };
  }
  const payload = search.payload;
  if (payload.status === 'choose') {
    const candidates = (Array.isArray(payload.candidates) ? payload.candidates : [])
      .map(item => `${item.name}${item.year ? ` (${item.year})` : ''} · ${item.imdbId}`)
      .join(' | ');
    const message = `El nombre coincide con varias obras y no se elige una en silencio. Añade UMBRA_ANIO o UMBRA_IMDB. Candidatas: ${candidates || 'sin detalle'}`;
    report.busqueda = { obra: null, candidatas: payload.candidates || [] };
    report.error = message;
    writeReport(writeFile, env, report);
    return { report, exitCode: 1, error: message };
  }
  if (!payload.ok) {
    const message = `El buscador del addon no pudo completar la búsqueda: ${payload.error || payload.code || 'sin detalle'}`;
    report.busqueda = { obra: payload.work || null, fallos: payload.stats?.failures || [] };
    report.error = message;
    writeReport(writeFile, env, report);
    return { report, exitCode: 1, error: message };
  }
  const work = payload.work || {};
  const torrents = Array.isArray(payload.torrents) ? payload.torrents : [];
  const max = intEnv(env, 'UMBRA_MAX_APORTES', 1, { min: 1, max: 3 });
  const ranked = rankTorrents(torrents, {
    qualities: wantedQualities,
    languages: wantedLanguages,
    requireLanguage,
    spanishOnly: soloEspanol,
    minSeeders: intEnv(env, 'UMBRA_MIN_SEEDERS', 0, { min: 0, max: 100_000 }),
    allowUnknownSeeders: String(env.UMBRA_PERMITIR_SIN_SEEDERS || '').trim() === '1',
    max
  });
  report.busqueda = {
    obra: { nombre: work.name || null, anio: work.year || null, imdb: work.imdbId || null, tmdb: work.tmdbId || null, tipo: work.type || null },
    filtros: { idiomas: wantedLanguages, exige_idioma: requireLanguage, calidades: [...wantedQualities] },
    total: torrents.length,
    elegidos: ranked.chosen.map(item => ({ nombre: item.name, hash: item.infoHash, calidad: item.quality, seeders: item.seeders, tamano: item.sizeBytes || null, fuente: item.source || null })),
    descartados: ranked.rejected.slice(0, 40),
    restantes: ranked.rest.slice(0, 20).map(item => item.name)
  };
  log(`Obra: ${work.name || '?'}${work.year ? ` (${work.year})` : ''} · ${work.imdbId || work.tmdbId || ''}`);
  log(`Filtros: idioma ${wantedLanguages.join('/')}${requireLanguage ? ' (obligatorio)' : ' (también sin declarar)'} · calidades ${wantedQualities.join('/')}`);
  log(`Torrents: ${torrents.length} · elegidos: ${ranked.chosen.length}${ranked.rejected.length ? ` · descartados: ${ranked.rejected.length}` : ''}`);

  if (!ranked.chosen.length) {
    const sinIdioma = ranked.rejected.filter(item => /sin idioma declarado/.test(item.reason)).length;
    const message = torrents.length
      ? `Ningún torrent cumple los filtros (idioma ${wantedLanguages.join('/')}, calidad, seeders).${sinIdioma ? ` ${sinIdioma} se descartaron por no declarar idioma: con UMBRA_PERMITIR_SIN_IDIOMA=1 se aceptarían.` : ''} Revisa UMBRA_CALIDADES / UMBRA_MIN_SEEDERS.`
      : 'La búsqueda no devolvió torrents para ese título.';
    report.error = message;
    writeReport(writeFile, env, report);
    const requireResults = String(env.UMBRA_REQUIRE_RESULTS || '1').trim() !== '0';
    return { report, exitCode: requireResults && mode === 'publicar' ? 1 : 0, warning: message };
  }

  const category = String(env.UMBRA_CATEGORIA || '').trim();
  const plot = await plotFor(fetcher, work);
  let failures = 0;
  for (const torrent of ranked.chosen) {
    if (failures >= 2) {
      report.aportes.push({ hash: torrent.infoHash, nombre: torrent.name, estado: 'omitido', motivo: 'dos fallos consecutivos' });
      continue;
    }
    const datos = {
      title: torrent.name,
      originalTitle: work.name || '',
      description: buildDescription({ work, torrent, env, plot }),
      category: category || (work.type === 'series' ? 'Series' : 'Películas'),
      magnet: torrent.magnet || '',
      imdb: work.imdbId || '',
      tmdb: work.tmdbId || '',
      year: work.year || '',
      season: work.type === 'series' ? search.input.season : '',
      episode: work.type === 'series' ? search.input.episode : '',
      poster: work.poster || '',
      source: torrent.source || '',
      quality: torrent.quality || '',
      sizeBytes: torrent.sizeBytes || '',
      infoHash: torrent.infoHash,
      type: work.type || ''
    };
    // Modo estricto: un torrent que declara idiomas y ninguno es español no se
    // aporta. Defensa tras el filtro de `rankTorrents` (magnets a mano, por
    // ejemplo): el formulario no es el sitio donde se decide esto.
    const dichos = (Array.isArray(torrent.languages) ? torrent.languages : [])
      .map(item => String(item?.id || '').toLowerCase())
      .filter(id => id && !NON_LANGUAGE_BADGES.has(id));
    if (soloEspanol && dichos.length && !dichos.some(id => SPANISH_AUDIO.has(id))) {
      report.aportes.push({ hash: torrent.infoHash, nombre: torrent.name, estado: 'omitido', motivo: `audio no español (${dichos.join(', ')})` });
      log(`No se envía: el audio es ${dichos.join(', ')} y solo se aportan castellano, latino o español.`);
      continue;
    }
    const plan = planAporte(form, datos);
    const entry = { hash: torrent.infoHash, nombre: torrent.name, plan: planFieldsReport(plan) };

    // Con campos obligatorios sin mapear no se envía: un aporte a medias es peor
    // que un job que se detiene y deja el nombre exacto del campo en el informe.
    if (plan.missing.length) {
      entry.estado = 'revisar';
      entry.motivo = `campos obligatorios sin mapear: ${plan.missing.join(', ')}`;
      report.aportes.push(entry);
      failures++;
      log(`No se envía: el formulario exige ${plan.missing.join(', ')} y el aportador no sabe qué valor poner. Añade el sinónimo o usa UMBRA_CATEGORIA.`);
      continue;
    }

    const hasTorrentPayload = Boolean(plan.fileField)
      || plan.entries.some(entry => /^magnet:\?/i.test(String(entry.value)));
    if (!hasTorrentPayload) {
      entry.estado = 'omitido';
      entry.motivo = 'el formulario no tiene campo de magnet ni de archivo .torrent';
      report.aportes.push(entry);
      failures++;
      log(`No se envía: ${entry.motivo}.`);
      continue;
    }

    let actionOrigin = '';
    try { actionOrigin = new URL(plan.action).origin; } catch { /* acción inválida */ }
    if (actionOrigin !== base && String(env.UMBRA_PERMITIR_DESTINO_EXTERNO || '').trim() !== '1') {
      entry.estado = 'omitido';
      entry.motivo = `el formulario envía a ${actionOrigin || 'un destino inválido'}; la cookie no sale de ${base}`;
      report.aportes.push(entry);
      failures++;
      log(`No se envía: ${entry.motivo}.`);
      continue;
    }

    // El archivo solo se descarga si el formulario lo pide o el operador lo fuerza.
    const wantsFile = Boolean(plan.fileField) && String(env.UMBRA_ADJUNTAR_TORRENT || '1').trim() !== '0';
    let file = null;
    if (wantsFile) {
      const caches = String(env.UMBRA_TORRENT_CACHE || '').trim()
        ? [String(env.UMBRA_TORRENT_CACHE).trim()]
        : DEFAULT_TORRENT_CACHES;
      try {
        const fetched = await fetchTorrentFile(fetcher, torrent.infoHash, { caches });
        file = { buffer: fetched.buffer, name: `${(fetched.name || torrent.infoHash).replace(/[^A-Za-z0-9._-]+/g, '.').slice(0, 120)}.torrent` };
        entry.archivo = { nombre: file.name, bytes: file.buffer.length, origen: fetched.source };
      } catch (error) {
        entry.archivo_error = redactSecrets(error?.message || 'no se pudo descargar el .torrent', ...secretValues);
        const hasMagnet = plan.entries.some(item => /^magnet:\?/i.test(String(item.value)));
        if (!hasMagnet) {
          entry.estado = 'omitido';
          entry.motivo = 'el formulario exige .torrent y no se pudo descargar; además no hay campo de magnet';
          report.aportes.push(entry);
          failures++;
          continue;
        }
        log(`Aviso: sin .torrent para ${torrent.infoHash}; se usará el magnet.`);
      }
    }

    if (mode === 'simulacro') {
      entry.estado = 'simulado';
      entry.descripcion = datos.description;
      report.aportes.push(entry);
      log(`Simulacro · ${torrent.name}\n${describePlan(plan)}`);
      continue;
    }

    try {
      const response = await submitAporte({
        fetcher,
        plan,
        file,
        cookie: cookie.header,
        referer: discovery.pageUrl,
        csrf: csrfToken,
        xsrf: cookie.pairs.find(pair => pair.name.toLowerCase() === 'xsrf-token')?.value || '',
        userAgent: USER_AGENT
      });
      const verdict = classifyResult(response);
      entry.estado = verdict.outcome;
      entry.motivo = verdict.reason;
      entry.respuesta = { status: response.status, url: response.url };
      if (verdict.outcome !== 'publicado') {
        entry.extracto = redactSecrets(response.text.slice(0, 600), ...secretValues);
        failures++;
      }
      report.aportes.push(entry);
      log(`Aporte · ${torrent.name} → ${verdict.outcome} (${verdict.reason})`);
    } catch (error) {
      entry.estado = 'error';
      entry.motivo = redactSecrets(error?.message || 'fallo de red', ...secretValues);
      failures++;
      report.aportes.push(entry);
      log(`Error al enviar ${torrent.name}: ${entry.motivo}`);
    }
  }

  writeReport(writeFile, env, report);
  writeSummary(appendSummary, summaryPath, buildSummary(report, discovery));
  const published = report.aportes.filter(item => item.estado === 'publicado').length;
  const exitCode = mode === 'publicar' && failures && !published ? 1 : 0;
  return { report, exitCode };
}

function buildSummary(report, discovery) {
  const lines = ['# UMBRA · aportador de torrents', ''];
  lines.push(`Modo: **${report.modo}** · sitio: ${report.base}`);
  if (discovery.form) lines.push(`Formulario: \`${discovery.form.method.toUpperCase()} ${safeUrlForReport(discovery.form.action)}\``);
  if (report.busqueda?.obra) {
    const work = report.busqueda.obra;
    lines.push(`Obra: **${work.nombre || '?'}**${work.anio ? ` (${work.anio})` : ''} · ${work.imdb || work.tmdb || ''}`);
    lines.push(`Torrents encontrados: ${report.busqueda.total} · elegidos: ${report.busqueda.elegidos.length}`);
  }
  if (report.aportes.length) {
    lines.push('', '| Release | Estado | Motivo |', '| --- | --- | --- |');
    for (const item of report.aportes) {
      lines.push(`| ${String(item.nombre || item.hash).replace(/\|/g, '\\|').slice(0, 90)} | ${item.estado || ''} | ${String(item.motivo || '').replace(/\|/g, '\\|').slice(0, 90)} |`);
    }
  }
  if (report.error) lines.push('', `**Error:** ${report.error}`);
  return lines.join('\n');
}

function writeReport(writeFile, env, report) {
  const target = String(env.UMBRA_REPORT_PATH || 'umbra-aportar-report.json');
  try {
    writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    log(`\nInforme: ${target}`);
  } catch (error) {
    log(`No se pudo escribir el informe ${target}: ${error?.message || 'error'}`);
  }
}

function writeSummary(appendSummary, summaryPath, summary) {
  if (!appendSummary || !summaryPath) return;
  try {
    appendSummary(summaryPath, `\n${summary}\n`, 'utf8');
  } catch { /* el resumen es opcional */ }
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`Uso: UMBRA_COOKIE=... UMBRA_MODO=${MODES.join('|')} [UMBRA_TITULO=...] node scripts/umbra-aportar.js

  descubrir  informe del formulario real (no envía nada)
  simulacro  busca y muestra el aporte sin enviarlo
  publicar   busca y envía el aporte con la cookie del secreto

Variables: UMBRA_BASE_URL, UMBRA_APORTAR_PATH, UMBRA_TITULO, UMBRA_ANIO, UMBRA_TIPO,
UMBRA_IMDB, UMBRA_TMDB, UMBRA_TEMPORADA, UMBRA_EPISODIO, UMBRA_CALIDADES, UMBRA_IDIOMAS,
UMBRA_MIN_SEEDERS, UMBRA_MAX_APORTES, UMBRA_CATEGORIA, UMBRA_DESCRIPCION, UMBRA_PROVEEDORES.
Detalle en docs/umbra-aportar.md.`);
    process.exit(0);
  }
  runAportar().then(({ exitCode, warning, error }) => {
    if (error) console.error(`\n::error::${redactSecrets(error, ...secretValues)}`);
    if (warning) console.warn(`\n::warning::${redactSecrets(warning, ...secretValues)}`);
    process.exit(exitCode);
  }).catch(error => fail(error?.message || 'Fallo inesperado del aportador.'));
}
