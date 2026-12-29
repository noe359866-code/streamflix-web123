/**
 * Cliente de la API del asistente de aportes de UMBRA.
 *
 * `/aportar` no es un formulario HTML: es un asistente en JavaScript que habla
 * con `/api/aportes/…` en JSON, con la cookie de sesión y `X-CSRF-Token`. El
 * flujo real, leído de los bundles públicos del sitio, es:
 *
 *   1. `GET  /api/aportes/obras/buscar`      → elegir la ficha (`work_id`).
 *   2. `POST /api/aportes/fuente/verificar`  → trabajo de inspección del magnet.
 *      `GET  /api/aportes/torrent/trabajos/<id>` hasta `state: 'complete'`
 *      devuelve `inspection.files` (nombres y tamaños, sin descargar el vídeo).
 *   3. `POST /api/aportes/duplicados/comprobar` → aviso de duplicado.
 *   4. `POST /api/aportes`                   → crear borrador.
 *      `PUT  /api/aportes/<id>`              → guardar cambios (`revision`).
 *   5. `POST /api/aportes/<id>/submit`       → enviar a revisión.
 *
 * Todo lo que hay aquí son funciones puras de construcción del cuerpo y un
 * envoltorio fino sobre `fetch`: no hay estado global ni efectos ocultos.
 */
import { createHash } from 'node:crypto';
import { hashOf } from './common.js';
import { sameWorkTitle, splitNameYear } from './web-torrents.js';
import { absoluteEpisodeOf, bareEpisodesOf, episodeOf, episodesOf, extraerTecnicaDeNombre } from './umbra-release.js';

export { absoluteEpisodeOf, episodeOf, episodesOf };

export const API = {
  works: '/api/aportes/obras/buscar',
  options: '/api/aportes/opciones',
  selectWork: '/api/aportes/obras/seleccionar',
  verifySource: '/api/aportes/fuente/verificar',
  torrentJob: id => `/api/aportes/torrent/trabajos/${id}`,
  sourceInspection: id => `/api/aportes/torrent/inspecciones/${id}`,
  duplicates: '/api/aportes/duplicados/comprobar',
  contributions: '/api/aportes',
  contribution: id => `/api/aportes/${id}`,
  submit: id => `/api/aportes/${id}/submit`,
  suggestEpisodes: '/api/mapeo/sugerir',
  refreshEpisodes: id => `/api/aportes/obras/${id}/episodios/actualizar`
};

/** Formatos de audio/subtítulos que declara el asistente. */
export const KINDS = ['version', 'mapping', 'correction', 'verified_improvement'];
export const QUALITY_VALUES = ['2160p', '1080p', '720p', 'other'];

/** Calidad que declara el nombre de un release (`2160p`, `1080p`, `720p`…). */
export function qualityFromName(name) {
  const text = String(name || '');
  // «4K» y «UHD» a secas van al final: «UHD BDRip 1080p» o «4K Remastered 720p»
  // dicen de dónde se copió, no la resolución del archivo.
  if (/\b2160p\b/i.test(text)) return '2160p';
  if (/\b1080[pi]\b/i.test(text)) return '1080p';
  if (/\b720p\b/i.test(text)) return '720p';
  if (/\b(?:576|480|360|240)[pi]\b/i.test(text)) return 'other';
  if (/\b(?:4k|uhd)\b/i.test(text)) return '2160p';
  return 'other';
}

/** Un BTIH es 40 caracteres hexadecimales; el asistente rechaza lo demás. */
export function isBtih(value) {
  return /^[a-f0-9]{40}$/i.test(String(value || '').trim());
}

/**
 * Normaliza un magnet o un BTIH a la huella de 40 caracteres que pide la API.
 * Como el asistente, admite el BTIH en base32 solo dentro de un magnet.
 */
export function normalizeSource(value) {
  const raw = String(value || '').trim();
  if (isBtih(raw)) return { kind: 'torrent', identifier: raw.toLowerCase() };
  const hash = /^magnet:/i.test(raw) ? hashOf(raw) : null;
  return hash ? { kind: 'torrent', identifier: hash } : null;
}

const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts|m2ts|mts|mpg|mpeg|ogv|flv|vob|3gp)$/i;
export const isVideoPath = path => VIDEO.test(String(path || ''));

/**
 * Convierte los archivos de una inspección en el `files` del aporte. El
 * asistente excluye los no-vídeos y, en películas con varios vídeos, deja uno
 * solo seleccionado: replicarlo evita enviar un aporte que el servidor rechaza.
 */
export function buildFiles(files, { ordering = 'aired', series = false, maxFiles = 1000, include = null, episodesByPath = null, evidenceByPath = null } = {}) {
  const inspected = Array.isArray(files) ? files : [];
  // La inspección ya trae excluidas las muestras y los extras.
  const videos = inspected.filter(file => isVideoPath(file?.path) && !file.excluded);
  // `include` manda: permite elegir el vídeo principal de una película o los
  // archivos de una película concreta dentro de un pack.
  const allowed = include ? new Set([...include]) : null;
  const multipleMovies = !series && !allowed && videos.length > 1;
  return inspected.slice(0, maxFiles).map(file => {
    const path = String(file?.path || '');
    const size = Number(file?.size_bytes);
    const excluded = allowed ? !allowed.has(path) : !isVideoPath(path) || Boolean(file.excluded) || multipleMovies;
    return {
      path,
      size_bytes: Number.isFinite(size) && size >= 0 ? size : 0,
      duration_seconds: null,
      file_hash: '',
      episodes: series && episodesByPath?.get?.(path) ? episodesByPath.get(path) : [],
      ordering,
      excluded,
      exclusion_reason: excluded
        ? !isVideoPath(path)
          ? 'Archivo no reproducible.'
          : file.exclusion_reason || (series
            ? 'Episodio sin correspondencia en el catálogo.'
            : 'Elige el archivo principal de esta edición.')
        : '',
      // En películas el archivo principal queda revisado; en series solo se
      // confirma cuando el archivo tiene episodio.
      mapping_confirmed: excluded ? false : !series || Boolean(episodesByPath?.get?.(path)?.length),
      include_extra_confirmed: false,
      // Cómo se dedujo el episodio, si lo explicó el sitio (`mapping_evidence`).
      ...(excluded ? {} : evidenceByPath?.get?.(path))
    };
  });
}

/**
 * Pista con las claves que envía el asistente: códec y canales en el audio;
 * tipo, forzados y accesibilidad en los subtítulos.
 */
