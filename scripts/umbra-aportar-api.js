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
  QUALITY_VALUES, RETO_CLOUDFLARE, apiRequest, buildContributionPayload, buildFiles, checkDuplicate, construirTecnicaCompleta, createDraft, deleteDraft, describePayload,
  draftPayload, esRetoCloudflare, extraerRateLimit, inspectSource, loadWork, mapSeriesFiles, normalizeSource, pickWork, planPack, qualityFromName, releaseTitle, requestKeyDeterminista, searchWorks, selectWork,
  readDraft, submitDraft, technicalLabels, updateDraft
} from '../addon/umbra-api.js';
import { deducirOrigen, deducirProcesado, episodesOf, esGrabacionDeCine, malaCalidad, normalizarOrigen, pesaPoco } from '../addon/umbra-release.js';
import { comparableTitle } from '../addon/common.js';
import { aniosDe, otraSerie, otroAnio } from '../addon/series-title.js';
import { ESPANOL, crearConsultorAudio, sinVariante, tieneVarianteExplicita } from '../addon/umbra-audio.js';
import {
  DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, detectSession, findCsrfToken, looksLikeLogin, normalizeUmbraBase,
  redactSecrets, safeUrlForReport, sanitizeCookie
} from '../addon/umbra-aportar.js';
import { conSesion, crearSesionGuardada, resolverCookieEnv } from '../addon/umbra-sesion.js';
import { credencialesDe, renovarSesion } from '../addon/umbra-login.js';
import { getCinemetaCatalog } from '../addon/catalog.js';
import { LANGUAGE_BADGES, clasificaIdiomas, languagesOf, normalizarIdiomaUmbra } from '../addon/languages.js';
import { lookupWebTitles, sameWorkTitle, searchWebTorrents, splitNameYear } from '../addon/web-torrents.js';
import { rankTorrents } from '../addon/umbra-aportar.js';
import { categoriaDeLlamada, crearGobernadorCuota, cupoDelServidor, debeSaltarPorCooldown, formatearEspera } from '../addon/umbra-cuota.js';
import { crearCacheUmbra, diasBackoffSinTorrent } from '../addon/umbra-cache.js';
import { crearTelemetria } from '../addon/umbra-telemetria.js';
import { descubrirCandidatosSmart, leerCursores, serializarCursores } from '../addon/umbra-descubrir.js';
import {
  buscarFichaUmbraBilingue,
  inspeccionDesdeTorrentLocal, leerTorrentLocal, prepararCandidatosParaInspeccion, puntuarTorrentPro
} from '../addon/umbra-torrent.js';
import { borradorEnBackoff, debeCortarPaginacionBorradores, faltantesEnPayload, intentarCompletarOrigen, intentarCompletarResolucion } from '../addon/umbra-borradores.js';
import { camposRechazados, prepararTecnica, rebajarCampos, vetarCampos } from '../addon/umbra-tecnica.js';
import { matrizDescarte, mensajeDescarte, resumenDescarte } from '../addon/umbra-descarte.js';
import { clasificarError, crearPresupuestoErrores, describirErrores, reintentar } from '../addon/umbra-resiliencia.js';

export { pickWork };

// `auto` elige títulos y deja borradores; `auto-publicar` hace lo mismo pero
// además los envía a revisión (antes hay que quererlo de verdad).
const MODES = ['descubrir', 'simulacro', 'borrador', 'publicar', 'auto', 'auto-publicar', 'borradores'];
const AUTO_SOURCES = [['movie', 'cm_top'], ['series', 'cm_top'], ['movie', 'cm_featured'], ['series', 'cm_featured']];
// Tope de páginas por lista en una tanda. Cinemeta sirve unas 50 fichas por
// página, así que son unas 2.000 por lista: de sobra para muchas tandas.
const AUTO_PAGINAS = 40;
// Avance cuando una página falla y aún no se sabe cuántas fichas trae cada una.
const AUTO_SALTO = 50;
const AUTO_STATE = '.umbra-estado.json';
// Las series largas pesan varios MB: Cinemeta lista todos sus episodios.
const MAX_META_SERIE = 16 * 1024 * 1024;
// Series que se consultan por tanda y episodios seguidos sin release con los que
// se deja una serie hasta la siguiente.
const MAX_SERIES_TANDA = 40;
const MAX_SIN_FUENTE = 3;
// Cuántos aportes por tanda, editable sin tocar el workflow.
const TANDA_FILE = '.umbra-cantidad';
// Lo que hoy no se puede aportar (sin release en español, sin ficha…) se vuelve
// a mirar a los 7 días. Sin esta espera, los primeros títulos del catálogo
// popular ocuparían todas las tandas y nunca se llegaría a los demás.
const REINTENTO_MS = 7 * 86_400_000;
// Otros releases que se prueban si el elegido no se puede inspeccionar o no trae
// vídeos: cada uno gasta una comprobación del cupo de UMBRA.
const ALTERNATIVAS = 2;
// Veces por tanda que se espera a que UMBRA reponga el cupo.
const MAX_ESPERAS_CUPO = 4;
// Rango admitido por defecto: 1080p y 4K. Fuera quedan 480p/DVD y las
// fuentes cuya calidad no se puede deducir del nombre.
const DEFAULT_QUALITIES = ['2160p', '1080p'];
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
 * México) y el castellano es `es-ES`. «Español» a secas no tiene código: puede ser
 * cualquiera de los dos y lo decide el audio, no el nombre.
 */
const AUDIO_CODES = {
  latino: 'es', castellano: 'es-ES', ingles: 'en', frances: 'fr', aleman: 'de', italiano: 'it',
  portugues: 'pt', 'portugues-br': 'pt-BR', japones: 'ja', coreano: 'ko', chino: 'zh', ruso: 'ru', arabe: 'ar',
  hindi: 'hi', turco: 'tr', polaco: 'pl', tailandes: 'th', sueco: 'sv', danes: 'da', noruego: 'no', finlandes: 'fi',
  // Idiomas que emite `LANGUAGE_BADGES` y que no tenían código: al enviar se
  // descartaba su pista en silencio (`filter(Boolean)` sobre códigos vacíos).
  hungaro: 'hu', holandes: 'nl', griego: 'el', hebreo: 'he', ucraniano: 'uk', rumano: 'ro', checo: 'cs',
  tamil: 'ta'
};
const SESION_RENOVADA = 'UMBRA ha cambiado el identificador de la sesión durante la ejecución y no se pudo guardar el nuevo. La cookie de UMBRA_COOKIE puede no valer en la próxima: cópiala de nuevo.';
// Lo de los 7 días y el cambio de identificador lo dice https://umbra-lat.org/legal/cookies
const SESION_CADUCADA = 'La cookie no tiene sesión activa. UMBRA cierra cada sesión a los 7 días como máximo y cambia su identificador cada cierto tiempo, también cuando la usas en tu navegador. Con UMBRA_USUARIO y UMBRA_CLAVE el bot entra solo; si no están, entra en una ventana de incógnito, copia la cookie en UMBRA_COOKIE y cierra la ventana sin cerrar sesión.';

