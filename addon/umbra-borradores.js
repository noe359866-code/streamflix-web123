/**
 * Gestor y triaje inteligente de borradores pendientes en UMBRA.
 *
 * Responsabilidades:
 *   - Diagnóstico puro del estado de un borrador (`clasificarBorrador`).
 *   - Detección de origen mejorada (etiquetas de streaming NF/AMZN/DSNP…, sin pérdida
 *     DTS-HD MA/TrueHD, REMUX y consulta a RemuxDB/TorrentClaw).
 *   - Detección de idiomas en archivos sin perder «Latino» delante del año/carpeta.
 *   - Backoff por borrador para no reintentar cada tanda un borrador atascado que
 *     nadie ha editado.
 *   - Corte temprano de paginación en `/api/aportes` (evita leer 40 páginas de
 *     aportes ya enviados cuando los borradores están al principio).
 */
import { ESPANOL, sinVariante } from './umbra-audio.js';
import { clasificaIdiomas, normalizarIdiomaUmbra } from './languages.js';
import { deducirOrigen, deducirProcesado, episodesOf, malaCalidad } from './umbra-release.js';
import { QUALITY_VALUES, qualityFromName, setTechnical } from './umbra-api.js';

const AUDIO_CODES = {
  latino: 'es', castellano: 'es-ES', ingles: 'en', frances: 'fr', aleman: 'de', italiano: 'it',
  portugues: 'pt', 'portugues-br': 'pt-BR', japones: 'ja', coreano: 'ko', chino: 'zh', ruso: 'ru', arabe: 'ar',
  hindi: 'hi', turco: 'tr', polaco: 'pl', tailandes: 'th', sueco: 'sv', danes: 'da', noruego: 'no', finlandes: 'fi',
  hungaro: 'hu', holandes: 'nl', griego: 'el', hebreo: 'he', ucraniano: 'uk', rumano: 'ro', checo: 'cs',
  tamil: 'ta', telugu: 'te', bengali: 'bn', urdu: 'ur', persa: 'fa', farsi: 'fa', catalan: 'ca',
  gallego: 'gl', euskera: 'eu', indonesio: 'id', vietnamita: 'vi', malayo: 'ms', filipino: 'fil',
  tagalo: 'tl', suajili: 'sw', marathi: 'mr', gujarati: 'gu', punjabi: 'pa', malayalam: 'ml',
  kannada: 'kn', sinhala: 'si', birmano: 'my', camboyano: 'km', lao: 'lo', georgiano: 'ka',
  armenio: 'hy', azerbaiyano: 'az', kazajo: 'kk', uzbeko: 'uz', mongol: 'mn', tibetano: 'bo',
  amharico: 'am', hausa: 'ha', yoruba: 'yo', igbo: 'ig', zulú: 'zu', xhosa: 'xh', afrikaans: 'af',
  islandes: 'is', irlandés: 'ga', galés: 'cy', escocés: 'gd', bretón: 'br', frisón: 'fy',
  macedonio: 'mk', búlgaro: 'bg', croata: 'hr', serbio: 'sr', bosnio: 'bs', albanés: 'sq',
  eslovaco: 'sk', esloveno: 'sl', lituano: 'lt', letón: 'lv', estonio: 'et', bielorruso: 'be'
};

function normalizarCodigoAudio(code) {
  const c = String(code || '').trim().toLowerCase();
  if (!c || c === 'unknown') return '';
  if (c === 'es' || c === 'es-419' || c === 'es419' || c === 'es-la' || c === 'esla' || c === 'es-mx' || c === 'esmx'
    || c === 'es-lat' || c === 'eslat' || c === 'spl' || c === 'snl'
    || /^es-(?:ar|co|cl|pe|ve|uy|ec|cr|pa|do|pr|bo|py|gt|hn|sv|ni|cu)$/i.test(c)
    || /^(?:spa|esp|espa)-(?:419|la|mx|lat)$/i.test(c)) return 'es';
  if (c === 'es-es' || c === 'eses' || c === 'sca'
    || /^(?:spa|esp|espa)-(?:es|cas|cast)$/i.test(c) || /^es-(?:cas|cast)$/i.test(c)) return 'es-ES';
  if (c === 'spa' || c === 'esp' || c === 'espa' || c === 'spn') return 'es-variante';
  const alias = normalizarIdiomaUmbra(c);
  if (alias === 'latino') return 'es';
  if (alias === 'castellano') return 'es-ES';
  if (alias === 'espanol') return 'es-variante';
  return c;
}

const esCodigoEspanol = code => {
  const norm = normalizarCodigoAudio(code);
  return norm === 'es' || norm === 'es-ES' || norm === 'es-variante';
};

const vacio = valor => valor == null || valor === '' || valor === 'unknown';
const conIdioma = pistas => (pistas || []).some(pista => pista?.language && pista.language !== 'unknown');

/** ¿Falta algún campo obligatorio para enviar un borrador de versión? */
export function faltantesEnPayload(payload) {
  if (!payload || (payload.kind && payload.kind !== 'version')) return [];
  return [
    vacio(payload.technical?.resolution) && 'resolucion',
    vacio(payload.technical?.source) && 'origen',
    !conIdioma(payload.technical?.audio) && 'idioma',
    (payload.files || []).some(file => !file.excluded && file.mapping_confirmed === false) && 'episodios'
  ].filter(Boolean);
}

/**
 * Resolución deducible de los nombres de los archivos incluidos, o `''` si no
 * se puede saber con certeza (todos tienen que decir la misma).
 */
