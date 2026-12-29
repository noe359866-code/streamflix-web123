/**
 * Vocabulario técnico y degradación controlada de `technical`.
 *
 * El sitio valida cada campo contra listas cerradas: cuando el valor no está en
 * su vocabulario responde `400` con «<campo>: selecciona un valor normalizado
 * válido» y el aporte se pierde. El bot rellenaba `video_codec`, `dynamic_range`,
 * `container` y los datos de audio con sus propias marcas cuando el sitio no las
 * leía (`DV.HDR10+`, `HDR`, `HLG`, `XviD`, `x265`…): de ahí los 400 de
 * `dynamic_range` y `video_codec` del 29-dic-2026.
 *
 * Reglas:
 *   1. Lo que leyó el sitio manda y no se toca (viene de `technical_labels`).
 *   2. Nuestra marca solo se manda si se traduce a un valor estándar inequívoco.
 *   3. Lo ambiguo va como `unknown` y se informa: mejor un hueco declarado que un
 *      400 que tira el aporte entero.
 *   4. Si el sitio rechaza un campo de todos modos, se rebaja a `unknown` y se
 *      veta para el resto de la tanda (`vetosDelSitio`): un 400 enseña al bot.
 */

/** Valores que se mandan tal cual. Todo lo demás se rebaja a `unknown`. */
export const VALORES_TECNICOS = Object.freeze({
  video_codec: ['HEVC', 'AVC', 'AV1', 'VP9'],
  dynamic_range: ['SDR', 'HDR10', 'HDR10+', 'Dolby Vision'],
  container: ['MKV', 'MP4', 'AVI', 'TS', 'M2TS', 'WEBM', 'MOV'],
  audio_format: ['AAC', 'AC3', 'EAC3', 'DTS', 'TrueHD', 'FLAC', 'Opus', 'MP3', 'Vorbis'],
  audio_channels: ['1.0', '2.0', '5.1', '7.1']
});
export const BIT_DEPTHS = Object.freeze([8, 10, 12]);
export const CAMPOS_TECNICOS = Object.freeze([
  'resolution', 'source', 'processing', 'video_codec', 'dynamic_range', 'container', 'bit_depth'
]);

// Marcas propias → valor estándar. Solo entradas inequívocas: `x265` es HEVC y
// `x264` es AVC, pero `DV.HDR10+` (dos rangos a la vez), `HDR` a secas o `HLG`
// no tienen un equivalente garantizado en el vocabulario del sitio.
const TRADUCCIONES = Object.freeze({
  video_codec: {
    hevc: 'HEVC', h265: 'HEVC', 'h.265': 'HEVC', x265: 'HEVC',
    avc: 'AVC', h264: 'AVC', 'h.264': 'AVC', x264: 'AVC',
    av1: 'AV1', vp9: 'VP9'
  },
  dynamic_range: {
    sdr: 'SDR', hdr10: 'HDR10', 'hdr10+': 'HDR10+', dv: 'Dolby Vision', dovi: 'Dolby Vision',
    'dolby vision': 'Dolby Vision', 'dolbyvision': 'Dolby Vision'
  },
  container: { mkv: 'MKV', mp4: 'MP4', m4v: 'MP4', avi: 'AVI', ts: 'TS', m2ts: 'M2TS', webm: 'WEBM', mov: 'MOV' },
  audio_format: {
    aac: 'AAC', ac3: 'AC3', eac3: 'EAC3', ddp: 'EAC3', 'dd+': 'EAC3', dts: 'DTS',
    truehd: 'TrueHD', 'true hd': 'TrueHD', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis'
  },
  audio_channels: { '1': '1.0', '1.0': '1.0', mono: '1.0', '2': '2.0', '2.0': '2.0', stereo: '2.0', '5.1': '5.1', '6': '5.1', '7.1': '7.1', '8': '7.1' }
});

const normalizarTexto = valor => String(valor ?? '').trim().replace(/\s+/g, ' ');
const clave = valor => normalizarTexto(valor).toLowerCase();