export function buildTrack({ language, format, channels, trackKind, forced = false, accessibility = false } = {}, type = 'audio') {
  // Los códigos del sitio llevan la región en mayúsculas (`es-ES`, `pt-BR`).
  const [idioma, region] = String(language || '').trim().split('-');
  const code = `${idioma.toLowerCase()}${region ? `-${region.toUpperCase()}` : ''}` || 'unknown';
  return type === 'audio'
    ? { language: code, format: String(format || 'unknown'), channels: String(channels || 'unknown') }
    : { language: code, track_kind: String(trackKind || 'unknown'), forced: Boolean(forced), accessibility: Boolean(accessibility) };
}

/**
 * `technical` del aporte. Los números van como número o `null`; el resto como
 * cadena, con `unknown` cuando no se sabe (así lo envía el asistente). Lo que no
 * se indique sale de `labels` (ver `technicalLabels`).
 */
export function buildTechnical({
  labels = {}, resolution = labels.resolution, source = labels.source, processing = labels.processing,
  videoCodec = labels.video_codec, dynamicRange = labels.dynamic_range, container = labels.container, bitDepth = labels.bit_depth,
  frameRate = null, durationSeconds = null, edition = '', releaseGroup = '', evidence = '', audio = [], subtitles = []
} = {}) {
  const number = value => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const text = value => String(value ?? '').trim();
  return {
    resolution: text(resolution) || 'unknown',
    source: text(source) || 'unknown',
    processing: text(processing) || 'unknown',
    video_codec: text(videoCodec) || 'unknown',
    dynamic_range: text(dynamicRange) || 'unknown',
    container: text(container) || 'unknown',
    bit_depth: number(bitDepth),
    frame_rate: number(frameRate),
    duration_seconds: number(durationSeconds),
    edition: text(edition),
    release_group: text(releaseGroup),
    evidence: text(evidence),
    audio: audio.map(track => buildTrack(track)),
    subtitles: subtitles.map(track => buildTrack(track, 'subtitles'))
  };
}

/**
 * Combina las etiquetas leídas por UMBRA con las marcas objetivas del nombre
 * (códec, HDR, contenedor, profundidad de bits, formato/canales de audio,
 * grupo de release y edición). Solo rellena lo que está confirmado.
 */
export function construirTecnicaCompleta({
  labels = {}, resolution = '', source = '', processing = '', incluidos = [], releaseName = '',
  audio = [], evidence = '', edition = '', releaseGroup = ''
} = {}) {
  const extra = extraerTecnicaDeNombre(incluidos, releaseName);
  const pick = (a, b) => (known(a) ? a : known(b) ? b : 'unknown');
  const audioConFormato = audio.map((track, idx) => (idx === 0 ? {
    ...track,
    format: known(track?.format) ? track.format : extra.audio_format,
    channels: known(track?.channels) ? track.channels : extra.audio_channels
  } : track));
  return buildTechnical({
    labels,
    resolution: pick(resolution, labels.resolution),
    source: pick(source, labels.source),
    processing: pick(processing, labels.processing),
    videoCodec: pick(labels.video_codec, extra.video_codec),
    dynamicRange: pick(labels.dynamic_range, extra.dynamic_range),
    container: pick(labels.container, extra.container),
    bitDepth: labels.bit_depth ?? extra.bit_depth,
    edition: String(edition || extra.edition || '').trim(),
    releaseGroup: String(releaseGroup || extra.release_group || '').trim(),
    evidence,
    audio: audioConFormato
  });
}

/**
 * Extrae coberturas ya presentes en una ficha cargada de UMBRA (calidades y
 * audios en español) para priorizar huecos reales y evitar duplicados seguros.
 */
export function workExistingCoverage(workDetail) {
  const work = workDetail?.work || workDetail || {};
  const versions = [
    ...(Array.isArray(work.versions) ? work.versions : []),
    ...(Array.isArray(work.files) ? work.files : []),
    ...(Array.isArray(work.available_versions) ? work.available_versions : [])
  ];
  const calidades = new Set();
  const audios = new Set();
  for (const version of versions) {
    const res = String(version?.resolution || version?.technical?.resolution || '').toLowerCase();
    if (/^(?:2160p|1080p|720p)$/.test(res)) calidades.add(res);
    for (const pista of version?.audio || version?.technical?.audio || []) {
      const lang = String(pista?.language || pista?.lang || '').toLowerCase();
      if (lang.startsWith('es')) audios.add(lang);
    }
  }
  return { calidades: [...calidades].sort(), audios: [...audios].sort(), tieneVersiones: versions.length > 0 };
}

const LABEL_METHOD = 'filename-labels-v1';
const LABEL_FIELDS = ['resolution', 'source', 'processing', 'video_codec', 'dynamic_range', 'container', 'bit_depth'];
const known = value => value != null && value !== '' && value !== 'unknown';

/**
 * Datos técnicos que el sitio lee del nombre de cada vídeo durante la inspección
 * y con los que el asistente rellena el formulario. Como él, solo los que
 * comparten todos los vídeos incluidos.
 */
export function technicalLabels(inspected, files) {
  const included = new Set(files.filter(file => !file.excluded).map(file => file.path));
  const labels = inspected.filter(file => included.has(file?.path))
    .map(file => (file.technical_labels?.method === LABEL_METHOD && file.technical_labels.values) || {});
  return Object.fromEntries(LABEL_FIELDS
    .filter(field => known(labels[0]?.[field]) && labels.every(item => String(item[field]) === String(labels[0][field])))
    .map(field => [field, labels[0][field]]));
}

/** Qué datos leyó el sitio y cuáles declara quien aporta, como los distingue el asistente. */
function technicalEditing(technical, labels) {
  const fields = LABEL_FIELDS.filter(field => known(technical[field]));
  const automatic = fields.filter(field => String(labels[field]) === String(technical[field]));
  return {
    automatic: Object.fromEntries(automatic.map(field => [field, { value: technical[field], method: LABEL_METHOD }])),
    manual: fields.filter(field => !automatic.includes(field)).sort()
  };
}

const RELEASE_CUT = /\b(?:2160p|1080[pi]|720p|480p|4k|uhd|web-?dl|web-?rip|blu-?ray|bdrip|brrip|hdtv|dvdrip|hdrip|x264|x265|h\.?264|h\.?265|hevc|avc|ddp?\d?\s?\d\.\d|ac3|dts|aac|proper|repack|extended|unrated|remux|multi|dual(?:[.\s-](?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas|esp(?:anol)?|spa|es|la|mx|419))?|castellano|castiliano|castizo|castilian|latino|latam|latinoamericano|iberico|ibérico|peninsular|neutro|espanol|español|spanish|subbed|dubbed)\b|\b(?:cast|cas|lat)(?=[.\s_-]*(?:\d{3,4}[pi]|web|blu|mkv|mp4|dual|lat|cast|cas|eng|ing|$))/i;

