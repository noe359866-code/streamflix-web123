#!/usr/bin/env node
/**
 * Aportador para UMBRA a través de su API JSON (la del asistente de `/aportar`).
 *
 * El sitio no publica con un formulario HTML: `/aportar` es un asistente en
 * JavaScript que crea un borrador y lo envía con
 * `POST /api/aportes`, `PUT /api/aportes/<id>` y `POST /api/aportes/<id>/submit`.
 * Este script recorre ese flujo con la cookie de sesión:
 *
 *   sesión → torrent → ficha del catálogo → inspección del magnet → borrador → envío
 *
 * Modos:
 *   `descubrir`  Solo comprueba sesión, CSRF y búsqueda de la ficha. No escribe.
 *   `simulacro`  Recorre todo (incluida la inspección) y muestra el cuerpo que
 *                se enviaría. No escribe nada en el sitio.
 *   `borrador`   Crea el borrador y se detiene: se revisa en `/aportes` y se
 *                envía a mano. Valida el cuerpo sin publicar nada.
 *   `publicar`   Crea el borrador y lo envía a revisión. Un aporte por ejecución.
 *
 * La cookie se lee de `UMBRA_COOKIE` (secreto de GitHub) y nunca se registra:
 * el informe guarda a lo sumo su formato y el número de cookies.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runtimeFetch } from '../addon/compat.js';
import {
  API, QUALITY_VALUES, buildContributionPayload, buildFiles, buildTechnical, checkDuplicate, createDraft, describePayload,
  inspectSource, loadWork, normalizeSource, planPack, qualityFromName, releaseTitle, searchWorks, submitDraft
} from '../addon/umbra-api.js';
import {
  DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, detectSession, findCsrfToken, looksLikeLogin, normalizeUmbraBase,
  redactSecrets, safeUrlForReport, sanitizeCookie
} from '../addon/umbra-aportar.js';
import { getCinemetaCatalog } from '../addon/catalog.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
import { rankTorrents } from '../addon/umbra-aportar.js';

const MODES = ['descubrir', 'simulacro', 'borrador', 'publicar', 'auto'];
const AUTO_SOURCES = [['movie', 'cm_top'], ['series', 'cm_top'], ['movie', 'cm_featured'], ['series', 'cm_featured']];
const AUTO_STATE = '.umbra-estado.json';
// Rango admitido por defecto: de 720p a 4K. Fuera quedan 480p/DVD y las
// fuentes cuya calidad no se puede deducir del nombre.
const DEFAULT_QUALITIES = ['2160p', '1080p', '720p'];
// Rango de años aceptado por defecto: de 1913 a 2037.
const DEFAULT_YEAR_MIN = 1913;
const DEFAULT_YEAR_MAX = 2037;

/** Texto para el informe: fuera cookies, antes de que llegue a un fichero. */
const scrub = text => redactSecrets(
  String(text ?? '').replace(/([?&](?:tr|dn|passkey|pass|key|auth)=)[^&\s]+/gi, '$1…'),
  process.env.UMBRA_COOKIE
);
const MAX_HTML = 2 * 1024 * 1024;

/** Idiomas de audio de UMBRA a los que se traducen las etiquetas del torrent. */
const AUDIO_CODES = [
  { test: /castellano|espa(?:ñ|n)ol(?!.*latino)|spanish|esp\b/i, code: 'es' },
  { test: /latino|latinoam|es-419/i, code: 'es-419' },
  { test: /multi|dual/i, code: 'es' }
];