const cleanSpace = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const listEnv = (env, name) => String(env[name] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
const listIdiomasEnv = (env, name = 'UMBRA_IDIOMAS') => [...new Set(
  String(env[name] || '').split(',').map(value => normalizarIdiomaUmbra(value) || value.trim().toLowerCase()).filter(Boolean)
)];
const codigoAudioNorm = code => {
  const c = String(code || '').trim().toLowerCase();
  if (!c || c === 'unknown') return '';
  if (c === 'es' || c === 'es-419' || c === 'es419' || c === 'es-la' || c === 'esla' || c === 'es-mx' || c === 'esmx'
    || c === 'es-lat' || c === 'eslat' || c === 'spl' || c === 'snl'
    || /^es-(?:ar|co|cl|pe|ve|uy|ec|cr|pa|do|pr|bo|py|gt|hn|sv|ni|cu)$/i.test(c)
    || /^(?:spa|esp|espa)-(?:419|la|mx|lat)$/i.test(c)) return 'es';
  if (c === 'es-es' || c === 'eses' || c === 'sca'
    || /^(?:spa|esp|espa)-(?:es|cas|cast)$/i.test(c) || /^es-(?:cas|cast)$/i.test(c)) return 'es-ES';
  if (c === 'spa' || c === 'esp' || c === 'espa' || c === 'spn') return 'es-variante';
  return c;
};
const esCodigoEspanol = code => {
  const norm = codigoAudioNorm(code);
  return norm === 'es' || norm === 'es-ES' || norm === 'es-variante';
};
/**
 * Modo estricto de UMBRA: solo castellano, latino o español. Activo por
 * defecto; con `UMBRA_SOLO_ESPANOL=0` vuelve el comportamiento anterior (el
 * filtro de `UMBRA_IDIOMAS` manda y lo no español puede pasar si se pide).
 */
const soloEspanol = env => String(env.UMBRA_SOLO_ESPANOL ?? '1').trim() !== '0';
/** ¿Se borran los borradores con audio confirmado no español? Opt-in: es destructivo. */
const purgarNoEspanol = env => String(env.UMBRA_PURGAR_NO_ESPANOL ?? '0').trim() === '1';
const borrarDuplicados = env => String(env.UMBRA_BORRAR_DUPLICADOS ?? '0').trim() === '1';
const intEnv = (env, name, fallback = null, min = 1) => {
  const raw = String(env[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min ? value : fallback;
};

const idsDeIdioma = languages => (Array.isArray(languages) ? languages : []).map(item => cleanSpace(item?.id || item?.label || item).toLowerCase());
/**
 * ¿Es un idioma declarado que se puede clasificar? `otro` es un idioma conocido
 * que no es español (lo devuelve `languagesOf`): tiene que conservarse para que
 * el modo estricto lo rechace, no filtrarse como «sin idioma».
 */
const conocido = id => id === 'espanol' || id === 'otro' || Boolean(AUDIO_CODES[id]) || Boolean(LANGUAGE_BADGES[id]);
const enPistas = ids => ids.map(id => ({ id, label: LANGUAGE_BADGES[id] || id }));
/** Se sabe el idioma y, si es español, cuál de los dos. */
const idiomaClaro = ids => ids.some(conocido) && !sinVariante(ids);

/**
 * Pistas de audio que declara el release: todas, como pide el asistente. Si no
 * declara ninguna va `unknown`; nunca se supone que sea español. Tampoco se
 * supone cuál: con «Español» a secas queda `unknown`, aunque diga también inglés,
 * porque declarar solo el inglés sería falso.
 */
export function audioTracksFrom(languages) {
  const ids = idsDeIdioma(languages);
  const codes = new Set(sinVariante(ids) ? [] : ids.map(id => AUDIO_CODES[id]).filter(Boolean));
  return [...(codes.size ? codes : ['unknown'])].map(language => ({ language }));
}

/**
 * Idiomas de audio que dicen los nombres de los archivos, solo los que UMBRA
 * conoce. Detecta Dual-Lat, Dual-Cast, Castellano, Latino, Español y sus
 * variantes (Cast, Cas, Lat, Latam, ES-419, ES-MX, ES-LA, ES-ES, Cast.5.1,
 * [ESPA], DualLat, DualCast, Dual-Lat-VOSE…) sin falsos positivos con títulos
 * comerciales como «The Italian Job», «The Spanish Prisoner», «The French
 * Dispatch», «Cast Away» o subtítulos como «Subtitulado Esp».
 */
const IDIOMA_INI = String.raw`(?:^|[\s._\-\[(])`;
const IDIOMA_FIN = String.raw`(?=$|[\s._\-\)\]])`;
const RE_CASTELLANO = new RegExp(`${IDIOMA_INI}(?:castellano|castiliano|castizo|ib[eé]rico|peninsular|castilian|sca|es[\\s._-]*es|esp[\\s._-]*es|spa[\\s._-]*es|espa[\\s._-]*es|es[\\s._-]*cast|esp[\\s._-]*cast|spa[\\s._-]*cast|espa[\\s._-]*cast|es[\\s._-]*cas|esp[\\s._-]*cas|spa[\\s._-]*cas|dual[\\s._-]*cast(?:ellano|iliano|ilian)?|dual[\\s._-]*cas|dual[\\s._-]*castizo|dual[\\s._-]*ib[eé]rico|dual[\\s._-]*peninsular)${IDIOMA_FIN}`, 'i');
const RE_NO_CASTELLANO = new RegExp(`${IDIOMA_INI}(?:no|sin)[\\s._-]+(?:(?:audio|doblaje|doblado)[\\s._-]+)?(?:dual[\\s._-]+)?(?:castellano|castiliano|castizo|cast|cas)${IDIOMA_FIN}`, 'i');
const RE_LATINO = new RegExp(`${IDIOMA_INI}(?:latino|latina|latam|latinoamerican[oa]|latinoam[eé]rica|hispanoamerican[oa]|hispanoam[eé]rica|latin[\\s._-]+american|es[\\s._-]*(?:419|la|mx|lat)|esp[\\s._-]*(?:419|la|mx|lat)|spa[\\s._-]*(?:419|la|mx|lat)|espa[\\s._-]*(?:419|la|mx|lat)|spl|snl|dual[\\s._-]*lat(?:ino|am|in)?|dual[\\s._-]*(?:la|mx|419|neutro)|doblaje[\\s._-]*mexicano|audio[\\s._-]*latin[oa])${IDIOMA_FIN}`, 'i');
const RE_NO_LATINO = new RegExp(`${IDIOMA_INI}(?:no|sin)[\\s._-]+(?:(?:audio|doblaje|doblado)[\\s._-]+)?(?:dual[\\s._-]+)?(?:latino|latina|latam|lat)${IDIOMA_FIN}`, 'i');
const RE_ESPANOL = new RegExp(`${IDIOMA_INI}(?:espa[nñ]ol|dual[\\s._-]*esp(?:a|anol)?|dual[\\s._-]*spa|spn)${IDIOMA_FIN}`, 'i');
const RE_NO_ESPANOL = new RegExp(`${IDIOMA_INI}(?:no|sin)[\\s._-]+(?:(?:audio|doblaje|doblado)[\\s._-]+)?(?:dual[\\s._-]+)?(?:espa[nñ]ol|spanish|esp|spa)${IDIOMA_FIN}`, 'i');
const RE_FALSO_CAST = new RegExp(`${IDIOMA_INI}(?:cast[\\s._-]+away|full[\\s._-]+cast|all[\\s._-]+star[\\s._-]+cast|original[\\s._-]+cast|ensemble[\\s._-]+cast|entire[\\s._-]+cast|voice[\\s._-]+cast|cast[\\s._-]+comment\\w*|cast[\\s._-]+crew|cast[\\s._-]+and[\\s._-]+crew|cast[\\s._-]+interview\\w*|cast[\\s._-]+reunion|cast[\\s._-]+intro|(?:no|sin)[\\s._-]+(?:dual[\\s._-]+)?(?:lat|cast|cas))${IDIOMA_FIN}`, 'i');
const RE_PEGADO_LATINO = new RegExp(`${IDIOMA_INI}(?:dual(?:latino|latam|lat)|espa?lat|esla|esmx|es419|esplat|spalat|espalat|lat(?:eng|ing|cast|cas)|(?:eng|ing|cast|cas)lat|latinoneutro|espanolneutro)${IDIOMA_FIN}`, 'i');
const RE_PEGADO_CASTELLANO = new RegExp(`${IDIOMA_INI}(?:dual(?:castellano|castilian|castiliano|castizo|cast|cas)|espa?cast|eses|escas|escast|spacas|spacast|espcas|espcast|cast(?:eng|ing|lat|cas)|cas(?:eng|ing|lat|cast)|(?:eng|ing|lat)cas|(?:eng|ing|lat)cast|castellanoneutro)${IDIOMA_FIN}`, 'i');
const RE_TECH_COLA = /(?:[\s._\-)(]+(?:(?:\d{3,4}[pi]|4k|uhd|f?hd|hdr\d*\+?|dovi|10bit|8bit|h26[45]|av1|divx|web|web[\s._-]?dl|web[\s._-]?rip|bluray|blu[\s._-]?ray|bdrip|brrip|bdremux|remux|dvdrip|dvd|hdtv|microhd|multi|proper|repack|ddp\+?\d*|dd\+?\d*|ac3|eac3|aac\d*|dts|truehd|atmos|flac|opus|amzn|dsnp|atvp|hmax|hulu|nf|mkv|mp4|avi|m4v|m2ts|mov|webm|[1257]\.[01]|espa[nñ]ol|espanol|spanish|audio|doblaje|doblado|dual)))+$/i;
export function idiomasEn(rutas) {
  const hallados = new Set();
  for (const cruda of (Array.isArray(rutas) ? rutas : [rutas]).flatMap(ruta => String(ruta || '').split('/'))) {
    const parte = cruda.replace(/Ã[±‘\u0091]/g, 'ñ').replace(/ã[‘±]/g, 'ñ');
    if (!parte.trim()) continue;
    // 1) Nombre completo: `languagesOf` resuelve `Dune.2021.Cast.1080p.WEB-DL.mkv`,
    //    `Dune.2021.Dual-Lat.1080p.mkv`, `Show.S01E01.Cast.mkv`, `[ESPA]`…
    for (const id of languagesOf(parte)) hallados.add(id);
    // 2) Desde año / resolución / episodio / corchetes: evita falsos positivos
    //    cuando el título contiene otro idioma delante del año («Un italiano en Noruega 2020 1080p Castellano»).
    const corte = parte.search(/(?:19|20)\d{2}(?!\d)|\d{3,4}[pi]\b|s\d{1,2}[\s._-]*e\d|\d{1,2}x\d{2}|[[(]/i);
    if (corte >= 0) {
      const desdeCorte = parte.slice(corte);
      for (const id of languagesOf(desdeCorte)) hallados.add(id);
      // Quita el propio año/resolución inicial para que «2021.Cast.1080p» o «1080p.Dual-Lat» no tenga el año en índice 0.
      const sinMarcaInicial = desdeCorte.replace(/^(?:(?:19|20)\d{2}|\d{3,4}[pi]|4k|uhd|s\d{1,2}[\s._-]*e\d{1,4}|\d{1,2}x\d{2,4})[\s._\-)\]]+/i, '');
      if (sinMarcaInicial && sinMarcaInicial !== desdeCorte) {
        for (const id of languagesOf(sinMarcaInicial)) hallados.add(id);
      }
    }
    // 3) Sin año ni resolución (carpetas o archivos como «Dune Dual-Lat.mkv», «Dune Dual-Cast.mkv»,
    //    «Dune Cast.mkv», «DualCast.mkv», «DualLat.mkv», «Dual-Cas.mkv», «Cas.mkv», «Lat.mkv», «Serie Castellano»).
    const esSub = /(?<![a-z0-9])(?:vose|v[._\s-]+o[._\s-]+s[._\s-]+e|subt[ií]tul\w*|subs?)(?![a-z0-9])/i.test(parte)
      && !/(?:audio|doblaje|doblado|dublado)/i.test(parte);
    if (!esSub) {
      if (RE_CASTELLANO.test(parte) && !RE_NO_CASTELLANO.test(parte) && !RE_FALSO_CAST.test(parte)) hallados.add('castellano');
      if (RE_LATINO.test(parte) && !RE_NO_LATINO.test(parte)) hallados.add('latino');
      if (RE_ESPANOL.test(parte) && !RE_NO_ESPANOL.test(parte) && !/(?:the\s+spanish|spanish\s+prisoner|spanish\s+princess)/i.test(parte)) hallados.add('espanol');
      // «Cast», «Cas», «Lat», «Esp», «Spa», «Espa» como sufijo de archivo o antes de datos técnicos («Dune.Cast.mkv», «Peli.Cast.1080p.mkv»).
      const sinExt = parte.replace(/\.(?:mkv|mp4|avi|m4v|mov|ts|m2ts|webm|flv|wmv)$/i, '');
      const sinTech = sinExt.replace(RE_TECH_COLA, '');
      const esFalsoCast = RE_FALSO_CAST.test(sinTech) || RE_FALSO_CAST.test(sinExt);
      if (!esFalsoCast && (/(?:^|[\s._\-])(cast|cas)$/i.test(sinTech) || /(?:^|[\s._\-])(cast|cas)$/i.test(sinExt))) hallados.add('castellano');
      if (!esFalsoCast && (/(?:^|[\s._\-])(lat)$/i.test(sinTech) || /(?:^|[\s._\-])(lat)$/i.test(sinExt)) && !/(?:latin[\s._-]*lover|the[\s._-]*lat[\s._-]*)/i.test(sinTech)) hallados.add('latino');
      if (!esSub && /(?:^|[\s._\-])(esp|spa|espa)$/i.test(sinTech)) hallados.add('espanol');
      // Códigos pegados («DualLat», «DualCast», «DualCas», «CastIng», «LatIng», «EspaLat», «EspaCast»).
      if (RE_PEGADO_LATINO.test(parte)) hallados.add('latino');
      if (RE_PEGADO_CASTELLANO.test(parte)) hallados.add('castellano');
    }
  }
  const limpios = [...hallados].filter(conocido);
  return (limpios.includes('latino') || limpios.includes('castellano'))
    ? limpios.filter(id => id !== 'espanol')
    : limpios;
}
const conIdioma = pistas => (pistas || []).some(pista => pista?.language && pista.language !== 'unknown');

/** Un «no se puede aportar» esperable, para distinguirlo de una avería. */
const sinAporte = (motivo, mensaje) => Object.assign(new Error(mensaje), { motivo });

/**
 * Ids de las fuentes que trajeron un torrent (`torrentio`, `magnetio`, `knaben`…).
 * Los torrents fusionados por info-hash pueden venir de varias; los antiguos, sin
 * `provider`, caen a su etiqueta visible. Sin esto el informe decía `fuentes: []`
 * y parecía que el bot no consultaba los addons.
 */
const fuentesDeTorrent = item => {
  const ids = Array.isArray(item?.providers) ? item.providers.map(id => String(id || '').trim()).filter(Boolean) : [];
  if (ids.length) return ids;
  if (item?.provider) return [String(item.provider).trim()].filter(Boolean);
  return item?.source ? [String(item.source).trim()].filter(Boolean) : [];
};

/**
 * De dónde sale el idioma que se declara en el aporte. `perfilEspanol` significa
 * que el español no lo dice el release: lo declara el perfil del addon
 * (Magnetio `languages=es`), y el informe debe decirlo así en vez de «nombre».
 */
export const idiomaSegunDe = torrent => torrent?.audioSegun
  || (torrent?.perfilEspanol ? 'perfil del addon' : 'nombre');

/**
 * Resumen compacto de qué fuentes fallaron y cuáles respondieron con torrents
 * (para el informe): `succeeded`/`failed`, por fuente el código del fallo y
 * cuántas veces, y `respondieron` con los torrents que devolvió cada fuente antes
 * de los filtros. Los nombres y códigos vienen ya saneados del buscador.
 */
const fuentesStats = payload => {
  const stats = payload?.stats;
  if (!stats || typeof stats !== 'object') return null;
  const resumen = {};
  for (const entry of Array.isArray(stats.failures) ? stats.failures : []) {
    const fuente = String(entry?.source || 'unknown').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'unknown';
    const code = /^[A-Z][A-Z0-9_]{1,40}$/.test(String(entry?.code || '')) ? entry.code : 'UPSTREAM_UNAVAILABLE';
    resumen[`${fuente}:${code}`] = (resumen[`${fuente}:${code}`] || 0) + 1;
  }
  return {
    succeeded: Number(stats.succeeded) || 0,
    failed: Number(stats.failed) || 0,
    byCode: stats.byCode && typeof stats.byCode === 'object' ? stats.byCode : {},
    skipped: Array.isArray(stats.skipped) ? stats.skipped.length : Number(stats.skipped) || 0,
    fuentes: resumen,
    respondieron: Object.fromEntries(Object.entries(stats.respondieron || {})
      .filter(([, cuantos]) => Number(cuantos) > 0)
      .map(([fuente, cuantos]) => [String(fuente).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'unknown', Number(cuantos)]))
  };
};
/** «con torrents: torrentio 9, magnetio 2» de las fuentes que respondieron. */
const fuentesConTorrents = stats => {
  const entradas = Object.entries(stats?.respondieron || {}).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return entradas.length ? `; con torrents: ${entradas.map(([fuente, cuantos]) => `${fuente} ${cuantos}`).join(', ')}` : '';
};
/** «peerflix:UPSTREAM_TIMEOUT×2, torrentio:UPSTREAM_UNAVAILABLE×1» (los 5 más frecuentes). */
const fuentesDetalle = stats => {
  if (!stats || !Object.keys(stats.fuentes).length) return '';
  const texto = Object.entries(stats.fuentes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([clave, n]) => `${clave}×${n}`).join(', ');
  return `; ${texto}`;
};

/** Fallos del sitio que valen para toda la tanda: los demás títulos acabarían igual. */
const motivoDelSitio = error => (error?.cf ? 'cf' : error?.session ? 'sesion' : error?.status === 429 ? 'limite' : '');

/** Mismo título, admitiendo el año pegado («Dune (2021)») o propio («Blade Runner 2049»). */
const mismoTitulo = (titulo, buscado) => [buscado, splitNameYear(buscado).title].some(nombre => sameWorkTitle(titulo, nombre));

const tipoDe = kind => ({ movie: 'movie', series: 'series', tv: 'series' })[String(kind || '').toLowerCase()] || null;

/** `«Dune» (2021, tt1160419) · «Dune» (1984, tt0087182)` para los mensajes. */
const listar = obras => obras.slice(0, 4)
  .map(({ titulo, datos }) => `«${titulo}» (${datos.filter(Boolean).join(', ')})`).join(' · ');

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
export async function autoCandidates(fetcher, env, { exclude = new Set(), limit = 15, paginas = AUTO_PAGINAS, alVer = () => {} } = {}) {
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
        // También lo que se salta: así se sabe qué series ya empezadas hay.
        alVer({ titulo, anio, clave, tipo: lista.type, imdb: item.id });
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

/**
 * Series ya empezadas y qué episodios se han aportado:
 * `Map{ clave => { titulo, anio, imdb, fecha, hechos: Set{'1x1'} } }`.
 */
export function readSeries(text) {
  try {
    const entradas = Object.entries(JSON.parse(String(text || '{}'))?.series || {});
    return new Map(entradas.filter(([, serie]) => /^tt\d+$/.test(serie?.imdb)).map(([clave, serie]) => [clave, { ...serie, hechos: new Set(String(serie.hechos || '').split(' ').filter(Boolean)) }]));
  } catch {
    return new Map();
  }
}

/** Episodios ya estrenados de una serie según Cinemeta, en orden y sin especiales. */
export async function episodiosEstrenados(fetcher, imdb, ahora = Date.now()) {
  const respuesta = await fetcher(`https://v3-cinemeta.strem.io/meta/series/${imdb}.json`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (Number(respuesta?.status) !== 200) throw new Error(`Cinemeta: HTTP ${respuesta?.status}`);
  const texto = await respuesta.text();
  if (texto.length > MAX_META_SERIE) throw new Error('Cinemeta: respuesta demasiado grande');
  const vistos = new Map();
  for (const video of JSON.parse(texto)?.meta?.videos || []) {
    const season = Number(video?.season);
    const episode = Number(video?.episode ?? video?.number);
    const estreno = Date.parse(video?.released || video?.firstAired || '');
    // El buscador admite hasta el 999.
    if (!(season > 0 && season <= 999 && episode > 0 && episode <= 999) || !(estreno <= ahora)) continue;
    vistos.set(`${season}x${episode}`, { season, episode, anio: new Date(estreno).getUTCFullYear() });
  }
  return [...vistos.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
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

/**
 * Borradores que el barrido no debe tocar: los que tiene que `revisar` una persona
 * y los `bloqueados`, que UMBRA rechazó y siguen igual (`{ id: { revision, fecha } }`).
 */
export function readDraftMemory(text) {
  try {
    const { revisar, bloqueados } = JSON.parse(String(text || '{}')) || {};
    return { revisar: new Set((Array.isArray(revisar) ? revisar : []).map(Number)), bloqueados: { ...bloqueados } };
  } catch {
    return { revisar: new Set(), bloqueados: {} };
  }
}

/** Borradores a los que falta buscarles otro torrent (ver `enviarBorradoresPendientes`). */
export function readReplacements(text) {
  try {
    const lista = JSON.parse(String(text || '{}'))?.sustituir;
    return (Array.isArray(lista) ? lista : []).filter(item => Number(item?.id) > 0 && Number(item.work_id) > 0 && item.titulo);
  } catch {
    return [];
  }
}

/** Lee el JSON completo de `.umbra-estado.json` de forma defensiva (campos Pro incluidos). */
export function leerEstadoPro(text) {
  try {
    const data = JSON.parse(String(text || '{}'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export function writeAutoState(hechas, aplazadas = new Map(), pendientes = [], {
  revisar = new Set(), bloqueados = {}, series = new Map(), sustituir = [],
  cache = null, telemetria = null, cursores = null, cupo_hasta = null, cupo_motivo = '', meta = null,
  cupo_restante = null, cupo_limite = null, cupo_reset = null
} = {}) {
  const data = {
    actualizado: new Date().toISOString(),
    hechas: [...hechas].slice(-4000),
    aplazadas: Object.fromEntries([...aplazadas].slice(-4000)),
    // Borradores creados y no enviados: se envían en la siguiente tanda por id,
    // sin depender de que exista una ruta para listarlos.
    pendientes: pendientes.filter(item => Number(item?.id) > 0).slice(-200),
    revisar: [...revisar].slice(-500),
    bloqueados: Object.fromEntries(Object.entries(bloqueados).slice(-500)),
    sustituir: sustituir.slice(-200),
    series: Object.fromEntries([...series].slice(-2000).map(([clave, serie]) => [clave, { ...serie, hechos: [...serie.hechos].join(' ') }]))
  };
  if (cache && typeof cache === 'object') data.cache = cache;
  if (telemetria && typeof telemetria === 'object') data.telemetria = telemetria;
  if (cursores && typeof cursores === 'object') data.cursores = cursores;
  // Meta acumulada de aportes ENVIADOS entre tandas (`{ enviados }`): la
  // campaña no para hasta alcanzarla, contando solo los enviados.
  if (meta && typeof meta === 'object') data.meta = meta;
  if (cupo_hasta) {
    data.cupo_hasta = cupo_hasta;
    if (cupo_motivo) data.cupo_motivo = cupo_motivo;
  }
  // Cupo declarado por el sitio (`X-RateLimit-*`). Se guarda aparte del
  // `Retry-After` de un 429: el primero recorta el presupuesto, el segundo
  // pausa la tanda.
  const hayRestante = cupo_restante !== null && cupo_restante !== undefined && String(cupo_restante).trim() !== '' && Number.isFinite(Number(cupo_restante)) && Number(cupo_restante) >= 0;
  const hayLimite = cupo_limite !== null && cupo_limite !== undefined && String(cupo_limite).trim() !== '' && Number.isFinite(Number(cupo_limite)) && Number(cupo_limite) > 0;
  if (hayRestante) data.cupo_restante = Math.floor(Number(cupo_restante));
  if (hayLimite) data.cupo_limite = Math.floor(Number(cupo_limite));
  if (cupo_reset) data.cupo_reset = String(cupo_reset);
  return JSON.stringify(data, null, 1);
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

/** Calidades aceptadas: por defecto, 1080p y 4K. */
function qualitiesEnv(env) {
  const pedidas = listEnv(env, 'UMBRA_CALIDADES');
  if (!pedidas.length) return DEFAULT_QUALITIES;
  const validas = pedidas.filter(value => QUALITY_VALUES.includes(value));
  return validas.length ? validas : DEFAULT_QUALITIES;
}

/** ¿Este nombre o valor dice una resolución por debajo de las aceptadas? */
const pocaResolucion = (texto, aceptadas) => {
  const alturas = aceptadas.map(value => parseInt(value, 10));
  if (!alturas.length || alturas.some(Number.isNaN)) return false;
  const nombre = String(texto || '').split('/').pop();
  const calidad = qualityFromName(nombre);
  const altura = parseInt(calidad, 10) || Number(nombre.match(/\b(\d{3})[pi]\b/i)?.[1]) || 0;
  return altura > 0 && altura < Math.min(...alturas);
};

/**
 * Por qué no se aporta una fuente aunque su nombre diga una calidad aceptada: es de
 * cine, está estirada, sus archivos dicen otra resolución o pesan demasiado poco.
 * `files` son `{ path, size_bytes }`. Sin la duración se supone una corta (80 min, o
 * 20 en series): así solo cae lo que no puede ser de esa calidad.
 */
function porQueEsMala(files, { nombre = '', calidad = '', aceptadas = [], minutos = 0, serie = false } = {}) {
  const videos = files.map(file => ({ ...file, calidad: qualityFromName(file.path) })).map(file => ({ ...file, calidad: file.calidad === 'other' ? String(calidad).toLowerCase() : file.calidad }));
  const mala = malaCalidad(files.map(file => file.path), nombre);
  if (mala) return mala;
  const baja = videos.find(file => pocaResolucion(file.path, aceptadas));
  if (baja && videos.every(file => pocaResolucion(file.path, aceptadas))) return `de menos de ${Math.min(...aceptadas.map(value => parseInt(value, 10)))}p («${baja.path.split('/').pop()}»)`;
  const duracion = Number(minutos) >= 10 && Number(minutos) <= 400 ? Number(minutos) : serie ? 20 : 80;
  if (videos.length && videos.every(file => pesaPoco(file.size_bytes, file.calidad, duracion))) {
    return `un ${videos[0].calidad} falso: pesa ${Math.round(Math.max(...videos.map(file => Number(file.size_bytes))) / 1e6)} MB, muy poco para esa calidad`;
  }
  return '';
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
  const languages = listIdiomasEnv(env, 'UMBRA_IDIOMAS');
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
 *
 * Con `audio` (ver `crearConsultorAudio`), si ningún release deja claro su origen
 * y su idioma se mira qué pistas llevan de verdad y de dónde salen: así entra el que
 * no lo dice en el nombre y sale el que dice «Español» y no lo es. Las grabaciones de cine no
 * se aportan.
 */
export async function findTorrent(fetcher, env, search = searchWebTorrents, audio = null) {
  const manual = torrentFromMagnet(env);
  if (manual) return manual;
  const idiomasPedido = listIdiomasEnv(env, 'UMBRA_IDIOMAS');
  const permitirSinIdioma = String(env.UMBRA_PERMITIR_SIN_IDIOMA || '').trim() === '1';
  const languages = idiomasPedido.length
    ? idiomasPedido
    : (soloEspanol(env) && !permitirSinIdioma ? ['castellano', 'latino', 'espanol'] : []);
  const qualities = qualitiesEnv(env);
  const minSeeders = intEnv(env, 'UMBRA_MIN_SEEDERS', 3, 0);
  const input = {
    name: cleanSpace(env.UMBRA_TITULO),
    type: String(env.UMBRA_TIPO || 'auto').trim().toLowerCase(),
    imdbId: cleanSpace(env.UMBRA_IMDB) || null,
    tmdbId: intEnv(env, 'UMBRA_TMDB', null),
    nameYear: intEnv(env, 'UMBRA_ANIO', null),
    ...episodioPedido(env)
  };
  if (!input.name && !input.imdbId && !input.tmdbId) throw new Error('Indica UMBRA_TITULO, UMBRA_IMDB o UMBRA_TMDB.');

  // El motor descarta lo que no declare un idioma pedido; `unknown` es su
  // etiqueta para los releases que no dicen ninguno.
  const pedidos = permitirSinIdioma ? [...languages, 'unknown'] : languages;
  const consultar = async consulta => {
    let respuesta;
    try {
      respuesta = await search(consulta, fetcher, { env, qualities, ...(languages.length ? { languages: pedidos } : {}) });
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
  if (payload.ok === false) throw new Error(`${String(payload.error || 'El buscador no pudo consultar ninguna fuente.')} (fuentes${fuentesDetalle(fuentesStats(payload)) || ': sin datos'})`);

  const { work } = payload;
  const lista = respuesta => (Array.isArray(respuesta?.torrents) ? respuesta.torrents : []);
  const deOtraObra = [];
  // Al cambiar el torrent de un borrador, el que ya tiene no cuenta y el nuevo ha de
  // decir origen e idioma: si no, se quedaría a medias otra vez.
  const excluidos = new Set(listEnv(env, 'UMBRA_EXCLUIR'));
  const exigente = Boolean(intEnv(env, 'UMBRA_SUSTITUYE', null));
  const soloEsta = todos => {
    const torrents = todos.filter(item => !excluidos.has(String(item.infoHash || '').toLowerCase()));
    const { validos, ajenos } = filtrarSerie(torrents, work, { ...input, anioEpisodio: intEnv(env, 'UMBRA_ANIO_EPISODIO', null) });
    deOtraObra.push(...ajenos);
    return validos;
  };
  const encontrados = soloEsta(lista(payload));
  // Descarte exhaustivo: se evalúan TODAS las combinaciones de los filtros
  // relajables (idioma × calidad × seeders) sobre los torrents de la tanda y la
  // escalera de pasadas sale de las que de verdad aceptarían alguno. Así cada
  // descarte tiene motivo y no se pierde una copia por probar combinaciones fijas.
  let ultimaMatriz = null;
  const pasadasDe = torrents => {
    const matriz = matrizDescarte(torrents, {
      idiomas: [...languages],
      calidades: qualities,
      minSeeders,
      spanishOnly: soloEspanol(env),
      permiteIdiomaLibre: permitirSinIdioma,
      permiteCalidadLibre: false
    });
    ultimaMatriz = matriz;
    // La pasada estricta va siempre primero, aunque la matriz no vea nada: manda
    // `rankTorrents`, que conoce matices (variantes, origen) que la matriz resume.
    const estricta = { requireLanguage: true, minSeeders, allowUnknownSeeders: false, relajado: null };
    const relajadas = [];
    const vistos = new Set([`exigido|${minSeeders}`]);
    for (const fila of matriz.escalera) {
      if (!fila.relajaciones) continue;
      // Los seeders solo se relajan hasta el final (0 y desconocidos): los pasos
      // intermedios no cambian qué se manda y sí complican el informe.
      if (fila.politica.minSeeders > 0) continue;
      const clave = `${fila.politica.idioma}|${fila.politica.minSeeders}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      // Texto para el informe: dice exactamente qué se afloja en cada pasada.
      const texto = fila.politica.idioma === 'cualquiera' ? 'idioma sin confirmar'
        : fila.politica.idioma === 'espanol' ? 'español sin variante'
          : 'sin mínimo de seeders';
      relajadas.push({
        requireLanguage: fila.politica.idioma !== 'cualquiera',
        minSeeders: fila.politica.minSeeders,
        allowUnknownSeeders: fila.politica.permitirSeedersDesconocidos,
        relajado: texto,
        aceptaria: fila.acepta
      });
    }
    return [estricta, ...relajadas];
  };
  // UMBRA no deja enviar un aporte sin origen ni idioma: se prefiere el que dice
  // los dos y, si no lo hay, el que aclara el idioma: su origen aún puede salir en
  // los archivos, y si no sale se prueba una alternativa que sí lo diga.
  const COMPLETO = 3;
  const conOrigen = item => Boolean(origenDeRelease(item));
  const notaDe = item => {
    const ids = idsDeIdioma(item.languages);
    const tieneVar = tieneVarianteExplicita(ids) ? 2 : (sinVariante(ids) ? 0 : 1);
    return tieneVar + (conOrigen(item) ? 1 : 0);
  };
  // Con 20 seeders ya baja bien: a partir de ahí pesa más la variante explícita y de dónde sale la copia.
  const SANO = 20;
  const ORIGENES = { 'Blu-ray': 3, 'WEB-DL': 3, WEBRip: 1 };
  const semillas = item => Math.min(Number(item.seeders) || 0, SANO);
  const origenDe = item => ORIGENES[origenDeRelease(item)] || 0;
  const calidadPts = item => (String(item?.quality || '').toLowerCase() === '2160p' ? 1 : 0);
  const elegir = torrents => {
    let rejected = [];
    let mejor = null;
    for (const { relajado = null, aceptaria = 0, ...filtro } of pasadasDe(torrents)) {
      // Con algo que pasa los filtros estrictos no se relaja nada: las pasadas
      // relajadas solo existen para no dejar la tanda sin aporte.
      if (mejor && relajado) break;
      if (mejor && !filtro.requireLanguage) break;
      // Sin recorte antes de puntuar: `rankTorrents` ordena por seeders y con
      // `max: 20` un release con pocas semillas pero variante y origen perfectos
      // quedaba fuera antes de que `elegir` pudiera verlo.
      const ranked = rankTorrents(torrents, { languages, qualities, spanishOnly: soloEspanol(env), ...filtro, max: Math.max(torrents.length, 1) });
      // Los motivos que se informan son los de la pasada estricta: los de una
      // pasada relajada dicen «idioma no pedido» y confundirían el diagnóstico.
      if (!mejor) rejected = ranked.rejected;
      const orden = ranked.chosen.map(item => ({ item, nota: notaDe(item), pro: puntuarTorrentPro(item, { exigente }) }))
        .filter(({ nota }) => !exigente || nota >= COMPLETO)
        .sort((a, b) => b.nota - a.nota || semillas(b.item) - semillas(a.item) || origenDe(b.item) - origenDe(a.item) || calidadPts(b.item) - calidadPts(a.item) || b.pro - a.pro);
      if (!orden.length || mejor?.nota >= orden[0].nota) continue;
      mejor = {
        nota: orden[0].nota,
        eleccion: {
          torrent: orden[0].item,
          alternativas: orden.slice(1).map(({ item }) => item).sort((a, b) => puntuarTorrentPro(b) - puntuarTorrentPro(a)).slice(0, ALTERNATIVAS),
          candidates: ranked.chosen.length,
          fuentes: [...new Set(ranked.chosen.flatMap(fuentesDeTorrent).filter(Boolean))],
          ...(work ? { obra: { titulo: work.name, anio: work.year, tipo: work.type, imdb: work.imdbId, tmdb: work.tmdbId } } : {}),
          filters: {
            languages,
            qualities,
            minSeeders: filtro.minSeeders,
            idioma_exigido: filtro.requireLanguage,
            relajado,
            idioma_confirmado: filtro.requireLanguage && languages.length > 0,
            // Por qué se descartaron los demás («audio no español (…)»,
            // «idioma no pedido», seeders…): queda en el informe.
            rechazados: ranked.rejected.slice(0, 30)
          }
        }
      };
      if (mejor.nota === COMPLETO) break;
    }
    return { mejor, rejected, matriz: ultimaMatriz };
  };

  const mala = item => porQueEsMala([{ path: String(item.name || '').replaceAll('/', ' '), size_bytes: item.sizeBytes }], { calidad: item.quality, serie: (work?.type || input.type) === 'series' });
  const sinMalas = torrents => torrents.filter(item => !mala(item));
  let torrents = sinMalas(encontrados);
  // Si la búsqueda inicial no trajo releases en español y hay títulos alternativos (español/latino
  // resueltos por IMDb/Wikidata), también se prueban en el buscador.
  const altEnv = String(env.UMBRA_TITULOS_ALT || '').split('||').map(s => s.trim()).filter(Boolean);
  if (!torrents.length && altEnv.length && typeof env.UMBRA_TITULO === 'string' && !env.UMBRA_IMDB) {
    for (const alt of altEnv.slice(0, 2)) {
      try {
        const extra = JSON.parse((await search({ ...input, name: alt }, fetcher, { env, qualities, ...(languages.length ? { languages: pedidos } : {}) })).body);
        const vistos = new Set(encontrados.map(item => item.infoHash));
        const nuevos = sinMalas(soloEsta(lista(extra))).filter(item => !vistos.has(item.infoHash));
        if (nuevos.length) {
          encontrados.push(...nuevos);
          torrents.push(...nuevos);
          break;
        }
      } catch { /* se sigue con lo disponible */ }
    }
  }
  let { mejor, rejected } = elegir(torrents);
  // El audio real se contrasta SIEMPRE que hay bases activas, también si un
  // candidato ya suma «completo» (variante explícita + origen): ese nombre
  // puede mentir, y una copia que dice «Latino» llevando solo inglés no debe
  // ganarle el sitio a un español de verdad. Lo que no hace falta repetir es
  // la búsqueda de los que callan el idioma si ya hay un completo confirmado.
  if (audio?.activas.length && work?.imdbId) {
    const obra = obraDeAudio(work.imdbId, work.type === 'series', work.season || input.season, work.episode || input.episode);
    const pistas = await audio.deObra(obra);
    const tieneEspanol = [...pistas.values()].some(dato => dato.idiomas.some(id => ESPANOL.includes(id)));
    // Veto temprano: si una base real ya confirmó pistas completas sin español,
    // se descarta antes de gastar inspecciones ni elegir copias que mienten.
    // Si todos quedan vetados, dejamos que `elegir` lance `sin_fuente` con el motivo exacto de audio.
    if (soloEspanol(env) && pistas.size) {
      const { aptos, vetados } = prepararCandidatosParaInspeccion(torrents, { audioObra: pistas, soloEspanol: true });
      if (vetados.length && aptos.length) torrents = aptos;
    }
    const aplicarAudio = async item => {
      const real = conAudioReal(item, pistas.get(String(item.infoHash || '').toLowerCase()));
      // Ya está todo en memoria: no son más peticiones.
      const hallado = conOrigen(item) ? null : await audio.origenDe(item.infoHash, obra);
      return hallado?.origen ? { ...real, origen: hallado.origen, origenSegun: hallado.segun } : real;
    };
    torrents = await Promise.all(torrents.map(aplicarAudio));
    ({ mejor, rejected } = elegir(torrents));
    // El buscador descarta los que no dicen idioma. Se piden aparte, y solo si
    // alguno puede servir (las bases conocen español para esta obra) y nadie
    // confirmado llega ya a completo, para que no les quiten sitio a los que
    // sí lo dicen.
    if (tieneEspanol && languages.length && !permitirSinIdioma && (mejor?.nota || 0) < COMPLETO) {
      try {
        const callados = JSON.parse((await search({ ...input, imdbId: work.imdbId, type: work.type }, fetcher, { env, languages: ['unknown'], qualities })).body);
        const vistos = new Set(torrents.map(item => item.infoHash));
        const nuevos = sinMalas(soloEsta(lista(callados))).filter(item => !vistos.has(item.infoHash));
        if (nuevos.length) {
          torrents = [...torrents, ...await Promise.all(nuevos.map(aplicarAudio))];
          ({ mejor, rejected } = elegir(torrents));
        }
      } catch { /* se sigue con los que ya hay */ }
    }
  }
  if (mejor) {
    return {
      ...mejor.eleccion,
      stats: fuentesStats(payload),
      // Por qué se cayeron los demás y qué combinación los habría aceptado.
      rechazos: resumenDescarte(ultimaMatriz)
    };
  }
  if (encontrados.length && !torrents.length) {
    const cine = encontrados.some(item => esGrabacionDeCine([], item.name));
    throw sinAporte(cine ? 'grabacion_cine' : 'mala_calidad', `Solo hay copias de mala calidad y no se aportan: ${encontrados.length} encontradas (${[...new Set(encontrados.map(mala))].slice(0, 3).join(' · ')}).`);
  }
  if (!torrents.length && deOtraObra.length) {
    throw sinAporte('sin_fuente', `Los ${deOtraObra.length} encontrados son de otra serie o no se distinguen de ella (p. ej. «${deOtraObra[0].name}»).`);
  }
  if (!torrents.length) {
    const stats = fuentesStats(payload);
    const { succeeded = 0, failed = 0 } = payload.stats || {};
    throw sinAporte('sin_fuente', `El buscador no devolvió ningún torrent${languages.length ? ` en ${languages.join('/')}` : ''} (fuentes: ${succeeded} respondieron, ${failed} fallaron${fuentesDetalle(stats)}${fuentesConTorrents(stats)}).`);
  }
  if (exigente) throw sinAporte('sin_fuente', `Ninguno de los ${torrents.length} torrents encontrados dice a la vez su origen y qué español lleva.`);
  const razones = [...new Set(rejected.map(item => item.reason))].slice(0, 4).join(' · ');
  const bloqueos = mensajeDescarte(ultimaMatriz);
  const detalle = [razones, bloqueos].filter(Boolean).join(' · ');
  throw Object.assign(
    sinAporte('sin_fuente', `Ningún torrent encaja (${torrents.length} encontrados)${detalle ? `: ${detalle}` : ''}.`),
    { rechazos: resumenDescarte(ultimaMatriz) }
  );
}

/**
 * El buscador acepta todo lo que contenga el título y el episodio. Para aportar
 * hay que descartar otras series: «Dragon Ball Super» por «Dragon Ball», o la
 * versión de 2023 de «One Piece». El año de un release es el de la serie o el del
 * episodio; si alguno dice otro, hay dos series con ese nombre y los que no dicen
 * año tampoco sirven.
 */
export function filtrarSerie(torrents, work, { season, episode, anioEpisodio = null }) {
  if (work?.type !== 'series' || !work.name) return { validos: torrents, ajenos: [] };
  // Sin fecha del episodio solo se sabe el año del estreno, el del 1x01.
  const deEpisodio = anioEpisodio || (season === 1 && episode === 1 ? work.year : null);
  const ajeno = item => otroAnio(item.name, work.name, work.year, deEpisodio);
  const suyos = torrents.filter(item => !otraSerie(item.name, work.name));
  const hayTocaya = suyos.some(ajeno);
  const validos = suyos.filter(item => !ajeno(item) && !(hayTocaya && !aniosDe(item.name, work.name).length));
  return { validos, ajenos: torrents.filter(item => !validos.includes(item)) };
}

/** `UMBRA_EPISODIO` admite el número, con `UMBRA_TEMPORADA` aparte, o `2x05` y `S02E05`. */
function episodioPedido(env) {
  const [junto] = episodesOf(cleanSpace(env.UMBRA_EPISODIO));
  return junto || { season: intEnv(env, 'UMBRA_TEMPORADA', 1), episode: intEnv(env, 'UMBRA_EPISODIO', 1) };
}

/** El origen que dice el nombre de un release o, si calla, el que se le ha averiguado. */
const origenDeRelease = item => deducirOrigen([], item.name) || item.origen || '';

/** Tamaño del vídeo, si es uno solo: sirve para reconocer el mismo archivo en otro torrent. */
const bytesDelVideo = files => {
  const videos = (files || []).filter(file => !file.excluded);
  return videos.length === 1 ? Number(videos[0].size_bytes) || 0 : 0;
};

/** De qué se pide el audio: la película o, en una serie, un episodio concreto. */
const obraDeAudio = (imdb, serie, season = null, episode = null) => (serie ? { imdb, season: season || 1, episode: episode || 1 } : { imdb });

/**
 * El release con el idioma de sus pistas. Si el nombre no lo dejaba claro, se
 * completa con lo leído. Y si lo leído es completo y NO es español, manda
 * sobre el nombre: un release que dice «Latino» y lleva solo inglés no se
 * aporta como español. Cuando alguna pista no dice el suyo, no se puede
 * afirmar que falte el español y el nombre se conserva.
 */
/**
 * Qué idiomas quedan tras contrastar lo que dice el torrent (`ids`) con lo que
 * dice una base de audio (`dato`). Si la base solo sabe «español» y el torrent
 * sí dice latino o castellano, se conserva esa variante: no se pierde por una
 * fuente más vaga. Devuelve `null` si la base no aporta nada útil.
 */
export function combinarAudioVerificado(ids, dato) {
  if (!dato) return null;
  const idiomas = dato.idiomas || [];
  const espanol = idiomas.some(id => ESPANOL.includes(id));
  if (espanol && tieneVarianteExplicita(idiomas)) return { ids: idiomas, segun: dato.fuente };
  if (espanol && !tieneVarianteExplicita(idiomas) && tieneVarianteExplicita(ids)) {
    const explicitas = ids.filter(id => id === 'latino' || id === 'castellano');
    const otros = idiomas.filter(id => !ESPANOL.includes(id));
    return { ids: [...new Set([...explicitas, ...otros])], segun: dato.fuente };
  }
  if (espanol || dato.completo) return { ids: idiomas, segun: dato.fuente };
  return null;
}

function conAudioReal(torrent, dato) {
  if (!dato) return torrent;
  const ids = idsDeIdioma(torrent.languages).filter(conocido);
  const espanol = dato.idiomas.some(id => ESPANOL.includes(id));
  if (dato.completo && !espanol) return { ...torrent, languages: enPistas(dato.idiomas), audioSegun: dato.fuente };
  if (idiomaClaro(ids)) return torrent;
  if (!espanol && !dato.completo) return torrent;
  return { ...torrent, languages: enPistas(dato.idiomas), audioSegun: dato.fuente };
}

/**
 * ¿La cookie sigue viva? Un 401 en un título puede ser puntual; antes de parar
 * la tanda se le pregunta a `/api/sesion` (es la misma comprobación que al abrir).
 * Con las `cookies` de la tanda: la del secreto puede ser ya la vieja.
 */
async function sesionViva(env, fetcher, cookies, sesion) {
  if (!cookies.size) return 0;
  try {
    const base = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim());
    if (!base) return 0;
    const respuesta = await conSesion(fetcher, cookies, () => sesion.guardar(cookies))(new URL('/api/sesion', base).href, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json', 'User-Agent': String(env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT) },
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
 * Títulos, año e ID de IMDb de una ficha de UMBRA. Si el sitio no da el ID, salen
 * de Cinemeta las obras posibles (`halladas`). Para preguntar por el audio basta: ese
 * dato solo se acepta con el mismo info-hash. Para lo demás, ver `obraSegura`. `publico` es el `fetcher` sin la cookie.
 */
async function obraDeFicha(umbra, publico, context, workId, env, { cache = null, cuota = null } = {}) {
  // Título, año e IMDb de una ficha no cambian entre tandas: se reutilizan de la caché
  // (antes cada tanda repetía la ficha de UMBRA y la búsqueda en Cinemeta).
  const claveFicha = `ficha:${Number(workId) || 0}`;
  const guardada = cache?.getObra?.(claveFicha);
  if (guardada?.obra) { cuota?.registrarAhorroCache?.(1); return guardada.obra; }
  const obraNueva = await obraDeFichaRemota(umbra, publico, context, workId, env, cuota);
  if (obraNueva && (obraNueva.propio || obraNueva.halladas?.length)) cache?.setObra?.(claveFicha, { obra: obraNueva });
  return obraNueva;
}

async function obraDeFichaRemota(umbra, publico, context, workId, env, cuota = null) {
  try {
    const { work } = await loadWork(umbra, context, workId);
    const tipo = tipoDe(work.kind || work.media_type) || 'auto';
    const obra = { titulos: [...new Set([work.original_title, work.title].filter(Boolean))], titulo: work.title || work.original_title || '', anio: Number(work.year) || null, tipo, propio: null, halladas: [] };
    obra.propio = [work.external_id, work.imdb_id, work.imdb].find(id => /^tt\d+$/.test(String(id || ''))) || null;
    if (obra.propio) return obra;
    const hallados = new Map();
    for (const titulo of obra.titulos) {
      const { titles = [] } = JSON.parse((await lookupWebTitles(new URLSearchParams({ q: titulo, type: tipo }), publico, env)).body);
      for (const item of titles) if (!work.year || Math.abs(Number(item.year) - Number(work.year)) <= 1) hallados.set(item.imdbId || item.id, { imdb: item.imdbId || item.id, titulo: item.name, anio: Number(item.year) || null });
    }
    obra.halladas = [...hallados.values()].filter(({ imdb }) => /^tt\d+$/.test(String(imdb || ''))).slice(0, 3);
    return obra;
  } catch (error) {
    if (motivoDelSitio(error)) throw error;
    return null;
  }
}

/**
 * La obra de Cinemeta con la que buscarle otro torrent a un borrador, o `null` si
 * no es segura. Aquí sí importa acertar: un torrent de otra película en la ficha es
 * peor que un borrador sin enviar. Vale el ID de la ficha o el mismo título; con el
 * título traducido, que el archivo del borrador lleve el que da Cinemeta.
 */
function obraSegura(obra, rutas) {
  if (!obra) return null;
  if (obra.propio) return { imdb: obra.propio, titulo: obra.titulos[0], anio: obra.anio };
  const nombres = rutas.map(ruta => ` ${comparableTitle(String(ruta).split('/').pop())} `);
  const seguras = obra.halladas.filter(({ titulo }) => obra.titulos.some(propio => mismoTitulo(titulo, propio))
    || (comparableTitle(titulo).split(' ').length > 1 && nombres.some(nombre => nombre.startsWith(` ${comparableTitle(titulo)} `))));
  const exactas = seguras.filter(({ anio }) => anio === obra.anio);
  const [elegida, otra] = exactas.length ? exactas : seguras;
  return elegida && !otra ? elegida : null;
}

/** El título de la ficha está en el archivo, pero el archivo es de otra serie que lo contiene. */
function deOtraSerie(obra, rutas) {
  if (obra?.tipo !== 'series') return '';
  return rutas.map(ruta => String(ruta).split('/').pop()).find(nombre => {
    const suyos = obra.titulos.filter(titulo => comparableTitle(titulo) && ` ${comparableTitle(nombre)} `.includes(` ${comparableTitle(titulo)} `));
    return suyos.length > 0 && suyos.every(titulo => otraSerie(nombre, titulo));
  }) || '';
}

/** ¿Este audio declarado es de los que se piden? Sin filtro de idiomas, todos valen. */
const audioPedido = (audio, pedidos) => {
  const normPedidos = (pedidos || []).map(id => normalizarIdiomaUmbra(id) || String(id || '').toLowerCase()).filter(Boolean);
  const codigos = new Set(normPedidos.flatMap(id => {
    const mapped = AUDIO_CODES[id];
    return Array.isArray(mapped) ? mapped : (mapped ? [mapped] : [id]);
  }));
  const pedidoEspanol = normPedidos.includes('espanol');
  return !normPedidos.length || (audio || []).some(pista => {
    const lang = String(pista?.language || '').trim().toLowerCase();
    return codigos.has(codigoAudioNorm(lang)) || (pedidoEspanol && esCodigoEspanol(lang));
  });
};

const NOMBRE_FALTA = { resolucion: 'la resolución (1080p, 2160p…)', origen: 'el origen (WEB-DL, Blu-ray…)', idioma: 'el idioma del audio', episodios: 'los episodios' };
const vacio = valor => valor == null || valor === '' || valor === 'unknown';

/** Lo que UMBRA exige para enviar una versión nueva y este borrador no tiene. */
function faltaEn(payload) {
  if (payload.kind && payload.kind !== 'version') return [];
  return [
    vacio(payload.technical?.resolution) && 'resolucion',
    vacio(payload.technical?.source) && 'origen',
    !conIdioma(payload.technical?.audio) && 'idioma',
    (payload.files || []).some(file => !file.excluded && file.mapping_confirmed === false) && 'episodios'
  ].filter(Boolean);
}

/**
 * Con qué se miró un borrador. Si cambia (otra fuente de audio, o el bot aprende a
 * resolver algo más: súbase el número), los que se quedaron parados se miran otra vez.
 */
const firmaDe = consultor => ['v4', ...consultor.activas].join('+');

/** Lo que pide el mensaje de rechazo del sitio. */
const faltaSegun = mensaje => [
  /resoluci/i.test(mensaje) && 'resolucion',
  /elige su origen/i.test(mensaje) && 'origen',
  /idioma del audio/i.test(mensaje) && 'idioma',
  /asigna los episodios|mapeo/i.test(mensaje) && 'episodios'
].filter(Boolean);

/**
 * Lo que le falta a un borrador para poder enviarlo, deducido de sus archivos.
 * Devuelve el `payload` corregido y su `valor` o, si no se puede saber, la `ayuda`
 * con lo que hay que hacer a mano: no se prueba un origen al azar ni se confirma
 * un mapeo dudoso. `consultar` y `buscarOrigen` preguntan a quien ha leído el archivo.
 */
async function completarBorrador(fetcher, context, falta, payload, workId, { consultar = null, buscarOrigen = null, pedidos = [], releaseNombre = '', cache = null, cuota = null } = {}) {
  const incluidos = (payload.files || []).filter(file => !file.excluded);
  if (!incluidos.length) return { ayuda: 'el sitio no devolvió los archivos del borrador' };
  const rutas = incluidos.map(file => file.path);
  if (falta === 'resolucion') {
    const intento = intentarCompletarResolucion(payload, { releaseNombre });
    if (!intento.ok) return { ayuda: intento.ayuda };
    return { valor: intento.valor, payload: intento.payload };
  }
  if (falta === 'origen') {
    const intento = await intentarCompletarOrigen(payload, {
      releaseNombre,
      consultarOrigen: () => buscarOrigen?.(payload, workId)
    });
    if (!intento.ok) return { ayuda: intento.ayuda };
    return { valor: intento.valor, payload: intento.payload };
  }
  if (falta === 'idioma') {
    const pistasTexto = releaseNombre ? [...rutas, releaseNombre] : rutas;
    let ids = idiomasEn(pistasTexto);
    let segun = '';
    const normPedidos = (pedidos || []).map(id => normalizarIdiomaUmbra(id) || String(id || '').toLowerCase()).filter(Boolean);
    const sirve = lista => !normPedidos.length || lista.some(id => normPedidos.includes(id) || (normPedidos.includes('espanol') && ESPANOL.includes(id)));
    if (!idiomaClaro(ids) || !sirve(ids)) {
      const dato = await consultar?.(payload, workId);
      if (dato?.idiomas.length) {
        // Un audio que no es el pedido no se envía solo, aunque se sepa cuál es.
        if (dato.completo && !sirve(dato.idiomas)) {
          return { ayuda: `${dato.fuente} dice que el audio es ${dato.idiomas.map(id => LANGUAGE_BADGES[id] || id).join(', ')}, sin español: elígelo a mano si aun así quieres enviarlo` };
        }
        const combinado = combinarAudioVerificado(ids, dato);
        if (combinado) { ids = combinado.ids; segun = ` (${combinado.segun})`; }
      }
    }
    if (sinVariante(ids)) return { ayuda: 'el audio es español, pero nada dice si es latino o castellano: escúchalo, elígelo a mano y envíalo, o apúntalo en .umbra-enviar' };
    if (ids.length && !sirve(ids)) return { ayuda: `los archivos dicen que el audio es ${ids.map(id => LANGUAGE_BADGES[id] || id).join(', ')}, sin español` };
    const audio = audioTracksFrom(ids.map(id => ({ id })));
    if (!conIdioma(audio)) return { ayuda: 'los nombres de los archivos no dicen el idioma del audio: elígelo a mano' };
    return { valor: audio.map(pista => pista.language).join(', ') + segun, payload: { ...payload, technical: { ...payload.technical, audio } } };
  }
  const catalogoPrevio = cache?.getCatalogo?.(workId) || null;
  if (catalogoPrevio) cuota?.registrarAhorroCache?.(1);
  const mapa = await mapSeriesFiles(fetcher, context, {
    workId, files: payload.files, actualizar: true, catalogo: catalogoPrevio,
    guardarCatalogo: (id, lista) => cache?.setCatalogo?.(id, lista)
  });
  // Lo que alguien ya asignó a mano no se cambia: solo se confirma si coincide.
  const claves = lista => (lista || []).map(item => `${Number(item.season)}:${Number(item.episode)}`).join(',');
  const listo = file => file.episodes?.length && file.mapping_confirmed;
  const ajeno = incluidos.find(file => file.episodes?.length && !listo(file) && claves(file.episodes) !== claves(mapa.episodios.get(file.path)));
  if (ajeno) return { ayuda: `«${ajeno.path}» tiene un episodio puesto a mano que no coincide con el deducido: revísalo`, aMano: true };
  const nuevos = incluidos.filter(file => !listo(file) && mapa.episodios.has(file.path));
  if (!nuevos.length) return { ayuda: `no se pudo asignar el episodio (${mapa.fuera[0]?.motivo || 'el nombre no lo dice'}): asígnalo a mano` };
  const files = payload.files.map(file => {
    if (file.excluded || listo(file)) return file;
    const episodes = mapa.episodios.get(file.path);
    return episodes
      ? { ...file, ...mapa.evidencias.get(file.path), episodes, mapping_confirmed: true }
      : { ...file, excluded: true, exclusion_reason: 'Episodio sin correspondencia en el catálogo.', mapping_confirmed: false };
  });
  return { valor: nuevos.length, payload: { ...payload, files } };
}

/**
 * Lista los aportes propios y envía a revisión los que están en borrador. Antes de
 * enviarlos completa lo que falta y se puede deducir; si queda algo por saber, no
 * gasta el envío (el sitio lo rechazaría) y dice qué hay que elegir a mano.
 *
 * `omitir` son los que tiene que revisar una persona. `bloqueados` son los que ya
 * se rechazaron: no se repiten hasta que alguien los edite, pasen unos días o haya
 * otra fuente de audio (`firma`) a la que preguntar. Con `calidades`, los de menos
 * resolución tampoco se envían. `confirmados` son los que una
 * persona pidió enviar: su idioma y su origen no se discuten.
 *
 * `consultar(payload, workId)` devuelve el idioma real de las pistas, si se sabe;
 * `buscarOrigen(payload, workId)`, de dónde sale el vídeo, y `obraDe(workId)`, la obra
 * de la ficha.
 *
 * Lo que no se puede completar porque el torrent no sirve (no dice su origen, no
 * tiene español, es de otra serie…) queda en `report.borradores.sustituir`, para que
 * la tanda le busque otro. No si alguien ha editado el borrador.
 *
 * Devuelve `{ encontrados, enviados, fallos, motivo }`; `motivo` solo se rellena
 * cuando no hubo forma de listar o se cortó (con el `error` del sitio).
 */
export async function enviarBorradoresPendientes(fetcher, context, report, {
  log = () => {}, ids = [], paginas = 40, omitir = new Set(), bloqueados = {}, ahora = Date.now(),
  confirmados = new Set(), consultar = null, buscarOrigen = null, obraDe = async () => null, pedidos = [], calidades = [], firma = '', purgar = false,
  soloPurga = false, borrarDuplicados = String(process.env.UMBRA_BORRAR_DUPLICADOS || '') === '1',
  maxReparar = null, cache = null, corteTemprano = false, cuota = null
} = {}) {
  const conocidos = Array.isArray(ids) ? ids.filter(item => Number.isSafeInteger(Number(item?.id)) && Number(item.id) > 0) : [];
  const enviados = [];
  const cerrados = [];
  const purgados = [];
  const vistos = new Set();
  const sustituir = [];
  const normPedidos = (pedidos || []).map(id => normalizarIdiomaUmbra(id) || String(id || '').toLowerCase()).filter(Boolean);
  const topeReparar = Number.isSafeInteger(Number(maxReparar)) && Number(maxReparar) > 0 ? Number(maxReparar) : null;
  report.borradores = { encontrados: 0, enviados, cerrados, en_espera: 0, sustituir, purgados };

  let prohibidos = 0;
  const saltar = (id, revision) => {
    if (omitir.has(id)) return true;
    // Con la purga activa se relee todo: un bloqueo previo no puede esconder
    // un borrador que ya se sabe que no es español.
    if (purgar) return false;
    if (cache && borradorEnBackoff(id, revision, cache)) return true;
    const previo = bloqueados[id];
    if (!previo) return false;
    // `fin`: UMBRA ya tiene ese aporte. No hay nada que reintentar si no se edita.
    if (!previo.fin && (ahora - Date.parse(previo.fecha) >= REINTENTO_MS || (previo.fuentes || '') !== firma)) return false;
    return !revision || Number(revision) === Number(previo.revision);
  };

  const enviar = async (id, revisionSugerida) => {
    // La revisión buena es la que diga el sitio: si cambió, la guardada no sirve.
    let revision = Number(revisionSugerida) || 1;
    let payload = null;
    let workId = null;
    let releaseNombre = '';
    try {
      const { data } = await apiRequest(fetcher, { ...context, path: `/api/aportes/${id}` });
      const actual = data?.contribution || data?.aporte || data;
      const estado = String(actual?.state || actual?.estado || '').toLowerCase();
      if (estado && !/^(?:draft|borrador)$/.test(estado)) {
        cerrados.push(id);
        log(`· borrador #${id}: ya no hace falta enviarlo (${estado})`);
        return;
      }
      revision = Number(actual?.revision) || revision;
      releaseNombre = String(actual?.title || actual?.source?.label || '');
      payload = draftPayload(actual);
      workId = payload?.work_id ?? actual?.work_id;
    } catch (error) {
      if (motivoDelSitio(error)) throw error;
      if (error?.status === 404) {
        cerrados.push(id);
        log(`· borrador #${id}: ya no existe`);
        return;
      }
    }
    // En modo solo-purga un borrador ilegible se ignora en silencio: no hay
    // nada que enviar ni que comprobar.
    if (soloPurga && !payload) return;
    // Sin verlo no se puede saber su calidad ni su idioma: enviarlo sería a ciegas.
    if (!payload && !confirmados.has(id)) {
      enviados.push({ id, revision, error: 'no se pudo leer: se vuelve a mirar en la próxima tanda' });
      log(`· borrador #${id}: pendiente — no se pudo leer`);
      return;
    }
    const editado = Boolean(bloqueados[id]) && Number(bloqueados[id].revision) !== revision;
    const rutas = (payload?.files || []).filter(file => !file.excluded).map(file => file.path);
    let obra;
    const ficha = async () => (obra === undefined ? (obra = workId ? await obraDe(workId) : null) : obra);
    const anotar = async (error, { cambiar = false, ...extra } = {}) => {
      const titulo = (await ficha())?.titulo;
      const segura = cambiar && !editado && !confirmados.has(id) && payload?.source?.identifier ? obraSegura(obra, rutas) : null;
      if (segura) {
        const episodios = (payload.files || []).filter(file => !file.excluded).flatMap(file => file.episodes || []).map(({ season, episode }) => ({ season: Number(season), episode: Number(episode) }));
        const [episodio = { season: 1, episode: 1 }] = [...episodios, ...episodesOf(rutas[0] || '')];
        sustituir.push({
          id, revision, work_id: Number(workId), hash: String(payload.source.identifier).toLowerCase(), titulo: segura.titulo, anio: segura.anio, imdb: segura.imdb, tipo: obra.tipo === 'series' ? 'series' : 'movie',
          ...(obra.tipo === 'series' ? { episodio, episodios: episodios.map(({ season, episode }) => `${season}x${episode}`) } : {}), falta: extra.ayuda || error
        });
      }
      enviados.push({ id, revision, ...(titulo ? { titulo } : {}), error, ...extra, ...(segura ? { sustituir: true } : {}) });
      log(`· borrador #${id}${titulo ? ` «${titulo}»` : ''}: ${extra.fin ? '' : 'pendiente — '}${error}${extra.ayuda ? ` (${extra.ayuda})` : ''}${segura ? '; se le buscará otro torrent' : ''}`);
    };
    // Purga (opt-in con UMBRA_PURGAR_NO_ESPANOL=1): un borrador cuyo audio está
    // confirmado en otro idioma no sirve para este tracker: se borra. Solo se
    // afirma «no es español» si TODAS las pistas dicen un idioma conocido y
    // ninguno es español; un «unknown» o un idioma sin declarar se deja para
    // que una persona lo revise (y mientras tanto no se envía: `falta idioma`).
    if (purgar && payload) {
      const declarado = (payload.technical?.audio || []).map(pista => String(pista?.language || '').trim().toLowerCase()).filter(Boolean);
      const completo = declarado.length > 0 && declarado.every(code => code !== 'unknown');
      if (completo && declarado.every(code => !esCodigoEspanol(code))) {
        try {
          if (await deleteDraft(fetcher, context, id)) {
            purgados.push({ id, revision, idioma: declarado.join(', ') });
            cerrados.push(id);
            log(`· borrador #${id}: audio ${declarado.join(', ')} — borrado, no es español`);
            return;
          }
        } catch (error) {
          if (motivoDelSitio(error)) throw error;
        }
        await anotar('audio no español', { ayuda: `declara ${declarado.join(', ')} y el sitio no lo dejó borrar: bórralo a mano`, bloqueado: true });
        return;
      }
    }
    // Solo-purga: lo que no se borra se deja exactamente como está.
    if (soloPurga) return;
    const arreglos = {};
    let faltas = payload ? faltaEn(payload) : [];
    if (payload && !confirmados.has(id)) {
      const resolucion = payload.technical?.resolution;
      const mala = pocaResolucion(resolucion, calidades) ? `de ${resolucion}` : porQueEsMala((payload.files || []).filter(file => !file.excluded), {
        calidad: resolucion, aceptadas: calidades, serie: rutas.some(ruta => episodesOf(ruta).length)
      });
      if (mala) {
        await anotar('mala calidad', { ayuda: `es ${mala}: no se envía; bórralo o apúntalo en .umbra-enviar`, bloqueado: true, cambiar: true });
        return;
      }
      const ajeno = rutas.some(ruta => episodesOf(ruta).length) ? deOtraSerie(await ficha(), rutas) : '';
      if (ajeno) {
        await anotar('es de otra serie', { ayuda: `el archivo «${ajeno}» no es de «${obra.titulo}»`, bloqueado: true, cambiar: true });
        return;
      }
      // Antes «Español» a secas se guardaba como castellano: hay que comprobarlo.
      const declarado = (payload.technical?.audio || []).map(pista => pista?.language);
      const pistasTexto = releaseNombre ? [...rutas, releaseNombre] : rutas;
      const dicen = idiomasEn(pistasTexto);
      if (declarado.some(c => codigoAudioNorm(c) === 'es-ES') && sinVariante(dicen) && !faltas.includes('idioma')) faltas.push('idioma');
      // Y se leían como audio los subtítulos («Ita Eng SubS SPA») o un título en otro
      // idioma: sin español declarado, o con los archivos diciendo otra cosa, se mira.
      const sinEspanol = normPedidos.length > 0 && dicen.length > 0 && !dicen.some(item => ESPANOL.includes(item) || normPedidos.includes(item));
      if (!faltas.includes('idioma') && (sinEspanol || !audioPedido(payload.technical?.audio, normPedidos))) faltas.push('idioma');
    }
    for (;;) {
      if (faltas.length) {
        const ayudas = [];
        let aMano = false;
        let nuevo = payload;
        try {
          for (const falta of faltas) {
            const arreglo = await completarBorrador(fetcher, context, falta, nuevo, workId, { consultar, buscarOrigen, pedidos, releaseNombre, cache, cuota });
            if (arreglo.payload) { nuevo = arreglo.payload; arreglos[falta] = arreglo.valor; } else { ayudas.push(arreglo.ayuda); aMano ||= Boolean(arreglo.aMano); }
          }
          // Lo que sí se sabe se guarda, aunque el resto quede para una persona.
          if (nuevo !== payload) {
            const guardado = await updateDraft(fetcher, context, id, nuevo, revision);
            revision = Number(guardado.revision) || revision + 1;
            payload = nuevo;
            report.borradores.reparados = (report.borradores.reparados || 0) + 1;
            log(`· borrador #${id}: completado (${Object.entries(arreglos).map(([campo, valor]) => `${campo}: ${valor}`).join(' · ')})`);
          }
        } catch (error) {
          if (motivoDelSitio(error)) throw error;
          await anotar(`no se pudo completar: ${scrub(error?.message || 'error')}`);
          return;
        }
        if (ayudas.length) {
          const pendientes = faltas.filter(falta => !(falta in arreglos));
          if (cache?.setRescateBorrador) cache.setRescateBorrador(id, { revision, motivo: ayudas[0], dias: 5 });
          await anotar(`falta ${pendientes.map(falta => NOMBRE_FALTA[falta]).join(' y ')}`, { ayuda: ayudas.join('; '), bloqueado: true, cambiar: !aMano });
          return;
        }
      }
      try {
        const enviado = await submitDraft(fetcher, context, id, revision);
        prohibidos = 0;
        cache?.limpiarRescateBorrador?.(id);
        enviados.push({ id, revision, estado: enviado.state || 'submitted', ...(Object.keys(arreglos).length ? { reparado: true, ...arreglos } : {}) });
        log(`· borrador #${id}: enviado (revisión ${revision})`);
        return;
      } catch (error) {
        // Un 403 puede ser de ese borrador; dos seguidos ya es la sesión.
        if (motivoDelSitio(error) || (error?.status === 403 && ++prohibidos > 1)) throw error;
        const detalle = scrub(error?.message || 'error');
        faltas = payload ? faltaSegun(detalle).filter(falta => !(falta in arreglos)) : [];
        if (faltas.length) continue;
        if (/ya existe|pendiente de revisi/i.test(detalle) && await borrarDuplicado(id, detalle)) {
          enviados.push({ id, revision, borrado: true, error: 'borrado: el sitio ya tiene ese aporte' });
          return;
        }
        const [, otro] = detalle.match(/#(\d{2,})\)? ya existe/i) || [];
        if (otro && Number(otro) !== id) {
          await anotar(`UMBRA ya tiene este mismo torrent (aporte #${otro}): no hace falta enviarlo, puedes borrarlo`, { bloqueado: true, fin: true });
          return;
        }
        // Un rechazo del contenido se repetiría igual; una avería del sitio, no.
        await anotar(detalle, error?.status >= 400 && error.status < 500 && error.status !== 403 ? { bloqueado: true } : {});
        return;
      }
    }
  };

  // Borrar un duplicado que el sitio señala: el mensaje trae el id del aporte
  // que ya existe («Este aporte (#24024) ya existe…»). Destructivo, así que solo
  // se hace si UMBRA_BORRAR_DUPLICADOS=1 (opción `borrarDuplicados`) y se
  // informa de cada borrado.
  const borrarDuplicado = async (id, mensaje) => {
    if (!borrarDuplicados) return false;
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

  // Sin sesión, sin cupo o con Cloudflare por medio, los demás acabarían igual.
  const cortado = error => {
    const motivo = error?.cf ? 'Cloudflare pide verificación: los borradores quedan para la próxima tanda' : error?.status === 429 ? 'UMBRA pide esperar: el resto de borradores queda para la próxima tanda' : 'se perdió la sesión al enviar un borrador';
    report.borradores.motivo = motivo;
    return { encontrados: report.borradores.encontrados || vistos.size, enviados: enviados.filter(item => !item.error), fallos: 1, motivo, error };
  };

  for (const item of conocidos) {
    report.borradores.origen = 'ids conocidos';
    const id = Number(item.id);
    // Con la revisión de la lista se sabrá si alguien lo ha editado.
    if (vistos.has(id) || saltar(id)) continue;
    vistos.add(id);
    try { await enviar(id, item.revision); } catch (error) { return cortado(error); }
  }

  // Lista real: `GET /api/aportes` devuelve `{contributions:[…]}` (confirmado por
  // la sonda). El filtro de estado de la URL se ignora, así que se filtra aquí.
  // Corte inteligente: tras 2 páginas seguidas sin ningún borrador activo, dejamos
  // de paginar para no desperdiciar cupo leyendo decenas de páginas ya enviadas.
  let paginasLeidas = 0;
  let paginasSinBorradores = 0;
  const listados = new Set();
  for (let pagina = 1; pagina <= Math.max(1, paginas); pagina++) {
    if (topeReparar !== null && !purgar && !soloPurga && enviados.length >= topeReparar) {
      report.borradores.limitado = topeReparar;
      break;
    }
    // Presupuesto del gobernador: el barrido no debe comerse el cupo que
    // necesitan los aportes nuevos de la tanda.
    if (cuota?.hayPresupuesto && !cuota.hayPresupuesto('borradores') && pagina > 1) {
      report.borradores.limitado_por_cupo = true;
      break;
    }
    let items = null;
    try {
      const { data } = await apiRequest(fetcher, { ...context, path: '/api/aportes', query: { page: pagina } });
      items = data?.contributions || data?.items || data?.results || data?.aportes || data?.data;
    } catch (error) {
      if (motivoDelSitio(error)) return cortado(error);
      /* se corta la paginación */
    }
    if (!Array.isArray(items) || !items.length) break;
    paginasLeidas = pagina;
    // Se acaba con una página vacía o que repite lo ya visto, no por su tamaño.
    const nuevos = items.filter(item => !listados.has(Number(item?.id)));
    if (!nuevos.length) break;
    for (const item of nuevos) listados.add(Number(item?.id));
    report.borradores.encontrados = listados.size;
    let borradoresEnPagina = 0;
    for (const item of nuevos) {
      const id = Number(item?.id);
      const estado = String(item?.state || item?.estado || '').toLowerCase();
      if (!(id > 0) || vistos.has(id) || (estado && !/^(?:draft|borrador)$/.test(estado))) continue;
      borradoresEnPagina += 1;
      vistos.add(id);
      const revision = Number(item.revision ?? item.rev) || null;
      if (saltar(id, revision)) { report.borradores.en_espera += 1; continue; }
      if (topeReparar !== null && !purgar && !soloPurga && enviados.length >= topeReparar) {
        report.borradores.limitado = topeReparar;
        break;
      }
      try { await enviar(id, revision); } catch (error) { return cortado(error); }
    }
    paginasSinBorradores = borradoresEnPagina === 0 ? paginasSinBorradores + 1 : 0;
    if (corteTemprano && debeCortarPaginacionBorradores(paginasSinBorradores, { pagina })) {
      report.borradores.corte_temprano = true;
      break;
    }
  }
  report.borradores.paginas = paginasLeidas;
  if (!paginasLeidas && !vistos.size) {
    const motivo = 'no se pudo leer /api/aportes (ni por id ni paginado)';
    report.borradores.motivo = motivo;
    return { encontrados: 0, enviados: [], fallos: 0, motivo };
  }
  const ok = enviados.filter(item => !item.error);
  return { encontrados: report.borradores.encontrados, enviados: ok, fallos: enviados.length - ok.length, motivo: '' };
}

export async function runAportarApi({
  fetcher = runtimeFetch, env = process.env, writeFile = writeFileSync, log = console.log,
  findTorrentFn = findTorrent, uuid = randomUUID, sleep, cookies = new Map(), barrido: opcionesBarrido = {},
  audio: consultor = crearConsultorAudio({ fetcher, env }), sesion = crearSesionGuardada({ env }),
  cache = null, cuota = null, liveSession = null,
  // Una sola renovación por tanda: si la cuenta no entra, no se reintenta en cada título.
  renovadaSesion = false, renovarSesionFn = renovarSesion, renovacion = null
} = {}) {
  const base = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim());
  if (!base) throw new Error('UMBRA_BASE_URL debe ser un origen HTTPS público, sin credenciales ni rutas (p. ej. https://umbra-lat.org).');
  const mode = String(env.UMBRA_MODO || 'descubrir').trim().toLowerCase();
  if (!MODES.includes(mode)) throw new Error(`UMBRA_MODO debe ser ${MODES.join(', ')} (recibido: ${mode}).`);
  const escribe = !['descubrir', 'simulacro'].includes(mode);
  const userAgent = String(env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT).trim().slice(0, 250) || DEFAULT_USER_AGENT;
  const reportPath = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json');
  const cookieRaw = resolverCookieEnv(env);
  const cookie = sanitizeCookie(cookieRaw, { host: new URL(base).hostname });
  const cuenta = credencialesDe(env);
  const secrets = [
    cookie.header, cookieRaw, String(env.TORRENTCLAW_API_KEY || '').trim(), ...cookie.pairs.map(pair => pair.value),
    // Las credenciales de la cuenta no deben aparecer nunca en un informe ni en un log.
    cuenta.usuario, cuenta.clave
  ].filter(Boolean);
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
    pasos: [],
    // Si la sesión se renovó con la cuenta (ver `sesionMuerta`), queda aquí: sin
    // credenciales, solo ruta, campos, peticiones y huella.
    ...(renovacion ? { sesion_renovada: renovacion } : {})
  };
  const step = (name, detail = {}) => {
    report.pasos.push({ paso: name, ...detail });
    log(`· ${name}${detail.estado ? `: ${detail.estado}` : ''}`);
  };
  // La tanda que se repite tras iniciar sesión con la cuenta deja constancia.
  if (renovacion?.ok) step('sesión', { estado: 'renovada con la cuenta' });
  // Si se agotó el cupo, el informe lleva cuánto pide esperar el sitio y el gobernador guarda `cupo_hasta`.
  const motivoDe = error => {
    if (error?.retryAfterMs) {
      report.espera_ms = error.retryAfterMs;
      cuota?.registrar429?.(error.retryAfterMs, error?.message || 'UMBRA pidió esperar por límite de peticiones (429)');
    }
    if (error?.status === 401 && liveSession) {
      liveSession.verificada = false;
      liveSession.csrf = '';
    }
    return motivoDelSitio(error);
  };
  // `motivo` marca lo que es una ausencia (sin release, sin ficha, duplicado…) y
  // no una avería: la tanda automática salta ese título en vez de fallar.
  // Presupuesto de fallos de la tanda: una sesión caducada o un sitio caído no
  // deben consumir los 150 minutos del cron a base de reintentos.
  const errores = crearPresupuestoErrores({
    maxPorClase: { red: intEnv(env, 'UMBRA_MAX_ERRORES_RED', 6), timeout: intEnv(env, 'UMBRA_MAX_ERRORES_TIMEOUT', 5) },
    maxTotal: intEnv(env, 'UMBRA_MAX_ERRORES', 12)
  });
  const finish = (exitCode = 0, error = '', motivo = '') => {
    if (error) report.error = redact(error);
    if (motivo) report.motivo = motivo;
    const resumenErrores = errores.resumen();
    if (resumenErrores) report.errores = resumenErrores;
    const descripcion = describirErrores(resumenErrores);
    if (descripcion) report.avisos = [...(report.avisos || []), `Errores de la tanda: ${descripcion}.`];
    try { writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'); } catch { /* sin permisos de escritura */ }
    return { report, exitCode, ...(error ? { error: report.error } : {}) };
  };

  // Sesión muerta: con credenciales de la cuenta se inicia sesión y se repite la
  // tanda con la cookie nueva (una sola vez). Sin ellas, se informa como antes.
  const sesionMuerta = async (mensaje, motivo = 'sesion') => {
    if (renovadaSesion || !cuenta.configuradas) return finish(1, mensaje, motivo);
    const intento = await renovarSesionFn({ fetcher, cookies, env, base, sesion, userAgent });
    const resumen = { ...intento.resumen, ok: intento.ok, motivo: intento.motivo || '', detalle: intento.detalle || '' };
    step('sesión', { estado: intento.ok ? 'renovada con la cuenta' : `no se pudo renovar (${intento.motivo})` });
    if (!intento.ok) {
      report.sesion_renovada = resumen;
      report.avisos = [...(report.avisos || []), `No se pudo iniciar sesión en UMBRA: ${intento.detalle}. Se sigue con la cookie de UMBRA_COOKIE.`];
      return finish(1, mensaje, motivo);
    }
    return runAportarApi({
      fetcher, env, writeFile, log, findTorrentFn, uuid, sleep, cookies, barrido: opcionesBarrido,
      audio: consultor, sesion, cache, cuota, liveSession: null, renovadaSesion: true, renovarSesionFn, renovacion: resumen
    });
  };

  if (!cookie.pairs.length && !cookies.size) return sesionMuerta('UMBRA_COOKIE está vacío o no tiene pares válidos.', 'sesion');
  // Los títulos de una tanda comparten `cookies`: puede haber cambiado en el anterior.
  if (!cookies.size) {
    for (const { name, value } of cookie.pairs) cookies.set(name, value);
    // UMBRA pudo cambiar el identificador en una tanda anterior: vale el último.
    if (sesion.recuperar(cookies)) report.cookie.renovada = true;
    const caduca = sesion.aviso();
    if (caduca) report.avisos = [...(report.avisos || []), caduca];
  }
  const umbra = conSesion(fetcher, cookies, () => {
    if (sesion.guardar(cookies)) report.cookie.renovada = true;
    else report.avisos = [...(report.avisos || []), SESION_RENOVADA];
  });

  // 1. Sesión y token CSRF de la página de aportes.
  //
  // En una tanda larga reutilizamos sesión+CSRF ya verificados (`liveSession`)
  // para no hacer 150 peticiones GET /aportar innecesarias que agotan el cupo.
  // Si `/api/sesion` devuelve 200, la cookie SÍ está viva aunque el HTML de
  // `/aportar` haya cambiado de marcador (evita falsos «SESION_CADUCADA»).
  const estadoApiSesion = async () => {
    try {
      const respuesta = await umbra(new URL('/api/sesion', base).href, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': userAgent },
        signal: AbortSignal.timeout(20_000)
      });
      let data = null;
      if (Number(respuesta?.status) === 200 && typeof respuesta?.text === 'function') {
        try { data = JSON.parse(await respuesta.text()); } catch { data = null; }
      }
      return { status: Number(respuesta?.status) || 0, data };
    } catch {
      return { status: 0, data: null };
    }
  };
  const huella = report.cookie.huella ? ` · huella ${report.cookie.huella}` : '';
  let csrf = '';
  let session = null;
  if (liveSession?.verificada && liveSession.csrf) {
    csrf = liveSession.csrf;
    session = { autenticada: true, senales: liveSession.senales || ['reutilizada'], login: false, csrf: 'sí', token: csrf };
    report.sesion = { ...(liveSession.reportSesion || { autenticada: true, csrf: 'sí' }), reutilizada: true };
    step('sesión', { estado: 'reutilizada en la tanda', csrf: 'sí' });
  } else {
    try {
      let html = '';
      let apiConfirmada = false;
      let csrfDesdeApi = '';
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
        if (RETO_CLOUDFLARE.test(html) || esRetoCloudflare(response)) {
          return finish(1, 'Cloudflare está pidiendo verificación en /aportar (reto anti-bot). No se resuelve por código: espera un rato, baja el ritmo o pide a UMBRA una vía oficial.', 'cf');
        }
        // Antes de acusar a la cookie, se le pregunta a la API.
        const apiRes = await estadoApiSesion();
        const api = apiRes.status;
        apiConfirmada ||= api === 200;
        if (typeof apiRes.data?.csrf_token === 'string' && apiRes.data.csrf_token.trim()) csrfDesdeApi = apiRes.data.csrf_token.trim();
        if (!csrf && csrfDesdeApi) csrf = csrfDesdeApi;
        report.sesion = { ...(report.sesion || {}), api };
        if (api !== 200) {
          return sesionMuerta(
            `${SESION_CADUCADA}${huella ? ` La cookie usada tiene huella ${report.cookie.huella}: si la del secreto UMBRA_COOKIE es otra, no se guardó.` : ''}`,
            'sesion'
          );
        }
        if (csrf) break;
        // La sesión existe: el problema es la página. Se reintenta siguiendo redirecciones.
        step('sesión', { estado: 'la API confirma sesión; se reintenta la página', api });
        report.avisos = [...(report.avisos || []), 'La API confirma sesión válida aunque /aportar no la muestre: se sigue con el token disponible.'];
      }
      if (!session?.autenticada && !apiConfirmada) return sesionMuerta(`${SESION_CADUCADA}${huella}`, 'sesion');
      if (!csrf) {
        if (apiConfirmada) {
          return finish(1, 'La API confirma sesión válida (200), pero no se encontró el token CSRF en /aportar; el sitio puede haber cambiado la página.', 'sin_csrf');
        }
        return finish(1, 'No se encontró el token CSRF en la página de aportes; sin él el sitio rechaza cualquier escritura.');
      }
      if (liveSession) {
        liveSession.verificada = true;
        liveSession.csrf = csrf;
        liveSession.senales = session?.senales || [];
        liveSession.reportSesion = { ...report.sesion };
      }
    } catch (error) {
      return finish(1, `No se pudo abrir /aportar: ${error?.message || 'error de red'}`);
    }
  }

  const context = { base, csrf, userAgent, ...(sleep ? { sleep } : {}) };

  // 1-bis. `borradores`: no aporta nada nuevo; envía los que quedaron a medias.
  if (mode === 'borradores') {
    const obras = new Map();
    const obraDe = async id => {
      if (!obras.has(id)) obras.set(id, await obraDeFicha(umbra, fetcher, context, id, env, { cache, cuota }));
      return obras.get(id);
    };
    // Pregunta por cada obra posible de la ficha hasta que alguna conozca el torrent.
    const preguntar = pregunta => (consultor.activas.length ? async (payload, id) => {
      const obra = await obraDe(id);
      for (const imdb of obra ? [obra.propio, ...obra.halladas.map(item => item.imdb)].filter(Boolean) : []) {
        const [episodio] = (payload.files || []).flatMap(file => (file.excluded ? [] : file.episodes || []));
        const dato = await pregunta(payload, obraDeAudio(imdb, Boolean(episodio), episodio?.season, episodio?.episode));
        if (dato) return dato;
      }
      return null;
    } : null);
    const consultar = preguntar((payload, obra) => consultor.deTorrent(payload.source?.identifier, obra));
    const buscarOrigen = preguntar((payload, obra) => consultor.origenDe(payload.source?.identifier, obra, { bytes: bytesDelVideo(payload.files) }));
    const barrido = await enviarBorradoresPendientes(umbra, context, report, {
      ...opcionesBarrido, log, consultar, buscarOrigen, obraDe, pedidos: listIdiomasEnv(env, 'UMBRA_IDIOMAS'), calidades: qualitiesEnv(env), firma: firmaDe(consultor),
      purgar: purgarNoEspanol(env), borrarDuplicados: String(env.UMBRA_BORRAR_DUPLICADOS || '') === '1',
      corteTemprano: opcionesBarrido.corteTemprano ?? (String(env.UMBRA_CORTE_BORRADORES || '') === '1')
    });
    if (barrido.motivo) return finish(1, barrido.motivo, barrido.error ? motivoDe(barrido.error) : '');
    step('fin', { estado: `${barrido.enviados.length} borrador(es) enviados` });
    return finish(barrido.fallos ? 1 : 0, barrido.fallos ? `${barrido.fallos} borrador(es) no se pudieron enviar` : undefined);
  }

  // 1-ter. Cambiar el torrent de un borrador que no se podía enviar: es el mismo
  // aporte con otra fuente. Si alguien lo ha tocado entretanto, no se cambia.
  const sustituye = mode === 'publicar' ? intEnv(env, 'UMBRA_SUSTITUYE', null) : null;
  const revisionPrevia = intEnv(env, 'UMBRA_SUSTITUYE_REVISION', null);
  if (sustituye) {
    try {
      const { data } = await apiRequest(umbra, { ...context, path: `/api/aportes/${sustituye}` });
      const { state, revision } = data?.contribution || {};
      if (state !== 'draft' || Number(revision) !== revisionPrevia) return finish(1, `El borrador ${sustituye} ha cambiado: no se toca.`, 'borrador_cambiado');
    } catch (error) {
      return finish(1, `No se pudo leer el borrador ${sustituye}: ${error?.message || 'error'}`, error?.status === 404 ? 'borrador_cambiado' : motivoDe(error));
    }
  }

  // 2. Torrent y ficha del catálogo.
  let torrent = null;
  let obra = null;
  let alternativas = [];
  // Con el ID de la obra se puede preguntar qué audio lleva el torrent.
  let imdb = cleanSpace(env.UMBRA_IMDB) || null;
  const describir = item => ({
    nombre: cleanSpace(item?.name).slice(0, 160),
    info_hash: item?.infoHash || null,
    calidad: item?.quality || null,
    idiomas: (item?.languages || []).map(idioma => idioma?.label).filter(Boolean)
  });
  let torrentLocal = null;
  const rutaTorrentLocal = String(env.UMBRA_TORRENT_ARCHIVO || env.UMBRA_TORRENT_LOCAL || '').trim();
  if (rutaTorrentLocal) {
    try {
      torrentLocal = leerTorrentLocal(rutaTorrentLocal);
      if (!torrentLocal) throw new Error(`No se pudo leer el archivo .torrent local: ${rutaTorrentLocal}`);
    } catch (error) {
      return finish(1, error?.message || 'Archivo .torrent local inválido.', 'fuente_no_valida');
    }
  }
  if (torrentLocal) {
    torrent = torrentLocal.torrent;
    report.torrent = { ...describir(torrent), candidatos: 1, filtros: { manual: true, local: true } };
    step('torrent', { estado: 'archivo .torrent local' });
  } else if (mode !== 'descubrir' || env.UMBRA_TITULO || env.UMBRA_IMDB || env.UMBRA_TMDB) {
    try {
      const found = await findTorrentFn(fetcher, env, undefined, consultor);
      torrent = found.torrent;
      obra = found.obra || null;
      alternativas = found.alternativas || [];
      report.torrent = {
        ...describir(torrent),
        candidatos: found.candidates,
        filtros: found.filters,
        ...(found.fuentes ? { fuentes: found.fuentes } : {}),
        ...(found.stats ? { fuentes_stats: found.stats } : {}),
        // Matriz de descarte: qué bloqueó a los demás y qué combinación los aceptaría.
        ...(found.rechazos ? { rechazos: found.rechazos } : {})
      };
      if (obra?.imdb) imdb = obra.imdb;
      step('torrent', { estado: torrent?.infoHash ? 'elegido' : 'sin info-hash' });
    } catch (error) {
      // El motivo del descarte también va al informe cuando no hay nada que aportar.
      if (error?.rechazos) report.torrent = { ...(report.torrent || {}), rechazos: error.rechazos };
      return finish(1, error?.message || 'No se pudo buscar el torrent.', error?.motivo);
    }
  }

  const maxAportes = intEnv(env, 'UMBRA_MAX_APORTES', 1);
  const policy = String(env.UMBRA_PACK || 'informar').trim().toLowerCase();
  let workId = intEnv(env, 'UMBRA_WORK_ID', null);
  let catalogoCargado = null;
  try {
    if (policy === 'dividir' && !workId) {
      // Un lote se resuelve película a película: cada grupo busca su propia
      // ficha después de ver los archivos de la fuente.
      report.ficha = { pendiente: 'una ficha por película del lote' };
      step('ficha', { estado: 'pendiente: lote por dividir' });
    } else if (workId) {
      const detail = await loadWork(umbra, context, workId);
      catalogoCargado = Array.isArray(detail.episodes) ? detail.episodes : null;
      report.ficha = { work_id: workId, titulo: detail.work.title, anio: detail.work.year, tipo: tipoDe(detail.work.kind) || detail.work.kind, minutos: Number(detail.work.runtime) || null, origen: 'UMBRA_WORK_ID' };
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
      const usarBilingue = String(env.UMBRA_BUSQUEDA_BILINGUE ?? '1').trim() !== '0';
      let hallazgo;
      if (usarBilingue) {
        hallazgo = await buscarFichaUmbraBilingue(umbra, fetcher, context, criterio, env, { cache, cuota, escribe });
      } else {
        const buscar = async phase => {
          const search = await searchWorks(umbra, context, { query, phase });
          const validas = search.results.filter(work => yearInRange(work.year, env));
          return { search, validas, ...pickWork(validas, criterio) };
        };
        hallazgo = await buscar('fast');
        // Como hace el asistente: la búsqueda rápida puede llegar a medias.
        if (hallazgo.search.pending && (!hallazgo.work || hallazgo.por === 'anio')) {
          const completa = await buscar('complete');
          if (completa.search.results.length) hallazgo = completa;
        }
      }
      const { search, validas = search.results.filter(work => yearInRange(work.year, env)), work, por, nueva, error } = hallazgo;
      const { min, max } = yearRange(env);
      const descartadas = search.results.length - validas.length;
      report.ficha = {
        candidatas: validas.slice(0, 5).map(item => ({ work_id: item.work_id, titulo: item.title, anio: item.year, tipo: item.kind })),
        rango_anios: { min, max, descartadas },
        avisos: search.warnings,
        ...(hallazgo.titulosProbados?.length > 1 ? { titulos_probados: hallazgo.titulosProbados } : {}),
        ...(hallazgo.desdeCache ? { cache: true } : {})
      };
      if (!validas.length && descartadas) {
        return finish(1, `Todas las fichas de «${query}» están fuera de ${min}-${max}.`, 'sin_ficha');
      }
      if (!work) return finish(1, error, 'sin_ficha');
      if (/^tt\d+$/.test(work.external_id || '')) imdb ||= work.external_id;
      const ficha = nueva && escribe && !work.work_id ? await selectWork(umbra, context, work) : work;
      workId = Number(ficha.work_id) || null;
      report.ficha = {
        ...report.ficha, work_id: workId, titulo: ficha.title, anio: ficha.year, tipo: tipoDe(ficha.kind || ficha.media_type), minutos: Number(ficha.runtime) || null, coincidencia: por,
        // Al elegirla, el sitio dice si de verdad no la tenía.
        nueva: nueva && (!escribe || Boolean(ficha.external_proposal))
      };
      if (por === 'anio') {
        report.avisos = [...(report.avisos || []), `La ficha se llama «${work.title}», no «${query}»: es la única de ${work.year}. Queda como borrador: compruébala antes de enviarlo.`];
      } else if (por === 'titulo_es') {
        report.avisos = [...(report.avisos || []), `Ficha localizada por título en español: «${work.title}» (${work.year}).`];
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

  // 3. Inspección del magnet (no descarga el vídeo: lee nombres y tamaños) y
  // forma de la fuente: un vídeo, pack de serie, lote de películas…
  const isSeries = String(report.ficha?.tipo || '').toLowerCase() === 'series';
  const ordering = cleanSpace(env.UMBRA_ORDEN) || 'aired';
  let inspection;
  let plan;
  const candidatos = [torrent, ...alternativas];
  const origenManual = normalizarOrigen(env.UMBRA_ORIGEN_TECNICO);
  const origenDe = (inspeccionados, elegidos, release) => origenManual || technicalLabels(inspeccionados, elegidos).source
    || deducirOrigen(elegidos.filter(file => !file.excluded).map(file => file.path), release);
  // Un magnet a mano no pasa por el buscador, y la ficha no siempre trae el id de IMDb
  // con el que se pregunta por el audio y el origen. En un lote, cada ficha tiene el suyo.
  const imdbs = new Map();
  const imdbDe = async (ficha, rutas) => {
    if (imdb && policy !== 'dividir') return imdb;
    if (!ficha || !consultor.activas.length) return null;
    if (!imdbs.has(ficha)) imdbs.set(ficha, obraSegura(await obraDeFicha(umbra, fetcher, context, ficha, env, { cache, cuota }), rutas)?.imdb || null);
    return imdbs.get(ficha);
  };
  // Si no lo dice ningún nombre se pregunta a quien ha leído el archivo.
  const averiguar = async (elegidos, episodio, ficha) => {
    if (torrent.origen) return { origen: torrent.origen, segun: torrent.origenSegun };
    const id = await imdbDe(ficha, elegidos.map(file => file.path));
    return id ? consultor.origenDe(torrent.infoHash, obraDeAudio(id, isSeries, episodio?.season, episodio?.episode), { bytes: bytesDelVideo(elegidos) }) : null;
  };
  const inspeccionarCandidato = async candidato => {
    if (torrentLocal && candidato === torrentLocal.torrent) return inspeccionDesdeTorrentLocal(torrentLocal.parsed);
    const cacheado = cache?.getInspeccion?.(candidato.infoHash);
    if (cacheado) {
      cuota?.registrarAhorroCache?.(1);
      return { ...cacheado, states: ['cache'] };
    }
    const resultado = await inspectSource(umbra, context, `magnet:?xt=urn:btih:${candidato.infoHash}`, {
      ...(sleep ? { sleep } : {}),
      pollMs: intEnv(env, 'UMBRA_SONDEO_MS', 1500),
      timeoutMs: intEnv(env, 'UMBRA_INSPECCION_MS', 180_000),
      // «Sin metadatos ahora mismo» no es que la fuente sea mala: se reintenta una vez.
      reintentosUnavailable: 1
    });
    cache?.setInspeccion?.(candidato.infoHash, resultado);
    return resultado;
  };
  for (const [i, candidato] of candidatos.entries()) {
    const quedan = i < candidatos.length - 1;
    // Una fuente que UMBRA no pudo leer hace poco no se vuelve a probar en la misma tanda.
    if (quedan && !torrentLocal && candidato !== torrentLocal?.torrent && cache?.esFuenteNoDisponible?.(candidato.infoHash)) {
      report.torrent.descartados = [...(report.torrent.descartados || []), { nombre: describir(candidato).nombre, razon: 'sin metadatos (reciente)' }];
      continue;
    }
    // Un release sin pares o sin vídeos (rar, iso) no agota el título.
    const descartar = razon => {
      report.torrent.descartados = [...(report.torrent.descartados || []), { nombre: describir(candidato).nombre, razon }];
      step('fuente', { estado: `descartada (${razon}); se prueba otra` });
    };
    if (i) Object.assign(report.torrent, describir(candidato));
    torrent = candidato;
    try {
      inspection = await inspeccionarCandidato(candidato);
    } catch (error) {
      if (error?.unavailable && !torrentLocal) cache?.marcarFuenteNoDisponible?.(candidato.infoHash);
      if (quedan && (error?.unavailable || error?.status === 422)) { descartar(error.unavailable ? 'sin metadatos' : 'no válida'); continue; }
      const motivo = error?.unavailable || error?.timeout ? 'sin_metadatos' : error?.status === 422 ? 'fuente_no_valida' : motivoDe(error);
      return finish(1, `La inspección de la fuente falló: ${error?.message || 'error'}`, motivo);
    }
    plan = planPack(inspection.files, { series: isSeries });
    // No es un lote: se resuelve como cualquier otra fuente, con una sola ficha.
    if (policy === 'dividir' && !workId && plan.modo !== 'lote-peliculas') {
      return runAportarApi({ fetcher, env: { ...env, UMBRA_PACK: 'informar' }, writeFile, log, findTorrentFn, uuid, sleep, cookies, audio: consultor, sesion, cache, cuota, liveSession });
    }
    // El nombre del torrent puede callarlo y decirlo el del archivo.
    // Y el tamaño real solo se sabe aquí.
    const rutas = new Set(plan.grupos.flatMap(grupo => grupo.archivos || []));
    const mala = porQueEsMala(inspection.files.filter(file => rutas.has(file.path)), {
      nombre: torrent.name, calidad: torrent.quality, aceptadas: qualitiesEnv(env), minutos: report.ficha?.minutos, serie: isSeries
    });
    if (mala) {
      if (quedan) { descartar(mala); continue; }
      return finish(1, `«${describir(torrent).nombre || torrent.infoHash}» es ${mala}: no se aporta.`, esGrabacionDeCine([...rutas], torrent.name) ? 'grabacion_cine' : 'mala_calidad');
    }
    // Varias versiones del mismo título: se aporta la primera que no sea mala
    // (la de mayor puntuación puede ser un falso 1080p y la segunda, buena).
    if (plan.modo === 'multiples-versiones' && plan.grupos.length > 1) {
      const porArchivo = new Map(inspection.files.map(file => [file.path, file]));
      const buena = plan.grupos.find(grupo => !porQueEsMala((grupo.archivos || []).map(path => porArchivo.get(path)).filter(Boolean), {
        nombre: torrent.name, calidad: torrent.quality, aceptadas: qualitiesEnv(env), minutos: report.ficha?.minutos, serie: isSeries
      }));
      if (buena && buena !== plan.grupos[0]) {
        plan.grupos = [buena];
        report.avisos = [...(report.avisos || []), `La versión de mayor calidad era mala: se aporta «${buena.titulo}» en su lugar.`];
      }
    }
    const inservible = { vacio: 'sin vídeos', partes: 'vídeo en partes', ...(policy === 'dividir' ? {} : { 'lote-peliculas': 'varias películas' }) }[plan.modo];
    if (quedan && inservible) { descartar(inservible); continue; }
    // Sin origen o sin variante española clara no se podría enviar: si otra alternativa sí los declara, se prueba.
    const videos = inspection.files.filter(file => rutas.has(file.path));
    if (quedan && mode === 'publicar') {
      const siguiente = candidatos[i + 1];
      const siguienteLangs = idsDeIdioma(siguiente?.languages);
      const faltaOrigen = !origenDe(inspection.files, videos, candidato.name) && !(await averiguar(videos, episodesOf(videos[0]?.path || '')[0], workId))?.origen;
      if (origenDeRelease(siguiente) && faltaOrigen) { descartar('sin origen'); continue; }
      const langsActuales = [...new Set([...idsDeIdioma(candidato.languages).filter(conocido), ...idiomasEn(videos.map(v => v.path))])];
      if (!tieneVarianteExplicita(langsActuales) && tieneVarianteExplicita(siguienteLangs)) { descartar('sin variante de español clara'); continue; }
    }
    break;
  }
  report.inspeccion = {
    id: inspection.inspectionId,
    archivos: inspection.files.length,
    videos: plan.videos,
    verificado: inspection.verified
  };
  step('inspección', { estado: `${inspection.files.length} archivos` });

  // Un magnet a mano no pasa por el buscador: su calidad y su idioma salen de los
  // nombres de la inspección, que llegan aunque el magnet no traiga el suyo.
  if (report.torrent.filtros?.manual) {
    const nombres = [torrent.name, ...(plan.grupos[0]?.archivos || [])];
    const calidad = nombres.map(qualityFromName).find(value => value !== 'other');
    if (calidad && !DEFAULT_QUALITIES.includes(torrent.quality)) torrent.quality = calidad;
    const idiomas = idiomasEn(nombres);
    if (idiomas.length) torrent.languages = idiomas.map(id => ({ id, label: LANGUAGE_BADGES[id] }));
    Object.assign(report.torrent, { calidad: torrent.quality, idiomas: torrent.languages.map(item => item.label) });
  }
  // También a mano, la calidad tiene que entrar en el rango.
  const calidadFuente = String(torrent?.quality || 'other').toLowerCase();
  const aceptadas = qualitiesEnv(env);
  if (!aceptadas.includes(calidadFuente)) {
    const detalle = calidadFuente === 'other'
      ? 'no se puede deducir del nombre (ni 2160p ni 1080p)'
      : `es ${calidadFuente}, fuera del rango`;
    return finish(1, `La fuente ${detalle}. Solo se aporta 1080p o 4K; si de verdad quieres esta, añade su calidad a UMBRA_CALIDADES.`, 'mala_calidad');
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
      const { titulo: title, anio } = releaseTitle(group.titulo);
      if (!title) continue;
      let match = null;
      try {
        const hallazgoLote = await buscarFichaUmbraBilingue(umbra, fetcher, context, { titulo: title, anio, tipo: 'movie' }, env, { cache, cuota, escribe });
        const elegida = { ...hallazgoLote, work: hallazgoLote.work };
        if ((elegida.por === 'titulo' || elegida.por === 'titulo_es') && elegida.work && (escribe || !elegida.nueva)) {
          match = elegida.nueva && !elegida.work.work_id ? await selectWork(umbra, context, elegida.work) : elegida.work;
        }
      } catch (error) {
        if (motivoDelSitio(error)) return finish(1, `No se pudo buscar la ficha de «${title.slice(0, 80)}»: ${error.message}`, motivoDe(error));
        /* se informa como no encontrada */
      }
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
      const catalogoPrevio = catalogoCargado || cache?.getCatalogo?.(workId) || null;
      if (catalogoPrevio) cuota?.registrarAhorroCache?.(1);
      mapa = await mapSeriesFiles(umbra, context, {
        workId, files: inspection.files, nombre: torrent.name, actualizar: escribe && isSeries,
        catalogo: catalogoPrevio,
        guardarCatalogo: (id, lista) => cache?.setCatalogo?.(id, lista)
      });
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
    const [episodio] = [...(target.episodios?.values() || [])].flat();
    const dicho = origenDe(inspection.files, files, torrent.name);
    const hallado = dicho ? null : await averiguar(files, episodio, target.workId);
    const origen = dicho || hallado?.origen || '';
    // Con la ficha deducida por el año no se envía: el origen se elige al revisarla.
    // Igual con el idioma: UMBRA rechaza el envío si no hay al menos uno.
    let ids = idsDeIdioma(torrent?.languages).filter(conocido);
    let segun = idiomaSegunDe(torrent);
    // También los magnets a mano: lo que dicen sus archivos se contrasta con
    // lo pedido, y lo no español no se aporta aunque lo pida la cola.
    const pedidos = listIdiomasEnv(env, 'UMBRA_IDIOMAS');
    const omitir = (hallados, quien) => {
      if (!pedidos.length || hallados.some(id => pedidos.includes(id) || (pedidos.includes('espanol') && ESPANOL.includes(id)))) return false;
      report.aportes.push({ work_id: target.workId, titulo: target.titulo || null, resultado: `omitido: ${quien} ${hallados.join(', ')}, no ${pedidos.join('/')}`, falta: ['idioma'] });
      return true;
    };
    const nombresParaIdioma = (torrent?.name && !ids.some(id => ESPANOL.includes(id))) ? [...incluidos, torrent.name] : incluidos;
    const hallados = idiomasEn(nombresParaIdioma);
    if (!ids.length && hallados.length && omitir(hallados, 'los archivos dicen')) continue;
    ids = [...new Set([...ids, ...hallados])];
    // En modo estricto también se verifica lo que ya dice el nombre: un
    // release que dice «Latino» y lleva solo inglés no se aporta. Una sola
    // pregunta por título (el consultor la guarda en memoria).
    const verificar = !idiomaClaro(ids) || (soloEspanol(env) && consultor.activas.length > 0);
    if (verificar) {
      // Antes de preguntar a las bases: si el nombre del torrent ya dice la variante
      // (latino/castellano) con su título, no se pierde por una fuente más vaga.
      if (!tieneVarianteExplicita(ids) && torrent?.name) {
        const delNombre = languagesOf(torrent.name, report.ficha?.titulo).filter(id => id === 'latino' || id === 'castellano');
        if (delNombre.length) ids = [...new Set([...ids, ...delNombre])];
      }
      const dato = await consultor.deTorrent(torrent.infoHash, obraDeAudio(await imdbDe(target.workId, incluidos), isSeries, episodio?.season, episodio?.episode));
      const combinado = combinarAudioVerificado(ids, dato);
      if (combinado) {
        if (omitir(combinado.ids.length ? combinado.ids : ['otro idioma'], `${combinado.segun} dice que el audio es`)) continue;
        ids = combinado.ids;
        segun = combinado.segun;
      }
    }
    const audio = audioTracksFrom(ids.map(id => ({ id })));
    // Hay español, pero no se sabe cuál: se guarda para que alguien lo escuche.
    const porConfirmar = sinVariante(ids);
    const falta = [!origen && 'origen', !conIdioma(audio) && (sustituye || !porConfirmar) && 'idioma'].filter(Boolean);
    // Puerta final: lo que declara otro idioma sin español no se aporta, venga
    // del buscador, de un magnet a mano o de un nombre que miente. `ids` ya no
    // trae desconocidos: si todos los conocidos no son español, no hay español
    // confirmado. Sin idioma declarado se sigue como antes (borrador para
    // revisión, nunca envío).
    if (soloEspanol(env) && clasificaIdiomas(ids, { completo: true }) === 'no_espanol') {
      report.aportes.push({ work_id: target.workId, titulo: target.titulo || null, resultado: `omitido: el audio no es español (${ids.join(', ')})`, falta: ['idioma'] });
      continue;
    }
    // Con la ficha deducida por el año no se envía: se completa al revisarla.
    if (falta.length && mode === 'publicar' && report.ficha?.coincidencia !== 'anio') {
      report.aportes.push({ work_id: target.workId, titulo: target.titulo || null, resultado: `omitido: sin ${falta.join(' ni ')} (${!origen && hallado?.familia === 'web' ? 'sale de streaming, pero no se sabe si es WEB-DL o WEBRip' : 'no lo dicen los archivos ni el torrent'})`, falta });
      continue;
    }
    if (falta.length) report.avisos = [...(report.avisos || []), `Ningún nombre dice ${falta.map(campo => NOMBRE_FALTA[campo]).join(' ni ')}: elígelo en el borrador antes de enviarlo.`];
    if (porConfirmar) report.avisos = [...(report.avisos || []), 'El audio es español, pero nada dice si es latino o castellano: escúchalo y elígelo en el borrador antes de enviarlo.'];
    const procesadoFinal = cleanSpace(env.UMBRA_PROCESADO) || etiquetas.processing || deducirProcesado(incluidos, torrent.name) || '';
    let payload;
    // Reconstruye el cuerpo con otra técnica cuando el sitio rechaza un campo.
    let armarPayload = null;
    try {
      // Técnica completa: además de resolución/origen/procesado, códec, HDR,
      // contenedor, bits y formato/canales de audio salen del nombre (antes se
      // quedaban en `unknown` aunque el release los dijera).
      // Lo que leyó el sitio (`technical_labels`) manda: solo lo que se dedujo
      // del nombre pasa por el vocabulario cerrado. Un valor ambiguo va como
      // `unknown` en vez de provocar un 400 que tira el aporte entero.
      const armarTecnica = () => construirTecnicaCompleta({
        labels: etiquetas,
        resolution: etiquetas.resolution || (torrent?.quality !== 'other' ? torrent?.quality : ''),
        source: origen,
        processing: procesadoFinal,
        incluidos,
        releaseName: torrent.name,
        audio,
        evidence: cleanSpace(env.UMBRA_EVIDENCIA) || ''
      });
      const leidosPorElSitio = Object.entries(etiquetas || {})
        .filter(([, valor]) => valor && String(valor).toLowerCase() !== 'unknown')
        .map(([campo]) => campo);
      armarPayload = tecnica => buildContributionPayload({
        workId: target.workId,
        kind: 'version',
        source: normalizeSource(torrent.infoHash),
        files,
        labels: etiquetas,
        technical: tecnica,
        notes: cleanSpace(env.UMBRA_NOTAS).slice(0, 4000),
        torrentInspectionId: inspection.inspectionId
      });
      const preparada = prepararTecnica(armarTecnica(), { conservar: leidosPorElSitio });
      if (preparada.rebajados.length) {
        const lista = preparada.rebajados.map(({ campo, antes }) => `${campo} «${antes}»`).join(', ');
        report.avisos = [...(report.avisos || []), `Sin declarar por vocabulario del sitio: ${lista} (van como «unknown» para que el aporte no se rechace).`];
      }
      payload = armarPayload(preparada.technical);
    } catch (error) {
      report.aportes.push({ work_id: target.workId, resultado: `error: ${redact(error?.message || 'cuerpo inválido')}` });
      continue;
    }
    const entry = { work_id: target.workId, titulo: target.titulo || null, ...describePayload(payload) };
    entry.idioma_segun = conIdioma(audio) ? segun : null;
    if (isSeries) entry.episodios = payload.files.filter(file => !file.excluded).flatMap(file => file.episodes || []).map(({ season, episode }) => `${season}x${episode}`);
    entry.origen_segun = !origen ? null : origenManual ? 'UMBRA_ORIGEN_TECNICO' : etiquetas.source ? 'sitio' : hallado ? hallado.segun : 'nombre';
    // Una versión por obra y calidad: dos magnets del mismo 1080p no se aportan.
    const calidad = String(payload.technical?.resolution || 'other');
    // El sitio lee la resolución de cada archivo: manda sobre el nombre del torrent.
    const baja = pocaResolucion(calidad, aceptadas) ? calidad : incluidos.find(path => pocaResolucion(path, aceptadas));
    if (baja) {
      report.aportes.push({ ...entry, resultado: `omitido: tiene vídeo por debajo de la calidad pedida (${baja.split('/').pop()})`, falta: ['calidad'] });
      continue;
    }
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
      const claveDup = `${target.workId}:${torrent.infoHash}:${calidad}:${[...ids].sort().join(',')}`;
      const cacheadoDup = !sustituye && escribe ? cache?.getDuplicado?.(claveDup) : null;
      if (cacheadoDup && typeof cacheadoDup === 'object') {
        duplicate = cacheadoDup.duplicado ? (cacheadoDup.detalle || 'duplicado') : '';
        cuota?.registrarAhorroCache?.(1);
        entry.duplicado = duplicate || null;
        step('duplicados', { estado: duplicate ? 'duplicado (caché)' : 'libre (caché)' });
      } else {
        duplicate = await checkDuplicate(umbra, context, payload);
        if (!sustituye) cache?.setDuplicado?.(claveDup, Boolean(duplicate), duplicate || '');
        entry.duplicado = duplicate || null;
        step('duplicados', { estado: duplicate ? 'duplicado' : 'libre' });
      }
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

    // Con la ficha deducida solo por el año, o sin saber qué español es, el envío
    // lo decide una persona.
    const soloBorrador = mode === 'borrador' || porConfirmar || report.ficha?.coincidencia === 'anio';
    let created = null;
    let submitted = null;
    let fallo = null;
    // Un 400 de vocabulario no se da por perdido: el campo culpable se rebaja a
    // `unknown`, se veta para el resto de la tanda y se reintenta (máx. 2 rebajas).
    for (let ronda = 1; ronda <= 3 && !submitted && !fallo; ronda += 1) {
      try {
        if (sustituye && ronda === 1 && !created) {
          try {
            created = { contribution: { id: sustituye, ...await updateDraft(umbra, context, sustituye, payload, revisionPrevia) } };
            entry.sustituye = sustituye;
          } catch (error) {
            if (motivoDelSitio(error) || [404, 409].includes(error?.status) || !(error?.status >= 400 && error.status < 500)) throw error;
            // Si el sitio no deja cambiar la fuente, el torrent bueno va en un aporte nuevo.
            report.avisos = [...(report.avisos || []), `UMBRA no dejó cambiar el torrent del borrador ${sustituye} (${redact(error.message)}): se crea uno nuevo y ese se puede borrar.`];
          }
        }
        // Clave determinista (obra+hash+calidad+audios): si el job muere tras crear
        // el borrador pero antes de guardar el estado, la tanda siguiente reintenta
        // con la misma clave y el sitio devuelve el mismo borrador, sin duplicarlo.
        if (!created) {
          created = await reintentar(
            () => createDraft(umbra, context, payload, { requestKey: requestKeyDeterminista(target.workId, torrent.infoHash, calidad, ids) }),
            {
              intentos: 2,
              alReintentar: ({ error }) => {
                errores.anotar(error, 'crear borrador');
                report.avisos = [...(report.avisos || []), `Se reintenta crear el borrador: ${redact(error?.message || 'error')}.`];
              }
            }
          );
        }
        // Vale tanto el borrador creado como el sustituido con `updateDraft`: el
        // informe y el estado de la tanda se apoyan en `report.borrador`.
        if (created && !entry.borrador) {
          entry.borrador = { id: created.contribution.id, revision: created.contribution.revision };
          report.borrador = entry.borrador;
          step('borrador', { estado: `#${created.contribution.id} · revisión ${created.contribution.revision}` });
        }
        if (soloBorrador) break;
        submitted = await reintentar(
          () => submitDraft(umbra, context, created.contribution.id, created.contribution.revision),
          {
            intentos: 2,
            alReintentar: ({ error }) => {
              errores.anotar(error, 'envío');
              report.avisos = [...(report.avisos || []), `Se reintenta el envío del borrador #${created.contribution.id}: ${redact(error?.message || 'error')}.`];
            }
          }
        );
      } catch (error) {
        const esValidacion = error?.status === 400 || error?.status === 422;
        // El idioma no se rebaja: sin él el aporte no se puede enviar, así que
        // dejarlo en «unknown» cambiaría un 400 por un «falta idioma».
        const campos = (esValidacion ? camposRechazados(error) : []).filter(campo => campo !== 'audio');
        // Rebajar y reintentar solo si se sabe qué campo molesta y hay con qué rehacerlo.
        if (esValidacion && campos.length && ronda < 3 && armarPayload) {
          const { technical, rebajados } = rebajarCampos(payload.technical, campos);
          if (rebajados.length) {
            vetarCampos(campos);
            payload = armarPayload(technical);
            entry.rebajados = [...(entry.rebajados || []), ...rebajados];
            report.avisos = [...(report.avisos || []), `UMBRA rechazó ${rebajados.map(({ campo, antes }) => `${campo} «${antes}»`).join(', ')}: se deja sin declarar y se reintenta.`];
            step('validación', { estado: `rebajados ${rebajados.map(({ campo }) => campo).join(', ')}` });
            if (created) {
              // El borrador que ya existe se actualiza con la técnica rebajada.
              try {
                const actualizado = await updateDraft(umbra, context, created.contribution.id, payload, created.contribution.revision);
                created = { contribution: actualizado };
                entry.borrador = { id: actualizado.id, revision: actualizado.revision };
                report.borrador = entry.borrador;
              } catch (errorActualizar) {
                errores.anotar(errorActualizar, 'actualizar borrador rebajado');
              }
            }
            continue;
          }
        }
        fallo = error;
      }
    }
    if (submitted) {
      entry.enviado = { id: submitted.id ?? created?.contribution?.id ?? null, estado: submitted.state || 'submitted' };
      report.enviado = entry.enviado;
      entry.resultado = 'enviado a revisión';
      step('envío', { estado: entry.enviado.estado });
    } else if (!fallo && entry.borrador) {
      entry.resultado = 'borrador guardado sin enviar';
    }
    if (fallo) {
      const error = fallo;
      errores.anotar(error, 'aporte');
      const esDup = error?.status === 409 || /duplicad|ya existe/i.test(String(error?.message || ''));
      // Un 409 tras un envío cuyo resultado se perdió no es un duplicado: el
      // borrador puede estar ya enviado. Se comprueba antes de borrar nada.
      if (esDup && entry.borrador?.id && !entry.enviado) {
        try {
          const actual = await readDraft(umbra, context, entry.borrador.id);
          const estado = String(actual?.state || actual?.estado || '').toLowerCase();
          if (/submit|revision|revisi|enviado|pending|pendiente/.test(estado)) {
            entry.enviado = { id: entry.borrador.id, estado: estado || 'submitted' };
            report.enviado = entry.enviado;
            entry.resultado = 'enviado a revisión (el 409 era un duplicado de sí mismo)';
            report.avisos = [...(report.avisos || []), `El borrador #${entry.borrador.id} ya estaba enviado: no se borra.`];
            continue;
          }
        } catch { /* si no se puede leer, se sigue con el tratamiento normal */ }
      }
      if (esDup && borrarDuplicados(env) && entry.borrador?.id && !entry.enviado) {
        try {
          if (await deleteDraft(umbra, context, entry.borrador.id)) {
            entry.borrado_por_duplicado = true;
            entry.resultado = `omitido: duplicado (borrador ${entry.borrador.id} borrado)`;
            report.avisos = [...(report.avisos || []), `El borrador #${entry.borrador.id} era duplicado en UMBRA y se borró automáticamente.`];
            continue;
          }
        } catch { /* si no se puede borrar, se informa el error tal cual */ }
      }
      const esValidacion = error?.status === 400 || error?.status === 422;
      // Qué le falta a NUESTRO cuerpo (no a la respuesta del sitio) y qué campos
      // rechazó: el informe tiene que decir por qué no entró, no solo «error».
      const faltan = esValidacion ? faltantesEnPayload(payload) : [];
      const rechazados = esValidacion ? camposRechazados(error) : [];
      const detalle = [
        faltan.length ? `faltan campos: ${faltan.join(', ')}` : '',
        rechazados.length ? `campos rechazados: ${rechazados.join(', ')}` : '',
        entry.rebajados?.length ? `ya rebajados: ${entry.rebajados.map(({ campo }) => campo).join(', ')}` : ''
      ].filter(Boolean).join('; ');
      entry.resultado = `error: ${redact(error?.message || 'fallo')}${detalle ? ` (${detalle})` : ''}`;
      entry.error_clase = clasificarError(error).clase;
      report.error = entry.resultado;
      motivo = motivoDe(error) || (esDup ? 'duplicado' : '');
      // Sin sesión o sin cupo, el resto del lote acabaría igual. Y con el
      // presupuesto de fallos agotado, se cierra la tanda en orden.
      if (motivoDelSitio(error)) break;
      if (errores.agotado()) {
        report.avisos = [...(report.avisos || []), `Se cierra la tanda: ${describirErrores(errores.resumen())}.`];
        break;
      }
    }
  }

  const failed = report.aportes.filter(entry => entry.resultado?.startsWith('error'));
  if (failed.length) return finish(1, failed.map(entry => `#${entry.work_id}: ${entry.resultado}`).join(' · '), motivo);
  const skipped = report.aportes.filter(entry => entry.resultado?.startsWith('omitido: duplicado'));
  if (skipped.length && skipped.length === report.aportes.length) {
    if (skipped.every(entry => entry.borrado_por_duplicado)) return finish(0);
    return finish(1, `El sitio ya tiene esa versión: ${report.aportes.map(entry => entry.duplicado).filter(Boolean).join(' · ') || 'duplicado'}`, 'duplicado');
  }
  const incompletos = report.aportes.filter(entry => entry.falta?.length);
  if (incompletos.length && incompletos.length === report.aportes.length) {
    const [{ resultado, falta }] = incompletos;
    return finish(1, `«${torrent.name}» queda ${resultado}.${falta.includes('calidad') ? '' : ` UMBRA lo exige para enviar${falta.includes('origen') ? '; si sabes el origen, fija UMBRA_ORIGEN_TECNICO' : ''}.`}`, falta.includes('calidad') ? 'mala_calidad' : `sin_${falta[0]}`);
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
  fetcher = runtimeFetch, env = process.env, writeFile = writeFileSync, log, findTorrentFn, uuid, sleep, now = Date.now, readFile, sesion
} = {}) {
  const audio = crearConsultorAudio({ fetcher, env });
  // También los valores que UMBRA haya renovado durante la tanda.
  const limpiar = text => redactSecrets(scrub(text), ...depsCookies.values());
  const modoEnv = String(env.UMBRA_MODO || '').toLowerCase();
  const auto = String(env.UMBRA_AUTO || '') === '1' || modoEnv === 'auto' || modoEnv === 'auto-publicar';
  // Por defecto el automático deja borradores; `auto-publicar` los envía.
  const modoHijo = auto ? (modoEnv === 'auto-publicar' ? 'publicar' : 'borrador') : (modoEnv || 'descubrir');
  const modoDescubrir = String(env.UMBRA_DESCUBRIR || 'clasico').trim().toLowerCase();
  const esRedReal = fetcher === runtimeFetch;
  const usarPro = esRedReal || String(env.UMBRA_PRO || '') === '1';
  const cantidadArchivo = cantidadDeTanda(env, readFile);
  const cap = Math.max(1, cantidadArchivo ?? intEnv(env, 'UMBRA_MAX_APORTES', 150));
  // Meta acumulada de aportes ENVIADOS entre tandas: la campaña no se detiene
  // hasta alcanzarla, contando solo los enviados (no los borradores creados).
  // `UMBRA_META_ENVIADOS=0` la desactiva. Solo aplica al modo automático.
  const META_ENVIADOS = intEnv(env, 'UMBRA_META_ENVIADOS', 400, 0);
  const metaActiva = auto && META_ENVIADOS > 0;
  // Presupuesto de tiempo: una tanda larga no debe morir por el límite del job.
  const inicio = now();
  const minutosMax = intEnv(env, 'UMBRA_TIEMPO_MAX_MIN', 300, 1);
  const espera = intEnv(env, 'UMBRA_ESPERA_MS', 1500, 0);
  const pacingConfig = env.UMBRA_PACING_MS !== undefined ? intEnv(env, 'UMBRA_PACING_MS', 250, 0) : (esRedReal ? 250 : 0);
  const maxLlamadasApi = intEnv(env, 'UMBRA_MAX_LLAMADAS_API', 220, 10);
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
  const leer = path => {
    try { return (readFile || (item => (existsSync(item) ? readFileSync(item, 'utf8') : '')))(path) || ''; } catch { return ''; }
  };

  // Lo ya aportado en tandas anteriores y lo que aún no toca reintentar.
  const estadoPath = String(env.UMBRA_ESTADO || AUTO_STATE).trim();
  const estado = auto ? leer(estadoPath) : '';
  const estadoObj = leerEstadoPro(estado);
  const hechas = readAutoState(estado);
  // `UMBRA_FORZAR_TANDA=1` ignora la pausa y el cupo que dejó la tanda anterior.
  const forzarTanda = String(env.UMBRA_FORZAR_TANDA || '') === '1';
  // Borradores que quedaron sin enviar: los del estado y los que apunte el
  // usuario en `.umbra-enviar` (una línea por borrador: `id [revision]`).
  const pendientes = [];
  const anotarPendiente = item => {
    const id = Number(item?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || pendientes.some(otro => otro.id === id)) return;
    pendientes.push({ id, revision: Number(item?.revision) || 1, titulo: item?.titulo || '' });
  };
  for (const item of Array.isArray(estadoObj.pendientes) ? estadoObj.pendientes : []) anotarPendiente(item);
  const pedidosAMano = readPendingIds(leer(String(env.UMBRA_ENVIAR ?? '.umbra-enviar')));
  for (const item of pedidosAMano) anotarPendiente(item);
  const aplazadas = readDeferred(estado, now());
  const { revisar, bloqueados } = readDraftMemory(estado);
  const series = readSeries(estado);
  // Se guardan entre tandas: buscarles otro torrent gasta cupo de comprobaciones.
  const sustituir = new Map(readReplacements(estado).map(item => [Number(item.id), item]));

  // Motores Pro persistentes dentro de `.umbra-estado.json`.
  const cache = crearCacheUmbra({ raw: estadoObj.cache, now });
  const telemetria = crearTelemetria({ raw: estadoObj.telemetria, now });
  const cursores = leerCursores(estadoObj.cursores);
  const estadoCupo = {
    cupo_hasta: estadoObj.cupo_hasta || null,
    cupo_motivo: String(estadoObj.cupo_motivo || ''),
    // Cupo que UMBRA declaró en la tanda anterior (`X-RateLimit-*`): sin esto
    // cada ejecución volvía a empezar con sus 220 llamadas y chocaba con el 429.
    // Al forzar la tanda no se hereda, o el gobernador pararía en el primer título.
    ...(forzarTanda ? {} : {
      cupo_restante: estadoObj.cupo_restante ?? null,
      cupo_limite: estadoObj.cupo_limite ?? null,
      cupo_reset: estadoObj.cupo_reset || null
    })
  };
  const liveSession = { verificada: false, csrf: '', senales: [], reportSesion: null };
  let ultimo429InRun = null;
  let borradoresEnviadosCount = 0;
  let borradoresPurgadosCount = 0;
  let sinSesion = '';
  // Aportes ya ENVIADOS en tandas anteriores (meta acumulada, ver `finish`).
  // `metaEnviadosTotal()` suma lo de esta tanda (barrido + bucle) en caliente:
  // así cada guardado intermedio persiste el total real, sin doble conteo.
  const metaEnviadosBase = Math.max(0, Number(estadoObj.meta?.enviados) || 0);
  const metaEnviadosTotal = () => metaEnviadosBase + borradoresEnviadosCount + report.resultados.filter(item => item.enviado).length;
  const metaRestantes = () => Math.max(0, META_ENVIADOS - metaEnviadosBase);

  const dormir = depsSleep => depsSleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const dormirMs = dormir(sleep);
  // Presupuesto de la tanda: el tope configurado, recortado a lo que el sitio
  // dijo que queda. Si no queda nada, la tanda se salta sin gastar peticiones.
  const reservaCupo = intEnv(env, 'UMBRA_RESERVA_CUPO', null, 0);
  const cupoGuardado = cupoDelServidor(estadoObj, now(), { maxLlamadas: maxLlamadasApi, reserva: reservaCupo });
  // Forzando la tanda se informa del cupo guardado, pero no se aplica.
  const cupoServidor = forzarTanda ? { ...cupoGuardado, agotado: false, presupuesto: null } : cupoGuardado;
  const presupuestoTanda = cupoServidor.presupuesto !== null
    ? Math.min(maxLlamadasApi, Math.max(10, cupoServidor.presupuesto))
    : maxLlamadasApi;
  const gobernador = crearGobernadorCuota({
    maxLlamadas: presupuestoTanda,
    minPausaMs: pacingConfig,
    maxPausaMs: Math.max(pacingConfig * 3, 600),
    state: estadoCupo,
    reservaServidor: cupoServidor.conocido ? cupoServidor.reserva : null,
    now,
    sleep: dormirMs
  });

  // Envoltorio de red con ritmo adaptativo, lectura de `X-RateLimit-*` y registro de 429
  // únicamente para el host de UMBRA (catálogos y buscadores externos pasan directo).
  const umbraHost = (() => {
    try { return new URL(normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim()) || DEFAULT_UMBRA_BASE).hostname; } catch { return 'umbra-lat.org'; }
  })();
  let llamadasUmbra = 0;
  const depsCookies = new Map();
  const depsSesion = sesion || crearSesionGuardada({ env });
  const fetcherGobernado = async (url, options) => {
    let parsed = null;
    try { parsed = new URL(String(url)); } catch { parsed = null; }
    if (!parsed || parsed.hostname !== umbraHost) return fetcher(url, options);
    // El método importa: crear un borrador (`POST /api/aportes`) o guardarlo
    // (`PUT /api/aportes/<id>`) es escritura, no barrido de borradores.
    const cat = categoriaDeLlamada(parsed.pathname, options?.method || 'GET');
    if (pacingConfig > 0 && llamadasUmbra > 0) await gobernador.esperarTurno(cat);
    llamadasUmbra += 1;
    const response = await fetcher(url, options);
    const rl = extraerRateLimit(response?.headers);
    // Único punto de conteo de llamadas a UMBRA: el flujo no debe volver a
    // registrarlas (se contaban dos veces y el presupuesto se agotaba a
    // mitad de las llamadas reales).
    gobernador.registrarLlamada(cat, rl);
    if (Number(response?.status) === 429) {
      const raMs = Number(rl?.retryAfterMs);
      ultimo429InRun = { cuando: now(), retryAfterMs: Number.isFinite(raMs) && raMs > 0 ? raMs : 0, ruta: parsed.pathname };
    }
    return response;
  };
  const deps = {
    fetcher: fetcherGobernado, findTorrentFn, uuid, sleep, cookies: depsCookies, audio, sesion: depsSesion,
    cache: usarPro ? cache : null, cuota: gobernador, liveSession: usarPro ? liveSession : null
  };

  const finish = (code, error) => {
    if (error) report.error = error;
    // Meta acumulada: solo cuentan los aportes ENVIADOS de esta tanda (los
    // borradores del barrido y los aportes del bucle principal), no los
    // borradores creados sin enviar. Se persiste para la siguiente tanda.
    if (metaActiva) {
      const enviadosTanda = borradoresEnviadosCount + report.resultados.filter(item => item.enviado).length;
      const total = metaEnviadosTotal();
      report.meta = {
        objetivo: META_ENVIADOS,
        enviados_tanda: enviadosTanda,
        enviados_acumulados: total,
        restantes: Math.max(0, META_ENVIADOS - total),
        alcanzada: total >= META_ENVIADOS
      };
      // Solo se escribe el estado si algo cambió: una tanda sin envíos no
      // debe crear el archivo (el informe es lo único que hace falta).
      if (enviadosTanda > 0) guardarEstado();
      log?.(`\nMeta de aportes enviados: ${total}/${META_ENVIADOS}${report.meta.alcanzada ? ' (alcanzada)' : ` (faltan ${report.meta.restantes})`}.`);
    }
    if (report.resultados.some(item => item.avisos?.includes(SESION_RENOVADA))) report.avisos = [...(report.avisos || []), SESION_RENOVADA];
    const caduca = deps.sesion.aviso();
    if (caduca) report.avisos = [...(report.avisos || []), caduca];
    if (audio.activas.length) report.audio = audio.resumen();
    const resumenCuota = gobernador.resumen();
    const statsCache = cache.estadisticas();
    // De dónde salió el presupuesto de la tanda: el tope configurado o lo que
    // UMBRA dijo que quedaba (`X-RateLimit-Remaining`/`Reset`).
    report.cuota = {
      ...resumenCuota,
      presupuesto_tanda: presupuestoTanda,
      ...(cupoServidor.conocido || cupoServidor.restante !== null ? { servidor: cupoServidor } : {})
    };
    report.cache = statsCache;
    if (auto && !report.cupo?.saltada) {
      const ultima = telemetria.registrarFinTanda({
        duracionMs: now() - inicio,
        apiLlamadas: resumenCuota.llamadas,
        ahorrosCache: resumenCuota.ahorradasCache,
        cupoHit: Boolean(report.cupo || ultimo429InRun),
        sesionOk: !sinSesion,
        borradoresEnviados: borradoresEnviadosCount,
        borradoresPurgados: borradoresPurgadosCount
      });
      report.telemetria = { tanda: ultima, cuello_de_botella: telemetria.cuelloDeBotella() };
    }
    const path = String(env.UMBRA_REPORTE || 'umbra-aportar-api.json').trim() || 'umbra-aportar-api.json';
    writeFile(path, JSON.stringify(report, null, 2));
    const cuenta = filtro => report.resultados.filter(filtro).length;
    log?.(`\nTanda: ${cuenta(item => item.borrador)} borrador(es) · ${cuenta(item => item.enviado)} enviado(s) · ${cuenta(item => item.omitido)} omitido(s) · ${cuenta(item => item.exitCode !== 0)} con error`);
    return { exitCode: code, report, error };
  };

  const guardarEstado = () => {
    try {
      report.pendientes = pendientes.length;
      writeFile(estadoPath, writeAutoState(hechas, aplazadas, pendientes, {
        revisar,
        bloqueados,
        series,
        sustituir: [...sustituir.values()],
        cache: auto && usarPro ? cache.serializar() : null,
        telemetria: auto ? telemetria.serializar() : null,
        cursores: auto && cursores.size ? serializarCursores(cursores) : null,
        cupo_hasta: usarPro ? (estadoCupo.cupo_hasta || null) : null,
        cupo_motivo: usarPro ? (estadoCupo.cupo_motivo || '') : '',
        // Lo que el sitio dijo del cupo: la próxima tanda arranca con ese dato
        // en vez de volver a gastar 220 llamadas que ya no existen.
        ...(usarPro ? gobernador.serializarServidor() : {}),
        meta: metaActiva ? { enviados: metaEnviadosTotal() } : null
      }));
    } catch { /* el estado es una ayuda, no un requisito */ }
  };

  // Saltar la tanda sin tocar UMBRA si el estado persistido de una ejecución anterior
  // indica un `Retry-After` aún vigente (evita quemar ejecuciones contra un 429 de 22 h).
  if (usarPro && auto && String(env.UMBRA_RESPETAR_CUPO ?? '1').trim() !== '0') {
    const chequeoCupo = debeSaltarPorCooldown(estadoObj, now(), { forzar: forzarTanda });
    if (chequeoCupo.saltar) {
      report.cupo = {
        pausado_hasta: chequeoCupo.cooldown.hasta,
        espera_min: Math.ceil(chequeoCupo.cooldown.restanteMs / 60000),
        motivo: chequeoCupo.cooldown.motivo,
        saltada: true
      };
      log?.(`Cupo UMBRA en pausa hasta ${chequeoCupo.cooldown.hasta} (${formatearEspera(chequeoCupo.cooldown.restanteMs)} restantes; ${chequeoCupo.cooldown.motivo}): se salta la tanda sin gastar peticiones.`);
      return finish(0);
    }
  }
  // UMBRA ya declaró en la tanda anterior que no le quedan llamadas y su
  // ventana sigue abierta: se salta sin gastar una sola petición.
  if (usarPro && auto && cupoServidor.agotado && !forzarTanda && String(env.UMBRA_RESPETAR_CUPO ?? '1').trim() !== '0') {
    const restanteMs = cupoServidor.hasta ? Math.max(0, Date.parse(cupoServidor.hasta) - now()) : 0;
    report.cupo = {
      fuente: 'servidor',
      pausado_hasta: cupoServidor.hasta,
      espera_min: restanteMs ? Math.ceil(restanteMs / 60000) : null,
      restante: cupoServidor.restante,
      motivo: cupoServidor.motivo,
      saltada: true
    };
    log?.(`Cupo de UMBRA agotado (${cupoServidor.restante} llamada(s) restantes${cupoServidor.hasta ? `; la ventana se renueva el ${cupoServidor.hasta}` : ''}): se salta la tanda sin gastar peticiones.`);
    return finish(0);
  }

  // Meta acumulada ya alcanzada: la campaña termina aquí. Para empezar otra,
  // se borra el campo `meta` de `.umbra-estado.json` o se fija
  // `UMBRA_META_ENVIADOS=0` para desactivarla.
  if (metaActiva && metaRestantes() <= 0) {
    report.avisos = [...(report.avisos || []), `Meta de ${META_ENVIADOS} aportes enviados alcanzada (${metaEnviadosBase}): no se crean aportes nuevos.`];
    log?.(`\nMeta de ${META_ENVIADOS} aportes enviados alcanzada (${metaEnviadosBase}): no se crean aportes nuevos.`);
    return finish(0);
  }
  const claveTitulo = job => `${String(job.titulo || '').toLowerCase()}|${job.anio || ''}`;
  const claveDe = job => (job.sustituye ? `sustituye:${job.sustituye.id}` : job.magnet ? `btih:${describeMagnet(job.magnet).btih}` : claveTitulo(job) + (job.episodio ? `|${job.episodio.season}x${job.episodio.episode}` : ''));

  // Lo que falta de las series empezadas. Van por turno, primero la que hace más
  // que no se toca: una corta se acaba en pocas tandas y una larga no las bloquea.
  const episodiosPendientes = async ({ porSerie, maximo }) => {
    const elegidos = [];
    const turno = [...series].sort(([, a], [, b]) => String(a.fecha || '').localeCompare(String(b.fecha || ''))).slice(0, MAX_SERIES_TANDA);
    for (const [clave, serie] of turno) {
      if (elegidos.length >= maximo) break;
      let lista;
      try {
        lista = await episodiosEstrenados(fetcher, serie.imdb, now());
      } catch {
        // Al final del turno: si no, las que fallan siempre ocuparían su sitio.
        serie.fecha = new Date(now()).toISOString();
        continue;
      }
      const faltan = lista.filter(({ season, episode }) => !serie.hechos.has(`${season}x${episode}`) && !aplazadas.has(`${clave}|${season}x${episode}`));
      if (!faltan.length) serie.fecha = new Date(now()).toISOString();
      for (const episodio of faltan.slice(0, Math.min(porSerie, maximo - elegidos.length))) {
        elegidos.push({ origen: 'auto', titulo: serie.titulo, anio: serie.anio, tipo: 'series', imdb: serie.imdb, episodio, magnet: null, calidad: null });
      }
    }
    return elegidos;
  };

  // Primero lo que ya existe: los borradores atrasados se mandan a revisión antes
  // de crear nada, y también cuando no quedan títulos nuevos.
  const maxRepararEnv = intEnv(env, 'UMBRA_MAX_REPARAR_BORRADORES', null, 1);
  // En modo solo-borradores la purga también corre: no completa ni envía nada,
  // solo borra los borradores con audio confirmado no español. En
  // `auto-publicar` la purga ya va en el barrido previo de arriba.
  if (auto && modoEnv !== 'auto-publicar' && purgarNoEspanol(env)) {
    const { report: purga } = await runAportarApi({
      ...deps,
      env: { ...env, UMBRA_MODO: 'borradores' }, writeFile: () => {},
      log: linea => /borrador #/.test(linea) && log?.(linea),
      barrido: { ids: pendientes, omitir: revisar, bloqueados, ahora: now(), soloPurga: true, cache: usarPro ? cache : null, cuota: usarPro ? gobernador : null }
    });
    if (purga.borradores?.purgados?.length) {
      borradoresPurgadosCount += purga.borradores.purgados.length;
      for (const { id } of purga.borradores.purgados) {
        const indice = pendientes.findIndex(item => item.id === id);
        if (indice >= 0) pendientes.splice(indice, 1);
        delete bloqueados[id];
        sustituir.delete(Number(id));
      }
      guardarEstado();
      report.borradores = purga.borradores;
      log?.(`· ${purga.borradores.purgados.length} borrador(es) borrados por no ser español`);
    }
    if (usarPro && purga.motivo === 'limite' && Number(purga.espera_ms) > 0) {
      estadoCupo.cupo_hasta = new Date(now() + Number(purga.espera_ms)).toISOString();
      estadoCupo.cupo_motivo = purga.error || 'cupo agotado al purgar borradores';
      guardarEstado();
    }
  }
  if (modoEnv === 'auto-publicar') {
    // Apuntar un borrador en `.umbra-enviar` es decir que ya está comprobado.
    for (const { id } of pedidosAMano) { revisar.delete(id); delete bloqueados[id]; sustituir.delete(Number(id)); }
    const { report: barrido } = await runAportarApi({
      ...deps,
      env: { ...env, UMBRA_MODO: 'borradores' }, writeFile: () => {}, log: linea => /borrador #/.test(linea) && log?.(linea),
      barrido: { ids: pendientes, omitir: revisar, bloqueados, ahora: now(), confirmados: new Set(pedidosAMano.map(item => Number(item.id))), maxReparar: metaActiva ? Math.min(maxRepararEnv ?? metaRestantes(), metaRestantes()) : maxRepararEnv, cache: usarPro ? cache : null, cuota: usarPro ? gobernador : null }
    });
    if (barrido.borradores) {
      report.borradores = barrido.borradores;
      const { enviados, cerrados, purgados = [] } = barrido.borradores;
      borradoresEnviadosCount += enviados.filter(item => !item.error).length;
      borradoresPurgadosCount += purgados.length;
      for (const id of [...cerrados, ...enviados.filter(item => !item.error || item.borrado).map(item => item.id)]) {
        const indice = pendientes.findIndex(item => item.id === id);
        if (indice >= 0) pendientes.splice(indice, 1);
        delete bloqueados[id];
        sustituir.delete(Number(id));
      }
      // Lo que se acaba de mirar manda sobre lo apuntado en otra tanda.
      for (const { id } of enviados) sustituir.delete(Number(id));
      for (const item of barrido.borradores.sustituir) sustituir.set(Number(item.id), item);
      for (const item of enviados) if (item.bloqueado) {
        bloqueados[item.id] = { revision: item.revision, fecha: new Date(now()).toISOString(), fuentes: firmaDe(audio), ...(item.fin ? { fin: true } : {}) };
      }
      log?.(`\n· borradores previos: ${enviados.filter(item => !item.error).length} enviado(s), ${enviados.filter(item => item.error).length} por completar, ${barrido.borradores.en_espera} sin cambios`);
      guardarEstado();
    }
    if (barrido.motivo === 'sesion') sinSesion = barrido.error;
    if (usarPro && barrido.motivo === 'limite' && Number(barrido.espera_ms) > 0) {
      estadoCupo.cupo_hasta = new Date(now() + Number(barrido.espera_ms)).toISOString();
      estadoCupo.cupo_motivo = barrido.error || 'cupo agotado al revisar borradores';
      guardarEstado();
    }
  }

  // Con meta activa, la tanda solo intenta lo que falta para llegar a ella:
  // el barrido ya envió `borradoresEnviadosCount` y también cuenta.
  const capEfectivo = metaActiva ? Math.max(0, Math.min(cap, metaRestantes() - borradoresEnviadosCount)) : cap;
  if (metaActiva && capEfectivo === 0) {
    report.avisos = [...(report.avisos || []), `Meta de ${META_ENVIADOS} aportes enviados alcanzada (${metaEnviadosTotal()}): no se crean aportes nuevos en esta tanda.`];
    log?.(`\nMeta de ${META_ENVIADOS} aportes enviados alcanzada (${metaEnviadosTotal()}): no se crean aportes nuevos.`);
  }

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
        report.resultados.push({ linea: entry.linea, titulo: entry.titulo, exitCode: 0, omitido: 'ya aportado en una tanda anterior, o UMBRA ya lo tenía', error: null });
        continue;
      }
      if (aplazadas.has(`cola:${claveDe(job)}`)) {
        const vuelve = new Date(Date.parse(aplazadas.get(`cola:${claveDe(job)}`)) + REINTENTO_MS).toISOString().slice(0, 10);
        report.resultados.push({ linea: entry.linea, titulo: entry.titulo, exitCode: 0, omitido: `en espera: no se pudo aportar y se reintenta el ${vuelve}; con un magnet en la línea se prueba ya`, error: null });
        continue;
      }
      jobs.push(job);
    }
  }
  // Antes que títulos nuevos: los borradores que solo tienen arreglo con otro torrent.
  if (modoEnv === 'auto-publicar') for (const item of sustituir.values()) {
    jobs.push({ origen: 'sustituir', titulo: item.titulo, anio: item.anio, tipo: item.tipo, imdb: item.imdb, episodio: item.episodio || null, magnet: null, calidad: null, sustituye: item });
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
  // Modo automático: si la cola no llena la tanda, la completa con descubrimiento
  // inteligente (`UMBRA_DESCUBRIR=smart`) o catálogos populares (`clasico`).
  if (auto && jobs.length < capEfectivo) {
    // Episodios por serie y tanda; `0` deja cada serie en el 1x01.
    const porSerie = intEnv(env, 'UMBRA_EPISODIOS', 0, 0);
    const libres = capEfectivo - jobs.length;
    let candidatas = [];
    let infoSmart = null;
    const excluirBase = new Set([...hechas, ...aplazadas.keys(), ...jobs.map(claveTitulo)]);
    for (const [k] of cursores) { /* los cursores ya avanzan por skip */ }
    if (modoDescubrir === 'smart') {
      const sinTorrentExcluidos = new Set(excluirBase);
      for (const [k] of hechas) if (cache.getSinTorrent(k)) sinTorrentExcluidos.add(k);
      try {
        infoSmart = await descubrirCandidatosSmart(fetcherGobernado, env, {
          exclude: sinTorrentExcluidos,
          limit: libres,
          cursores,
          alVer: ({ clave, tipo, titulo, anio, imdb }) => {
            if (tipo === 'series' && hechas.has(clave) && !series.has(clave) && /^tt\d+$/.test(imdb)) series.set(clave, { titulo, anio, imdb, fecha: '', hechos: new Set(['1x1']) });
          },
          ahora: now()
        });
        candidatas = infoSmart.candidatos;
      } catch (error) {
        report.avisos = [...(report.avisos || []), `No se pudo ejecutar el descubrimiento inteligente: ${limpiar(error?.message || 'error')}`];
      }
    } else {
      try {
        candidatas = await autoCandidates(fetcherGobernado, env, {
          exclude: excluirBase, limit: libres,
          // De las series aportadas antes de llevar esta cuenta solo se hizo el 1x01.
          alVer: ({ clave, tipo, titulo, anio, imdb }) => {
            if (tipo === 'series' && hechas.has(clave) && !series.has(clave) && /^tt\d+$/.test(imdb)) series.set(clave, { titulo, anio, imdb, fecha: '', hechos: new Set(['1x1']) });
          }
        });
      } catch (error) {
        report.avisos = [...(report.avisos || []), `No se pudieron leer los catálogos populares: ${limpiar(error?.message || 'error')}`];
      }
    }
    const episodios = porSerie ? await episodiosPendientes({ porSerie, maximo: Math.max(Math.floor(libres / 2), libres - candidatas.length) }) : [];
    const nuevos = candidatas.slice(0, libres - episodios.length).map(({ titulo, anio, tipo, imdb, fuente, origen }) => ({
      origen: 'auto', titulo, anio, tipo, imdb, fuenteDescubrimiento: fuente || null, origenDescubrimiento: origen || null, magnet: null, calidad: null
    }));
    // Alternados: si UMBRA corta la tanda, avanzan los títulos y las series.
    for (let i = 0; i < Math.max(nuevos.length, episodios.length); i++) jobs.push(...[nuevos[i], episodios[i]].filter(Boolean));
    if (porSerie) report.episodios = { pedidos: episodios.length, series: new Set(episodios.map(claveTitulo)).size, por_serie: porSerie };
    report.auto = {
      fuente: modoDescubrir === 'smart' ? 'smart' : 'cinemeta',
      ...(infoSmart ? { torrent_first: infoSmart.torrentFirst, cursores_leidos: infoSmart.cursoresLeidos, descartados_futuros: infoSmart.descartadosFuturos } : {}),
      // Años antiguos barridos en esta tanda (además de los dos últimos, que ya
      // cubre la fuente «reciente»). `[]` si UMBRA_ANIOS_POR_TANDA=0.
      ...(infoSmart?.anios?.length ? { anios: infoSmart.anios } : {}),
      candidatas: candidatas.length,
      ya_hechas: hechas.size,
      aplazadas: aplazadas.size,
      estado: estadoPath
    };
  }
  if (!jobs.length) {
    const aviso = auto
      ? 'No hay nada nuevo que aportar: los catálogos populares no traen títulos pendientes.'
      : 'No hay nada que aportar: edita aportes.txt (una línea por título) o indica un magnet en «magnets».';
    report.vacio = true;
    // El turno de las series también avanza cuando no toca ninguna.
    if (auto && !sinSesion) guardarEstado();
    log?.(`\n${aviso}`);
    // Con títulos por delante, la sesión se comprueba al abrir el primero.
    return sinSesion ? finish(1, sinSesion) : finish(0);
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

  const tanda = unicos.slice(0, capEfectivo);
  // Tanda corta: casi todo el catálogo ya está hecho o en espera. Se dice con
  // cifras y con la fecha del primer reintento en vez de dejarlo a la intuición.
  if (auto && tanda.length < capEfectivo) {
    const proximos = [...aplazadas.values()].map(fecha => Date.parse(fecha) + REINTENTO_MS).filter(Number.isFinite).sort((a, b) => a - b);
    const proximo = proximos.length ? new Date(proximos[0]).toISOString().slice(0, 10) : null;
    report.auto = { ...(report.auto || {}), agotado: { nuevos: tanda.length, en_espera: aplazadas.size, primero_reintento: proximo } };
    log?.(`\nSin títulos nuevos suficientes: ${tanda.length} de ${capEfectivo}. ${aplazadas.size} en espera${proximo ? `; el primero vuelve el ${proximo}` : ''}.`);
  }
  let esperas = 0;
  const sinFuente = new Map();
  for (const [indice, job] of tanda.entries()) {
    const serie = job.episodio && !job.sustituye ? series.get(claveTitulo(job)) : null;
    if (serie) {
      // Un pack anterior ya lo trajo, o la serie no tiene más en español por ahora.
      if (serie.hechos.has(`${job.episodio.season}x${job.episodio.episode}`) || sinFuente.get(serie) >= MAX_SIN_FUENTE) { report.episodios.saltados = (report.episodios.saltados || 0) + 1; continue; }
      serie.fecha = new Date(now()).toISOString();
    }
    const nombreJob = `${job.titulo || 'un título'}${job.episodio ? ` ${job.episodio.season}x${String(job.episodio.episode).padStart(2, '0')}` : ''}`;
    // Se deja margen para cerrar: mejor 120 aportes con informe que perder la tanda.
    const minutos = (now() - inicio) / 60000;
    if (indice > 0 && minutos >= minutosMax) {
      report.detenido_por_tiempo = { aportes_hechos: indice, minutos: Math.round(minutos), pendientes: tanda.length - indice };
      log?.(`\nSe alcanzó el presupuesto de ${minutosMax} min: ${indice} aportes hechos, ${tanda.length - indice} sin intentar.`);
      break;
    }
    // Presupuesto de llamadas a la API de UMBRA por tanda: corta limpio sin provocar un 429.
    // Corta el presupuesto TOTAL de llamadas reales a UMBRA, no el tope de
    // una categoría: las reservas por categoría protegen el barrido entre
    // páginas, pero entre títulos no hay nada en vuelo que preservar, y
    // cortar por «catalogo» paraba la tanda a ~150/220 con cientos de
    // títulos sin intentar (visto en las tandas del 26-dic-2026).
    if (indice > 0 && !gobernador.hayPresupuesto('escritura')) {
      const resumenCorte = gobernador.resumen();
      const motivoCorte = gobernador.motivoSinPresupuesto() || 'tanda';
      report.detenido_por_presupuesto = {
        motivo: motivoCorte,
        aportes_hechos: indice,
        llamadas_api: resumenCorte.llamadas,
        limite: gobernador.limite,
        ...(resumenCorte.cupoRestante !== null ? { cupo_restante: resumenCorte.cupoRestante } : {}),
        pendientes: tanda.length - indice
      };
      log?.(motivoCorte === 'servidor'
        ? `\nCupo declarado por UMBRA agotado (quedan ${resumenCorte.cupoRestante}, reserva ${resumenCorte.reserva_servidor}): ${indice} título(s) intentados, ${tanda.length - indice} para la siguiente.`
        : `\nPresupuesto de llamadas a UMBRA alcanzado (${resumenCorte.llamadas}/${gobernador.limite}): ${indice} título(s) intentados, ${tanda.length - indice} para la siguiente.`);
      break;
    }
    const etiqueta = job.magnet ? describeMagnet(job.magnet) : { btih: null, nombre: '' };
    // La calidad solo se fija cuando la dice el magnet o la cola; si la fuente
    // se busca, la pone el buscador y no hay que inventarla.
    const calidad = String(job.calidad || (job.magnet ? qualityFromName(etiqueta.nombre) : '') || '').toLowerCase();
    let result;
    let interno = {};
    let repuesto = false;
    const titulo = job.titulo || env.UMBRA_TITULO || '';
    const anio = job.anio ? String(job.anio) : (env.UMBRA_ANIO || '');
    for (;;) {
      let capturado = null;
      try {
        result = await runAportarApi({
          ...deps,
          env: {
            ...env,
            UMBRA_MAGNET: job.magnet || '',
            UMBRA_MAGNETS: '',
            UMBRA_MODO: modoHijo,
            UMBRA_AUTO: '',
            // Solo cuenta al dividir un lote; un título buscado no lo es.
            UMBRA_MAX_APORTES: String(capEfectivo),
            ...(job.magnet ? {} : { UMBRA_PACK: 'informar' }),
            UMBRA_REPORTE: '',
            UMBRA_TITULO: titulo,
            UMBRA_ANIO: anio,
            ...(job.imdb ? { UMBRA_IMDB: job.imdb, UMBRA_TIPO: job.tipo } : {}),
            ...(calidad ? { UMBRA_CALIDAD: calidad } : {}),
            ...(job.episodio ? { UMBRA_TEMPORADA: String(job.episodio.season), UMBRA_EPISODIO: String(job.episodio.episode), UMBRA_ANIO_EPISODIO: String(job.episodio.anio || '') } : {}),
            ...(job.sustituye ? {
              UMBRA_SUSTITUYE: String(job.sustituye.id), UMBRA_SUSTITUYE_REVISION: String(job.sustituye.revision),
              UMBRA_WORK_ID: String(job.sustituye.work_id), UMBRA_EXCLUIR: job.sustituye.hash, UMBRA_PACK: 'informar'
            } : {}),
            // El tope de versiones por obra es para el mismo contenido: otro
            // episodio de la serie no es otra versión.
            UMBRA_OBRAS_PREVIAS: job.episodio ? '' : serializeWorkQualities(porObra)
          },
          writeFile: (path, content) => { capturado = content; },
          log: () => {}
        });
      } catch (error) {
        result = { exitCode: 1, error: limpiar(error?.message || 'fallo inesperado'), report: {} };
      }
      try { interno = capturado ? JSON.parse(capturado) : (result.report || {}); } catch { interno = result.report || {}; }
      // Cupo agotado: se espera lo que pide el sitio si cabe en el tiempo de la
      // tanda. Antes se abandonaba con decenas de títulos sin intentar.
      const pausa = interno.motivo === 'limite' ? Number(interno.espera_ms) || 0 : 0;
      if (!auto || !pausa || esperas >= MAX_ESPERAS_CUPO || (now() - inicio + pausa) / 60000 >= minutosMax) break;
      esperas += 1;
      report.esperas_cupo = { veces: esperas, minutos: Math.round((report.esperas_cupo?.minutos || 0) + pausa / 60000) };
      log?.(`· UMBRA pide esperar ${Math.ceil(pausa / 60000)} min en «${nombreJob}»: se espera y se sigue.`);
      await dormir(pausa);
      // Con el borrador ya creado, repetir el título lo duplicaría: se envía en el barrido.
      repuesto = Boolean(interno.borrador);
      if (repuesto) break;
    }
    // Un borrador creado sin enviar se anota para mandarlo en la próxima tanda.
    if (interno.borrador?.id && !interno.enviado) {
      // Si la ficha se dedujo solo por el año, antes tiene que mirarla alguien.
      if (interno.ficha?.coincidencia === 'anio') revisar.add(Number(interno.borrador.id));
      else anotarPendiente({ ...interno.borrador, titulo: job.titulo || '' });
    }
    if (serie) sinFuente.set(serie, interno.motivo === 'sin_fuente' ? (sinFuente.get(serie) || 0) + 1 : 0);
    else for (const item of interno.aportes || []) {
      const clave = String(item?.imagen?.resolucion || '').toLowerCase();
      if (!clave || String(item?.resultado || '').startsWith('error')) continue;
      if (!porObra.has(item.work_id)) porObra.set(item.work_id, new Set());
      porObra.get(item.work_id).add(clave);
    }
    // Solo se salta lo que nadie pidió y no es una avería (ver `finish`).
    const saltado = ['auto', 'sustituir'].includes(job.origen) && result.exitCode !== 0 && Boolean(interno.motivo) && !['sesion', 'cf'].includes(interno.motivo);
    let parar = result.exitCode !== 0 && !repuesto && ['sesion', 'limite', 'cf'].includes(interno.motivo);
    // Un 401 suelto no cierra la tanda: se confirma con la API antes de parar.
    if (parar && interno.motivo === 'sesion') {
      const api = await sesionViva(env, fetcher, deps.cookies, deps.sesion);
      interno.sesion_api = api;
      if (api === 200) {
        parar = false;
        report.avisos = [...(report.avisos || []), `«${job.titulo || 'un título'}» dio 401 pero /api/sesion confirma la sesión: se sigue con el resto.`];
        log?.(`· ${job.titulo || 'un título'}: 401 puntual, la API confirma sesión; se sigue.`);
      } else if (!interno.sesion_renovada && credencialesDe(env).configuradas) {
        // La sesión está muerta de verdad: se inicia sesión con la cuenta y se
        // sigue con el resto de la tanda en vez de abandonarla.
        const intento = await renovarSesion({ fetcher, cookies: deps.cookies, env, sesion: deps.sesion });
        const resumen = { ...intento.resumen, ok: intento.ok, motivo: intento.motivo || '', detalle: intento.detalle || '' };
        report.sesion_renovada = resumen;
        interno.sesion_renovada = resumen;
        if (intento.ok) {
          parar = false;
          report.avisos = [...(report.avisos || []), 'La sesión había caducado: se inició sesión con la cuenta y la tanda siguió con la cookie nueva.'];
          log?.('· sesión renovada con la cuenta; se sigue con el resto.');
        } else {
          report.avisos = [...(report.avisos || []), `No se pudo iniciar sesión en UMBRA: ${intento.detalle}.`];
        }
      }
    }
    const error = result.error ? limpiar(result.error) : null;
    const omitido = saltado ? error : (interno.aportes || []).map(item => item?.resultado || '').find(texto => texto.startsWith('omitido')) || null;
    const resultado = {
      origen: job.origen || null,
      ...(job.sustituye ? { sustituye: job.sustituye.id } : {}),
      linea: job.linea ?? null,
      magnet: job.magnet ? etiqueta : null,
      titulo_pedido: titulo || null,
      ...(job.episodio ? { episodio: nombreJob.slice(titulo.length + 1) } : {}),
      anio_pedido: anio || null,
      exitCode: saltado ? 0 : result.exitCode,
      modo: interno.modo,
      torrent: interno.torrent || null,
      ficha: interno.ficha || null,
      pack: interno.pack ? { modo: interno.pack.modo, videos: interno.pack.videos, grupos: interno.pack.grupos } : null,
      aporte: interno.aporte ? { ...interno.aporte.imagen, audio: interno.aporte.audio, archivos: interno.aporte.archivos?.incluidos, idioma_segun: interno.aportes?.[0]?.idioma_segun, origen_segun: interno.aportes?.[0]?.origen_segun } : null,
      borrador: interno.borrador || null,
      enviado: interno.enviado || null,
      // Campos técnicos que UMBRA rechazó y se dejaron sin declarar para poder enviar.
      ...(interno.aportes?.[0]?.rebajados?.length ? { rebajados: interno.aportes[0].rebajados } : {}),
      // Fallos clasificados de la tanda (red, sitio, cupo…), para el resumen.
      ...(interno.errores ? { errores: interno.errores } : {}),
      motivo: interno.motivo || null,
      omitido,
      avisos: interno.avisos || [],
      error: saltado ? null : error
    };
    report.resultados.push(resultado);
    telemetria.registrarResultado({
      origen: job.origen || 'auto',
      enviado: Boolean(resultado.enviado),
      borrador: Boolean(resultado.borrador),
      omitido: Boolean(omitido),
      error: Boolean(resultado.error),
      motivo: interno.motivo || ''
    });
    const ficha = resultado.ficha?.work_id ? ` en «${resultado.ficha.titulo}» (${resultado.ficha.anio}${resultado.ficha.nueva ? ', obra nueva' : ''})` : '';
    const estadoTitulo = resultado.error ? `error — ${resultado.error}`
      : omitido ? `omitido — ${omitido}`
        : resultado.borrador ? `borrador #${resultado.borrador.id}${ficha}` : 'ok';
    log?.(`· ${job.titulo ? nombreJob : etiqueta.nombre || etiqueta.btih}: ${estadoTitulo}`);
    for (const aviso of resultado.avisos) if (aviso !== SESION_RENOVADA) log?.(`  ↳ ${limpiar(aviso)}`);
    // El estado se guarda título a título: si el job se corta a la mitad, la
    // siguiente tanda no vuelve a crear los borradores que ya existen.
    // También con el envío rechazado: el borrador existe y lo retoma el barrido.
    // El motivo dice qué le falta al título; sin él, o con uno del sitio, es una avería.
    const ausencia = Boolean(interno.motivo) && !['sesion', 'limite', 'cf'].includes(interno.motivo);
    if (usarPro && ausencia && ['sin_fuente', 'sin_idioma', 'mala_calidad', 'grabacion_cine'].includes(interno.motivo)) {
      cache.setSinTorrent(claveDe(job), {
        motivo: interno.motivo,
        dias: diasBackoffSinTorrent({ anio: job.anio, ahora: now(), motivo: interno.motivo })
      });
    }
    if (job.sustituye && !parar) {
      const { id, episodios = [] } = job.sustituye;
      // Tras una avería sigue apuntado: en el barrido esperaría una semana.
      if (resultado.borrador || ausencia) sustituir.delete(Number(id));
      if (resultado.borrador) {
        const traidos = new Set((interno.aportes || []).flatMap(item => item?.episodios || []));
        // Con un aporte nuevo, el borrador viejo ya no hace falta.
        if (Number(resultado.borrador.id) === Number(id)) delete bloqueados[id];
        else bloqueados[id] = { ...bloqueados[id], revision: job.sustituye.revision, fecha: new Date(now()).toISOString(), fin: true };
        // Los episodios que traía el torrent anterior y no trae el nuevo siguen faltando.
        // Por el ID: la ficha de UMBRA puede titularla distinto que el catálogo.
        const hechos = [...series.values()].find(item => item.imdb === job.imdb)?.hechos;
        for (const clave of episodios) if (!traidos.has(clave)) hechos?.delete(clave);
        for (const clave of traidos) hechos?.add(clave);
      }
      guardarEstado();
    } else if (auto && job.origen === 'cola' && ausencia && !resultado.borrador) {
      // La línea sigue en el archivo: sin apuntarlo gastaría cupo en cada tanda. Con su
      // propia clave: lo que aplazó el automático no frena lo que alguien pide.
      if (interno.motivo === 'duplicado') hechas.add(claveDe(job));
      else aplazadas.set(`cola:${claveDe(job)}`, new Date(now()).toISOString());
      guardarEstado();
    // Con el borrador creado el título está hecho, aunque ahí se acabe el cupo.
    } else if (auto && (resultado.borrador || (!parar && resultado.exitCode === 0))) {
      if (resultado.borrador) cache.limpiarSinTorrent(claveDe(job));
      const traidos = (interno.aportes || []).flatMap(item => item?.episodios || []);
      if (serie && (resultado.borrador || interno.motivo === 'duplicado')) {
        // Con un pack se dan por hechos todos los que trae.
        for (const clave of [`${job.episodio.season}x${job.episodio.episode}`, ...(resultado.borrador ? traidos : [])]) serie.hechos.add(clave);
      // UMBRA ya tiene el 1x01: la serie está empezada y siguen los demás episodios.
      } else if (resultado.borrador || (interno.motivo === 'duplicado' && job.tipo === 'series' && job.imdb)) {
        [claveTitulo(job), claveDe(job)].forEach(clave => hechas.add(clave));
        if (job.tipo === 'series' && job.imdb) series.set(claveTitulo(job), { titulo: job.titulo, anio: job.anio, imdb: job.imdb, fecha: new Date(now()).toISOString(), hechos: new Set(['1x1', ...traidos]) });
      } else {
        const falloSinFuente = ['sin_fuente', 'sin_idioma', 'mala_calidad', 'grabacion_cine'].includes(interno.motivo);
        const intentosPrevios = Number(cache.getSinTorrent(claveDe(job))?.intentos) || 1;
        if (falloSinFuente && intentosPrevios >= 2) {
          const dias = Math.min(30, diasBackoffSinTorrent({ anio: job.anio, ahora: now(), motivo: interno.motivo }) * 2);
          aplazadas.set(claveDe(job), new Date(now() + (dias - 7) * 86_400_000).toISOString());
        } else {
          aplazadas.set(claveDe(job), new Date(now()).toISOString());
        }
      }
      guardarEstado();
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
      const pide = Number(interno.espera_ms) || 0;
      const esperaFinal = pide || Number(ultimo429InRun?.retryAfterMs) || 0;
      if (usarPro && esperaFinal > 0) {
        estadoCupo.cupo_hasta = new Date(now() + esperaFinal).toISOString();
        estadoCupo.cupo_motivo = error || 'cupo de UMBRA agotado';
        guardarEstado();
      }
      report.cupo = { espera_min: Math.ceil(esperaFinal / 60000), vuelve: esperaFinal ? new Date(now() + esperaFinal).toISOString() : null };
      report.avisos = [...(report.avisos || []), `UMBRA no deja comprobar más torrents por ahora${esperaFinal ? ` (pide esperar ${esperaFinal >= 5_400_000 ? `${Math.round(esperaFinal / 3_600_000)} h` : `${Math.ceil(esperaFinal / 60000)} min`})` : ''}: la tanda se detiene en «${titulo}» y quedan ${faltan} título(s) sin intentar, que siguen en la próxima.`];
      break;
    }
    if (espera && indice < tanda.length - 1) await dormir(espera);
  }
  report.obras = [...porObra].map(([id, set]) => ({ work_id: id, calidades: [...set].sort() }));
  // Una tanda sin borradores acaba en verde, así que tiene que decirlo.
  if (auto && !report.resultados.some(item => item.borrador)) {
    report.avisos = [...(report.avisos || []), 'La tanda no creó ningún borrador: el motivo de cada título está en el registro y en el informe.'];
  }
  const errores = report.resultados.filter(item => item.exitCode !== 0);
  const resumenErrores = `${errores.length} de ${report.resultados.length} aportes fallaron`;
  // Títulos que eligió el bot: un fallo suelto se reintenta solo y no es una avería
  // de la tanda. En rojo, lo que pidió alguien o cuando falla la mitad o más.
  if (errores.length && errores.every(item => ['auto', 'sustituir'].includes(item.origen)) && errores.length * 2 < report.resultados.length) {
    report.avisos = [...(report.avisos || []), `${resumenErrores}: ${errores.slice(0, 6).map(item => `«${[item.titulo_pedido, item.episodio].filter(Boolean).join(' ')}»`).join(', ')}${errores.length > 6 ? '…' : ''}. El resto de la tanda siguió bien.`];
    return finish(0);
  }
  return finish(errores.length ? 1 : 0, errores.length ? resumenErrores : undefined);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.includes('--ayuda')) {
    console.log(`Aportador UMBRA Pro

Uso:
  node scripts/umbra-aportar-api.js             Ejecuta la configuración de UMBRA_MODO / aportes.txt
  node scripts/umbra-doctor.js [--json]        Diagnostica sesión, cupo, fuentes, caché y cuellos de botella
  node scripts/umbra-estado.js [--json]        Muestra el estado operativo (aportes, espera, proveedores, caché)
  node scripts/umbra-resumen.js [informe.json] Genera el resumen Markdown de una tanda

Variables principales:
  UMBRA_MODO=auto-publicar|auto|borrador|simulacro|publicar|descubrir|borradores
  UMBRA_TITULO / UMBRA_ANIO / UMBRA_EPISODIO / UMBRA_MAGNET / UMBRA_TORRENT_ARCHIVO
  UMBRA_COOKIE / UMBRA_COOKIE_FILE / UMBRA_SESION / UMBRA_ESTADO / UMBRA_COLA
  UMBRA_USUARIO / UMBRA_CLAVE / UMBRA_LOGIN_PATH   (renueva la cookie sola al caducar)
  UMBRA_SOLO_ESPANOL=1 / UMBRA_PURGAR_NO_ESPANOL=1 / UMBRA_BORRAR_DUPLICADOS=1
  UMBRA_RESPETAR_CUPO=1 / UMBRA_DESCUBRIR=smart|clasico / UMBRA_CORTE_BORRADORES=1`);
    process.exit(0);
  }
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