const ANIO_SUELTO = /(?<![^\s([-])[([]?((?:19|20)\d{2})(?:[)\]]|(?=[\s-]|$))/g;
const RANGO_ANIOS = /\b((?:19|20)\d{2})\s?[-–]\s?(?:19|20)\d{2}\b/;

/**
 * Título y año deducidos del nombre del release (`dn` del magnet o el archivo).
 * Sirve para buscar la ficha cuando no se indica a mano: `[Subs] El.Protegido
 * .2000.1080p.WEB-DL.x264-GRUPO` → `{ titulo: 'El Protegido', anio: 2000 }`.
 */
export function releaseTitle(name) {
  let text = String(name || '').split('/').at(-1) || '';
  text = text.replace(/\.(?:mkv|mp4|avi|m2ts|ts|mov|wmv|flv|webm|iso)$/i, '');
  text = text.replace(/^\[[^\]]*\]/g, ' ');
  const corte = text.search(RELEASE_CUT);
  if (corte > 0) text = text.slice(0, corte);
  text = text.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  let anio = null;
  text = text.replace(RANGO_ANIOS, '$1');
  // El título también puede llevar un número así («Blade Runner 2049 2017»): vale el
  // que va entre paréntesis o, si no, el último. Uno que abre el nombre es del título.
  const anios = [...text.matchAll(ANIO_SUELTO)].filter(match => Number(match[1]) <= new Date().getFullYear() + 1);
  const elegido = anios.find(match => /[([]/.test(match[0])) || anios.at(-1);
  if (elegido && (elegido.index > 0 || /[([]/.test(elegido[0]))) {
    anio = Number(elegido[1]);
    text = `${text.slice(0, elegido.index)} ${text.slice(elegido.index + elegido[0].length)}`;
  }
  text = text.replace(/[\s\-–—(\[\]]+$/g, '').replace(/^[\s\-–—]+/g, '').replace(/\s+/g, ' ').trim();
  return { titulo: text, anio };
}

const PART = /(?:^|[^a-z])(?:cd|disc|disco|disk|parte|part|pt)[\s._-]?([1-9])\b/i;
const SAMPLE = /\b(?:sample|trailer|extras?|featurette|interview|behind[-\s.]?the[-\s.]?scenes)\b/i;

/** Puntuación de un vídeo para elegir el principal de una edición. */
export function scoreVideoFile(file) {
  const path = String(file?.path || '');
  const size = Number(file?.size_bytes) || 0;
  let score = 0;
  if (/\b2160p|\b4k\b/i.test(path)) score += 400;
  else if (/\b1080[pi]\b/i.test(path)) score += 300;
  else if (/\b720p\b/i.test(path)) score += 200;
  else if (/\b480p|\bdvd\b/i.test(path)) score += 100;
  if (/\bremux\b/i.test(path)) score += 60;
  if (/\bblu-?ray|bdrip|web-?dl|webrip|hdtv\b/i.test(path)) score += 30;
  if (SAMPLE.test(path)) score -= 500;
  // El tamaño desempata, sin que un disco de extras gane por peso.
  score += Math.min(90, Math.log10(Math.max(1, size)) * 6);
  return score;
}

const folderOf = path => String(path || '').split('/').slice(0, -1).join('/');
const baseName = path => String(path || '').split('/').at(-1) || '';

/**
 * Decide qué forma tiene la fuente y qué se puede aportar con ella. No escribe
 * nada: solo clasifica. Los cinco casos que aparecen en la práctica:
 *
 * - `unico`: un vídeo → una versión.
 * - `serie`: ficha de serie (aunque traiga un solo episodio) o pack de temporada.
 * - `partes`: el mismo vídeo partido en CD1/CD2 (no es un pack de películas).
 * - `lote-peliculas`: cada vídeo en su carpeta, o de años distintos → varias películas.
 * - `multiples-versiones`: varios vídeos del mismo título (calidades/cortes).
 */
export function planPack(files, { series = false, maxGroups = 40 } = {}) {
  const inspected = (Array.isArray(files) ? files : []).filter(file => file && typeof file.path === 'string');
  const videos = inspected.filter(file => isVideoPath(file.path) && !file.excluded);
  const plan = { modo: 'vacio', videos: videos.length, total: inspected.length, grupos: [], avisos: [] };
  if (!videos.length) {
    plan.avisos.push('La fuente no contiene vídeos reproducibles.');
    return plan;
  }
  // Un episodio suelto también necesita su mapeo: sin él, UMBRA rechaza el envío.
  if (videos.length === 1 && !series) {
    plan.modo = 'unico';
    plan.grupos = [{ titulo: baseName(videos[0].path), archivos: [videos[0].path], episodios: [] }];
    return plan;
  }
  const numerados = series ? bareEpisodesOf(videos.map(video => video.path)) : new Map();
  const episodes = videos.map(video => {
    const episodios = episodesOf(video.path);
    return { path: video.path, episodios, absolute: episodios.length ? null : absoluteEpisodeOf(video.path) ?? numerados.get(video.path) ?? null };
  });
  const withEpisode = episodes.filter(item => item.episodios.length || item.absolute);
  if (series || withEpisode.length > 1) {
    plan.modo = 'serie';
    // Sin tope: una serie larga en un solo torrent es un aporte con todos sus episodios.
    plan.grupos = episodes.map(item => ({
      titulo: baseName(item.path),
      archivos: [item.path],
      episodios: item.episodios,
      absoluto: item.absolute ?? null
    }));
    const missing = episodes.filter(item => !item.episodios.length && !item.absolute).length;
    if (missing) plan.avisos.push(`${missing} archivo(s) sin episodio identificable en el nombre: se quedan fuera del aporte.`);
    if (!series && withEpisode.length) plan.avisos.push('La fuente parece una serie aunque la ficha no lo sea: revisa el tipo antes de aportar.');
    return plan;
  }
  const parts = videos.map(video => ({ path: video.path, part: Number(video.path.match(PART)?.[1]) || 0 })).filter(item => item.part);
  if (parts.length >= 2) {
    plan.modo = 'partes';
    plan.grupos = [{ titulo: baseName(videos[0].path), archivos: videos.map(video => video.path), episodios: [] }];
    plan.avisos.push('El vídeo está partido en varias partes (CD1/CD2): UMBRA espera un archivo por versión, así que no se puede aportar así.');
    return plan;
  }
  const folders = [...new Set(videos.map(video => folderOf(video.path)))];
  if (folders.length === videos.length && folders.every(Boolean)) {
    plan.modo = 'lote-peliculas';
    plan.grupos = videos.slice(0, maxGroups).map(video => ({
      titulo: baseName(folderOf(video.path)) || baseName(video.path),
      archivos: [video.path],
      episodios: []
    }));
    plan.avisos.push('Cada vídeo está en su propia carpeta: parece un lote de películas distintas (un aporte y una ficha por película).');
    return plan;
  }
  // Años distintos en la misma carpeta: es una saga. Quedarse con el vídeo mayor
  // pondría «Matrix Reloaded» en la ficha de «Matrix».
  const obras = videos.map(video => ({ path: video.path, ...releaseTitle(video.path) }));
  if (new Set(obras.map(obra => obra.anio).filter(Boolean)).size > 1) {
    plan.modo = 'lote-peliculas';
    plan.grupos = obras.filter(obra => obra.anio && obra.titulo).slice(0, maxGroups).map(obra => ({ titulo: `${obra.titulo} (${obra.anio})`, archivos: [obra.path], episodios: [] }));
    plan.avisos.push('Los vídeos son de años distintos: parece un lote de películas (un aporte y una ficha por película).');
    return plan;
  }
  plan.modo = 'multiples-versiones';
  // Todas las versiones ordenadas por puntuación: la primera es la que se aporta,
  // pero si resulta falsa o de baja resolución el aportador puede probar la
  // siguiente en vez de descartar todo el torrent.
  const ordenadas = [...videos].sort((a, b) => scoreVideoFile(b) - scoreVideoFile(a));
  plan.grupos = ordenadas.map(video => ({ titulo: baseName(video.path), archivos: [video.path], episodios: [] }));
  plan.avisos.push('Hay varios vídeos del mismo título: se aporta el de mayor calidad y el resto queda excluido.');
  return plan;
}

/**
 * Cuerpo que se envía en `POST /api/aportes` y `PUT /api/aportes/<id>`.
 * Reproduce `ordinaryPayload()` del asistente: los campos opcionales solo
 * aparecen cuando tienen valor.
 */
export function buildContributionPayload({
  workId, kind = 'version', source, files = [], technical = {}, labels = {}, notes = '',
  torrentInspectionId = null, sourceInspectionId = null, targetVersionId = null,
  referenceVersionId = null, referenceSnapshot = '', editOfContributionId = null
} = {}) {
  const id = Number(workId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Falta el work_id de la ficha a la que pertenece el aporte.');
  if (!KINDS.includes(kind)) throw new Error(`Tipo de aporte no admitido: ${kind}`);
  const parsed = source?.identifier ? source : normalizeSource(source);
  if (!parsed || parsed.kind !== 'torrent' || !isBtih(parsed.identifier)) {
    throw new Error('La fuente debe ser un magnet o un BTIH de 40 caracteres.');
  }
  const payload = {
    work_id: id,
    kind,
    source: { kind: parsed.kind, identifier: parsed.identifier }
  };
  const editing = technicalEditing(technical, labels);
  if (editing.manual.length || Object.keys(editing.automatic).length) payload.technical_editing = editing;
  const inspection = Number(torrentInspectionId);
  if (Number.isSafeInteger(inspection) && inspection > 0) payload.torrent_inspection_id = inspection;
  const sourceInspection = Number(sourceInspectionId);
  if (Number.isSafeInteger(sourceInspection) && sourceInspection > 0) payload.source_inspection_id = sourceInspection;
  const reference = Number(referenceVersionId);
  if (Number.isSafeInteger(reference) && reference > 0) {
    payload.reference_version_id = reference;
    payload.reference_snapshot = String(referenceSnapshot || '');
  }
  const edit = Number(editOfContributionId);
  if (Number.isSafeInteger(edit) && edit > 0) payload.edit_of_contribution_id = edit;
  payload.files = files;
  payload.technical = technical;
  payload.notes = String(notes || '');
  // `target_version_id` solo tiene sentido cuando no es una versión nueva.
  const target = Number(targetVersionId);
  if (kind !== 'version' && Number.isSafeInteger(target) && target > 0) payload.target_version_id = target;
  return payload;
}

/** Resumen compacto para informes y logs (sin cuerpos largos). */
export function describePayload(payload) {
  if (!payload) return null;
  const files = Array.isArray(payload.files) ? payload.files : [];
  const included = files.filter(file => !file.excluded);
  return {
    work_id: payload.work_id,
    tipo: payload.kind,
    fuente: payload.source?.identifier || null,
    inspeccion: payload.torrent_inspection_id || payload.source_inspection_id || null,
    archivos: { total: files.length, incluidos: included.length, bytes: included.reduce((sum, file) => sum + Number(file.size_bytes || 0), 0) },
    imagen: { resolucion: payload.technical?.resolution, origen: payload.technical?.source, procesado: payload.technical?.processing },
    audio: (payload.technical?.audio || []).map(track => track.language),
    subtitulos: (payload.technical?.subtitles || []).map(track => track.language),
    notas: payload.notes ? payload.notes.length : 0
  };
}

const REINTENTOS = 2;
const ESPERA_REINTENTO_MS = 1500;
const CAIDO = new Set([502, 503, 504]);
export const RETO_CLOUDFLARE = /just a moment|attention required|cf-mitigated|challenge-platform|__cf_chl|cf_chl_|Verifica(?:ndo|ción) (?:que|de) (?:eres|navegador)/i;

/** Cloudflare pide verificación. No se resuelve por código: se reconoce y se para. */
export function esRetoCloudflare(response, texto = '') {
  if (/challenge/i.test(String(response?.headers?.get?.('cf-mitigated') || ''))) return true;
  // Cloudflare mete su script en páginas de error normales, y un JSON es del sitio.
  return [403, 429, 503].includes(Number(response?.status)) && /^\s*</.test(texto) && RETO_CLOUDFLARE.test(texto);
}

function errorOf(status, data, fallback) {
  const message = typeof data?.error === 'string' ? data.error : '';
  const error = new Error(message || fallback || `HTTP ${status}`);
  error.status = status;
  if (typeof data?.message === 'string') error.serverMessage = data.message;
  error.data = data;
  return error;
}

/** Lee cabeceras estándar de límite de peticiones (`Retry-After`, `X-RateLimit-*`). */
export function extraerRateLimit(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const get = name => headers.get(name);
  const rawRetry = get('retry-after');
  let retryAfterMs = null;
  if (rawRetry != null && String(rawRetry).trim() !== '') {
    const seconds = Number(rawRetry);
    if (Number.isFinite(seconds) && seconds >= 0) retryAfterMs = Math.ceil(seconds * 1000);
    else {
      const dateMs = Date.parse(rawRetry);
      if (Number.isFinite(dateMs)) retryAfterMs = Math.max(0, dateMs - Date.now());
    }
  }
  const parseIntHeader = name => {
    const raw = get(name);
    // Sin cabecera no hay dato: `Number(null)` es 0 y eso hacía creer al
    // gobernador que UMBRA había dicho «quedan 0 llamadas» en cada respuesta,
    // así que espaciaba todas las peticiones al máximo y el informe culpaba a un
    // cupo agotado que nadie había declarado.
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  };
  const limit = parseIntHeader('x-ratelimit-limit') ?? parseIntHeader('ratelimit-limit');
  const remaining = parseIntHeader('x-ratelimit-remaining') ?? parseIntHeader('ratelimit-remaining');
  const rawReset = get('x-ratelimit-reset') ?? get('ratelimit-reset');
  const reset = rawReset != null && String(rawReset).trim() !== '' ? Number(rawReset) : null;
  if (retryAfterMs === null && limit === null && remaining === null && !Number.isFinite(reset)) return null;
  return {
    ...(retryAfterMs !== null ? { retryAfterMs } : {}),
    ...(limit !== null ? { limit } : {}),
    ...(remaining !== null ? { remaining } : {}),
    ...(Number.isFinite(reset) ? { reset } : {})
  };
}

/**
 * Una petición a la API con lo que exige el sitio: mismo origen, `Accept:
 * application/json`, `X-CSRF-Token` en las escrituras y cookie de sesión.
 * Nunca se registra la cookie ni el token.
 *
 * Varias peticiones seguidas agotan el cupo (`429`): se espera lo que pida el
 * sitio y se repite, siempre que no pase de `esperaMaxMs` en total.
 *
 * Un corte de red o un 502/503/504 se repite `reintentos` veces. Por defecto solo en
 * las lecturas: una escritura que pudo llegar no se repite, salvo que sea idempotente.
 */
export async function apiRequest(fetcher, options = {}) {
  const {
    base, path, method = 'GET', body = null, cookie = '', csrf = '', query = null, userAgent = '', timeoutMs = 30_000,
    esperaMaxMs = 180_000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), reintentos = method === 'GET' ? REINTENTOS : 0
  } = options;
  const repetir = async () => {
    await sleep(ESPERA_REINTENTO_MS * (REINTENTOS + 1 - Math.min(reintentos, REINTENTOS)));
    return apiRequest(fetcher, { ...options, reintentos: reintentos - 1 });
  };
  const url = new URL(path, base);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }
  const headers = { Accept: 'application/json', 'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5' };
  if (userAgent) headers['User-Agent'] = userAgent;
  if (cookie) headers.Cookie = cookie;
  const init = { method, headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) };
  if (body !== null && method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    if (csrf) headers['X-CSRF-Token'] = csrf;
    init.body = JSON.stringify(body);
  }
  let response;
  let text;
  try {
    response = await fetcher(url.href, init);
    text = typeof response?.text === 'function' ? await response.text() : String(response?.text || '');
  } catch (error) {
    if (reintentos > 0) return repetir();
    throw error;
  }
  const status = Number(response?.status) || 0;
  if (esRetoCloudflare(response, text)) {
    const error = errorOf(status, {}, 'Cloudflare pide verificación (reto anti-bot): espera un rato antes de volver a intentarlo.');
    error.cf = true;
    throw error;
  }
  if (CAIDO.has(status) && reintentos > 0) return repetir();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  const rateLimit = extraerRateLimit(response?.headers);
  const esperaPedida = Math.max(1, rateLimit?.retryAfterMs != null ? rateLimit.retryAfterMs / 1000 : Number(data?.retry_after_seconds) || 30) * 1000;
  if (status === 429 && esperaPedida <= esperaMaxMs) {
    await sleep(esperaPedida);
    return apiRequest(fetcher, { ...options, esperaMaxMs: esperaMaxMs - esperaPedida });
  }
  if (status === 401) {
    const error = errorOf(401, data, 'Sesión no válida');
    error.session = true;
    if (rateLimit) error.rateLimit = rateLimit;
    error.message = 'La sesión no es válida: el sitio respondió 401. Actualiza el secreto con una cookie recién copiada.';
    throw error;
  }
  if (status >= 300 && status < 400) {
    const error = errorOf(status, data, 'Redirección');
    error.session = true;
    if (rateLimit) error.rateLimit = rateLimit;
    error.redirect = String(response?.headers?.get?.('location') || '');
    error.message = `El sitio redirigió (${status}) a ${error.redirect || 'otra ruta'}: lo más probable es que la sesión haya caducado.`;
    throw error;
  }
  if (status < 200 || status >= 300) {
    const error = errorOf(status, data, `Respuesta ${status}`);
    if (status === 429) error.retryAfterMs = esperaPedida;
    if (rateLimit) error.rateLimit = rateLimit;
    if (error.serverMessage) error.message = error.serverMessage;
    throw error;
  }
  return { status, data, ...(rateLimit ? { rateLimit } : {}) };
}

/** Busca fichas del catálogo por título (`work_id` incluido). */
export async function searchWorks(fetcher, context, { query, page = 1, locale = 'es', phase = 'fast' } = {}) {
  const text = String(query || '').trim();
  if (!text) throw new Error('Falta el título que buscar.');
  const { data } = await apiRequest(fetcher, {
    ...context, path: API.works, query: { q: text, page, locale, phase, plots: 'visible' }
  });
  const raw = Array.isArray(data?.results) ? data.results : Array.isArray(data?.works) ? data.works : [];
  // La API identifica las fichas del catálogo con `work_id`; las propuestas
  // externas llegan sin él hasta que se eligen (`selectWork`), y su `id`, si lo
  // traen, no es de UMBRA.
  const results = raw.map(work => ({
    ...work,
    work_id: work?.work_id ?? (['tmdb', 'cinemeta'].includes(work?.provider) ? null : work?.id) ?? null
  }));
  return {
    results,
    more: data?.has_more === true,
    pending: data?.pending_enrichment === true,
    warnings: (Array.isArray(data?.warnings) ? data.warnings : []).map(item => (typeof item === 'string' ? item : item?.message || '')).filter(Boolean)
  };
}

const tipoDeObra = kind => ({ movie: 'movie', series: 'series', tv: 'series' })[String(kind || '').toLowerCase()] || null;
const mismoTituloObra = (titulo, buscado) => [buscado, splitNameYear(buscado).title].some(nombre => sameWorkTitle(titulo, nombre));
const listarObras = obras => obras.slice(0, 4)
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
export function pickWork(results, { titulo, tituloOriginal = null, anio = null, tipo = null, imdb = null, tmdb = null }) {
  const mismoId = work => {
    const id = String(work.external_id || work.imdb_id || work.imdb || '').toLowerCase();
    if (/^tt\d+$/.test(id)) return imdb ? id === String(imdb).toLowerCase() : null;
    if (/^\d+$/.test(id)) return tmdb ? id === String(tmdb) : null;
    return null;
  };
  const distancia = work => (anio && Number(work.year) ? Math.abs(Number(work.year) - Number(anio)) : null);
  const posible = work => mismoId(work) !== false
    && !(tipo && tipoDeObra(work.kind || work.media_type) && tipoDeObra(work.kind || work.media_type) !== tipo)
    && !(distancia(work) > 1);
  const mismoNombre = work => [work.title, work.original_title].some(nombre => nombre && (mismoTituloObra(nombre, titulo) || (tituloOriginal && mismoTituloObra(nombre, tituloOriginal))));
  const criterios = [
    ['id', work => mismoId(work) === true],
    ['titulo', work => posible(work) && mismoNombre(work) && distancia(work) === 0],
    ['titulo', work => posible(work) && mismoNombre(work)],
    ['anio', work => posible(work) && distancia(work) === 0]
  ];
  const nombrar = works => listarObras(works.map(work => ({ titulo: work.title, datos: [work.year, work.external_id] })));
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

/**
 * Prepara la ficha de una obra que UMBRA aún no tiene, como al elegirla en el
 * asistente. No entra en el catálogo hasta que se aprueba el aporte.
 */
export async function selectWork(fetcher, context, { provider, media_type, external_id }) {
  const { data } = await apiRequest(fetcher, {
    ...context, path: API.selectWork, method: 'POST', body: { provider, media_type, external_id: String(external_id), locale: 'es' }
  });
  const id = Number(data?.work?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('El sitio no devolvió la ficha de la obra elegida.');
  return { ...data.work, work_id: id };
}

/** Detalle de una ficha concreta (temporadas, episodios y versiones). */
export async function loadWork(fetcher, context, workId) {
  const id = Number(workId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('work_id no válido.');
  const { data } = await apiRequest(fetcher, { ...context, path: API.options, query: { q: '', work_id: id } });
  const work = data?.work || (Array.isArray(data?.works) ? data.works.find(item => String(item?.id) === String(id)) : null);
  if (!work) throw new Error(`La ficha ${id} no está disponible para esta sesión.`);
  return { work, episodes: Array.isArray(data?.episodes) ? data.episodes : [], limits: data?.limits || {} };
}

/**
 * Vuelve a consultar temporadas y episodios de una ficha en su fuente (el botón
 * «Actualizar» del asistente). Una obra recién propuesta puede no tener ninguno.
 */
export async function refreshEpisodes(fetcher, context, workId) {
  const { data } = await apiRequest(fetcher, { ...context, path: API.refreshEpisodes(workId), method: 'POST', body: {} });
  return Array.isArray(data?.episodes) ? data.episodes : [];
}

/** Episodio que propone UMBRA para cada vídeo, leído por su propio servidor. */
export async function suggestEpisodes(fetcher, context, workId, files) {
  const { data } = await apiRequest(fetcher, {
    ...context,
    path: API.suggestEpisodes,
    method: 'POST',
    reintentos: REINTENTOS,
    body: {
      work_id: Number(workId),
      files: files.map(file => ({ path: file.path, size_bytes: Number(file.size_bytes) || 0, duration_seconds: file.duration_seconds ?? null }))
    }
  });
  return new Map((Array.isArray(data?.files) ? data.files : []).map(item => [String(item?.path), item]));
}

/**
 * `Map{ número absoluto => episodio }`. Si la ficha no los trae, se cuentan: en
 * una serie larga, «Naruto 345» es el 345.º de sus temporadas. Solo si van
 * seguidas y sin huecos; con uno, la cuenta saldría corrida.
 */
function numeracionAbsoluta(catalogo) {
  const declarados = catalogo.filter(item => item.absolute_number != null);
  if (declarados.length) return new Map(declarados.map(item => [Number(item.absolute_number), item]));
  const orden = catalogo.filter(item => Number(item.season) > 0).sort((a, b) => a.season - b.season || a.episode - b.episode);
  const seguido = orden.every((item, i) => {
    const previo = orden[i - 1];
    if (previo && Number(previo.season) === Number(item.season)) return Number(item.episode) === Number(previo.episode) + 1;
    return Number(item.episode) === 1 && Number(item.season) === (previo ? Number(previo.season) + 1 : 1);
  });
  return new Map(seguido ? orden.map((item, i) => [i + 1, item]) : []);
}

const etiquetaEpisodio = ({ season, episode }) => `S${season}E${episode}`;
// Sin sesión o sin cupo no hay plan B: seguir solo repetiría el fallo.
const esFatal = error => Boolean(error?.session || error?.cf) || error?.status === 429;

/**
 * Asigna a cada vídeo de una serie sus episodios del catálogo de la ficha.
 *
 * Primero pregunta al sitio (`/api/mapeo/sugerir`) y aplica sus reglas: solo
 * valen las propuestas `candidate`, sin avisos y con episodios del catálogo. Lo
 * que el sitio no resuelve se lee del nombre (`nombre` es el del torrent, útil
 * si solo hay un vídeo). Si el sitio duda, no se le lleva la contraria.
 *
 * Dos archivos para el mismo episodio son un conflicto: gana el de más
 * resolución y, si empatan, ninguno (podrían ser dos mitades).
 *
 * Devuelve `episodios` (`Map` ruta → episodios), `evidencias`, `fuera`
 * (`[{ archivo, motivo }]`) y cuántos salieron de cada método.
 */
export async function mapSeriesFiles(fetcher, context, { workId, files, nombre = '', actualizar = false, catalogo = null, guardarCatalogo = null } = {}) {
  const videos = files.filter(file => isVideoPath(file?.path) && !file.excluded);
  let listaCatalogo = Array.isArray(catalogo) ? catalogo : (await loadWork(fetcher, context, workId)).episodes;
  catalogo = listaCatalogo;
  // Los episodios de una ficha cambian poco: se devuelven a la caché para la
  // siguiente tanda (antes el runner pasaba `guardarCatalogo` y nadie lo usaba).
  const guardar = () => { if (catalogo.length) { try { guardarCatalogo?.(workId, catalogo); } catch { /* caché opcional */ } } };
  guardar();
  const clave = ({ season, episode }) => `${Number(season)}:${Number(episode)}`;
  const leer = () => {
    const claves = new Set(catalogo.map(clave));
    const existe = (season, episode) => claves.has(clave({ season, episode }));
    return new Map(videos.map(video => {
      const propios = episodesOf(video.path, { existe });
      return [video.path, propios.length || videos.length > 1 ? propios : episodesOf(nombre, { existe })];
    }));
  };
  let leidos = leer();
  const numerados = bareEpisodesOf(videos.map(video => video.path));
  const enCatalogo = lista => {
    const claves = new Set(catalogo.map(clave));
    return lista.every(item => claves.has(clave(item)));
  };
  const avisos = [];
  if (actualizar && (!catalogo.length || [...leidos.values()].some(lista => !enCatalogo(lista)))) {
    try {
      const nuevos = await refreshEpisodes(fetcher, context, workId);
      if (nuevos.length) { catalogo = nuevos; leidos = leer(); guardar(); }
    } catch (error) { if (esFatal(error)) throw error; }
  }
  let propuestas = new Map();
  try {
    propuestas = await suggestEpisodes(fetcher, context, workId, videos);
  } catch (error) {
    if (esFatal(error)) throw error;
    avisos.push('UMBRA no pudo proponer los episodios: se leen solo del nombre de los archivos.');
  }

  const porClave = new Map(catalogo.map(item => [clave(item), item]));
  const porAbsoluto = numeracionAbsoluta(catalogo);
  const canonicos = lista => {
    const hallados = lista.map(item => porClave.get(clave(item)));
    return lista.length && hallados.every(Boolean) ? hallados : null;
  };
  const fuera = [];
  const elegidos = new Map();
  for (const { path } of videos) {
    const archivo = baseName(path);
    const propuesta = propuestas.get(path);
    if (propuesta?.excluded && propuesta.duplicate_of) { fuera.push({ archivo, motivo: 'copia duplicada de otro archivo' }); continue; }
    if (propuesta?.warnings?.length) { fuera.push({ archivo, motivo: `UMBRA pide revisarlo: ${String(propuesta.warnings[0]).slice(0, 160)}` }); continue; }
    const delSitio = propuesta?.confidence === 'candidate' && !propuesta.excluded ? canonicos(propuesta.episodes || []) : null;
    if (delSitio) { elegidos.set(path, { episodios: delSitio, por: 'sitio', propuesta }); continue; }
    const lista = leidos.get(path);
    const absoluto = absoluteEpisodeOf(path) ?? numerados.get(path);
    let episodios = canonicos(lista);
    // `Anime - 12`: numeración absoluta; sin ella en la ficha, la temporada 1.
    if (!episodios && absoluto) {
      const hallado = porAbsoluto.get(absoluto) || (lista.length ? null : porClave.get(`1:${absoluto}`));
      // Con temporada en el nombre, solo si es el mismo número y cae en ella:
      // «Season 2/Anime - 29» sí; «S05E02» nunca es el segundo de la serie.
      const encaja = !lista.length || (lista.length === 1 && lista[0].episode === absoluto && lista[0].season === Number(hallado?.season));
      if (hallado && encaja) episodios = [hallado];
    }
    if (episodios) elegidos.set(path, { episodios, por: 'nombre' });
    else fuera.push({ archivo, motivo: lista.length ? `${lista.map(etiquetaEpisodio).join(', ')} no está en el catálogo` : 'el nombre no dice el episodio' });
  }

  const reclamados = new Map();
  for (const [path, { episodios }] of elegidos) {
    for (const item of episodios) reclamados.set(clave(item), [...(reclamados.get(clave(item)) || []), path]);
  }
  const rango = path => QUALITY_VALUES.indexOf(qualityFromName(path));
  const perdedores = new Map();
  for (const [key, paths] of reclamados) {
    if (paths.length < 2) continue;
    const mejor = Math.min(...paths.map(rango));
    const ganadores = paths.filter(path => rango(path) === mejor);
    for (const path of paths) if (ganadores.length > 1 || path !== ganadores[0]) perdedores.set(path, key);
  }
  for (const [path, key] of perdedores) {
    elegidos.delete(path);
    fuera.push({ archivo: baseName(path), motivo: `hay más de un archivo para el episodio ${key.replace(':', 'x')}` });
  }

  const resultado = { episodios: new Map(), evidencias: new Map(), fuera, avisos, por_sitio: 0, por_nombre: 0 };
  for (const [path, { episodios, por, propuesta }] of elegidos) {
    resultado[`por_${por}`] += 1;
    resultado.episodios.set(path, episodios.map(item => ({
      season: Number(item.season), episode: Number(item.episode), episode_id: Number(item.id), absolute_number: item.absolute_number ?? null
    })));
    // Lo mismo que anota el asistente cuando el sitio casa el episodio por título.
    const origen = (propuesta?.source_episode_numbers || [])
      .map(item => `S${String(item.season).padStart(2, '0')}E${String(item.episode).padStart(2, '0')}`).join(', ');
    const base = {
      exact_unique_title: 'Correspondencia por título exacto y único del catálogo; numeración del archivo: ',
      verified_external_alias_title: 'Correspondencia externa verificada por título, fecha e identidad del proveedor; numeración del archivo: '
    }[propuesta?.mapping_basis];
    if (origen || base) {
      resultado.evidencias.set(path, { ...(origen ? { source_episode_hint: origen } : {}), ...(base ? { mapping_evidence: base + origen } : {}) });
    }
  }
  return resultado;
}

/**
 * Pide la inspección del magnet y espera a que el trabajo termine. El servidor
 * no descarga el vídeo: solo busca pares que compartan la lista de archivos.
 */
export async function inspectSource(fetcher, context, source, {
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  pollMs = 1500, timeoutMs = 180_000, now = () => Date.now(), reintentosUnavailable = 0
} = {}) {
  const parsed = normalizeSource(source);
  if (!parsed) throw new Error('La fuente debe ser un magnet o un BTIH de 40 caracteres.');
  let reintentosHechos = 0;
  let job;
  let current;
  let states = [];
  for (;;) {
    const { data } = await apiRequest(fetcher, { sleep, ...context, path: API.verifySource, method: 'POST', body: parsed });
    // El asistente también acepta el resultado directo, sin trabajo que esperar.
    job = data?.job || { state: 'complete', inspection: data?.inspection };
    const started = now();
    current = job;
    states = [];
    let fallos = 0;
    let sondeos = 0;
    while (['queued', 'running'].includes(current?.state)) {
      if (now() - started > timeoutMs) {
        const error = new Error('La inspección no terminó a tiempo: puedes reintentarla más tarde.');
        error.timeout = true;
        error.job = current;
        throw error;
      }
      // Espera creciente con jitter: cada sondeo es una llamada a UMBRA y cuenta
      // para el cupo. Empezar rápido (la mayoría terminan en segundos) y espaciar
      // los siguientes ahorra ~40 % de llamadas en inspecciones lentas.
      sondeos += 1;
      const base = Math.max(0, Number(pollMs) || 0);
      const espera = base ? Math.min(8000, Math.round(base * Math.pow(1.5, Math.min(sondeos - 1, 4)) * (1 + Math.random() * 0.2))) : 0;
      await sleep(espera);
      let poll;
      try {
        poll = await apiRequest(fetcher, { sleep, ...context, path: API.torrentJob(job.id), reintentos: 0 });
      } catch (error) {
        // La inspección ya gastó cupo y sigue en el sitio: un corte suelto no la tira.
        if (error?.cf || (error?.status && error.status < 500) || ++fallos > 3) throw error;
        continue;
      }
      fallos = 0;
      current = poll.data?.job;
      states.push(current?.state || 'desconocido');
      if (!current || String(current.id) !== String(job.id)) throw new Error('El trabajo de inspección cambió de identidad.');
    }
    if (current?.state === 'unavailable' && reintentosHechos < Math.max(0, Number(reintentosUnavailable) || 0)) {
      reintentosHechos += 1;
      const retrySec = Number(current.retry_after_seconds);
      const esperaMs = Number.isFinite(retrySec) && retrySec > 0
        ? Math.min(retrySec * 1000, 5000)
        : Math.min(Math.max(Number(pollMs) || 1500, 0), 4000);
      if (esperaMs > 0) await sleep(esperaMs);
      continue;
    }
    break;
  }
  if (current?.state === 'unavailable') {
    const error = new Error('El sitio no consiguió metadatos de la fuente ahora mismo; no significa que sea inválida. Reinténtalo más tarde.');
    error.unavailable = true;
    error.job = current;
    throw error;
  }
  if (current?.state !== 'complete') {
    const error = new Error(`La inspección terminó en estado «${current?.state || 'desconocido'}».`);
    error.job = current;
    throw error;
  }
  const inspection = current.inspection || {};
  const files = Array.isArray(inspection.files) ? inspection.files : [];
  if (!files.length) throw new Error('La inspección no devolvió archivos.');
  return {
    inspectionId: Number(inspection.id) || Number(job.id),
    source: inspection.source || parsed,
    files,
    states,
    verified: inspection.metadata_verified !== false
  };
}

/**
 * Aviso temprano de duplicado: usa la misma comprobación que el asistente. No
 * bloquea nada por sí solo; el envío vuelve a validarlo.
 */
export async function checkDuplicate(fetcher, context, payload) {
  const body = {
    work_id: payload.work_id,
    kind: payload.kind,
    source: payload.source,
    files: (payload.files || []).map(file => ({
      path: file.path,
      size_bytes: file.size_bytes,
      excluded: Boolean(file.excluded),
      episodes: (file.episodes || []).map(episode => ({ season: episode.season, episode: episode.episode }))
    }))
  };
  const { data } = await apiRequest(fetcher, { ...context, path: API.duplicates, method: 'POST', body, reintentos: REINTENTOS });
  return typeof data?.duplicate === 'string' ? data.duplicate : '';
}

/**
 * Clave idempotente determinista para crear un borrador.
 *
 * Con un UUID aleatorio, si el job muere después de crear el borrador pero antes
 * de guardar el estado, la tanda siguiente crea otro borrador duplicado. Con una
 * clave derivada de (obra, hash, resolución, audios), repetir la creación devuelve
 * el mismo borrador en vez de duplicarlo. Se devuelve con formato UUID para que
 * el sitio lo acepte igual que el del asistente.
 */
export function requestKeyDeterminista(workId, infoHash, resolucion = '', audios = []) {
  const base = `${Number(workId) || 0}:${String(infoHash || '').toLowerCase()}:${String(resolucion || '').toLowerCase()}:${[...audios].map(a => String(a || '').toLowerCase()).sort().join(',')}`;
  const hex = createHash('sha256').update(base).digest('hex').slice(0, 32);
  // Formato UUID v5 (versión y variante fijas): el sitio no distingue el origen.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Crea el borrador. `request_key` hace la operación idempotente. */
export async function createDraft(fetcher, context, payload, { requestKey } = {}) {
  const body = { ...payload };
  if (requestKey) body.request_key = requestKey;
  // Con la clave, repetirlo tras un corte devuelve el mismo borrador y no otro.
  const { data } = await apiRequest(fetcher, { ...context, path: API.contributions, method: 'POST', body, reintentos: requestKey ? REINTENTOS : 0 });
  const contribution = data?.contribution;
  if (!contribution || !Number.isSafeInteger(Number(contribution.id))) {
    throw new Error('El sitio no confirmó el borrador creado.');
  }
  return { contribution, replayed: data?.replayed === true };
}

/** Guarda cambios sobre un borrador existente (control de revisión optimista). */
export async function updateDraft(fetcher, context, id, payload, revision) {
  const { data } = await apiRequest(fetcher, {
    ...context, path: API.contribution(id), method: 'PUT', body: { revision, payload }
  });
  const contribution = data?.contribution;
  if (!contribution) throw new Error('El sitio no confirmó el guardado del borrador.');
  return contribution;
}

const CAMPOS_PAYLOAD = [
  'work_id', 'kind', 'technical_editing', 'reference_version_id', 'reference_snapshot', 'edit_of_contribution_id',
  'torrent_inspection_id', 'source_inspection_id', 'source', 'files', 'technical', 'notes', 'target_version_id'
];

/**
 * `payload` de un borrador ya guardado, listo para volver a enviarlo: solo los
 * campos que manda el asistente (el sitio devuelve además los suyos).
 */
export function draftPayload(contribution) {
  const guardado = contribution?.payload;
  if (!guardado || typeof guardado !== 'object') return null;
  return structuredClone(Object.fromEntries(CAMPOS_PAYLOAD.filter(campo => guardado[campo] != null).map(campo => [campo, guardado[campo]])));
}

/** Declara a mano un dato técnico en un `payload`, como al corregirlo en el asistente. */
export function setTechnical(payload, campo, valor) {
  const { automatic = {}, manual = [] } = payload.technical_editing || {};
  const { [campo]: _anterior, ...resto } = automatic;
  return {
    ...payload,
    technical: { ...payload.technical, [campo]: valor },
    technical_editing: { automatic: resto, manual: [...new Set([...manual, campo])].sort() }
  };
}

/** Envía el borrador a revisión. */
export async function submitDraft(fetcher, context, id, revision) {
  const { data } = await apiRequest(fetcher, { ...context, path: API.submit(id), method: 'POST', body: { revision } });
  const contribution = data?.contribution;
  if (!contribution) throw new Error('El sitio no confirmó el envío del aporte.');
  return contribution;
}

/** Lee un borrador propio. */
export async function readDraft(fetcher, context, id) {
  const { data } = await apiRequest(fetcher, { ...context, path: API.contribution(id) });
  if (!data?.contribution) throw new Error('El sitio no devolvió el borrador.');
  return data.contribution;
}

/**
 * Borra un borrador propio. Devuelve `true` si se borró (o ya no existía) y
 * `false` si el sitio lo rechazó por otro motivo. Los fallos de toda la tanda
 * (sesión, cupo, Cloudflare) se propagan para que el llamante pueda parar.
 */
export async function deleteDraft(fetcher, context, id) {
  try {
    await apiRequest(fetcher, { ...context, path: API.contribution(id), method: 'DELETE' });
    return true;
  } catch (error) {
    if (error?.status === 404) return true;
    if (error?.cf || error?.session || error?.status === 429) throw error;
    return false;
  }
}
