/**
 * Lo que dice el nombre de un release: de dónde sale el vídeo (Blu-ray, WEB-DL,
 * HDTV…), si está recodificado y qué episodios contiene.
 *
 * Son funciones puras. Cuando el nombre no lo dice, o se contradice, la respuesta
 * es vacía: declarar un origen o un episodio inventado es peor que no aportar.
 */
import { comparableTitle } from './common.js';
import { normalizeSeasonWords } from './episodes.js';

/**
 * Valores que admite UMBRA en `technical.source`, leídos de su asistente
 * (`visualChoices` en `/static/community.js`), con lo que significa cada uno:
 * WEB-DL «descargado de un servicio de streaming», WEBRip «capturado o convertido
 * desde streaming», Blu-ray y DVD «extraído de un disco», HDTV «grabado de una
 * emisión de televisión» y Other «una fuente distinta de las anteriores».
 */
export const ORIGENES = ['WEB-DL', 'WEBRip', 'Blu-ray', 'HDTV', 'DVD', 'Other'];

const token = (cuerpo, flags = 'i') => new RegExp(`(?<![a-z0-9])(?:${cuerpo})(?![a-z0-9])`, flags);
const SEP = '[\\s._-]?';
const PATRONES_ORIGEN = [
  ['WEB-DL', token(`web${SEP}dl`)],
  // «WEB-DLRip» parte de un WEB-DL, pero ya está convertido.
  ['WEBRip', token(`web${SEP}(?:dl${SEP})?rip|web${SEP}cap`)],
  // BRRip y BDRip son copias recodificadas de un Blu-ray: el origen es el disco.
  ['Blu-ray', token(`blue?${SEP}ray(?:${SEP}rip)?|b[dr]${SEP}rip|bd${SEP}remux|bdmv|bd(?:25|50|66|100)|uhd${SEP}bd`)],
  // «BD 1080p» o «[BD]», habitual en anime. En minúsculas podría ser cualquier cosa.
  ['Blu-ray', /(?<=[[(])BD(?=[\s._\-\])])|(?<![A-Za-z0-9])BD(?=[\s._-]*(?:2160|1080|720)p)/],
  ['HDTV', token(`hdtv(?:${SEP}rip)?|pdtv|dsr(?:ip)?|(?:sat|tv|dvb|dtv)${SEP}rip|dvb`)],
  ['DVD', token(`dvd(?:${SEP}(?:rip|r|5|9|remux))?`)],
  ['Other', token(`(?:hd${SEP})?cam${SEP}rip|hd${SEP}cam|hd${SEP}ts|tele${SEP}sync|hd${SEP}tc|tele${SEP}cine|(?:dvd|bd|web)?${SEP}scr(?:eener)?|vhs(?:${SEP}rip)?|laser${SEP}disc|workprint`)],
  // «Cam» también es una película: solo cuenta en mayúsculas y detrás de algo.
  ['Other', /(?<=[\s._\-[(])CAM(?![A-Za-z0-9])/]
];
// En los nombres de la scene, «WEB» a secas es un WEB-DL. Solo en mayúsculas y
// pegado a la resolución o al códec, para no confundirlo con «Charlotte's Web».
const WEB_SUELTO = /(?<=(?:2160|1080|720|576|480)[pi][\s._-]+(?:[A-Z0-9]{2,5}[\s._-]+)?)WEB(?![A-Za-z0-9])|(?<![A-Za-z0-9])WEB(?=[\s._-]+(?:[hx][\s._]?26[45]|HEVC|AVC)(?![a-z0-9]))|(?<=[[(])WEB(?=[\s._\-\])])/i;

const sinExtension = nombre => String(nombre || '').replace(/\.[a-z0-9]{2,4}$/i, match => (/^\.(?:mkv|mp4|m4v|avi|mov|wmv|webm|ts|m2ts|mts|mpg|mpeg|ogv|flv|vob|3gp|iso)$/i.test(match) ? '' : match));

// Grabado en una sala de cine, con cámara o con el audio de la sala.
const CINE = [
  token(`(?:hd${SEP})?cam${SEP}rip|hd${SEP}cam|hd${SEP}ts|tele${SEP}sync|hd${SEP}tc|tele${SEP}cine|(?:ts|cam)${SEP}scr(?:eener)?`),
  /(?<=[\s._\-[(])CAM(?![A-Za-z0-9])/,
  // «TS» a secas solo detrás del año o la resolución: también es una extensión.
  /(?<=(?:(?:19|20)\d{2}|\d{3,4}p)[\s._)\]-]{1,3}\[?)(?:TS|TC)(?![A-Za-z0-9])/
];

/** ¿Algún archivo o el nombre del torrent dicen que es una grabación de cine? */
export function esGrabacionDeCine(archivos = [], release = '') {
  return [release, ...archivos.flatMap(ruta => String(ruta || '').split('/'))].map(sinExtension).some(nombre => CINE.some(patron => patron.test(nombre)));
}

/** Orígenes que menciona un texto, sin repetir. */
function origenesEn(texto) {
  const nombre = sinExtension(texto);
  const hallados = new Set(PATRONES_ORIGEN.filter(([, patron]) => patron.test(nombre)).map(([origen]) => origen));
  const web = nombre.match(WEB_SUELTO);
  if (!hallados.size && web?.[0] === 'WEB') hallados.add('WEB-DL');
  return hallados;
}

/** Los del archivo; si no dice nada, los de la carpeta más cercana que lo diga. */
function origenesDeRuta(ruta) {
  for (const parte of String(ruta || '').split('/').reverse()) {
    const hallados = origenesEn(parte);
    if (hallados.size) return hallados;
  }
  return new Set();
}

/**
 * Origen técnico de un aporte, o `''` si no se puede saber. Manda lo que dicen
 * los archivos incluidos; el nombre del torrent completa a los que callan. Si
 * unos dicen Blu-ray y otros WEB-DL, no se elige ninguno.
 */
export function deducirOrigen(archivos = [], release = '') {
  const porArchivo = archivos.map(origenesDeRuta);
  const todos = new Set(porArchivo.flatMap(item => [...item]));
  if (!todos.size || porArchivo.some(item => !item.size)) {
    const delRelease = origenesEn(release);
    if (!delRelease.size) return '';
    for (const origen of delRelease) todos.add(origen);
  }
  return todos.size === 1 ? [...todos][0] : '';
}

/** Un valor escrito a mano («bluray», «web-dl») con la forma que admite UMBRA. */
export function normalizarOrigen(valor) {
  const texto = String(valor || '').trim();
  return ORIGENES.find(origen => origen.toLowerCase() === texto.toLowerCase()) || deducirOrigen([], texto) || texto;
}

/**
 * `REMUX` (vídeo del disco sin tocar) o `Encode` (recodificado), los dos valores
 * de `technical.processing`. Un WEB-DL no es ninguno de los dos salvo que lo diga.
 */
export function deducirProcesado(archivos = [], release = '') {
  const de = texto => {
    const nombre = sinExtension(texto);
    if (token(`(?:bd|dvd|web)?${SEP}remux`).test(nombre)) return 'REMUX';
    if (token(`(?:b[dr]|web|web${SEP}dl|dvd|hd|hdtv|tv|sat|dvb|blu${SEP}ray)${SEP}rip|micro${SEP}hd`).test(nombre)) return 'Encode';
    // x264/x265 son codificadores: un Blu-ray con esa marca está recodificado.
    return origenesEn(nombre).has('Blu-ray') && token('x26[45]').test(nombre) ? 'Encode' : '';
  };
  const valores = archivos.map(ruta => String(ruta || '').split('/').reverse().map(de).find(Boolean) || de(release));
  return valores.length && valores.every(valor => valor && valor === valores[0]) ? valores[0] : '';
}

// — Episodios —

const RESOLUCIONES = new Set([360, 480, 540, 576, 720, 1080, 1440, 2160, 4320]);
const EPISODIO = '(?:episodio|episode|cap[ií]tulo|cap|ep|e)';
const RE_SE = new RegExp(`(?<![a-z0-9])(?:temporada|season|temp|s|t)[^a-z0-9]{0,3}(\\d{1,2}|(?:19|20)\\d{2})[^a-z0-9]{0,6}(?:x[^a-z0-9]{0,3})?${EPISODIO}[^a-z0-9]{0,3}(\\d{1,4})(?!\\d)`, 'i');
const RE_X = /(?<![a-z0-9])(\d{1,2})x(\d{2,4})(?!\d|p)/i;
const RE_CAP = /(\[\s*)?(?<![a-z0-9])cap(?:[ií]tulo)?[\s._-]*(\d{3,4})(?:\s*[_-]\s*(\d{3,4}))?(?!\d)/i;
// «Season 1-4» o «T1 a T4» son varias temporadas; «S2 - 05» es la 2, episodio 5.
const VARIAS = '[-–~+&]\\d{1,2}(?!\\d)|\\s+[-–]\\s+\\d(?!\\d)|\\s*(?:[-–~+&,]|y|al?|to)\\s*(?:temporada|season|temp|[st])[\\s._-]*\\d|\\s+(?:y|al?|to|&|\\+)\\s*\\d{1,2}(?!\\d)';
const TEMPORADA = '(?<![a-z0-9])(?:(?:temporada|season|temp)[\\s._-]*(\\d{1,2})|[st](\\d{1,2}))(?![a-z0-9])';
const RE_TEMPORADA = new RegExp(TEMPORADA, 'i');
const RE_VARIAS = new RegExp(`${TEMPORADA}(?:${VARIAS})`, 'i');
const MAX_EPISODIOS = 50;

const validos = lista => (lista.length && lista.every(({ season, episode }) => season >= 0 && episode > 0) ? lista : null);

/** Episodios que siguen al primero: `E02`, `-E03`, `-03`, `-S01E03`, `x02`. */
function continuacion(season, primero, resto) {
  const episodios = [primero];
  let texto = resto;
  for (;;) {
    const ultimo = episodios.at(-1);
    const rango = texto.match(/^(?:[\s._]*[-~][\s._]*|\s+al?\s+)(?:s(\d{1,2})[\s._]*(?:e|ep)|(\d{1,2})x|e|ep)(\d{1,4})(?!\d|p)/i)
      // Un número suelto tiene que ir pegado: «S01E01 - 10 cosas» es el título.
      || texto.match(/^-()()(\d{1,3})(?![a-z0-9]|[\s._-]?bits?\b)/i);
    const pegado = rango ? null : texto.match(/^(?:[\s._+&]*|\s+y\s+)(?:s(\d{1,2})[\s._]*(?:e|ep)|(\d{1,2})x|e|ep|x)(\d{1,4})(?!\d|p)/i);
    if (!rango && !pegado) break;
    // Un archivo a caballo entre dos temporadas lo decide una persona.
    const otra = (rango || pegado)[1] || (rango || pegado)[2];
    if (otra && Number(otra) !== season) return [];
    if (rango) {
      const hasta = Number(rango[3]);
      if (hasta <= ultimo || hasta - ultimo >= MAX_EPISODIOS) break;
      for (let n = ultimo + 1; n <= hasta; n++) episodios.push(n);
    } else {
      const siguiente = Number(pegado[3]);
      if (siguiente <= ultimo) break;
      episodios.push(siguiente);
    }
    texto = texto.slice((rango || pegado)[0].length);
  }
  return episodios.map(episode => ({ season, episode }));
}

function temporadaDe(texto) {
  const match = RE_VARIAS.test(String(texto || '')) ? null : String(texto || '').match(RE_TEMPORADA);
  return match ? Number(match[1] ?? match[2]) : null;
}

/**
 * Temporada y episodio dichos juntos: `S01E02`, `1x02`, `T01XE01`, `[Cap.102]`.
 * `existe(temporada, episodio)` consulta el catálogo de la ficha, si se tiene.
 */
function explicitos(texto, temporada = null, existe = null) {
  const cap = texto.match(RE_CAP);
  if (cap) {
    // «Cap.102» es 1x02 en las webs españolas. Sin corchetes ni temporada que lo
    // confirme podría ser el capítulo 102 de una telenovela.
    const season = Math.floor(Number(cap[2]) / 100);
    const desde = Number(cap[2]) % 100;
    const hasta = cap[3] ? Number(cap[3]) % 100 : desde;
    const mismaTemporada = !cap[3] || Math.floor(Number(cap[3]) / 100) === season;
    // En una telenovela, «Temporada 1/Capítulo 120» es el 120 y no el 1x20: si la
    // temporada tiene ese episodio, manda. Entre corchetes valdrían los dos.
    if (temporada !== null && !cap[3] && existe?.(temporada, Number(cap[2]))) {
      return cap[1] && temporada === season && existe(season, desde) ? [] : [{ season: temporada, episode: Number(cap[2]) }];
    }
    if (season > 0 && desde > 0 && hasta >= desde && mismaTemporada && (temporada === null ? cap[1] : temporada === season)) {
      return Array.from({ length: hasta - desde + 1 }, (_, i) => ({ season, episode: desde + i }));
    }
  }
  for (const patron of [RE_SE, RE_X]) {
    const match = texto.match(patron);
    if (!match) continue;
    const lista = continuacion(Number(match[1]), Number(match[2]), texto.slice(match.index + match[0].length));
    return validos(lista) || [];
  }
  return null;
}

/** Episodios cuando la temporada va aparte: «Ep 05», «- 05», «05. Título», «E05-E06». */
function sueltos(nombre, temporada, deCarpeta) {
  const match = nombre.match(new RegExp(`(?<![a-z0-9])${EPISODIO}[\\s._-]*(\\d{1,3})(?!\\d)`, 'i'))
    || nombre.match(/[\s._]-[\s._]*(\d{1,3})(?:v\d)?(?=[\s._[(]|$)/i)
    || nombre.match(/^(\d{1,2})(?=\s*-\s|\.\s|-\d{1,2}$|$)/)
    // «Temporada 1/01 Piloto»: el número abre el nombre dentro de su carpeta.
    || (deCarpeta && nombre.match(/^(\d{2})(?=[\s._]+\p{L})/u));
  const numero = Number(match?.[1]);
  if (numero > 0 && !RESOLUCIONES.has(numero)) return continuacion(temporada, numero, nombre.slice(match.index + match[0].length));
  // «Temporada 12/1205» y «Temporada 1/Serie 105»: las primeras cifras la repiten.
  const junto = deCarpeta && Number(sinEtiquetas(nombre).match(/^(\d{3,4})(?=$|[\s._-])|[\s._-](\d{3,4})$/)?.slice(1).find(Boolean));
  return junto && !RESOLUCIONES.has(junto) && Math.floor(junto / 100) === temporada && junto % 100 ? [{ season: temporada, episode: junto % 100 }] : [];
}

/** El nombre sin `[1080p]`, `(2020)` ni la calidad y lo que la sigue. */
const sinEtiquetas = nombre => nombre.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[\s._-]+(?:\d{3,4}[pi]|4k|web|hdtv|bluray|dvd)(?![a-z0-9]).*$/i, '').replace(/^[\s._-]+|[\s._-]+$/g, '');

/**
 * Episodios que contiene un archivo según su nombre y sus carpetas; `[]` si no lo
 * dice. El nombre del archivo manda sobre el de la carpeta: en un pack
 * «Serie S01E01-E10/Serie S01E03.mkv» el archivo es el 3.
 */
export function episodesOf(path, { existe = null } = {}) {
  const partes = String(path || '').split('/').map(normalizeSeasonWords);
  const nombre = sinExtension(partes.pop());
  const carpetas = partes.reverse();
  const propia = temporadaDe(nombre);
  const temporada = propia ?? carpetas.map(temporadaDe).find(valor => valor !== null) ?? null;
  const propios = explicitos(nombre, temporada, existe);
  if (propios) return propios;
  if (temporada !== null) {
    const episodios = sueltos(nombre, temporada, propia === null);
    if (episodios.length) return episodios;
  }
  // «Serie.S01E01/abc.mkv»: vale la carpeta si nombra un episodio y no un rango.
  const deCarpeta = carpetas.map(carpeta => explicitos(carpeta)).find(Boolean) || [];
  return deCarpeta.length === 1 ? deCarpeta : [];
}

/** Primer episodio del archivo, si lo declara. */
export function episodeOf(path) {
  return episodesOf(path)[0] || null;
}

const ABSOLUTE_PATTERNS = [
  /[\s._-]-[\s._-]*(\d{1,4})(?:v\d)?(?:[\s._[]|$)/,
  // `[Cap.120]` no: entre corchetes suele ser el 1x20.
  /(?<![a-z0-9]|\[\s*(?=cap))(?:e|ep|episodio|episode|cap|cap[ií]tulo)[\s._-]{0,2}(\d{1,4})(?:v\d)?(?![a-z0-9])/i,
  /\[(\d{1,4})(?:v\d)?\]/,
  /#(\d{1,4})(?![a-z0-9])/
];
const numeroValido = value => (Number.isSafeInteger(value) && value >= 1 && value <= 1899 && !RESOLUCIONES.has(value) ? value : null);

/**
 * Episodio por numeración absoluta (`Anime - 05`, `[Subs] Serie 012`, `EP5`).
 * Es lo habitual en anime, donde no hay temporada en el nombre. Se descartan
 * años y resoluciones para no confundir `(2001)` o `1080p` con un capítulo.
 */
export function absoluteEpisodeOf(path) {
  const name = String(path || '').split('/').at(-1) || '';
  for (const pattern of ABSOLUTE_PATTERNS) {
    const match = name.match(pattern);
    if (!match) continue;
    const value = numeroValido(Number(match[1]));
    if (value) return value;
  }
  return null;
}

/**
 * Numeración de un pack sin otra marca que el número: `05.mkv`, `Naruto 012`,
 * `One Piece 1085 [1080p]`, `2de4`. Un número suelto también puede ser del título
 * («Station 19»), así que solo vale si cada archivo tiene el suyo.
 * Devuelve `Map{ ruta => número }`, vacío si no se cumple.
 */
export function bareEpisodesOf(paths) {
  const numeros = new Map();
  if (paths.length < 2) return numeros;
  for (const path of paths) {
    const nombre = sinEtiquetas(sinExtension(String(path || '').split('/').at(-1) || ''));
    const match = nombre.match(/(?:^|[\s._-])(\d{1,2})\s?de\s?\d{1,2}(?![a-z0-9])/i) || nombre.match(/^(\d{2,4})(?=$|[\s._-])/) || nombre.match(/[\s._-](\d{2,4})$/);
    const numero = numeroValido(Number(match?.[1]));
    if (!numero || [...numeros.values()].includes(numero)) return new Map();
    numeros.set(path, numero);
  }
  return numeros;
}

// — ¿Es esa serie? —

// Lo que puede seguir al título de una serie sin ser parte de otro título.
const TRAS_TITULO = /^(?:\d{2,4}[pi]?|\d{1,2}x\d+|[st]\d{1,2}(?:[ec]\d+)?|(?:temporada|season|temp|serie|series|cap|capitulo|episodio|episode|ep|e)s?\d*|completa|complete|latino|castellano|espanol|spanish|dual|multi|audio|lat|cast|esp|web|webdl|webrip|hdtv|bluray|bdrip|brrip|bdremux|remux|dvd|dvdrip|hdrip|microhd|4k|uhd|hdr|sd|hd|fullhd|x26[45]|h26[45]|hevc|proper|repack)$/;
const ARTICULOS = new Set(['the', 'a', 'an', 'el', 'la', 'los', 'las', 'marvel', 'marvels', 'marvel s']);

/**
 * ¿El release es de otra serie que solo contiene este título? «Dragon Ball Super
 * S01E60» no es «Dragon Ball», ni «Fear the Walking Dead» es «The Walking Dead».
 * Si el título no aparece (viene traducido), no se puede decir.
 */
export function otraSerie(release, titulo) {
  const buscado = comparableTitle(titulo);
  // Los corchetes del principio son el grupo o la web, no el título.
  const nombre = comparableTitle(normalizeSeasonWords(String(release || '').replace(/^(?:\s*(?:\[[^\]]*\]|(?:www\.)?[\w-]+\.(?:com|net|org|to|mx|cat|lat)\s+-\s+))+/i, '')));
  const donde = ` ${nombre} `.indexOf(` ${buscado} `);
  if (!buscado || donde < 0) return false;
  const antes = nombre.slice(0, donde).trim();
  const despues = nombre.slice(donde + buscado.length).trim().split(' ')[0];
  return Boolean((antes && !ARTICULOS.has(antes)) || (despues && !TRAS_TITULO.test(despues)));
}

/** Años que dice el nombre fuera del título. */
export function aniosDe(release, titulo) {
  const deTitulo = new Set(comparableTitle(titulo).split(' '));
  return (String(release || '').match(/(?<!\d)(?:19|20)\d{2}(?![\dpi])/g) || []).filter(anio => !deTitulo.has(anio)).map(Number);
}