export function deducirResolucion(payload, releaseNombre = '') {
  const incluidos = (payload?.files || []).filter(file => !file.excluded).map(file => file.path);
  const textos = incluidos.length ? incluidos : (releaseNombre ? [releaseNombre] : []);
  const calidades = textos.map(ruta => qualityFromName(String(ruta).split('/').pop())).filter(calidad => calidad !== 'other');
  if (!calidades.length || !calidades.every(calidad => calidad === calidades[0])) return '';
  return QUALITY_VALUES.includes(calidades[0]) ? calidades[0] : '';
}

/** Intenta rellenar la resolución de un borrador desde los nombres de sus archivos. */
export function intentarCompletarResolucion(payload, { releaseNombre = '' } = {}) {
  const valor = deducirResolucion(payload, releaseNombre);
  if (!valor) {
    return { ok: false, ayuda: 'los archivos no dicen la resolución (1080p, 2160p…): elígela a mano' };
  }
  return { ok: true, valor, payload: setTechnical(payload, 'resolution', valor) };
}

/**
 * Diagnóstico puro del estado de un borrador antes de tocarlo.
 * Devuelve `{ categoria, faltas, motivo }` donde `categoria` es una de:
 *   `no_espanol` · `mala_calidad` · `falta_datos` · `listo`
 */
export function clasificarBorrador(payload, { calidades = [], pedidos = [], purgar = false } = {}) {
  if (!payload) return { categoria: 'ilegible', faltas: [], motivo: 'sin payload legible' };
  const declarado = (payload.technical?.audio || []).map(p => String(p?.language || '').trim().toLowerCase()).filter(Boolean);
  const completo = declarado.length > 0 && declarado.every(code => code !== 'unknown');
  if (purgar && completo && declarado.every(code => !esCodigoEspanol(code))) {
    return { categoria: 'no_espanol', faltas: [], motivo: `audio ${declarado.join(', ')}` };
  }
  const incluidos = (payload.files || []).filter(file => !file.excluded);
  const resolucion = String(payload.technical?.resolution || '').toLowerCase();
  if (calidades.length && resolucion && resolucion !== 'unknown') {
    const idxActual = QUALITY_VALUES.indexOf(resolucion);
    const minIdx = Math.min(...calidades.map(c => QUALITY_VALUES.indexOf(c)).filter(i => i >= 0));
    if (idxActual >= 0 && Number.isFinite(minIdx) && idxActual < minIdx) {
      return { categoria: 'mala_calidad', faltas: [], motivo: `resolución ${resolucion}` };
    }
  }
  const rutas = incluidos.map(file => file.path);
  const mala = malaCalidad(rutas, '');
  if (mala) return { categoria: 'mala_calidad', faltas: [], motivo: mala };
  const faltas = faltantesEnPayload(payload);
  if (pedidos.length && declarado.length && !declarado.includes('unknown')) {
    const normPedidos = pedidos.map(id => normalizarIdiomaUmbra(id) || String(id || '').toLowerCase()).filter(Boolean);
    const codigos = new Set(normPedidos.flatMap(id => {
      const mapped = AUDIO_CODES[id];
      return Array.isArray(mapped) ? mapped : (mapped ? [mapped] : [id]);
    }));
    const pedidoEspanol = normPedidos.includes('espanol');
    if (!declarado.some(c => codigos.has(normalizarCodigoAudio(c)) || (pedidoEspanol && esCodigoEspanol(c)))) {
      return { categoria: 'no_espanol', faltas: [], motivo: `audio ${declarado.join(', ')} fuera de ${normPedidos.join('/')}` };
    }
  }
  return faltas.length
    ? { categoria: 'falta_datos', faltas, motivo: `falta ${faltas.join(', ')}` }
    : { categoria: 'listo', faltas: [], motivo: 'listo para enviar' };
}

/**
 * Intenta deducir y rellenar el origen técnico (y procesado) de un borrador.
 * Ahora también revisa el nombre del release/etiquetas y RemuxDB/TorrentClaw.
 */
export async function intentarCompletarOrigen(payload, { releaseNombre = '', consultarOrigen = null } = {}) {
  const incluidos = (payload.files || []).filter(file => !file.excluded);
  const rutas = incluidos.map(file => file.path);
  const dicho = deducirOrigen(rutas, releaseNombre);
  const hallado = dicho ? null : await consultarOrigen?.(payload) || null;
  const valor = dicho || hallado?.origen || '';
  if (!valor) {
    return {
      ok: false,
      ayuda: hallado?.familia === 'web'
        ? 'el vídeo sale de streaming, pero no se sabe si es WEB-DL o WEBRip: elígelo a mano'
        : 'los archivos no dicen el origen y nadie lo conoce: elígelo a mano'
    };
  }
  const procesado = deducirProcesado(rutas, releaseNombre);
  const conOrigen = setTechnical(payload, 'source', valor);
  const listo = procesado && vacio(payload.technical?.processing) ? setTechnical(conOrigen, 'processing', procesado) : conOrigen;
  return { ok: true, valor: hallado ? `${valor} (${hallado.segun})` : valor, payload: listo };
}

/**
 * ¿Debe dejar de paginarse `/api/aportes` pronto?
 * Si ya leímos al menos 2 páginas seguidas sin ver ningún borrador activo,
 * no tiene sentido seguir pidiendo 38 páginas históricas en cada tanda.
 */
export function debeCortarPaginacionBorradores(paginasSinBorradores, { pagina = 1, maxSeguidasVacias = 2 } = {}) {
  return pagina >= maxSeguidasVacias && paginasSinBorradores >= maxSeguidasVacias;
}

/** ¿Está un borrador en ventana de backoff (esperando antes de volver a intentar)? */
export function borradorEnBackoff(id, revision, cache) {
  if (!cache?.getRescateBorrador) return false;
  return Boolean(cache.getRescateBorrador(id, revision));
}

export { ESPANOL, sinVariante, clasificaIdiomas, episodesOf };
