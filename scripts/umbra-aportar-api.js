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
import { createHash, randomUUID } from 'node:crypto';
import { runtimeFetch } from '../addon/compat.js';
import {
  API, QUALITY_VALUES, apiRequest, buildContributionPayload, buildFiles, buildTechnical, checkDuplicate, createDraft, describePayload,
  draftPayload, inspectSource, loadWork, mapSeriesFiles, normalizeSource, planPack, qualityFromName, releaseTitle, searchWorks, selectWork,
  setTechnical, submitDraft, technicalLabels, updateDraft
} from '../addon/umbra-api.js';
import { deducirOrigen, deducirProcesado, normalizarOrigen } from '../addon/umbra-release.js';
import {
  DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, detectSession, findCsrfToken, looksLikeLogin, normalizeUmbraBase,
  redactSecrets, safeUrlForReport, sanitizeCookie
} from '../addon/umbra-aportar.js';
import { getCinemetaCatalog } from '../addon/catalog.js';
import { LANGUAGE_BADGES, languagesOf } from '../addon/languages.js';
import { sameWorkTitle, searchWebTorrents, splitNameYear } from '../addon/web-torrents.js';
import { rankTorrents } from '../addon/umbra-aportar.js';

// `auto` elige títulos y deja borradores; `auto-publicar` hace lo mismo pero
// además los envía a revisión (antes hay que quererlo de verdad).
const MODES = ['descubrir', 'simulacro', 'borrador', 'publicar', 'auto', 'auto-publicar', 'borradores'];
// Rutas candidatas para listar los aportes propios: se usa la primera que
// devuelva una lista. El contrato de escritura ya se conoce; el de lectura no
// está confirmado, así que se prueban las variantes habituales.
const DRAFT_LISTS = [
  { path: '/api/aportes', query: { estado: 'borrador', page: 1 } },
  { path: '/api/aportes', query: { status: 'draft', page: 1 } },
  { path: '/api/aportes', query: { mine: 1, page: 1 } },
  { path: '/api/aportes/mios', query: { estado: 'borrador' } }
];
const AUTO_SOURCES = [['movie', 'cm_top'], ['series', 'cm_top'], ['movie', 'cm_featured'], ['series', 'cm_featured']];
// Tope de páginas por lista en una tanda. Cinemeta sirve unas 50 fichas por
// página, así que son unas 2.000 por lista: de sobra para muchas tandas.
const AUTO_PAGINAS = 40;
// Avance cuando una página falla y aún no se sabe cuántas fichas trae cada una.
const AUTO_SALTO = 50;
const AUTO_STATE = '.umbra-estado.json';
// Cuántos aportes por tanda, editable sin tocar el workflow.
const TANDA_FILE = '.umbra-cantidad';
// Lo que hoy no se puede aportar (sin release en español, sin ficha…) se vuelve
// a mirar a los 7 días. Sin esta espera, los primeros títulos del catálogo
// popular ocuparían todas las tandas y nunca se llegaría a los demás.
const REINTENTO_MS = 7 * 86_400_000;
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

/**
 * Idioma detectado en el release → código de audio de UMBRA. Allí `es` es el
 * español latino (el asistente convierte `es-419` en `es`, con la bandera de
 * México) y el castellano es `es-ES`. «Español» a secas va como castellano, que es
 * lo que significa en las webs de España; los latinos suelen decirlo.
 */
const AUDIO_CODES = {
  latino: 'es', castellano: 'es-ES', espanol: 'es-ES', ingles: 'en', frances: 'fr', aleman: 'de', italiano: 'it',
  portugues: 'pt', 'portugues-br': 'pt-BR', japones: 'ja', coreano: 'ko', chino: 'zh', ruso: 'ru', arabe: 'ar',
  hindi: 'hi', turco: 'tr', polaco: 'pl', tailandes: 'th', sueco: 'sv', danes: 'da', noruego: 'no', finlandes: 'fi'
};
const SESION_RENOVADA = 'UMBRA ha cambiado el identificador de la sesión durante la ejecución: la cookie guardada en UMBRA_COOKIE puede no valer en la próxima. Cópiala de nuevo.';
// Lo de los 7 días y el cambio de identificador lo dice https://umbra-lat.org/legal/cookies
const SESION_CADUCADA = 'La cookie no tiene sesión activa. UMBRA cierra cada sesión a los 7 días como máximo y cambia su identificador cada cierto tiempo, también cuando la usas en tu navegador. Entra en una ventana de incógnito, copia la cookie en UMBRA_COOKIE y cierra la ventana sin cerrar sesión.';