/** Valor estándar para `campo`, o `null` si no hay uno inequívoco. */
export function normalizarValor(campo, valor) {
  if (campo === 'bit_depth') {
    const n = Number(valor);
    return BIT_DEPTHS.includes(n) ? n : null;
  }
  const permitidos = VALORES_TECNICOS[campo];
  if (!permitidos) return null;
  const texto = normalizarTexto(valor);
  if (!texto) return null;
  const directo = permitidos.find(item => item.toLowerCase() === texto.toLowerCase());
  if (directo) return directo;
  const traducido = TRADUCCIONES[campo]?.[clave(texto)];
  return traducido && permitidos.includes(traducido) ? traducido : null;
}

/**
 * Deja `technical` con valores que el sitio acepta. Devuelve `{ technical,
 * rebajados }`, donde `rebajados` dice qué campo se cambió y qué se iba a mandar
 * (para el informe; el valor original no se pierde de vista).
 */
export function normalizarTecnica(technical = {}) {
  const salida = { ...technical };
  const rebajados = [];
  for (const campo of CAMPOS_TECNICOS) {
    const valor = salida[campo];
    if (campo === 'bit_depth') {
      if (valor === null || valor === undefined || valor === '') continue;
      const normal = normalizarValor('bit_depth', valor);
      if (normal === null) {
        rebajados.push({ campo, antes: valor });
        salida[campo] = null;
      } else {
        salida[campo] = normal;
      }
      continue;
    }
    const texto = normalizarTexto(valor);
    if (!texto || texto.toLowerCase() === 'unknown') continue;
    // Resolución, origen y procesado son listas documentadas: su vocabulario lo
    // pone `addon/umbra-release.js` y no se reescribe aquí.
    if (!VALORES_TECNICOS[campo]) continue;
    const normal = normalizarValor(campo, texto);
    if (normal === null) {
      rebajados.push({ campo, antes: texto });
      salida[campo] = 'unknown';
    } else {
      salida[campo] = normal;
    }
  }
  if (Array.isArray(salida.audio)) {
    salida.audio = salida.audio.map(pista => {
      if (!pista || typeof pista !== 'object') return pista;
      const siguiente = { ...pista };
      for (const campo of ['format', 'channels']) {
        const texto = normalizarTexto(siguiente[campo]);
        if (!texto || texto.toLowerCase() === 'unknown') continue;
        const normal = normalizarValor(campo === 'format' ? 'audio_format' : 'audio_channels', texto);
        if (normal === null) {
          rebajados.push({ campo: `audio.${campo}`, antes: texto });
          siguiente[campo] = 'unknown';
        } else {
          siguiente[campo] = normal;
        }
      }
      return siguiente;
    });
  }
  return { technical: salida, rebajados };
}

/** Etiquetas con las que el sitio nombra cada campo en sus errores. */
const ETIQUETAS = Object.freeze({
  resolucion: 'resolution', resolución: 'resolution',
  origen: 'source', fuente: 'source',
  procesado: 'processing', procesamiento: 'processing',
  codec: 'video_codec', códec: 'video_codec', 'video codec': 'video_codec',
  'rango dinamico': 'dynamic_range', 'rango dinámico': 'dynamic_range', hdr: 'dynamic_range',
  contenedor: 'container',
  'profundidad de bits': 'bit_depth', 'bit depth': 'bit_depth',
  idioma: 'audio', audio: 'audio', idiomas: 'audio', pistas: 'audio'
});

const CAMPOS_EN_INGLES = new Set([...CAMPOS_TECNICOS, 'audio', 'format', 'channels']);

/**
 * Campos que el sitio marcó como inválidos en un `400`/`422`. Lee el mensaje y el
 * cuerpo del error: `"dynamic_range": ["selecciona un valor normalizado válido"]`,
 * `dynamic_range: selecciona un valor normalizado válido`, `{"errors": {...}}`.
 */
