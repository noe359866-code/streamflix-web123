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
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runtimeFetch } from '../addon/compat.js';
import {
  API, buildContributionPayload, buildFiles, buildTechnical, checkDuplicate, createDraft, describePayload,
  inspectSource, loadWork, normalizeSource, searchWorks, submitDraft
} from '../addon/umbra-api.js';
import {
  DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, detectSession, findCsrfToken, looksLikeLogin, normalizeUmbraBase,
  redactSecrets, safeUrlForReport, sanitizeCookie
} from '../addon/umbra-aportar.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
import { rankTorrents } from '../addon/umbra-aportar.js';

const MODES = ['descubrir', 'simulacro', 'borrador', 'publicar'];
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
    filters: { languages, qualities: listEnv(env, 'UMBRA_CALIDADES'), manual: true }
  };
}

/** Busca el torrent con el mismo motor que el buscador del addon. */
async function findTorrent(fetcher, env) {
  const manual = torrentFromMagnet(env);
  if (manual) return manual;
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  const qualities = listEnv(env, 'UMBRA_CALIDADES');
  const input = {
    name: cleanSpace(env.UMBRA_TITULO),
    type: String(env.UMBRA_TIPO || 'auto').trim().toLowerCase(),
    imdbId: cleanSpace(env.UMBRA_IMDB) || null,
    tmdbId: intEnv(env, 'UMBRA_TMDB', null),
    nameYear: intEnv(env, 'UMBRA_ANIO', null),
    season: intEnv(env, 'UMBRA_TEMPORADA', 1),
    episode: intEnv(env, 'UMBRA_EPISODIO', 1)
  };
  if (!input.name && !input.imdbId && !input.tmdbId) throw new Error('Indica UMBRA_TITULO, UMBRA_IMDB o UMBRA_TMDB.');
  const result = await searchWebTorrents(input, fetcher, {
    env,
    ...(languages.length ? { languages } : {})
  });
  let payload;
  try { payload = JSON.parse(result.body); } catch { throw new Error('El buscador del addon devolvió una respuesta ilegible.'); }
  const ranked = rankTorrents(payload?.torrents || [], {
    title: input.name,
    languages,
    qualities,
    requireLanguage: String(env.UMBRA_PERMITIR_SIN_IDIOMA || '').trim() !== '1'
  });
  if (!ranked.length) throw new Error('No hay torrents que cumplan los filtros de idioma y calidad.');
  return { torrent: ranked[0], candidates: ranked.length, filters: { languages, qualities } };
}

/**
 * Flujo completo con dependencias inyectadas. No hay sorpresas: en `descubrir`
 * y `simulacro` no se hace ninguna petición de escritura.
 */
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

  let workId = intEnv(env, 'UMBRA_WORK_ID', null);
  try {
    if (workId) {
      const detail = await loadWork(fetcher, context, workId);
      report.ficha = { work_id: workId, titulo: detail.work.title, tipo: detail.work.kind, origen: 'UMBRA_WORK_ID' };
    } else {
      const query = cleanSpace(env.UMBRA_TITULO) || (torrent?.name ? cleanSpace(torrent.name).split(/[.\s]/)[0] : '');
      if (!query) throw new Error('Indica UMBRA_WORK_ID o UMBRA_TITULO para localizar la ficha.');
      const search = await searchWorks(fetcher, context, { query });
      const scored = search.results
        .map(work => ({ work, score: scoreWork(work, { titulo: env.UMBRA_TITULO || query, anio: env.UMBRA_ANIO, imdb: env.UMBRA_IMDB, tmdb: env.UMBRA_TMDB }) }))
        .sort((a, b) => b.score - a.score);
      report.ficha = {
        candidatas: search.results.slice(0, 5).map(work => ({ work_id: work.id, titulo: work.title, anio: work.year, tipo: work.kind })),
        avisos: search.warnings
      };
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

  // 4. Cuerpo del aporte.
  const isSeries = String(report.ficha?.tipo || '').toLowerCase() === 'series';
  const files = buildFiles(inspection.files, {
    series: isSeries,
    ordering: String(env.UMBRA_ORDEN || 'aired').trim() || 'aired'
  });
  const payload = buildContributionPayload({
    workId,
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
  report.aporte = describePayload(payload);
  step('cuerpo', { estado: `${payload.files.filter(file => !file.excluded).length} archivos incluidos` });

  // 5. Aviso de duplicado (misma comprobación que hace el asistente).
  try {
    const duplicate = await checkDuplicate(fetcher, context, payload);
    report.duplicado = duplicate || null;
    step('duplicados', { estado: duplicate ? 'duplicado' : 'libre' });
    if (duplicate) return finish(1, `El sitio ya tiene una versión con esta fuente: ${duplicate}`);
  } catch (error) {
    // Un cero aquí no es fatal: el envío vuelve a comprobarlo.
    report.duplicado = null;
    report.avisos = [...(report.avisos || []), `No se pudo comprobar duplicados: ${redact(error?.message || 'error')}`];
    step('duplicados', { estado: 'sin comprobar' });
  }

  if (mode === 'simulacro') {
    step('fin', { estado: 'simulacro: no se ha escrito nada' });
    return finish(0);
  }

  // 6. Crear el borrador (y, si el modo lo pide, enviarlo a revisión).
  const requestKey = uuid();
  let contribution;
  try {
    const created = await createDraft(fetcher, context, payload, { requestKey });
    contribution = created.contribution;
    report.borrador = { id: contribution.id, revision: contribution.revision, replayed: created.replayed };
    step('borrador', { estado: `#${contribution.id} · revisión ${contribution.revision}` });
  } catch (error) {
    return finish(1, `No se pudo crear el borrador: ${error?.message || 'error'}`);
  }
  if (mode === 'borrador') {
    step('fin', { estado: `borrador #${contribution.id} guardado sin enviar` });
    return finish(0);
  }
  try {
    const submitted = await submitDraft(fetcher, context, contribution.id, contribution.revision);
    report.enviado = { id: submitted.id ?? contribution.id, estado: submitted.state || 'submitted', revision: submitted.revision };
    step('envío', { estado: report.enviado.estado });
  } catch (error) {
    return finish(1, `El borrador #${contribution.id} quedó creado pero no se pudo enviar: ${error?.message || 'error'}. Revísalo en /aportes.`);
  }
  return finish(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await runAportarApi({ log: message => console.log(message) });
  if (result.error) console.error(`\n::error::${result.error}`);
  console.log(`\nInforme: ${process.env.UMBRA_REPORTE || 'umbra-aportar-api.json'}`);
  process.exit(result.exitCode);
}