const cleanSpace = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const listEnv = (env, name) => String(env[name] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
const intEnv = (env, name, fallback = null) => {
  const raw = String(env[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};

/** Códigos de audio a partir de las etiquetas del release (`Castellano`, `Latino`…). */
export function audioTracksFrom(languages) {
  const codes = new Set();
  for (const language of Array.isArray(languages) ? languages : []) {
    const label = cleanSpace(typeof language === 'string' ? language : language?.label || '');
    for (const rule of AUDIO_CODES) {
      if (rule.test.test(label)) codes.add(rule.code);
    }
  }
  // Sin etiquetas reconocibles se declara `es`, que es lo que se ha filtrado.
  if (!codes.size) codes.add('es');
  return [...codes].map(language => ({ language }));
}

/** Puntuación de una ficha del catálogo frente al título buscado. */
function scoreWork(work, { titulo, anio, imdb, tmdb }) {
  const title = cleanSpace(work?.title).toLowerCase();
  const wanted = cleanSpace(titulo).toLowerCase();
  let score = 0;
  if (wanted && title === wanted) score += 6;
  else if (wanted && title.includes(wanted)) score += 3;
  else if (wanted && wanted.includes(title)) score += 2;
  if (anio && Number(work?.year) === Number(anio)) score += 4;
  if (imdb && String(work?.external_id || '') === String(imdb)) score += 8;
  if (tmdb && String(work?.external_id || '') === String(tmdb)) score += 8;
  return score;
}

/** Resumen del estado de sesión a partir del HTML de `/aportar`. */
export function sessionFromPage(html, url) {
  const session = detectSession(html);
  const csrf = findCsrfToken(html) || hiddenCsrf(html);
  return {
    autenticada: session.autenticada && !looksLikeLogin(html, url),
    senales: session.senales,
    login: looksLikeLogin(html, url),
    csrf: csrf ? 'sí' : 'no',
    ...(csrf ? { token: csrf } : {})
  };
}

/** El asistente lee el token del campo oculto cuando no hay `<meta>`. */
function hiddenCsrf(html) {
  for (const match of String(html || '').matchAll(/<input\b[^>]*>/gi)) {
    const name = match[0].match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    if (!/^(?:csrf_token|csrf-token|_token|authenticity_token|csrf)$/i.test(name)) continue;
    const value = match[0].match(/\bvalue\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    if (value && value.length <= 512) return value;
  }
  return '';
}

/**
 * Candidatos para aportar sin que nadie escriba una lista: los catálogos
 * populares de Cinemeta (películas y series), filtrados por el rango de años.
 * Lo que ya se aportó en ejecuciones anteriores se descarta con `exclude`.
 */
export async function autoCandidates(fetcher, env, { exclude = new Set(), limit = 15 } = {}) {
  const vistos = new Set(exclude);
  const out = [];
  for (const [type, id] of AUTO_SOURCES) {
    if (out.length >= limit) break;
    let items = [];
    try {
      items = await getCinemetaCatalog(type, id, 0, fetcher);
    } catch {
      continue;
    }
    for (const item of Array.isArray(items) ? items : []) {
      if (out.length >= limit) break;
      const titulo = cleanSpace(item?.name);
      // `getCinemetaCatalog` devuelve el año como `releaseInfo`.
      const anio = Number(String(item?.releaseInfo || item?.year || '').match(/(?:19|20)\d{2}/)?.[0]) || null;
      if (!titulo || !yearInRange(anio, env)) continue;
      const clave = `${titulo.toLowerCase()}|${anio || ''}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      out.push({ titulo, anio, clave, tipo: type });
    }
  }
  return out;
}

/** Estado de lo ya aportado (para no repetirlo en la siguiente ejecución). */
export function readAutoState(text) {
  try {
    const data = JSON.parse(String(text || '{}'));
    return new Set(Array.isArray(data?.hechas) ? data.hechas.filter(item => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeAutoState(hechas) {
  return JSON.stringify({ actualizado: new Date().toISOString(), hechas: [...hechas].slice(-4000) }, null, 1);
}

/** Rango de años aceptado (`UMBRA_ANIO_MIN`/`UMBRA_ANIO_MAX`). */
export function yearRange(env) {
  const min = intEnv(env, 'UMBRA_ANIO_MIN', DEFAULT_YEAR_MIN) ?? DEFAULT_YEAR_MIN;
  const max = intEnv(env, 'UMBRA_ANIO_MAX', DEFAULT_YEAR_MAX) ?? DEFAULT_YEAR_MAX;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

export function yearInRange(year, env) {
  const { min, max } = yearRange(env);
  const value = Number(year);
  // Sin año en la ficha no se descarta: solo se comprueba lo que el sitio dice.
  if (!Number.isFinite(value) || value <= 0) return true;
  return value >= min && value <= max;
}

/**
 * Cola de aportes en texto plano (`aportes.txt`). Una línea por aporte:
 *
 *   # comentario
 *   El protegido | 2000 | magnet:?xt=urn:btih:…      (calidad opcional al final)
 *   Dune | 2021 |                                    (sin magnet: busca la fuente)
 *
 * Los separadores `|` admiten espacios de sobra, y una línea sin magnet deja
 * que el aportador busque el torrent.
 */
export function parseQueue(text) {
  const entries = [];
  const lineas = String(text || '').split(/\r?\n/);
  lineas.forEach((linea, index) => {
    const limpia = linea.trim();
    if (!limpia || limpia.startsWith('#')) return;
    const partes = limpia.split('|').map(parte => parte.trim());
    const [titulo = '', anio = '', magnet = '', calidad = ''] = partes;
    if (!titulo) return;
    const year = Number((anio.match(/(?:19|20)\d{2}/) || [])[0]);
    entries.push({
      linea: index + 1,
      titulo,
      anio: Number.isFinite(year) && year > 0 ? year : null,
      magnet: magnet || null,
      calidad: calidad ? calidad.toLowerCase() : null
    });
  });
  return entries;
}

/** Calidades aceptadas: por defecto el rango 720p–4K. */
function qualitiesEnv(env) {
  const pedidas = listEnv(env, 'UMBRA_CALIDADES');
  if (!pedidas.length) return DEFAULT_QUALITIES;
  const validas = pedidas.filter(value => QUALITY_VALUES.includes(value));
  return validas.length ? validas : DEFAULT_QUALITIES;
}

/**
 * Torrent indicado a mano (`UMBRA_MAGNET`). Evita depender del buscador: sirve
 * para aportar un release concreto que ya se conoce.
 */
export function torrentFromMagnet(env) {
  const raw = cleanSpace(env.UMBRA_MAGNET);
  if (!raw) return null;
  const parsed = normalizeSource(raw);
  if (!parsed) throw new Error('UMBRA_MAGNET debe ser un magnet o un BTIH de 40 caracteres.');
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  return {
    torrent: {
      name: cleanSpace(env.UMBRA_NOMBRE) || parsed.identifier,
      infoHash: parsed.identifier,
      quality: cleanSpace(env.UMBRA_CALIDAD).toLowerCase() || 'unknown',
      languages: languages.map(label => ({ label }))
    },
    candidates: 1,
    filters: { languages, qualities: qualitiesEnv(env), manual: true }
  };
}

/**
 * Busca el torrent con el mismo motor que el buscador del addon.
 *
 * Los filtros se aplican en dos pasadas: primero los estrictos (idioma
 * declarado y seeders mínimos) y, si no queda nada, se relajan —nunca en
 * silencio: el informe dice qué se relajó. `rankTorrents` devuelve
 * `{chosen, rest, rejected}`; usar `.length` sobre ese objeto siempre da
 * `undefined`, y eso hacía que todo aporte fallara aunque hubiera resultados.
 */
export async function findTorrent(fetcher, env, search = searchWebTorrents) {
  const manual = torrentFromMagnet(env);
  if (manual) return manual;
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  const qualities = qualitiesEnv(env);
  const minSeeders = Math.max(0, intEnv(env, 'UMBRA_MIN_SEEDERS', 5) ?? 5);
  const permitirSinIdioma = String(env.UMBRA_PERMITIR_SIN_IDIOMA || '').trim() === '1';
  const baseInput = {
    name: cleanSpace(env.UMBRA_TITULO),
    type: String(env.UMBRA_TIPO || 'auto').trim().toLowerCase(),
    imdbId: cleanSpace(env.UMBRA_IMDB) || null,
    tmdbId: intEnv(env, 'UMBRA_TMDB', null),
    nameYear: intEnv(env, 'UMBRA_ANIO', null),
    season: intEnv(env, 'UMBRA_TEMPORADA', 1),
    episode: intEnv(env, 'UMBRA_EPISODIO', 1)
  };
  if (!baseInput.name && !baseInput.imdbId && !baseInput.tmdbId) throw new Error('Indica UMBRA_TITULO, UMBRA_IMDB o UMBRA_TMDB.');

  const consultar = async input => {
    const respuesta = await search(fetcher, input, { env, ...(languages.length ? { languages } : {}) });
    let payload;
    try { payload = JSON.parse(respuesta.body); } catch { throw new Error('El buscador del addon devolvió una respuesta ilegible.'); }
    return payload || {};
  };

  let input = baseInput;
  let payload = await consultar(input);
  // Un estreno que el buscador aún no fecha con exactitud: se reintenta sin año.
  if (payload.ok === false && /año exacto|no se encontr[oó]/i.test(String(payload.error || payload.message || '')) && input.nameYear) {
    input = { ...input, nameYear: null };
    payload = await consultar(input);
  }
  const torrents = Array.isArray(payload.torrents) ? payload.torrents : [];

  const pasadas = [
    { requireLanguage: !permitirSinIdioma, minSeeders, allowUnknownSeeders: false, nota: 'estricto' },
    { requireLanguage: !permitirSinIdioma, minSeeders: 0, allowUnknownSeeders: true, nota: 'sin mínimo de seeders' },
    { requireLanguage: false, minSeeders: 0, allowUnknownSeeders: true, nota: 'idioma sin confirmar' }
  ];
  const rechazos = [];
  for (const [indice, pasada] of pasadas.entries()) {
    const ranked = rankTorrents(torrents, {
      languages,
      qualities,
      requireLanguage: pasada.requireLanguage,
      minSeeders: pasada.minSeeders,
      allowUnknownSeeders: pasada.allowUnknownSeeders,
      max: 3
    });
    const elegidos = Array.isArray(ranked.chosen) ? ranked.chosen : [];
    if (elegidos.length) {
      return {
        torrent: elegidos[0],
        candidates: elegidos.length,
        filters: {
          languages,
          qualities,
          minSeeders: pasada.minSeeders,
          idioma_exigido: pasada.requireLanguage,
          relajado: indice > 0 ? pasada.nota : null,
          // Si el idioma no se pudo confirmar, que quede dicho.
          idioma_confirmado: !pasada.requireLanguage ? false : (Array.isArray(elegidos[0].languages) && elegidos[0].languages.some(item => languages.map(v => v.toLowerCase()).includes(String(item?.id || '').toLowerCase())))
        }
      };
    }
    for (const rechazo of (ranked.rejected || []).slice(0, 5)) rechazos.push(`${pasada.nota}: ${rechazo.reason}`);
  }

  if (!torrents.length) {
    const motivo = String(payload.error || payload.message || '').trim();
    throw new Error(motivo ? `El buscador no devolvió resultados: ${motivo}` : 'El buscador no devolvió ningún torrent para este título.');
  }
  throw new Error(`Ningún torrent encaja (${torrents.length} encontrados). ${rechazos.slice(0, 4).join(' · ') || 'sin detalle'}`);
}

export async function runAportarApi({
  fetcher = runtimeFetch, env = process.env, writeFile = writeFileSync, log = console.log,
  findTorrentFn = findTorrent, uuid = randomUUID, sleep
} = {}) {
  const base = normalizeUmbraBase(env.UMBRA_BASE || DEFAULT_UMBRA_BASE);
  const mode = String(env.UMBRA_MODO || 'descubrir').trim().toLowerCase();
  if (!MODES.includes(mode)) throw new Error(`UMBRA_MODO debe ser ${MODES.join(', ')} (recibido: ${mode}).`);
  const userAgent = String(env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT).trim().slice(0, 250) || DEFAULT_USER_AGENT;
  const reportPath = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json');
  const cookie = sanitizeCookie(String(env.UMBRA_COOKIE || ''), { host: new URL(base).hostname });
  const secrets = [cookie.header, String(env.UMBRA_COOKIE || ''), ...cookie.pairs.map(pair => pair.value)].filter(Boolean);
  const redact = text => redactSecrets(text, ...secrets);
  const report = {
    generado: new Date().toISOString(),
    modo: mode,
    base: safeUrlForReport(base),
    cookie: { enviada: Boolean(cookie.header), formato: cookie.format, cookies: cookie.pairs.length, descartadas: cookie.skipped.length },
    pasos: []
  };
  const step = (name, detail = {}) => {
    report.pasos.push({ paso: name, ...detail });
    log(`· ${name}${detail.estado ? `: ${detail.estado}` : ''}`);
  };
  const finish = (exitCode = 0, error = '') => {
    if (error) report.error = redact(error);
    try { writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'); } catch { /* sin permisos de escritura */ }
    return { report, exitCode, ...(error ? { error: report.error } : {}) };
  };

  if (!cookie.pairs.length) return finish(1, 'UMBRA_COOKIE está vacío o no tiene pares válidos.');

  // 1. Sesión y token CSRF de la página de aportes.
  let csrf = '';
  try {
    const response = await fetcher(new URL('/aportar', base).href, {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
        'User-Agent': userAgent, Cookie: cookie.header
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000)
    });
    const status = Number(response?.status) || 0;
    if (status >= 300 && status < 400) {
      step('sesión', { estado: `redirección ${status}`, destino: safeUrlForReport(String(response?.headers?.get?.('location') || '')) });
      return finish(1, 'La cookie no tiene sesión activa: /aportar redirige al acceso. Copia de nuevo la cookie estando dentro y actualiza UMBRA_COOKIE.');
    }
    const html = (await response.text()).slice(0, MAX_HTML);
    const session = sessionFromPage(html, new URL('/aportar', base).href);
    report.sesion = { autenticada: session.autenticada, senales: session.senales, login: session.login, csrf: session.csrf };
    csrf = session.token || '';
    step('sesión', { estado: session.autenticada ? 'autenticada' : session.login ? 'pantalla de acceso' : 'sin señales', csrf: session.csrf });
    if (session.login || !session.autenticada) {
      return finish(1, 'La página de aportes no muestra la sesión iniciada. Actualiza UMBRA_COOKIE con una cookie recién copiada.');
    }
    if (!csrf) return finish(1, 'No se encontró el token CSRF en la página de aportes; sin él el sitio rechaza cualquier escritura.');
  } catch (error) {
    return finish(1, `No se pudo abrir /aportar: ${error?.message || 'error de red'}`);
  }

  const context = { base, cookie: cookie.header, csrf, userAgent };

  // 2. Torrent y ficha del catálogo.
  let torrent = null;
  if (mode !== 'descubrir' || env.UMBRA_TITULO || env.UMBRA_IMDB || env.UMBRA_TMDB) {
    try {
      const found = await findTorrentFn(fetcher, env);
      torrent = found.torrent;
      report.torrent = {
        nombre: cleanSpace(torrent?.name).slice(0, 160),
        info_hash: torrent?.infoHash || null,
        calidad: torrent?.quality || null,
        idiomas: (torrent?.languages || []).map(item => item?.label).filter(Boolean),
        candidatos: found.candidates,
        filtros: found.filters
      };
      step('torrent', { estado: torrent?.infoHash ? 'elegido' : 'sin info-hash' });
    } catch (error) {
      return finish(1, error?.message || 'No se pudo buscar el torrent.');
    }
  }

  const maxAportes = intEnv(env, 'UMBRA_MAX_APORTES', 1);
  const policy = String(env.UMBRA_PACK || 'informar').trim().toLowerCase();
  let workId = intEnv(env, 'UMBRA_WORK_ID', null);
  try {
    if (policy === 'dividir' && !workId) {
      // Un lote se resuelve película a película: cada grupo busca su propia
      // ficha después de ver los archivos de la fuente.
      report.ficha = { pendiente: 'una ficha por película del lote' };
      step('ficha', { estado: 'pendiente: lote por dividir' });
    } else if (workId) {
      const detail = await loadWork(fetcher, context, workId);
      report.ficha = { work_id: workId, titulo: detail.work.title, anio: detail.work.year, tipo: detail.work.kind, origen: 'UMBRA_WORK_ID' };
      if (!yearInRange(detail.work.year, env)) {
        const { min, max } = yearRange(env);
        return finish(1, `La ficha ${workId} es de ${detail.work.year}, fuera de ${min}-${max}.`);
      }
    } else {
      const query = cleanSpace(env.UMBRA_TITULO) || (torrent?.name ? cleanSpace(torrent.name).split(/[.\s]/)[0] : '');
      if (!query) throw new Error('Indica UMBRA_WORK_ID o UMBRA_TITULO para localizar la ficha.');
      const search = await searchWorks(fetcher, context, { query });
      const { min, max } = yearRange(env);
      const enRango = search.results.filter(work => yearInRange(work.year, env));
      const descartadas = search.results.length - enRango.length;
      const scored = enRango
        .map(work => ({ work, score: scoreWork(work, { titulo: env.UMBRA_TITULO || query, anio: env.UMBRA_ANIO, imdb: env.UMBRA_IMDB, tmdb: env.UMBRA_TMDB }) }))
        .sort((a, b) => b.score - a.score);
      report.ficha = {
        candidatas: enRango.slice(0, 5).map(work => ({ work_id: work.id, titulo: work.title, anio: work.year, tipo: work.kind })),
        rango_anios: { min, max, descartadas },
        avisos: search.warnings
      };
      if (!scored.length && descartadas) {
        return finish(1, `Todas las fichas de «${query}» están fuera de ${min}-${max}.`);
      }
      if (!scored.length || scored[0].score < 2) {
        return finish(1, 'No hay una ficha del catálogo que coincida con el título. Ajusta UMBRA_TITULO/UMBRA_ANIO o fija UMBRA_WORK_ID.');
      }
      workId = Number(scored[0].work.id);
      report.ficha = { ...report.ficha, work_id: workId, titulo: scored[0].work.title, anio: scored[0].work.year, tipo: scored[0].work.kind, puntuacion: scored[0].score };
    }
    step('ficha', { estado: `work_id ${workId}` });
  } catch (error) {
    return finish(1, `No se pudo resolver la ficha: ${error?.message || 'error'}`);
  }

  if (mode === 'descubrir') {
    step('fin', { estado: 'solo descubrimiento: no se ha escrito nada' });
    return finish(0);
  }

  // 3. Inspección del magnet (no descarga el vídeo: lee nombres y tamaños).
  let inspection;
  try {
    inspection = await inspectSource(fetcher, context, `magnet:?xt=urn:btih:${torrent.infoHash}`, {
      ...(sleep ? { sleep } : {}),
      pollMs: intEnv(env, 'UMBRA_SONDEO_MS', 1500),
      timeoutMs: intEnv(env, 'UMBRA_ESPERA_MS', 180_000)
    });
    report.inspeccion = {
      id: inspection.inspectionId,
      archivos: inspection.files.length,
      videos: inspection.files.filter(file => /\.(mkv|mp4|avi|m2ts|ts|mov|webm|m4v|mpg|mpeg|ogv)$/i.test(file.path)).length,
      verificado: inspection.verified
    };
    step('inspección', { estado: `${inspection.files.length} archivos` });
  } catch (error) {
    return finish(1, `La inspección de la fuente falló: ${error?.message || 'error'}`);
  }

  // 4. ¿Qué forma tiene la fuente? (un vídeo, pack de serie, lote de películas…)
  // Un magnet a mano también tiene que entrar en el rango de calidad.
  const calidadFuente = String(torrent?.quality || 'other').toLowerCase();
  const aceptadas = qualitiesEnv(env);
  if (!aceptadas.includes(calidadFuente)) {
    const detalle = calidadFuente === 'other'
      ? 'no se puede deducir del nombre (ni 2160p, ni 1080p, ni 720p)'
      : `es ${calidadFuente}, fuera del rango`;
    return finish(1, `La fuente ${detalle}. Se aportan de 720p a 4K; si de verdad quieres esta, añade su calidad a UMBRA_CALIDADES.`);
  }
  const isSeries = String(report.ficha?.tipo || '').toLowerCase() === 'series';
  const ordering = cleanSpace(env.UMBRA_ORDEN) || 'aired';
  const plan = planPack(inspection.files, { series: isSeries });
  report.pack = {
    modo: plan.modo,
    videos: plan.videos,
    archivos: plan.total,
    grupos: plan.grupos.length,
    muestra: plan.grupos.slice(0, 8).map(grupo => grupo.titulo),
    avisos: plan.avisos
  };
  step('forma de la fuente', { estado: plan.modo });
  if (plan.modo === 'vacio') return finish(1, plan.avisos.join(' ') || 'La fuente no tiene vídeos.');
  if (plan.modo === 'partes') return finish(1, plan.avisos.join(' '));

  // Un objetivo = una ficha + los archivos que se incluyen en su aporte.
  const targets = [];
  if (plan.modo === 'lote-peliculas') {
    if (policy !== 'dividir') {
      report.avisos = [...(report.avisos || []), 'Lote de películas detectado: se informa y no se aporta. Usa UMBRA_PACK=dividir para crear un aporte por película.'];
      step('fin', { estado: 'lote de películas: sin dividir' });
      return finish(mode === 'descubrir' || mode === 'simulacro' ? 0 : 1, mode === 'simulacro' ? '' : 'La fuente es un lote de películas distintas. Fija UMBRA_PACK=dividir para crear un aporte por película (uno por ejecución o hasta UMBRA_MAX_APORTES).');
    }
    const groups = plan.grupos.slice(0, maxAportes);
    for (const group of groups) {
      const title = String(group.titulo || '').replace(/\(?\b(?:19|20)\d{2}\b\)?/g, ' ').replace(/[._]+/g, ' ').trim();
      if (!title) continue;
      let match = null;
      try {
        const search = await searchWorks(fetcher, context, { query: title });
        const scored = search.results
          .map(work => ({ work, score: scoreWork(work, { titulo: title }) }))
          .sort((a, b) => b.score - a.score);
        if (scored.length && scored[0].score >= 4) match = scored[0].work;
      } catch { /* se informa como no encontrada */ }
      if (!match) {
        report.avisos = [...(report.avisos || []), `Sin ficha para «${title.slice(0, 80)}»: no se aporta ese archivo.`];
        continue;
      }
      targets.push({ workId: Number(match.id), include: new Set(group.archivos), titulo: match.title, episodios: null });
    }
    if (!targets.length) return finish(1, 'Ninguna de las películas del lote tiene ficha en el catálogo con ese nombre.');
  } else if (plan.modo === 'multiples-versiones') {
    targets.push({ workId, include: new Set(plan.grupos[0].archivos), titulo: report.ficha?.titulo, episodios: null });
  } else if (plan.modo === 'serie') {
    let catalogue = [];
    try { catalogue = (await loadWork(fetcher, context, workId)).episodes; } catch (error) {
      if (mode !== 'simulacro' && mode !== 'descubrir') return finish(1, `No se pudo leer el catálogo de episodios: ${error?.message || 'error'}`);
    }
    const byKey = new Map(catalogue.map(episode => [`${Number(episode.season)}:${Number(episode.episode)}`, episode]));
    // Anime y series con numeración absoluta: `Anime - 12` no dice temporada.
    const byAbsolute = new Map(
      catalogue.filter(episode => episode.absolute_number != null).map(episode => [Number(episode.absolute_number), episode])
    );
    const absoluteInSeasonOne = new Map(
      catalogue.filter(episode => Number(episode.season) === 1).map(episode => [Number(episode.episode), episode])
    );
    const episodesByPath = new Map();
    const unknown = [];
    for (const group of plan.grupos) {
      const episode = group.episodios[0];
      const absolute = episode ? null : group.absoluto;
      if (!episode && absolute == null) continue;
      const canonical = episode
        ? byKey.get(`${episode.season}:${episode.episode}`)
        : byAbsolute.get(Number(absolute)) || absoluteInSeasonOne.get(Number(absolute)) || null;
      if (!canonical) { unknown.push(episode ? `S${episode.season}E${episode.episode}` : `#${absolute}`); continue; }
      episodesByPath.set(group.archivos[0], [{
        season: Number(canonical.season),
        episode: Number(canonical.episode),
        episode_id: Number(canonical.id),
        absolute_number: canonical.absolute_number ?? null
      }]);
    }
    report.pack.episodios = { en_catalogo: episodesByPath.size, fuera: unknown.length, muestra_fuera: unknown.slice(0, 8) };
    if (!episodesByPath.size) {
      const message = `Ningún archivo coincide con episodios del catálogo (${unknown.slice(0, 5).join(', ') || 'sin temporada/episodio en el nombre'}).`;
      if (mode !== 'simulacro') return finish(1, message);
    }
    targets.push({ workId, include: new Set(episodesByPath.keys()), titulo: report.ficha?.titulo, episodios: episodesByPath });
  } else {
    targets.push({ workId, include: null, titulo: report.ficha?.titulo, episodios: null });
  }

  if (!targets.length) return finish(1, 'No hay ningún aporte que preparar con esta fuente.');
  step('objetivos', { estado: `${targets.length} aporte(s)` });

  // 5. Por cada objetivo: cuerpo, duplicados, borrador y envío.
  report.aportes = [];
  for (const target of targets) {
    const files = buildFiles(inspection.files, {
      series: isSeries,
      ordering,
      include: target.include,
      episodesByPath: target.episodios
    });
    let payload;
    try {
      payload = buildContributionPayload({
        workId: target.workId,
        kind: 'version',
        source: normalizeSource(torrent.infoHash),
        files,
        technical: buildTechnical({
          resolution: torrent?.quality && torrent.quality !== 'other' ? torrent.quality : 'unknown',
          source: cleanSpace(env.UMBRA_ORIGEN_TECNICO) || 'unknown',
          processing: cleanSpace(env.UMBRA_PROCESADO) || 'unknown',
          evidence: cleanSpace(env.UMBRA_EVIDENCIA) || '',
          audio: audioTracksFrom(torrent?.languages)
        }),
        notes: cleanSpace(env.UMBRA_NOTAS).slice(0, 4000),
        torrentInspectionId: inspection.inspectionId
      });
    } catch (error) {
      report.aportes.push({ work_id: target.workId, error: redact(error?.message || 'cuerpo inválido') });
      continue;
    }
    const entry = { work_id: target.workId, titulo: target.titulo || null, ...describePayload(payload) };
    // Una versión por obra y calidad: dos magnets del mismo 1080p no se aportan.
    const calidad = String(payload.technical?.resolution || 'other');
    const previas = parseWorkQualities(env.UMBRA_OBRAS_PREVIAS);
    const deEstaObra = previas.get(target.workId) || new Set();
    const maxPorObra = Math.max(1, intEnv(env, 'UMBRA_MAX_POR_OBRA', 3));
    if (deEstaObra.has(calidad)) {
      entry.resultado = `omitido: la obra ya tiene ${calidad} en esta tanda`;
      report.aportes.push(entry);
      step('calidad', { estado: `obra ${target.workId}: ${calidad} ya aportada` });
      continue;
    }
    if (deEstaObra.size >= maxPorObra) {
      entry.resultado = `omitido: máximo de ${maxPorObra} versiones por obra`;
      report.aportes.push(entry);
      continue;
    }
    report.aportes.push(entry);
    report.aporte = report.aporte || describePayload(payload);
    step('cuerpo', { estado: `work_id ${target.workId} · ${payload.files.filter(file => !file.excluded).length} archivos incluidos` });

    let duplicate = '';
    try {
      duplicate = await checkDuplicate(fetcher, context, payload);
      entry.duplicado = duplicate || null;
      step('duplicados', { estado: duplicate ? 'duplicado' : 'libre' });
    } catch (error) {
      // Un cero aquí no es fatal: el envío vuelve a comprobarlo.
      entry.duplicado = null;
      report.avisos = [...(report.avisos || []), `No se pudo comprobar duplicados: ${redact(error?.message || 'error')}`];
      step('duplicados', { estado: 'sin comprobar' });
    }
    if (duplicate && mode !== 'simulacro') {
      entry.resultado = 'omitido: duplicado';
      continue;
    }
    if (mode === 'simulacro' || mode === 'descubrir') continue;

    try {
      const created = await createDraft(fetcher, context, payload, { requestKey: uuid() });
      entry.borrador = { id: created.contribution.id, revision: created.contribution.revision };
      report.borrador = entry.borrador;
      step('borrador', { estado: `#${created.contribution.id} · revisión ${created.contribution.revision}` });
      if (mode === 'borrador') { entry.resultado = 'borrador guardado sin enviar'; continue; }
      const submitted = await submitDraft(fetcher, context, created.contribution.id, created.contribution.revision);
      entry.enviado = { id: submitted.id ?? created.contribution.id, estado: submitted.state || 'submitted' };
      report.enviado = entry.enviado;
      entry.resultado = 'enviado a revisión';
      step('envío', { estado: entry.enviado.estado });
    } catch (error) {
      entry.resultado = `error: ${redact(error?.message || 'fallo')}`;
      report.error = entry.resultado;
    }
  }

  const failed = report.aportes.filter(entry => entry.resultado?.startsWith('error'));
  if (failed.length) return finish(1, failed.map(entry => `#${entry.work_id}: ${entry.resultado}`).join(' · '));
  const skipped = report.aportes.filter(entry => entry.resultado?.startsWith('omitido: duplicado'));
  if (skipped.length && skipped.length === report.aportes.length) {
    return finish(1, `El sitio ya tiene esa versión: ${report.aportes.map(entry => entry.duplicado).filter(Boolean).join(' · ') || 'duplicado'}`);
  }
  if (skipped.length) report.avisos = [...(report.avisos || []), `${skipped.length} aporte(s) omitidos por duplicado.`];
  if (mode === 'simulacro') {
    step('fin', { estado: 'simulacro: no se ha escrito nada' });
    return finish(0);
  }
  if (mode === 'borrador') {
    step('fin', { estado: 'borradores guardados sin enviar' });
  }
  return finish(0);
}

/**
 * Lista de magnets: uno por línea, separados por comas o por espacios. Un
 * magnet con espacios en el nombre (`dn`) se mantiene entero.
 */
/** `"834:1080p,834:2160p"` → `Map{834 => Set{'1080p','2160p'}}`. */
export function parseWorkQualities(raw) {
  const map = new Map();
  for (const item of String(raw || '').split(',')) {
    const match = item.trim().match(/^(\d+):([a-z0-9]+)$/i);
    if (!match) continue;
    const id = Number(match[1]);
    if (!map.has(id)) map.set(id, new Set());
    map.get(id).add(match[2].toLowerCase());
  }
  return map;
}

export function serializeWorkQualities(map) {
  const items = [];
  for (const [id, set] of map) for (const calidad of set) items.push(`${id}:${calidad}`);
  return items.join(',');
}

export function magnetList(raw) {
  const items = [];
  for (const line of String(raw || '').split(/[\n\r,;]+/)) {
    let current = '';
    for (const token of line.trim().split(/\s+/).filter(Boolean)) {
      if (/^magnet:\?/i.test(token) || /^[0-9a-f]{40}$/i.test(token) || /^[0-9a-f]{64}$/i.test(token)) {
        if (current) items.push(current);
        current = token;
      } else if (current) {
        current += ` ${token}`;
      }
    }
    if (current) items.push(current);
  }
  return items;
}

/** Solo el hash y el nombre visible de un magnet: nada de trackers ni claves. */
export function describeMagnet(magnet) {
  const raw = String(magnet || '').trim();
  const parsed = normalizeSource(raw);
  let nombre = '';
  try {
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '';
    nombre = new URLSearchParams(query).get('dn') || '';
  } catch { nombre = ''; }
  return { btih: parsed?.identifier || null, nombre: scrub(nombre).slice(0, 120) };
}

/**
 * Aporta una lista de magnets en una sola ejecución (`UMBRA_MAGNETS`, uno por
 * línea), hasta `UMBRA_MAX_APORTES`. Cada magnet se resuelve por separado
 * (ficha, inspección y forma de la fuente) y un fallo no detiene al resto: el
 * informe dice qué entró, qué quedó como borrador y qué se descartó.
 */
export async function runAportesEnLote({
  fetcher, env = process.env, writeFile, log, findTorrentFn, uuid, sleep, now, readFile, exists
} = {}) {
  const deps = { fetcher, writeFile, log, findTorrentFn, uuid, sleep, now };
  const auto = String(env.UMBRA_AUTO || '') === '1' || String(env.UMBRA_MODO || '').toLowerCase() === 'auto';
  // En automático nunca se publica: se crean borradores y los envía la persona.
  const modoHijo = auto ? 'borrador' : String(env.UMBRA_MODO || 'descubrir').toLowerCase();
  const cap = Math.max(1, intEnv(env, 'UMBRA_MAX_APORTES', 15));
  const espera = Math.max(0, intEnv(env, 'UMBRA_ESPERA_MS', 1500));
  const report = {
    generado: new Date((now ? now() : Date.now())).toISOString(),
    modo: 'lote',
    maximo: cap,
    maximo_por_obra: Math.max(1, intEnv(env, 'UMBRA_MAX_POR_OBRA', 3)),
    anios: yearRange(env),
    resultados: []
  };
  // Una versión por obra y calidad: se acumula entre aportes de la tanda.
  const porObra = new Map();
  const finish = (code, error) => {
    if (error) report.error = error;
    const path = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json').trim() || 'umbra-aportar-api.json';
    writeFile?.(path, JSON.stringify(report, null, 2));
    const bien = report.resultados.filter(item => item.exitCode === 0).length;
    log?.(`\nTanda: ${bien}/${report.resultados.length} sin errores · ${report.resultados.filter(item => item.veraz === undefined && item.borrador).length} borrador(es) · ${report.resultados.filter(item => item.enviado).length} enviado(s)`);
    return { exitCode: code, report, error };
  };

  // Los trabajos salen de la cola (aportes.txt) y, si se indican, de los
  // magnets sueltos. Sin magnet, el aportador busca la fuente del título.
  const jobs = [];
  const colaPath = String(env.UMBRA_COLA || 'aportes.txt').trim();
  let colaTexto = '';
  if (colaPath) {
    try {
      colaTexto = (readFile || (path => existsSync(path) ? readFileSync(path, 'utf8') : ''))(colaPath) || '';
    } catch { colaTexto = ''; }
  }
  if (colaTexto.trim()) {
    report.cola = colaPath;
    for (const entry of parseQueue(colaTexto)) {
      if (!yearInRange(entry.anio ?? env.UMBRA_ANIO, env)) {
        report.resultados.push({
          linea: entry.linea,
          titulo: entry.titulo,
          exitCode: 0,
          omitido: `año ${entry.anio} fuera de ${yearRange(env).min}-${yearRange(env).max}`,
          error: null
        });
        continue;
      }
      jobs.push({ origen: 'cola', linea: entry.linea, titulo: entry.titulo, anio: entry.anio, magnet: entry.magnet, calidad: entry.calidad });
    }
  }
  for (const magnet of magnetList(env.UMBRA_MAGNETS || env.UMBRA_MAGNET || '')) {
    const etiqueta = describeMagnet(magnet);
    const pista = releaseTitle(etiqueta.nombre);
    jobs.push({ origen: 'magnet', titulo: pista.titulo || '', anio: pista.anio, magnet, calidad: null });
  }
  // Modo automático: si la cola no llena la tanda, la completa con los
  // catálogos populares, sin repetir lo ya aportado en ejecuciones anteriores.
  const estadoPath = String(env.UMBRA_ESTADO || AUTO_STATE).trim();
  const hechas = readAutoState((readFile || (path => existsSync(path) ? readFileSync(path, 'utf8') : ''))(estadoPath));
  if (auto && jobs.length < cap) {
    const usadas = new Set(jobs.map(job => `${String(job.titulo).toLowerCase()}|${job.anio || ''}`));
    let candidatas = [];
    try {
      candidatas = await autoCandidates(fetcher, env, { exclude: new Set([...hechas, ...usadas]), limit: cap - jobs.length });
    } catch (error) {
      report.avisos = [...(report.avisos || []), `No se pudieron leer los catálogos populares: ${scrub(error?.message || 'error')}`];
    }
    for (const candidata of candidatas) {
      jobs.push({ origen: 'auto', titulo: candidata.titulo, anio: candidata.anio, magnet: null, calidad: null, clave: candidata.clave });
    }
    report.auto = { fuente: 'cinemeta', candidatas: candidatas.length, ya_hechas: hechas.size, estado: estadoPath };
  }
  if (!jobs.length) {
    const aviso = auto
      ? 'No hay nada nuevo que aportar: los catálogos populares no traen títulos pendientes.'
      : 'No hay nada que aportar: edita aportes.txt (una línea por título) o indica un magnet en «magnets».';
    report.vacio = true;
    log?.(`\n${aviso}`);
    return finish(0);
  }

  // Sin repetidos: mismo BTIH, o mismo título y año cuando no hay magnet.
  const vistos = new Set();
  const unicos = [];
  for (const job of jobs) {
    const clave = job.magnet ? `b:${describeMagnet(job.magnet).btih}` : `t:${String(job.titulo).toLowerCase()}|${job.anio || ''}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    unicos.push(job);
  }
  report.pedidos = unicos.length;

  for (const job of unicos.slice(0, cap)) {
    const etiqueta = job.magnet ? describeMagnet(job.magnet) : { btih: null, nombre: '' };
    // La calidad solo se fija cuando la dice el magnet o la cola; si la fuente
    // se busca, la pone el buscador y no hay que inventarla.
    const calidad = String(job.calidad || (job.magnet ? qualityFromName(etiqueta.nombre) : '') || '').toLowerCase();
    let capturado = null;
    let result;
    const titulo = job.titulo || env.UMBRA_TITULO || '';
    const anio = job.anio ? String(job.anio) : (env.UMBRA_ANIO || '');
    try {
      result = await runAportarApi({
        ...deps,
        env: {
          ...env,
          UMBRA_MAGNET: job.magnet || '',
          UMBRA_MAGNETS: '',
          UMBRA_MODO: modoHijo,
          UMBRA_AUTO: '',
          UMBRA_MAX_APORTES: '1',
          UMBRA_REPORTE: '',
          UMBRA_TITULO: titulo,
          UMBRA_ANIO: anio,
          ...(calidad ? { UMBRA_CALIDAD: calidad } : {}),
          UMBRA_OBRAS_PREVIAS: serializeWorkQualities(porObra)
        },
        writeFile: (path, content) => { capturado = content; },
        log: () => {}
      });
    } catch (error) {
      result = { exitCode: 1, error: scrub(error?.message || 'fallo inesperado'), report: {} };
    }
    let interno = {};
    try { interno = capturado ? JSON.parse(capturado) : (result.report || {}); } catch { interno = result.report || {}; }
    for (const item of interno.aportes || []) {
      const clave = String(item?.imagen?.resolucion || '').toLowerCase();
      if (!clave || String(item?.resultado || '').startsWith('error')) continue;
      if (!porObra.has(item.work_id)) porObra.set(item.work_id, new Set());
      porObra.get(item.work_id).add(clave);
    }
    report.resultados.push({
      linea: job.linea ?? null,
      magnet: job.magnet ? etiqueta : null,
      titulo_pedido: titulo || null,
      anio_pedido: anio || null,
      exitCode: result.exitCode,
      modo: interno.modo,
      ficha: interno.ficha || null,
      pack: interno.pack ? { modo: interno.pack.modo, videos: interno.pack.videos, grupos: interno.pack.grupos } : null,
      borrador: interno.borrador || null,
      enviado: interno.enviado || null,
      omitido: (interno.aportes || []).map(item => item?.resultado || '').find(texto => texto.startsWith('omitido')) || null,
      error: result.error ? scrub(result.error) : null
    });
    log?.(`· ${job.titulo || etiqueta.nombre || etiqueta.btih}: ${result.exitCode === 0 ? 'ok' : 'error'}${result.error ? ` — ${scrub(result.error)}` : ''}`);
    if (espera && report.resultados.length < Math.min(cap, unicos.length)) await (deps.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms))))(espera);
  }
  report.obras = [...porObra].map(([id, set]) => ({ work_id: id, calidades: [...set].sort() }));
  if (auto) {
    const nuevas = new Set(hechas);
    for (const item of report.resultados) {
      if (item.exitCode !== 0 || !item.borrador) continue;
      nuevas.add(`${String(item.titulo_pedido || '').toLowerCase()}|${item.anio_pedido || ''}`);
    }
    try {
      writeFile?.(estadoPath, writeAutoState(nuevas));
      report.auto = { ...(report.auto || {}), pendientes: nuevas.size };
    } catch { /* el estado es una ayuda, no un requisito */ }
  }
  const errores = report.resultados.filter(item => item.exitCode !== 0);
  return finish(errores.length ? 1 : 0, errores.length ? `${errores.length} de ${report.resultados.length} aportes fallaron` : undefined);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cola = String(process.env.UMBRA_COLA || 'aportes.txt').trim();
  const hayCola = Boolean(cola) && existsSync(cola) && readFileSync(cola, 'utf8').trim().length > 0;
  const modoAuto = String(process.env.UMBRA_MODO || '').trim().toLowerCase() === 'auto';
  const enLote = modoAuto || Boolean(String(process.env.UMBRA_MAGNETS || '').trim()) || hayCola;
  const result = enLote
    ? await runAportesEnLote({ log: message => console.log(message) })
    : await runAportarApi({ log: message => console.log(message) });
  if (result.error) console.error(`\n::error::${result.error}`);
  console.log(`\nInforme: ${process.env.UMBRA_REPORTE || 'umbra-aportar-api.json'}`);
  process.exit(result.exitCode);
}