export function camposRechazados(error) {
  const textos = [];
  const empujar = valor => {
    if (typeof valor === 'string' && valor) textos.push(valor);
    else if (valor && typeof valor === 'object') {
      try { textos.push(JSON.stringify(valor)); } catch { /* cuerpos circulares: se ignoran */ }
    }
  };
  empujar(error?.message);
  empujar(error?.serverMessage);
  empujar(error?.data);
  empujar(error?.body);
  empujar(error?.details);
  const encontrados = new Set();
  for (const texto of textos) {
    // `campo: mensaje` o `"campo": ["mensaje"]`
    // `·` y `;` separan campos en los mensajes del sitio: no forman parte del valor.
    for (const match of texto.matchAll(/([A-Za-zÁÉÍÓÚáéíóú_][\w.\sÁÉÍÓÚáéíóú]{0,40}?)\s*"?\s*:\s*"?(?:\[)?"?([^"\]\n·;|]{0,160})/g)) {
      const etiqueta = match[1].trim().replace(/^["']|["']$/g, '');
      const mensaje = match[2] || '';
      const campo = CAMPOS_EN_INGLES.has(etiqueta) ? etiqueta : ETIQUETAS[clave(etiqueta)];
      if (!campo) continue;
      // Solo cuenta si el mensaje habla de valor no válido o de campo obligatorio.
      if (/normaliz|v[aá]lid|inv[aá]lid|obligator|requerid|selecciona|required|invalid/i.test(mensaje)) encontrados.add(campo);
    }
  }
  // Último recurso: el nombre del campo suelto junto a la fórmula del sitio.
  if (!encontrados.size && /selecciona un valor normalizado/i.test(textos.join(' '))) {
    for (const campo of CAMPOS_EN_INGLES) {
      if (textos.some(texto => new RegExp(`(^|[^\\w])${campo}([^\\w]|$)`, 'i').test(texto))) encontrados.add(campo);
    }
  }
  return [...encontrados];
}

/** Rebaja a `unknown` (o `null` en `bit_depth`) los campos indicados. */
export function rebajarCampos(technical = {}, campos = []) {
  const salida = { ...technical };
  const rebajados = [];
  for (const campo of campos) {
    if (campo === 'audio') {
      if (!Array.isArray(salida.audio) || !salida.audio.length) continue;
      rebajados.push({ campo: 'audio', antes: salida.audio.map(pista => pista?.language).filter(Boolean).join(',') });
      salida.audio = salida.audio.map(pista => ({ ...pista, language: pista?.language && pista.language !== 'unknown' ? pista.language : 'unknown', format: 'unknown', channels: 'unknown' }));
      continue;
    }
    if (campo === 'bit_depth') {
      if (salida.bit_depth === null || salida.bit_depth === undefined) continue;
      rebajados.push({ campo, antes: salida.bit_depth });
      salida.bit_depth = null;
      continue;
    }
    if (!CAMPOS_TECNICOS.includes(campo)) continue;
    const antes = normalizarTexto(salida[campo]);
    if (!antes || antes.toLowerCase() === 'unknown') continue;
    rebajados.push({ campo, antes });
    salida[campo] = 'unknown';
  }
  return { technical: salida, rebajados };
}

// Vetos por proceso: lo que el sitio rechazó se deja de mandar hasta la próxima
// ejecución, en vez de gastar un 400 por título durante toda la tanda.
const VETOS = new Set();

export function vetarCampos(campos = []) {
  for (const campo of campos) if (campo) VETOS.add(campo);
  return [...VETOS];
}

export function vetosDelSitio() {
  return [...VETOS];
}

export function limpiarVetos() {
  VETOS.clear();
}

/** Aplica los vetos aprendidos: esos campos van siempre como `unknown`. */
export function aplicarVetos(technical = {}) {
  if (!VETOS.size) return { technical, rebajados: [] };
  return rebajarCampos(technical, [...VETOS]);
}

/**
 * Prepara `technical` para el sitio: normaliza, aplica vetos y avisa de lo que se
 * queda sin declarar. `conservar` son los campos que leyó el sitio
 * (`technical_labels`) y por tanto no se cuestionan.
 */
export function prepararTecnica(technical = {}, { conservar = [] } = {}) {
  const protegidos = new Set(conservar.filter(Boolean));
  const normalizada = normalizarTecnica(technical);
  const rebajados = normalizada.rebajados.filter(item => !protegidos.has(item.campo));
  let salida = normalizada.technical;
  // Lo que leyó el sitio se devuelve tal cual venía.
  for (const campo of protegidos) {
    if (technical[campo] !== undefined) salida[campo] = technical[campo];
  }
  const vetada = aplicarVetos(salida);
  salida = vetada.technical;
  return {
    technical: salida,
    rebajados: [...rebajados, ...vetada.rebajados.filter(item => !protegidos.has(item.campo))]
  };
}