const cleanSpace = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const listEnv = (env, name) => String(env[name] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
const intEnv = (env, name, fallback = null, min = 1) => {
  const raw = String(env[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min ? value : fallback;
};

const idsDeIdioma = languages => (Array.isArray(languages) ? languages : []).map(item => cleanSpace(item?.id || item?.label || item).toLowerCase());
/** El release dice «Español» y no si es latino o castellano. */
const sinVariante = ids => ids.includes('espanol') && !ids.includes('latino') && !ids.includes('castellano');

/**
 * Pistas de audio que declara el release: todas, como pide el asistente. Si no
 * declara ninguna va `unknown`; nunca se supone que sea español.
 */
export function audioTracksFrom(languages) {
  const ids = idsDeIdioma(languages);
  // «Español» a secas no añade una pista si el release ya dice cuál es.
  const codes = new Set(ids.filter(id => id !== 'espanol' || sinVariante(ids)).map(id => AUDIO_CODES[id]).filter(Boolean));
  return [...(codes.size ? codes : ['unknown'])].map(language => ({ language }));
}

/** Un «no se puede aportar» esperable, para distinguirlo de una avería. */
const sinAporte = (motivo, mensaje) => Object.assign(new Error(mensaje), { motivo });

/** Fallos del sitio que valen para toda la tanda: los demás títulos acabarían igual. */
// Cloudflare puede pedir verificación (reto) sin que la sesión esté muerta. No
// se intenta resolver el reto: se reconoce, se informa y se para.
const CF_CHALLENGE = /just a moment|attention required|cf-mitigated|challenge-platform|__cf_chl|cf_chl_|Verifica(?:ndo|ción) (?:que|de) (?:eres|navegador)/i;

const motivoDe = error => (error?.session ? 'sesion' : error?.status === 429 ? 'limite' : '');

/**
 * Peticiones a UMBRA con la cookie al día. El sitio cambia cada cierto tiempo el
 * identificador de sesión y lo entrega en `Set-Cookie`: como un navegador, se
 * adopta el nuevo. Solo para UMBRA: el buscador usa el `fetcher` sin cookie.
 */
function conSesion(fetcher, cookies, alCambiar) {
  return async (url, options = {}) => {
    const Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetcher(url, { ...options, headers: { ...options.headers, Cookie } });
    // Sin sesión también manda una, pero es la de un visitante.
    if (response?.status === 401 || (response?.status >= 300 && response?.status < 400)) return response;
    for (const linea of response?.headers?.getSetCookie?.() || []) {
      const [, name, value] = linea.match(/^\s*([^=;\s]+)=([^;]+)/) || [];
      if (!cookies.has(name) || cookies.get(name) === value) continue;
      cookies.set(name, value);
      alCambiar();
    }
    return response;
  };
}

/** Mismo título, admitiendo el año pegado («Dune (2021)») o propio («Blade Runner 2049»). */
const mismoTitulo = (titulo, buscado) => [buscado, splitNameYear(buscado).title].some(nombre => sameWorkTitle(titulo, nombre));

const tipoDe = kind => ({ movie: 'movie', series: 'series', tv: 'series' })[String(kind || '').toLowerCase()] || null;

/** `«Dune» (2021, tt1160419) · «Dune» (1984, tt0087182)` para los mensajes. */
const listar = obras => obras.slice(0, 4)
  .map(({ titulo, datos }) => `«${titulo}» (${datos.filter(Boolean).join(', ')})`).join(' · ');

/**
 * Ficha de UMBRA que corresponde a la obra. Un aporte en la ficha equivocada es
 * peor que ninguno: un ID o un tipo distintos, o más de un año de diferencia,
 * descartan. El catálogo titula en español, así que también cuenta el título
 * original («Home Alone» → «Mi pobre angelito»). Si tampoco coincide, vale la
 * única obra de ese mismo año.
 *
 * Devuelve `{ work, por, nueva }` con el criterio usado (`id`, `titulo` o `anio`),
 * o `{ work: null, error }`. `nueva`: UMBRA aún no la tiene y hay que elegirla
 * con `selectWork`; por el año solo, nunca.
 */
export function pickWork(results, { titulo, anio = null, tipo = null, imdb = null, tmdb = null }) {
  const mismoId = work => {
    const id = String(work.external_id || '').toLowerCase();
    if (/^tt\d+$/.test(id)) return imdb ? id === String(imdb).toLowerCase() : null;
    if (/^\d+$/.test(id)) return tmdb ? id === String(tmdb) : null;
    return null;
  };
  const distancia = work => (anio && Number(work.year) ? Math.abs(Number(work.year) - Number(anio)) : null);
  const posible = work => mismoId(work) !== false
    && !(tipo && tipoDe(work.kind || work.media_type) && tipoDe(work.kind || work.media_type) !== tipo)
    && !(distancia(work) > 1);
  const mismoNombre = work => [work.title, work.original_title].some(nombre => nombre && mismoTitulo(nombre, titulo));
  const criterios = [
    ['id', work => mismoId(work) === true],
    ['titulo', work => posible(work) && mismoNombre(work) && distancia(work) === 0],
    ['titulo', work => posible(work) && mismoNombre(work)],
    ['anio', work => posible(work) && distancia(work) === 0]
  ];
  const nombrar = works => listar(works.map(work => ({ titulo: work.title, datos: [work.year, work.external_id] })));
  for (const [por, coincide] of criterios) {
    const grupo = results.filter(coincide);
    if (!grupo.length) continue;
    // Las propuestas externas (TMDB/Cinemeta) llegan sin `work_id`.
    const fichas = grupo.filter(work => Number(work.work_id) > 0);
    const nueva = !fichas.length;
    if (por === 'anio' && (nueva || grupo.length > 1)) continue;
    const posibles = nueva ? grupo : fichas;
    // El mismo ID en TMDB y en Cinemeta es la misma obra.
    if (posibles.length === 1 || (nueva && por === 'id')) return { work: posibles[0], por, nueva };
    return { work: null, error: `Varias ${nueva ? 'obras' : 'fichas de UMBRA'} encajan con «${titulo}»: ${nombrar(posibles)}. Indica el año o fija UMBRA_WORK_ID.` };
  }
  return {
    work: null,
    error: `No hay una ficha de UMBRA que coincida con «${titulo}»${anio ? ` (${anio})` : ''}.${results.length ? ` La búsqueda devuelve: ${nombrar(results)}.` : ''}`
  };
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
 *
 * Se pasan páginas hasta llenar la tanda: con solo la primera, en unos días
 * todo estaba hecho o en espera y no quedaba nada que aportar. Se avanza por
 * rondas (una página de cada lista) para mezclar películas y series, de lo más
 * popular a lo menos.
 *
 * Conserva el ID de IMDb de cada ficha: el catálogo y el índice de búsqueda de
 * Cinemeta no siempre usan el mismo nombre («En nombre de otro» se busca como
 * «Proxies») y hay estrenos homónimos, así que por nombre se perderían.
 */
export async function autoCandidates(fetcher, env, { exclude = new Set(), limit = 15, paginas = AUTO_PAGINAS } = {}) {
  const vistos = new Set(exclude);
  const out = [];
  let listas = AUTO_SOURCES.map(([type, id]) => ({ type, id, skip: 0, salto: AUTO_SALTO, fallos: 0, ids: new Set() }));
  for (let pagina = 0; pagina < paginas && listas.length && out.length < limit; pagina++) {
    const siguen = [];
    for (const lista of listas) {
      if (out.length >= limit) break;
      let items;
      try {
        items = await getCinemetaCatalog(lista.type, lista.id, lista.skip, fetcher);
      } catch {
        // Una página puede fallar sola (las series traen todos sus episodios y
        // pesan mucho): se salta. Dos seguidas ya es la lista, y se deja.
        lista.fallos += 1;
        lista.skip += lista.salto;
        if (lista.fallos < 2) siguen.push(lista);
        continue;
      }
      lista.fallos = 0;
      // Vacía o repetida: se acabó la lista.
      if (!items.some(item => !lista.ids.has(item.id))) continue;
      for (const item of items) lista.ids.add(item.id);
      lista.salto = items.length;
      lista.skip += items.length;
      siguen.push(lista);
      for (const item of items) {
        if (out.length >= limit) break;
        const titulo = cleanSpace(item?.name);
        // `getCinemetaCatalog` devuelve el año como `releaseInfo`.
        const anio = Number(String(item?.releaseInfo || item?.year || '').match(/(?:19|20)\d{2}/)?.[0]) || null;
        if (!titulo || !yearInRange(anio, env)) continue;
        const clave = `${titulo.toLowerCase()}|${anio || ''}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        out.push({ titulo, anio, clave, tipo: lista.type, imdb: item.id });
      }
    }
    listas = siguen;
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

/** Títulos aplazados que todavía no toca reintentar: `Map{clave => fecha}`. */
export function readDeferred(text, now = Date.now()) {
  try {
    const entradas = Object.entries(JSON.parse(String(text || '{}'))?.aplazadas || {});
    return new Map(entradas.filter(([, fecha]) => now - Date.parse(fecha) < REINTENTO_MS));
  } catch {
    return new Map();
  }
}

export function writeAutoState(hechas, aplazadas = new Map(), pendientes = []) {
  return JSON.stringify({
    actualizado: new Date().toISOString(),
    hechas: [...hechas].slice(-4000),
    aplazadas: Object.fromEntries([...aplazadas].slice(-4000)),
    // Borradores creados y no enviados: se envían en la siguiente tanda por id,
    // sin depender de que exista una ruta para listarlos.
    pendientes: pendientes.filter(item => Number(item?.id) > 0).slice(-200)
  }, null, 1);
}

/** Lectura de `.umbra-enviar`: una línea por borrador, `id [revision]` o `id,revision`. */
export function readPendingIds(text) {
  const ids = [];
  for (const linea of String(text || '').split(/\r?\n/)) {
    const limpia = linea.replace(/#.*/, '').trim();
    if (!limpia) continue;
    const [id, revision] = limpia.split(/[\s,;]+/);
    const numero = Number(id);
    if (!Number.isSafeInteger(numero) || numero <= 0) continue;
    ids.push({ id: numero, revision: Number(revision) || 1 });
  }
  return ids;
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
 * para aportar un release concreto que ya se conoce. `UMBRA_IDIOMAS` es un
 * filtro, no lo que trae este magnet: solo se toma como suyo si dice uno.
 */
export function torrentFromMagnet(env) {
  const raw = cleanSpace(env.UMBRA_MAGNET);
  if (!raw) return null;
  const parsed = normalizeSource(raw);
  if (!parsed) throw new Error('UMBRA_MAGNET debe ser un magnet o un BTIH de 40 caracteres.');
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  return {
    torrent: {
      name: cleanSpace(env.UMBRA_NOMBRE) || describeMagnet(raw).nombre || parsed.identifier,
      infoHash: parsed.identifier,
      quality: cleanSpace(env.UMBRA_CALIDAD).toLowerCase() || 'unknown',
      languages: languages.length === 1 ? [{ label: languages[0] }] : []
    },
    candidates: 1,
    filters: { languages, qualities: qualitiesEnv(env), manual: true }
  };
}

/**
 * Busca el torrent con el mismo motor que el buscador del addon.
 *
 * Con `UMBRA_IMDB` la obra es exacta. Por nombre, el buscador nunca elige una
 * parecida en silencio: si no la encuentra o hay varias, el error las lista.
 *
 * El idioma declarado es obligatorio. Los seeders mínimos se relajan si nada los
 * cumple (las webs en español no los publican), y un release que no declara
 * idioma solo entra con `UMBRA_PERMITIR_SIN_IDIOMA=1` y en último lugar. Lo que
 * se relaja queda dicho en `filters`.
 */
export async function findTorrent(fetcher, env, search = searchWebTorrents) {
  const manual = torrentFromMagnet(env);
  if (manual) return manual;
  const languages = listEnv(env, 'UMBRA_IDIOMAS');
  const qualities = qualitiesEnv(env);
  const minSeeders = intEnv(env, 'UMBRA_MIN_SEEDERS', 5, 0);
  const permitirSinIdioma = String(env.UMBRA_PERMITIR_SIN_IDIOMA || '').trim() === '1';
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

  // El motor descarta lo que no declare un idioma pedido; `unknown` es su
  // etiqueta para los releases que no dicen ninguno.
  const pedidos = permitirSinIdioma ? [...languages, 'unknown'] : languages;
  const consultar = async consulta => {
    let respuesta;
    try {
      respuesta = await search(consulta, fetcher, { env, ...(languages.length ? { languages: pedidos } : {}) });
    } catch (error) {
      // Un proveedor que devuelve un cuerpo enorme no es una avería del bot ni
      // del título: cuenta como «sin fuente» y se reintenta en otra tanda.
      if (/demasiado grande|INVALID_RESPONSE/i.test(String(error?.message || ''))) {
        throw sinAporte('sin_fuente', `El buscador falló en «${consulta.name || consulta.imdbId}»: ${error.message}`);
      }
      throw error;
    }
    try { return JSON.parse(respuesta.body) || {}; } catch { throw new Error('El buscador del addon devolvió una respuesta ilegible.'); }
  };
  const listarObras = items => listar(items.map(item => ({ titulo: item.name, datos: [item.year, item.imdbId] })));

  let payload;
  try {
    payload = await consultar(input);
  } catch (error) {
    if (error?.code !== 'TITLE_NOT_FOUND') throw error;
    // El buscador exige el año exacto y un estreno puede constar con uno de
    // diferencia. Solo vale el mismo título: más lejos ya es otra versión.
    const candidatas = error.extra?.candidates || [];
    const cercanas = candidatas.filter(item => input.nameYear && mismoTitulo(item.name, input.name) && Math.abs(item.year - input.nameYear) <= 1);
    if (cercanas.length !== 1) throw sinAporte('sin_obra', `${error.message}${candidatas.length ? ` Cinemeta devuelve: ${listarObras(candidatas)}.` : ''}`);
    payload = await consultar({ ...input, imdbId: cercanas[0].imdbId, type: cercanas[0].type });
  }
  if (payload.status === 'choose') {
    throw sinAporte('sin_obra', `Varias obras se llaman «${input.name}»: ${listarObras(payload.candidates || [])}. ${input.nameYear ? 'Aporta el magnet de la que quieras.' : 'Indica el año.'}`);
  }
  if (payload.ok === false) throw new Error(String(payload.error || 'El buscador no pudo consultar ninguna fuente.'));

  const torrents = Array.isArray(payload.torrents) ? payload.torrents : [];
  if (!torrents.length) {
    const { succeeded = 0, failed = 0 } = payload.stats || {};
    throw sinAporte('sin_fuente', `El buscador no devolvió ningún torrent${languages.length ? ` en ${languages.join('/')}` : ''} (fuentes: ${succeeded} respondieron, ${failed} fallaron).`);
  }
  const pasadas = [
    { requireLanguage: true, minSeeders, allowUnknownSeeders: false },
    { requireLanguage: true, minSeeders: 0, allowUnknownSeeders: true, relajado: 'sin mínimo de seeders' },
    ...(permitirSinIdioma ? [{ requireLanguage: false, minSeeders: 0, allowUnknownSeeders: true, relajado: 'idioma sin confirmar' }] : [])
  ];
  let rejected = [];
  let reserva = null;
  for (const { relajado = null, ...filtro } of pasadas) {
    // Un release sin idioma confirmado no le gana a otro que sí lo declara.
    if (reserva && !filtro.requireLanguage) break;
    const ranked = rankTorrents(torrents, { languages, qualities, ...filtro, max: 20 });
    if (ranked.chosen.length) {
      const { work } = payload;
      // UMBRA no deja enviar un aporte sin origen: se prefiere el que lo dice.
      const conOrigen = ranked.chosen.find(item => deducirOrigen([], item.name));
      const eleccion = {
        torrent: conOrigen || ranked.chosen[0],
        candidates: ranked.chosen.length,
        ...(work ? { obra: { titulo: work.name, anio: work.year, tipo: work.type, imdb: work.imdbId, tmdb: work.tmdbId } } : {}),
        filters: {
          languages,
          qualities,
          minSeeders: filtro.minSeeders,
          idioma_exigido: filtro.requireLanguage,
          relajado,
          idioma_confirmado: filtro.requireLanguage && languages.length > 0
        }
      };
      if (conOrigen) return eleccion;
      reserva ||= eleccion;
    }
    rejected = ranked.rejected;
  }
  if (reserva) return reserva;
  const razones = [...new Set(rejected.map(item => item.reason))].slice(0, 4).join(' · ');
  throw sinAporte('sin_fuente', `Ningún torrent encaja (${torrents.length} encontrados): ${razones}.`);
}

/**
 * ¿La cookie sigue viva? Un 401 en un título puede ser puntual; antes de parar
 * la tanda se le pregunta a `/api/sesion` (es la misma comprobación que al abrir).
 */
async function sesionViva(env, fetcher) {
  const pares = String(env.UMBRA_COOKIE || '').split(';').map(parte => parte.trim()).filter(Boolean);
  if (!pares.length) return 0;
  try {
    const base = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim());
    if (!base) return 0;
    const respuesta = await fetcher(new URL('/api/sesion', base).href, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json', Cookie: pares.join('; '), 'User-Agent': String(env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT) },
      signal: AbortSignal.timeout(20_000)
    });
    return Number(respuesta?.status) || 0;
  } catch {
    return 0;
  }
}

/**
 * Cuántos aportes hace la tanda, configurable desde el repositorio.
 *
 * Sin formulario y sin variables obligatorias: si existe `.umbra-cantidad` (o el
 * archivo que diga `UMBRA_TANDA_ARCHIVO`) con un número, manda ese número. Si no,
 * `UMBRA_MAX_APORTES`; y si tampoco, 150.
 */
export function cantidadDeTanda(env, readFile) {
  const ruta = String(env.UMBRA_TANDA_ARCHIVO ?? TANDA_FILE).trim();
  if (!ruta) return null;
  let texto = '';
  try { texto = (readFile ? readFile(ruta) : (existsSync(ruta) ? readFileSync(ruta, 'utf8') : '')) || ''; } catch { texto = ''; }
  const linea = String(texto).split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).find(l => /^\d+$/.test(l));
  const n = Number(linea);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, 1000) : null;
}

/**
 * Lista los aportes propios y envía a revisión los que están en borrador.
 * Devuelve `{ encontrados, enviados, fallos, motivo }`; `motivo` solo se rellena
 * cuando no hubo forma de listar (con `tolerante` el que llama decide ignorarlo).
 */
export async function enviarBorradoresPendientes(fetcher, context, report, { tolerante = false, log = () => {}, ids = [], paginas = 5 } = {}) {
  const conocidos = Array.isArray(ids) ? ids.filter(item => Number.isSafeInteger(Number(item?.id)) && Number(item.id) > 0) : [];
  const enviados = [];
  report.borradores = { encontrados: 0, enviados };

  const enviar = async (id, revisionSugerida) => {
    // La revisión buena es la que diga el sitio: si cambió, la guardada no sirve.
    let revision = Number(revisionSugerida) || 1;
    let actual = null;
    try {
      const { data } = await apiRequest(fetcher, { ...context, path: `/api/aportes/${id}` });
      actual = data?.contribution || data?.aporte || data;
      const estado = String(actual?.state || actual?.estado || '').toLowerCase();
      if (estado && !/draft|borrador|pending|revision/.test(estado)) {
        log(`· borrador #${id}: ya no hace falta enviarlo (${estado})`);
        return;
      }
      revision = Number(actual?.revision) || revision;
    } catch { /* sin lectura por id se usa la revisión guardada */ }
    // El sitio dice qué falta de una en una: primero el origen, luego el mapeo.
    const arreglos = {};
    for (;;) {
      let detalle;
      let fallo;
      try {
        const enviado = await submitDraft(fetcher, context, id, revision);
        enviados.push({ id, revision, estado: enviado.state || 'submitted', ...(Object.keys(arreglos).length ? { reparado: true, ...arreglos } : {}) });
        log(`· borrador #${id}: enviado (revisión ${revision})`);
        return;
      } catch (error) {
        fallo = error;
        detalle = scrub(error?.message || 'error');
      }
      const falta = /elige su origen/i.test(detalle) ? 'origen' : /asigna los episodios|mapeo/i.test(detalle) ? 'episodios' : '';
      let ayuda = '';
      if (falta && !arreglos[falta]) {
        try {
          const arreglo = await completar(falta, actual);
          if (arreglo.payload) {
            actual = { ...await updateDraft(fetcher, context, id, arreglo.payload, revision), payload: arreglo.payload };
            revision = Number(actual.revision) || revision + 1;
            arreglos[falta] = arreglo.valor;
            log(`· borrador #${id}: ${falta} completado (${arreglo.valor})`);
            continue;
          }
          ayuda = arreglo.ayuda;
        } catch (error) {
          if (error?.session || error?.status === 429) fallo = error;
          ayuda = `no se pudo completar: ${scrub(error?.message || 'error')}`;
        }
      }
      if (/ya existe|pendiente de revisi/i.test(detalle) && await borrarDuplicado(id, detalle)) {
        enviados.push({ id, revision, borrado: true, error: 'borrado: el sitio ya tiene ese aporte' });
        return;
      }
      enviados.push({ id, revision, error: detalle, ...(ayuda ? { ayuda } : {}) });
      log(`· borrador #${id}: error — ${detalle}${ayuda ? ` (${ayuda})` : ''}`);
      if (fallo?.status === 401 || fallo?.status === 403) throw fallo;
      return;
    }
  };

  /**
   * Lo que le falta a un borrador para poder enviarlo, deducido de sus archivos.
   * Devuelve el `payload` corregido o, si no se puede saber, qué hacer a mano:
   * no se prueba un origen al azar ni se confirma un mapeo dudoso.
   */
  const completar = async (falta, borrador) => {
    const payload = draftPayload(borrador);
    const incluidos = (payload?.files || []).filter(file => !file.excluded);
    if (!incluidos.length) return { ayuda: 'el sitio no devolvió los archivos del borrador: complétalo en /aportes' };
    if (falta === 'origen') {
      const rutas = incluidos.map(file => file.path);
      const valor = deducirOrigen(rutas);
      if (!valor) return { ayuda: 'los nombres de los archivos no dicen el origen: elígelo a mano en /aportes' };
      const procesado = deducirProcesado(rutas);
      const conOrigen = setTechnical(payload, 'source', valor);
      const sinProcesado = [undefined, null, '', 'unknown'].includes(payload.technical?.processing);
      return { valor, payload: procesado && sinProcesado ? setTechnical(conOrigen, 'processing', procesado) : conOrigen };
    }
    const mapa = await mapSeriesFiles(fetcher, context, { workId: payload.work_id ?? borrador.work_id, files: payload.files, actualizar: true });
    // Lo que alguien ya asignó a mano no se cambia: solo se confirma si coincide.
    const claves = lista => (lista || []).map(item => `${Number(item.season)}:${Number(item.episode)}`).join(',');
    const ajeno = incluidos.find(file => file.episodes?.length && !file.mapping_confirmed && claves(file.episodes) !== claves(mapa.episodios.get(file.path)));
    if (ajeno) return { ayuda: `«${ajeno.path}» tiene un episodio puesto a mano que no coincide con el deducido: revísalo en /aportes` };
    const listo = file => file.episodes?.length && file.mapping_confirmed;
    const nuevos = incluidos.filter(file => !listo(file) && mapa.episodios.has(file.path));
    if (!nuevos.length) return { ayuda: `no se pudo asignar el episodio (${mapa.fuera[0]?.motivo || 'el nombre no lo dice'}): asígnalo en /aportes` };
    const files = payload.files.map(file => {
      if (file.excluded || listo(file)) return file;
      const episodes = mapa.episodios.get(file.path);
      return episodes
        ? { ...file, ...mapa.evidencias.get(file.path), episodes, mapping_confirmed: true }
        : { ...file, excluded: true, exclusion_reason: 'Episodio sin correspondencia en el catálogo.', mapping_confirmed: false };
    });
    return { valor: nuevos.length, payload: { ...payload, files } };
  };

  // Borrar un duplicado que el sitio señala: el mensaje trae el id del aporte
  // que ya existe («Este aporte (#24024) ya existe…»). Destructivo, así que solo
  // se hace si UMBRA_BORRAR_DUPLICADOS=1 y se informa de cada borrado.
  const borrarDuplicado = async (id, mensaje) => {
    if (String(process.env.UMBRA_BORRAR_DUPLICADOS || '') !== '1') return false;
    const otro = Number(String(mensaje).match(/#(\d{2,})/)?.[1]);
    if (!otro || otro === id) return false;
    try {
      const borrado = await apiRequest(fetcher, { ...context, path: `/api/aportes/${id}`, method: 'DELETE' });
      if (Number(borrado?.status) >= 400) return false;
      log(`· borrador #${id}: borrado (duplicado de #${otro})`);
      return true;
    } catch {
      return false;
    }
  };

  for (const item of conocidos) {
    report.borradores.origen = report.borradores.origen || 'ids conocidos';
    try {
      await enviar(Number(item.id), item.revision);
    } catch {
      return { encontrados: enviados.length, enviados: enviados.filter(item => !item.error), fallos: 1, motivo: 'se perdió la sesión al enviar un borrador' };
    }
  }

  // Lista real: `GET /api/aportes` devuelve `{contributions:[…]}` (confirmado por
  // la sonda). El filtro de estado de la URL se ignora, así que se filtra aquí.
  let paginasLeidas = 0;
  for (let pagina = 1; pagina <= Math.max(1, paginas); pagina++) {
    let items = null;
    try {
      const { data } = await apiRequest(fetcher, { ...context, path: '/api/aportes', query: { page: pagina } });
      items = data?.contributions || data?.items || data?.results || data?.aportes || data?.data;
    } catch { /* se corta la paginación */ }
    if (!Array.isArray(items) || !items.length) break;
    paginasLeidas = pagina;
    const pendientesPagina = items.filter(item => {
      const estado = String(item?.state || item?.estado || '').toLowerCase();
      return Number(item?.id) > 0 && (!estado || /draft|borrador|pending|revision/.test(estado));
    });
    report.borradores.encontrados += items.length;
    for (const item of pendientesPagina) {
      if (enviados.some(previo => previo.id === Number(item.id))) continue;
      try {
        await enviar(Number(item.id), Number(item.revision ?? item.rev));
      } catch {
        return { encontrados: report.borradores.encontrados, enviados: enviados.filter(item => !item.error), fallos: 1, motivo: 'se perdió la sesión al enviar un borrador' };
      }
    }
    if (items.length < 50) break;
  }
  report.borradores.paginas = paginasLeidas;
  if (!paginasLeidas && !enviados.length) {
    const motivo = 'no se pudo leer /api/aportes (ni por id ni paginado)';
    report.borradores.motivo = motivo;
    return { encontrados: 0, enviados: [], fallos: 0, motivo };
  }
  const ok = enviados.filter(item => !item.error);
  return { encontrados: report.borradores.encontrados, enviados: ok, fallos: enviados.length - ok.length, motivo: '' };
}

export async function runAportarApi({
  fetcher = runtimeFetch, env = process.env, writeFile = writeFileSync, log = console.log,
  findTorrentFn = findTorrent, uuid = randomUUID, sleep, cookies = new Map()
} = {}) {
  const base = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim());
  if (!base) throw new Error('UMBRA_BASE_URL debe ser un origen HTTPS público, sin credenciales ni rutas (p. ej. https://umbra-lat.org).');
  const mode = String(env.UMBRA_MODO || 'descubrir').trim().toLowerCase();
  if (!MODES.includes(mode)) throw new Error(`UMBRA_MODO debe ser ${MODES.join(', ')} (recibido: ${mode}).`);
  const escribe = !['descubrir', 'simulacro'].includes(mode);
  const userAgent = String(env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT).trim().slice(0, 250) || DEFAULT_USER_AGENT;
  const reportPath = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json');
  const cookie = sanitizeCookie(String(env.UMBRA_COOKIE || ''), { host: new URL(base).hostname });
  const secrets = [cookie.header, String(env.UMBRA_COOKIE || ''), ...cookie.pairs.map(pair => pair.value)].filter(Boolean);
  const redact = text => redactSecrets(text, ...secrets, ...cookies.values());
  const report = {
    generado: new Date().toISOString(),
    modo: mode,
    base: safeUrlForReport(base),
    cookie: {
      enviada: Boolean(cookie.header),
      formato: cookie.format,
      cookies: cookie.pairs.length,
      descartadas: cookie.skipped.length,
      // Huella de la cookie de sesión: sirve para comprobar, sin exponerla, que
      // el secreto del repositorio es el que se acaba de copiar.
      huella: (() => {
        const sesion = cookie.pairs.find(pair => /__Host-umbra|umbra/i.test(pair.name)) || cookie.pairs[0];
        return sesion ? createHash('sha256').update(String(sesion.value)).digest('hex').slice(0, 12) : null;
      })()
    },
    pasos: []
  };
  const step = (name, detail = {}) => {
    report.pasos.push({ paso: name, ...detail });
    log(`· ${name}${detail.estado ? `: ${detail.estado}` : ''}`);
  };
  // `motivo` marca lo que es una ausencia (sin release, sin ficha, duplicado…) y
  // no una avería: la tanda automática salta ese título en vez de fallar.
  const finish = (exitCode = 0, error = '', motivo = '') => {
    if (error) report.error = redact(error);
    if (motivo) report.motivo = motivo;
    try { writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'); } catch { /* sin permisos de escritura */ }
    return { report, exitCode, ...(error ? { error: report.error } : {}) };
  };

  if (!cookie.pairs.length) return finish(1, 'UMBRA_COOKIE está vacío o no tiene pares válidos.', 'sesion');
  // Los títulos de una tanda comparten `cookies`: puede haber cambiado en el anterior.
  if (!cookies.size) for (const { name, value } of cookie.pairs) cookies.set(name, value);
  const umbra = conSesion(fetcher, cookies, () => { report.avisos = [...(report.avisos || []), SESION_RENOVADA]; });

  // 1. Sesión y token CSRF de la página de aportes.
  //
  // El HTML solo no basta: si dice «acceso», se pregunta a `/api/sesion` (JSON,
  // barato y sin ambigüedad). Con eso se distingue «la cookie está muerta» de
  // «la página cambió de forma» — que son dos problemas muy distintos.
  const estadoApiSesion = async () => {
    try {
      const respuesta = await umbra(new URL('/api/sesion', base).href, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': userAgent },
        signal: AbortSignal.timeout(20_000)
      });
      return Number(respuesta?.status) || 0;
    } catch {
      return 0;
    }
  };
  const huella = report.cookie.huella ? ` · huella ${report.cookie.huella}` : '';
  let csrf = '';
  try {
    let session = null;
    let html = '';
    for (const redirigir of ['manual', 'follow']) {
      const response = await umbra(new URL('/aportar', base).href, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
          'User-Agent': userAgent
        },
        redirect: redirigir,
        signal: AbortSignal.timeout(30_000)
      });
      const status = Number(response?.status) || 0;
      const destino = safeUrlForReport(String(response?.headers?.get?.('location') || ''));
      if (status >= 300 && status < 400) {
        step('sesión', { estado: `redirección ${status}`, destino });
      } else if (status !== 200) {
        // Un 502 o un cupo agotado no dicen nada de la cookie.
        return finish(1, `UMBRA respondió ${status} al abrir /aportar.`, motivoDe({ status }));
      } else {
        html = (await response.text()).slice(0, MAX_HTML);
        session = sessionFromPage(html, new URL('/aportar', base).href);
        report.sesion = { autenticada: session.autenticada, senales: session.senales, login: session.login, csrf: session.csrf };
        csrf = session.token || '';
        step('sesión', { estado: session.autenticada ? 'autenticada' : session.login ? 'pantalla de acceso' : 'sin señales', csrf: session.csrf });
        if (session.autenticada && csrf) break;
      }
      // Cloudflare puede pedir verificación sin que la sesión esté muerta.
      if (CF_CHALLENGE.test(html) || CF_CHALLENGE.test(String(response?.headers?.get?.('cf-mitigated') || ''))) {
        return finish(1, 'Cloudflare está pidiendo verificación en /aportar (reto anti-bot). No se resuelve por código: espera un rato, baja el ritmo o pide a UMBRA una vía oficial.', 'cf');
      }
      // Antes de acusar a la cookie, se le pregunta a la API.
      const api = await estadoApiSesion();
      report.sesion = { ...(report.sesion || {}), api };
      if (api !== 200) {
        return finish(
          1,
          `${SESION_CADUCADA}${huella ? ` La cookie usada tiene huella ${report.cookie.huella}: si la del secreto UMBRA_COOKIE es otra, no se guardó.` : ''}`,
          'sesion'
        );
      }
      // La sesión existe: el problema es la página. Se reintenta siguiendo redirecciones.
      step('sesión', { estado: 'la API confirma sesión; se reintenta la página', api });
      report.avisos = [...(report.avisos || []), 'La API confirma sesión válida aunque /aportar no la muestre: se sigue con el token disponible.'];
    }
    if (!session?.autenticada) return finish(1, `${SESION_CADUCADA}${huella}`, 'sesion');
    if (!csrf) return finish(1, 'No se encontró el token CSRF en la página de aportes; sin él el sitio rechaza cualquier escritura.');
  } catch (error) {
    return finish(1, `No se pudo abrir /aportar: ${error?.message || 'error de red'}`);
  }

  const context = { base, csrf, userAgent, ...(sleep ? { sleep } : {}) };

  // 1-bis. `borradores`: no aporta nada nuevo; envía los que quedaron a medias.
  if (mode === 'borradores') {
    const barrido = await enviarBorradoresPendientes(fetcher, context, report);
    if (barrido.motivo) return finish(1, barrido.motivo);
    step('fin', { estado: `${barrido.enviados.length} borrador(es) enviados` });
    return finish(barrido.fallos ? 1 : 0, barrido.fallos ? `${barrido.fallos} borrador(es) no se pudieron enviar` : undefined);
  }

  // 1-ter. `auto-publicar`: primero lo que ya existe. El cupo del sitio se gasta
  // igual, así que se manda a revisión el atasco de tandas anteriores antes de
  // crear aportes nuevos. Si no hay ruta de listado, se sigue (no es fatal).
  const barridoPedido = mode === 'auto-publicar' || String(env.UMBRA_BARRIDO || '') === '1';
  if (barridoPedido) {
    let idsConocidos = [];
    try { idsConocidos = JSON.parse(String(env.UMBRA_PENDIENTES || '[]')); } catch { idsConocidos = []; }
    const barrido = await enviarBorradoresPendientes(umbra, context, report, { tolerante: true, log, ids: idsConocidos });
    if (barrido.motivo) log(`· borradores previos: ${barrido.motivo}`);
    else log(`· borradores previos: ${barrido.enviados.length} enviado(s) de ${barrido.encontrados} encontrado(s)`);
  }

  // 2. Torrent y ficha del catálogo.
  let torrent = null;
  let obra = null;
  if (mode !== 'descubrir' || env.UMBRA_TITULO || env.UMBRA_IMDB || env.UMBRA_TMDB) {
    try {
      const found = await findTorrentFn(fetcher, env);
      torrent = found.torrent;
      obra = found.obra || null;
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
      return finish(1, error?.message || 'No se pudo buscar el torrent.', error?.motivo);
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
      const detail = await loadWork(umbra, context, workId);
      report.ficha = { work_id: workId, titulo: detail.work.title, anio: detail.work.year, tipo: detail.work.kind, origen: 'UMBRA_WORK_ID' };
      if (!yearInRange(detail.work.year, env)) {
        const { min, max } = yearRange(env);
        return finish(1, `La ficha ${workId} es de ${detail.work.year}, fuera de ${min}-${max}.`);
      }
    } else {
      const query = cleanSpace(env.UMBRA_TITULO) || obra?.titulo || (torrent?.name ? cleanSpace(torrent.name).split(/[.\s]/)[0] : '');
      if (!query) throw new Error('Indica UMBRA_WORK_ID o UMBRA_TITULO para localizar la ficha.');
      // Si el buscador ya identificó la obra, sus datos valen más que el título.
      const criterio = {
        titulo: query,
        anio: obra?.anio ?? intEnv(env, 'UMBRA_ANIO', null),
        tipo: obra?.tipo || tipoDe(env.UMBRA_TIPO),
        imdb: obra?.imdb || cleanSpace(env.UMBRA_IMDB),
        tmdb: obra?.tmdb ?? intEnv(env, 'UMBRA_TMDB', null)
      };
      const buscar = async phase => {
        const search = await searchWorks(umbra, context, { query, phase });
        const validas = search.results.filter(work => yearInRange(work.year, env));
        return { search, validas, ...pickWork(validas, criterio) };
      };
      let hallazgo = await buscar('fast');
      // Como hace el asistente: la búsqueda rápida puede llegar a medias.
      if (hallazgo.search.pending && (!hallazgo.work || hallazgo.por === 'anio')) {
        const completa = await buscar('complete');
        if (completa.search.results.length) hallazgo = completa;
      }
      const { search, validas, work, por, nueva, error } = hallazgo;
      const { min, max } = yearRange(env);
      const descartadas = search.results.length - validas.length;
      report.ficha = {
        candidatas: validas.slice(0, 5).map(item => ({ work_id: item.work_id, titulo: item.title, anio: item.year, tipo: item.kind })),
        rango_anios: { min, max, descartadas },
        avisos: search.warnings
      };
      if (!validas.length && descartadas) {
        return finish(1, `Todas las fichas de «${query}» están fuera de ${min}-${max}.`, 'sin_ficha');
      }
      if (!work) return finish(1, error, 'sin_ficha');
      const ficha = nueva && escribe ? await selectWork(umbra, context, work) : work;
      workId = Number(ficha.work_id) || null;
      report.ficha = {
        ...report.ficha, work_id: workId, titulo: ficha.title, anio: ficha.year, tipo: tipoDe(ficha.kind || ficha.media_type), coincidencia: por,
        // Al elegirla, el sitio dice si de verdad no la tenía.
        nueva: nueva && (!escribe || Boolean(ficha.external_proposal))
      };
      if (por === 'anio') {
        report.avisos = [...(report.avisos || []), `La ficha se llama «${work.title}», no «${query}»: es la única de ${work.year}. Queda como borrador: compruébala antes de enviarlo.`];
      }
    }
    step('ficha', { estado: workId ? `work_id ${workId}` : 'obra nueva' });
  } catch (error) {
    return finish(1, `No se pudo resolver la ficha: ${error?.message || 'error'}`, motivoDe(error));
  }

  if (mode === 'descubrir') {
    step('fin', { estado: 'solo descubrimiento: no se ha escrito nada' });
    return finish(0);
  }

  // 3. Inspección del magnet (no descarga el vídeo: lee nombres y tamaños).
  let inspection;
  try {
    inspection = await inspectSource(umbra, context, `magnet:?xt=urn:btih:${torrent.infoHash}`, {
      ...(sleep ? { sleep } : {}),
      pollMs: intEnv(env, 'UMBRA_SONDEO_MS', 1500),
      timeoutMs: intEnv(env, 'UMBRA_INSPECCION_MS', 180_000)
    });
    report.inspeccion = {
      id: inspection.inspectionId,
      archivos: inspection.files.length,
      videos: inspection.files.filter(file => /\.(mkv|mp4|avi|m2ts|ts|mov|webm|m4v|mpg|mpeg|ogv)$/i.test(file.path)).length,
      verificado: inspection.verified
    };
    step('inspección', { estado: `${inspection.files.length} archivos` });
  } catch (error) {
    const motivo = error?.unavailable || error?.timeout ? 'sin_metadatos' : error?.status === 422 ? 'fuente_no_valida' : motivoDe(error);
    return finish(1, `La inspección de la fuente falló: ${error?.message || 'error'}`, motivo);
  }

  // 4. ¿Qué forma tiene la fuente? (un vídeo, pack de serie, lote de películas…)
  const isSeries = String(report.ficha?.tipo || '').toLowerCase() === 'series';
  const ordering = cleanSpace(env.UMBRA_ORDEN) || 'aired';
  const plan = planPack(inspection.files, { series: isSeries });
  // Un magnet a mano no pasa por el buscador: su calidad y su idioma salen de los
  // nombres de la inspección, que llegan aunque el magnet no traiga el suyo.
  if (report.torrent.filtros?.manual) {
    const nombres = [torrent.name, ...(plan.grupos[0]?.archivos || [])];
    const calidad = nombres.map(qualityFromName).find(value => value !== 'other');
    if (calidad && !DEFAULT_QUALITIES.includes(torrent.quality)) torrent.quality = calidad;
    const idiomas = [...new Set(nombres.flatMap(nombre => languagesOf(nombre)))].filter(id => AUDIO_CODES[id]);
    if (idiomas.length) torrent.languages = idiomas.map(id => ({ id, label: LANGUAGE_BADGES[id] }));
    Object.assign(report.torrent, { calidad: torrent.quality, idiomas: torrent.languages.map(item => item.label) });
  }
  // También a mano, la calidad tiene que entrar en el rango.
  const calidadFuente = String(torrent?.quality || 'other').toLowerCase();
  const aceptadas = qualitiesEnv(env);
  if (!aceptadas.includes(calidadFuente)) {
    const detalle = calidadFuente === 'other'
      ? 'no se puede deducir del nombre (ni 2160p, ni 1080p, ni 720p)'
      : `es ${calidadFuente}, fuera del rango`;
    return finish(1, `La fuente ${detalle}. Se aportan de 720p a 4K; si de verdad quieres esta, añade su calidad a UMBRA_CALIDADES.`);
  }
  report.pack = {
    modo: plan.modo,
    videos: plan.videos,
    archivos: plan.total,
    grupos: plan.grupos.length,
    muestra: plan.grupos.slice(0, 8).map(grupo => grupo.titulo),
    avisos: plan.avisos
  };
  step('forma de la fuente', { estado: plan.modo });
  if (plan.modo === 'vacio') return finish(1, plan.avisos.join(' ') || 'La fuente no tiene vídeos.', 'fuente_no_valida');
  if (plan.modo === 'partes') return finish(1, plan.avisos.join(' '), 'fuente_no_valida');
  if (report.ficha?.nueva && !escribe) {
    report.avisos = [...(report.avisos || []), `UMBRA aún no tiene «${report.ficha.titulo}» (${report.ficha.anio}): al crear el aporte se propone como obra nueva.`];
    step('fin', { estado: 'simulacro: no se ha escrito nada' });
    return finish(0);
  }

  // Un objetivo = una ficha + los archivos que se incluyen en su aporte.
  const targets = [];
  if (plan.modo === 'lote-peliculas') {
    if (policy !== 'dividir') {
      report.avisos = [...(report.avisos || []), 'Lote de películas detectado: se informa y no se aporta. Usa UMBRA_PACK=dividir para crear un aporte por película.'];
      step('fin', { estado: 'lote de películas: sin dividir' });
      return finish(mode === 'descubrir' || mode === 'simulacro' ? 0 : 1, mode === 'simulacro' ? '' : 'La fuente es un lote de películas distintas. Fija UMBRA_PACK=dividir para crear un aporte por película (uno por ejecución o hasta UMBRA_MAX_APORTES).', 'fuente_no_valida');
    }
    const groups = plan.grupos.slice(0, maxAportes);
    for (const group of groups) {
      const anio = Number(String(group.titulo || '').match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
      const title = String(group.titulo || '').replace(/\(?\b(?:19|20)\d{2}\b\)?/g, ' ').replace(/[._]+/g, ' ').trim();
      if (!title) continue;
      let match = null;
      try {
        const search = await searchWorks(umbra, context, { query: title });
        const elegida = pickWork(search.results, { titulo: title, anio });
        if (elegida.por === 'titulo' && (escribe || !elegida.nueva)) match = elegida.nueva ? await selectWork(umbra, context, elegida.work) : elegida.work;
      } catch { /* se informa como no encontrada */ }
      if (!match) {
        report.avisos = [...(report.avisos || []), `Sin ficha para «${title.slice(0, 80)}»: no se aporta ese archivo.`];
        continue;
      }
      targets.push({ workId: Number(match.work_id), include: new Set(group.archivos), titulo: match.title, episodios: null });
    }
    if (!targets.length) return finish(1, 'Ninguna de las películas del lote tiene ficha en el catálogo con ese nombre.');
  } else if (plan.modo === 'multiples-versiones') {
    targets.push({ workId, include: new Set(plan.grupos[0].archivos), titulo: report.ficha?.titulo, episodios: null });
  } else if (plan.modo === 'serie') {
    let mapa;
    try {
      mapa = await mapSeriesFiles(umbra, context, { workId, files: inspection.files, nombre: torrent.name, actualizar: escribe && isSeries });
    } catch (error) {
      return finish(1, `No se pudo leer el catálogo de episodios: ${error?.message || 'error'}`, motivoDe(error));
    }
    const { episodios: episodesByPath, fuera } = mapa;
    if (mapa.avisos.length) report.avisos = [...(report.avisos || []), ...mapa.avisos];
    report.pack.episodios = {
      en_catalogo: episodesByPath.size, por_sitio: mapa.por_sitio, por_nombre: mapa.por_nombre,
      fuera: fuera.length, muestra_fuera: fuera.slice(0, 8).map(item => `${item.archivo}: ${item.motivo}`)
    };
    if (!episodesByPath.size) {
      const message = `Ningún archivo coincide con episodios del catálogo (${report.pack.episodios.muestra_fuera.slice(0, 3).join(' · ')}).`;
      if (mode !== 'simulacro') return finish(1, message, 'fuente_no_valida');
    }
    targets.push({ workId, include: new Set(episodesByPath.keys()), titulo: report.ficha?.titulo, episodios: episodesByPath, evidencias: mapa.evidencias });
  } else {
    targets.push({ workId, include: null, titulo: report.ficha?.titulo, episodios: null });
  }

  if (!targets.length) return finish(1, 'No hay ningún aporte que preparar con esta fuente.');
  step('objetivos', { estado: `${targets.length} aporte(s)` });

  if (sinVariante(idsDeIdioma(torrent.languages))) {
    report.avisos = [...(report.avisos || []), 'El release solo dice «Español»: se declara como castellano. Compruébalo antes de enviarlo.'];
  }

  // 5. Por cada objetivo: cuerpo, duplicados, borrador y envío.
  report.aportes = [];
  let motivo = '';
  for (const target of targets) {
    const files = buildFiles(inspection.files, {
      series: isSeries,
      ordering,
      include: target.include,
      episodesByPath: target.episodios,
      evidenceByPath: target.evidencias
    });
    // Una serie sin episodios reconocidos deja un borrador a medias que el sitio
    // rechaza («asigna los episodios y confirma manualmente el mapeo») y que
    // después bloquea el reintento como duplicado. Mejor no crearlo.
    const sinMapeo = isSeries ? files.filter(file => !file.excluded && file.mapping_confirmed === false) : [];
    if (sinMapeo.length) {
      report.aportes.push({
        work_id: target.workId,
        resultado: `omitido: ${sinMapeo.length} archivo(s) sin episodio en el catálogo (${sinMapeo.slice(0, 2).map(f => f.path).join(', ')})`
      });
      report.avisos = [...(report.avisos || []), 'Serie sin mapeo confirmado: no se crea el borrador para no dejar basura que después cuente como duplicado.'];
      continue;
    }
    const etiquetas = technicalLabels(inspection.files, files);
    // El sitio solo lee el nombre del archivo y no conoce todas las marcas (BRRip,
    // microHD…). Lo que calla se busca también en las carpetas y en el torrent.
    const incluidos = files.filter(file => !file.excluded).map(file => file.path);
    const origenManual = normalizarOrigen(env.UMBRA_ORIGEN_TECNICO);
    const origen = origenManual || etiquetas.source || deducirOrigen(incluidos, torrent.name);
    // Con la ficha deducida por el año no se envía: el origen se elige al revisarla.
    if (!origen && mode === 'publicar' && report.ficha?.coincidencia !== 'anio') {
      report.aportes.push({ work_id: target.workId, titulo: target.titulo || null, resultado: 'omitido: sin origen (ni los archivos ni el torrent dicen si es WEB-DL, Blu-ray, HDTV…)' });
      continue;
    }
    if (!origen) report.avisos = [...(report.avisos || []), 'Ningún nombre dice el origen (WEB-DL, Blu-ray…): elígelo en el borrador antes de enviarlo.'];
    let payload;
    try {
      payload = buildContributionPayload({
        workId: target.workId,
        kind: 'version',
        source: normalizeSource(torrent.infoHash),
        files,
        labels: etiquetas,
        technical: buildTechnical({
          labels: etiquetas,
          resolution: etiquetas.resolution || (torrent?.quality !== 'other' ? torrent?.quality : ''),
          source: origen,
          processing: cleanSpace(env.UMBRA_PROCESADO) || etiquetas.processing || deducirProcesado(incluidos, torrent.name),
          evidence: cleanSpace(env.UMBRA_EVIDENCIA) || '',
          audio: audioTracksFrom(torrent?.languages)
        }),
        notes: cleanSpace(env.UMBRA_NOTAS).slice(0, 4000),
        torrentInspectionId: inspection.inspectionId
      });
    } catch (error) {
      report.aportes.push({ work_id: target.workId, resultado: `error: ${redact(error?.message || 'cuerpo inválido')}` });
      continue;
    }
    const entry = { work_id: target.workId, titulo: target.titulo || null, ...describePayload(payload) };
    entry.origen_segun = !origen ? null : origenManual ? 'UMBRA_ORIGEN_TECNICO' : etiquetas.source ? 'sitio' : 'nombre';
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
      duplicate = await checkDuplicate(umbra, context, payload);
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
      const created = await createDraft(umbra, context, payload, { requestKey: uuid() });
      entry.borrador = { id: created.contribution.id, revision: created.contribution.revision };
      report.borrador = entry.borrador;
      step('borrador', { estado: `#${created.contribution.id} · revisión ${created.contribution.revision}` });
      // Con la ficha deducida solo por el año, el envío lo decide una persona.
      if (mode === 'borrador' || report.ficha?.coincidencia === 'anio') { entry.resultado = 'borrador guardado sin enviar'; continue; }
      const submitted = await submitDraft(umbra, context, created.contribution.id, created.contribution.revision);
      entry.enviado = { id: submitted.id ?? created.contribution.id, estado: submitted.state || 'submitted' };
      report.enviado = entry.enviado;
      entry.resultado = 'enviado a revisión';
      step('envío', { estado: entry.enviado.estado });
    } catch (error) {
      entry.resultado = `error: ${redact(error?.message || 'fallo')}`;
      report.error = entry.resultado;
      motivo = motivoDe(error);
    }
  }

  const failed = report.aportes.filter(entry => entry.resultado?.startsWith('error'));
  if (failed.length) return finish(1, failed.map(entry => `#${entry.work_id}: ${entry.resultado}`).join(' · '), motivo);
  const skipped = report.aportes.filter(entry => entry.resultado?.startsWith('omitido: duplicado'));
  if (skipped.length && skipped.length === report.aportes.length) {
    return finish(1, `El sitio ya tiene esa versión: ${report.aportes.map(entry => entry.duplicado).filter(Boolean).join(' · ') || 'duplicado'}`, 'duplicado');
  }
  const sinOrigen = report.aportes.filter(entry => entry.resultado?.startsWith('omitido: sin origen'));
  if (sinOrigen.length && sinOrigen.length === report.aportes.length) {
    return finish(1, `«${torrent.name}» no dice su origen (WEB-DL, Blu-ray, HDTV…) y UMBRA lo exige para enviar. Si lo sabes, fija UMBRA_ORIGEN_TECNICO.`, 'sin_origen');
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
 *
 * En automático nadie pidió esos títulos: que uno no tenga release en español o
 * ficha en UMBRA se cuenta como omitido, no como error, y se aplaza unos días.
 *
 * Si se acaba la sesión o el cupo del sitio, la tanda se detiene ahí: seguir solo
 * repetiría el mismo fallo. Lo que falta queda para la siguiente.
 */
export async function runAportesEnLote({
  fetcher, env = process.env, writeFile = writeFileSync, log, findTorrentFn, uuid, sleep, now = Date.now, readFile
} = {}) {
  const deps = { fetcher, findTorrentFn, uuid, sleep, cookies: new Map() };
  const modoEnv = String(env.UMBRA_MODO || '').toLowerCase();
  const auto = String(env.UMBRA_AUTO || '') === '1' || modoEnv === 'auto' || modoEnv === 'auto-publicar';
  // Por defecto el automático deja borradores; `auto-publicar` los envía.
  const modoHijo = auto ? (modoEnv === 'auto-publicar' ? 'publicar' : 'borrador') : (modoEnv || 'descubrir');
  const cantidadArchivo = cantidadDeTanda(env, readFile);
  const cap = Math.max(1, cantidadArchivo ?? intEnv(env, 'UMBRA_MAX_APORTES', 150));
  // Presupuesto de tiempo: una tanda larga no debe morir por el límite del job.
  const inicio = now();
  const minutosMax = intEnv(env, 'UMBRA_TIEMPO_MAX_MIN', 300, 1);
  const espera = intEnv(env, 'UMBRA_ESPERA_MS', 1500, 0);
  const report = {
    generado: new Date(now()).toISOString(),
    modo: 'lote',
    maximo: cap,
    maximo_origen: cantidadArchivo ? TANDA_FILE : 'UMBRA_MAX_APORTES',
    tiempo_max_min: minutosMax,
    maximo_por_obra: Math.max(1, intEnv(env, 'UMBRA_MAX_POR_OBRA', 3)),
    anios: yearRange(env),
    resultados: []
  };
  // Una versión por obra y calidad: se acumula entre aportes de la tanda.
  const porObra = new Map();
  const finish = (code, error) => {
    if (error) report.error = error;
    if (report.resultados.some(item => item.avisos?.includes(SESION_RENOVADA))) report.avisos = [...(report.avisos || []), SESION_RENOVADA];
    const path = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json').trim() || 'umbra-aportar-api.json';
    writeFile(path, JSON.stringify(report, null, 2));
    const cuenta = filtro => report.resultados.filter(filtro).length;
    log?.(`\nTanda: ${cuenta(item => item.borrador)} borrador(es) · ${cuenta(item => item.enviado)} enviado(s) · ${cuenta(item => item.omitido)} omitido(s) · ${cuenta(item => item.exitCode !== 0)} con error`);
    return { exitCode: code, report, error };
  };
  const leer = path => {
    try { return (readFile || (item => (existsSync(item) ? readFileSync(item, 'utf8') : '')))(path) || ''; } catch { return ''; }
  };

  // Lo ya aportado en tandas anteriores y lo que aún no toca reintentar.
  const estadoPath = String(env.UMBRA_ESTADO || AUTO_STATE).trim();
  const estado = auto ? leer(estadoPath) : '';
  const hechas = readAutoState(estado);
  // Borradores que quedaron sin enviar: los del estado y los que apunte el
  // usuario en `.umbra-enviar` (una línea por borrador: `id [revision]`).
  const pendientes = [];
  const anotarPendiente = item => {
    const id = Number(item?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || pendientes.some(otro => otro.id === id)) return;
    pendientes.push({ id, revision: Number(item?.revision) || 1, titulo: item?.titulo || '' });
  };
  try { for (const item of JSON.parse(estado || '{}').pendientes || []) anotarPendiente(item); } catch { /* sin estado */ }
  for (const item of readPendingIds(leer(String(env.UMBRA_ENVIAR ?? '.umbra-enviar')))) anotarPendiente(item);
  const aplazadas = readDeferred(estado, now());
  const claveTitulo = job => `${String(job.titulo || '').toLowerCase()}|${job.anio || ''}`;
  const claveDe = job => (job.magnet ? `btih:${describeMagnet(job.magnet).btih}` : claveTitulo(job));

  // Los trabajos salen de la cola (aportes.txt) y, si se indican, de los
  // magnets sueltos. Sin magnet, el aportador busca la fuente del título.
  const jobs = [];
  // `UMBRA_COLA` vacío significa «sin cola»: así lo pide el workflow manual.
  const colaPath = String(env.UMBRA_COLA ?? 'aportes.txt').trim();
  const colaTexto = colaPath ? leer(colaPath) : '';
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
      const job = { origen: 'cola', linea: entry.linea, titulo: entry.titulo, anio: entry.anio, magnet: entry.magnet, calidad: entry.calidad };
      // La cola sigue en el repositorio después de aportarla: en cada tanda
      // automática volvería a crear el mismo borrador.
      if (hechas.has(claveDe(job))) {
        report.resultados.push({ linea: entry.linea, titulo: entry.titulo, exitCode: 0, omitido: 'ya aportado en una tanda anterior', error: null });
        continue;
      }
      jobs.push(job);
    }
  }
  const magnets = magnetList(env.UMBRA_MAGNETS || env.UMBRA_MAGNET || '');
  for (const magnet of magnets) {
    const pista = releaseTitle(describeMagnet(magnet).nombre);
    // Con un solo magnet, el título y el año escritos a mano son los suyos.
    const suyo = magnets.length === 1;
    jobs.push({
      origen: 'magnet',
      titulo: (suyo && cleanSpace(env.UMBRA_TITULO)) || pista.titulo || '',
      anio: (suyo && intEnv(env, 'UMBRA_ANIO', null)) || pista.anio,
      magnet,
      calidad: null
    });
  }
  // Modo automático: si la cola no llena la tanda, la completa con los
  // catálogos populares, sin repetir lo ya aportado en ejecuciones anteriores.
  if (auto && jobs.length < cap) {
    let candidatas = [];
    try {
      candidatas = await autoCandidates(fetcher, env, {
        exclude: new Set([...hechas, ...aplazadas.keys(), ...jobs.map(claveTitulo)]), limit: cap - jobs.length
      });
    } catch (error) {
      report.avisos = [...(report.avisos || []), `No se pudieron leer los catálogos populares: ${scrub(error?.message || 'error')}`];
    }
    for (const { titulo, anio, tipo, imdb } of candidatas) {
      jobs.push({ origen: 'auto', titulo, anio, tipo, imdb, magnet: null, calidad: null });
    }
    report.auto = { fuente: 'cinemeta', candidatas: candidatas.length, ya_hechas: hechas.size, aplazadas: aplazadas.size, estado: estadoPath };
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
    const clave = claveDe(job);
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    unicos.push(job);
  }
  report.pedidos = unicos.length;
  // De dónde sale el modo: si una variable del repositorio sigue en `auto`, el
  // informe lo dice en vez de dejar «0 enviados» sin explicación.
  report.modo_pedido = modoEnv || 'auto-publicar (por defecto)';
  report.publica = modoHijo === 'publicar';

  const tanda = unicos.slice(0, cap);
  // Tanda corta: casi todo el catálogo ya está hecho o en espera. Se dice con
  // cifras y con la fecha del primer reintento en vez de dejarlo a la intuición.
  if (auto && tanda.length < cap) {
    const proximos = [...aplazadas.values()].map(fecha => Date.parse(fecha) + REINTENTO_MS).filter(Number.isFinite).sort((a, b) => a - b);
    const proximo = proximos.length ? new Date(proximos[0]).toISOString().slice(0, 10) : null;
    report.auto = { ...(report.auto || {}), agotado: { nuevos: tanda.length, en_espera: aplazadas.size, primero_reintento: proximo } };
    log?.(`\nSin títulos nuevos suficientes: ${tanda.length} de ${cap}. ${aplazadas.size} en espera${proximo ? `; el primero vuelve el ${proximo}` : ''}.`);
  }
  // El barrido de borradores atrasados se intenta una sola vez, en el primer título.
  let barridoHecho = false;
  for (const [indice, job] of tanda.entries()) {
    // Se deja margen para cerrar: mejor 120 aportes con informe que perder la tanda.
    const minutos = (now() - inicio) / 60000;
    if (indice > 0 && minutos >= minutosMax) {
      report.detenido_por_tiempo = { aportes_hechos: indice, minutos: Math.round(minutos), pendientes: tanda.length - indice };
      log?.(`\nSe alcanzó el presupuesto de ${minutosMax} min: ${indice} aportes hechos, ${tanda.length - indice} sin intentar.`);
      break;
    }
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
          // El atasco de borradores se manda a revisión una vez por tanda, antes
          // del primer aporte nuevo, no en cada título.
          UMBRA_BARRIDO: modoEnv === 'auto-publicar' && !barridoHecho ? '1' : '0',
          UMBRA_PENDIENTES: barridoHecho ? '[]' : JSON.stringify(pendientes),
          UMBRA_AUTO: '',
          UMBRA_MAX_APORTES: '1',
          UMBRA_REPORTE: '',
          UMBRA_TITULO: titulo,
          UMBRA_ANIO: anio,
          ...(job.imdb ? { UMBRA_IMDB: job.imdb, UMBRA_TIPO: job.tipo } : {}),
          ...(calidad ? { UMBRA_CALIDAD: calidad } : {}),
          UMBRA_OBRAS_PREVIAS: serializeWorkQualities(porObra)
        },
        writeFile: (path, content) => { capturado = content; },
        log: () => {}
      });
    } catch (error) {
      result = { exitCode: 1, error: scrub(error?.message || 'fallo inesperado'), report: {} };
    }
    barridoHecho = true;
    let interno = {};
    try { interno = capturado ? JSON.parse(capturado) : (result.report || {}); } catch { interno = result.report || {}; }
    // El informe de la tanda recoge el barrido del primer título, y se dice en
    // voz alta: el hijo tiene el registro silenciado.
    if (interno.borradores) {
      report.borradores = interno.borradores;
      const hechos = (interno.borradores.enviados || []).filter(item => !item.error).length;
      const fallados = (interno.borradores.enviados || []).filter(item => item.error).length;
      log?.(`\n· borradores previos: ${hechos} enviado(s), ${fallados} con error de ${interno.borradores.encontrados ?? 0} revisado(s)`);
    }
    // Un borrador creado sin enviar se anota para mandarlo en la próxima tanda.
    if (interno.borrador?.id && !interno.enviado) anotarPendiente({ ...interno.borrador, titulo: job.titulo || '' });
    for (const item of interno.aportes || []) {
      const clave = String(item?.imagen?.resolucion || '').toLowerCase();
      if (!clave || String(item?.resultado || '').startsWith('error')) continue;
      if (!porObra.has(item.work_id)) porObra.set(item.work_id, new Set());
      porObra.get(item.work_id).add(clave);
    }
    // Solo se salta lo que nadie pidió y no es una avería (ver `finish`).
    const saltado = job.origen === 'auto' && result.exitCode !== 0 && Boolean(interno.motivo) && interno.motivo !== 'sesion';
    let parar = result.exitCode !== 0 && ['sesion', 'limite'].includes(interno.motivo);
    // Un 401 suelto no cierra la tanda: se confirma con la API antes de parar.
    if (parar && interno.motivo === 'sesion') {
      const api = await sesionViva(env, fetcher);
      interno.sesion_api = api;
      if (api === 200) {
        parar = false;
        report.avisos = [...(report.avisos || []), `«${job.titulo || 'un título'}» dio 401 pero /api/sesion confirma la sesión: se sigue con el resto.`];
        log?.(`· ${job.titulo || 'un título'}: 401 puntual, la API confirma sesión; se sigue.`);
      }
    }
    const error = result.error ? scrub(result.error) : null;
    const omitido = saltado ? error : (interno.aportes || []).map(item => item?.resultado || '').find(texto => texto.startsWith('omitido')) || null;
    const resultado = {
      linea: job.linea ?? null,
      magnet: job.magnet ? etiqueta : null,
      titulo_pedido: titulo || null,
      anio_pedido: anio || null,
      exitCode: saltado ? 0 : result.exitCode,
      modo: interno.modo,
      torrent: interno.torrent || null,
      ficha: interno.ficha || null,
      pack: interno.pack ? { modo: interno.pack.modo, videos: interno.pack.videos, grupos: interno.pack.grupos } : null,
      borrador: interno.borrador || null,
      enviado: interno.enviado || null,
      motivo: interno.motivo || null,
      omitido,
      avisos: interno.avisos || [],
      error: saltado ? null : error
    };
    report.resultados.push(resultado);
    const ficha = resultado.ficha?.work_id ? ` en «${resultado.ficha.titulo}» (${resultado.ficha.anio}${resultado.ficha.nueva ? ', obra nueva' : ''})` : '';
    const estadoTitulo = resultado.error ? `error — ${resultado.error}`
      : omitido ? `omitido — ${omitido}`
        : resultado.borrador ? `borrador #${resultado.borrador.id}${ficha}` : 'ok';
    log?.(`· ${job.titulo || etiqueta.nombre || etiqueta.btih}: ${estadoTitulo}`);
    for (const aviso of resultado.avisos) if (aviso !== SESION_RENOVADA) log?.(`  ↳ ${scrub(aviso)}`);
    // El estado se guarda título a título: si el job se corta a la mitad, la
    // siguiente tanda no vuelve a crear los borradores que ya existen.
    if (auto && resultado.exitCode === 0 && !parar) {
      if (resultado.borrador) [claveTitulo(job), claveDe(job)].forEach(clave => hechas.add(clave));
      else aplazadas.set(claveDe(job), new Date(now()).toISOString());
      try {
        report.pendientes = pendientes.length;
        writeFile(estadoPath, writeAutoState(hechas, aplazadas, pendientes));
      } catch { /* el estado es una ayuda, no un requisito */ }
    }
    if (parar) {
      const faltan = tanda.length - indice - 1;
      if (interno.motivo === 'sesion') return finish(1, `${error}${faltan ? ` Quedan ${faltan} título(s) sin intentar.` : ''}`);
      // `limite` (cupo/429) ya se aplaza solo más abajo: aquí solo se corta el reto.
      if (interno.motivo === 'cf') {
        // Seguir solo empeoraría: se corta la tanda y se deja constancia.
        report.detenido_por_el_sitio = { motivo: interno.motivo, aportes_intentados: report.resultados.length, pendientes: faltan };
        return finish(1, `${error}${faltan ? ` Quedan ${faltan} título(s) sin intentar; se reanudan en la próxima tanda.` : ''}`);
      }
      report.avisos = [...(report.avisos || []), `UMBRA pide esperar antes de seguir: la tanda se detiene en «${titulo}» y quedan ${faltan} título(s) sin intentar.`];
      break;
    }
    if (espera && indice < tanda.length - 1) await (deps.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms))))(espera);
  }
  report.obras = [...porObra].map(([id, set]) => ({ work_id: id, calidades: [...set].sort() }));
  // Una tanda sin borradores acaba en verde, así que tiene que decirlo.
  if (auto && !report.resultados.some(item => item.borrador)) {
    report.avisos = [...(report.avisos || []), 'La tanda no creó ningún borrador: el motivo de cada título está en el registro y en el informe.'];
  }
  const errores = report.resultados.filter(item => item.exitCode !== 0);
  return finish(errores.length ? 1 : 0, errores.length ? `${errores.length} de ${report.resultados.length} aportes fallaron` : undefined);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cola = String(process.env.UMBRA_COLA ?? 'aportes.txt').trim();
  const hayCola = Boolean(cola) && existsSync(cola) && readFileSync(cola, 'utf8').trim().length > 0;
  const modoAuto = ['auto', 'auto-publicar'].includes(String(process.env.UMBRA_MODO || '').trim().toLowerCase());
  // Un magnet va siempre por la tanda, que deduce la calidad de su nombre.
  const hayMagnet = Boolean(String(process.env.UMBRA_MAGNETS || process.env.UMBRA_MAGNET || '').trim());
  const enLote = modoAuto || hayMagnet || hayCola;
  const result = enLote
    ? await runAportesEnLote({ log: message => console.log(message) })
    : await runAportarApi({ log: message => console.log(message) });
  for (const aviso of result.report?.avisos || []) console.log(`::warning::${aviso}`);
  if (result.error) console.error(`\n::error::${result.error}`);
  console.log(`\nInforme: ${process.env.UMBRA_REPORTE || 'umbra-aportar-api.json'}`);
  process.exit(result.exitCode);
}
