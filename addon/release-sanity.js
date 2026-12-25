/**
 * Lo que contiene el título pero no es la película: libros y audiolibros, un
 * episodio de otro documental, o torrents falsos.
 *
 * Solo se descarta con una prueba clara. Ante la duda se deja pasar, y lo que un
 * proveedor ya comprobó (por IMDb, por ejemplo) ni se mira.
 */
import { comparableTitle } from './common.js';

const VIDEO = /(?<![a-z0-9])(?:\d{3,4}[pi]|4k|uhd|hdr|web(?:[\s._-]?(?:dl|rip))?|blu[\s._-]?ray|b[dr][\s._-]?(?:rip|remux)|remux|(?:p|full)?dvd(?:[\s._-]?(?:rip|scr|r|5|9))?|full[\s._-]?hd|hd(?:tv|rip|cam|ts)?|(?:tv|vhs)[\s._-]?rip|cam(?:rip)?|telesync|[xh][\s.]?26[45]|hevc|avc|xvid|divx|mkv|avi|mp4|m4v|m2ts|wmv|latino|latam|latin|castellano|castilian|castiliano|castizo|ib[eé]rico|peninsular|neutro|español|espanol|spanish|dual(?:[\s._-]*(?:lat(?:ino|am|in)?|la|mx|419|neutro|cast(?:ellano|iliano|izo)?|cas|esp(?:a|anol)?|spa|es))?|esp|spa|es[\s._-]+(?:419|es|mx|la)|vose?|dublado|legendado|ita|french|vostfr|truefrench|german|sub(?:s|bed|titulad[ao])?)(?![a-z0-9])/i;
const OTRA_COSA = /(?<![a-z0-9])(?:audio[\s._-]?(?:book|libro)s?|e[\s._-]?books?|full[\s._-]?cast|unabridged|epub|mobi|azw3?|m4b|pdf|cb[rz]|mp3|flac|soundtrack|ost|original[\s._-]score|discography|fitgirl|ps[345]|xbox|nsw)(?![a-z0-9])/i;
const ANIO = /(?<!\d)(?:19|20)\d{2}(?!\d)/;
const FASCICULO = /(?<![a-z0-9])\d{1,2}\s?of\s?\d{1,2}(?![a-z0-9])/i;
// Lo que sí puede ir delante: un artículo («La vida es bella - …» también es el
// título traducido) o el estudio y la colección. Un autor no empieza así.
const PROPIO = /^(?:(?:the|a|an|el|la|los|las|un|una)(?: |$)|.*\b(?:marvels?|disneys?|pixars?|dreamworks|dc|netflix|hbo|amazon|coleccion|saga|trilogia|collection|trilogy|pelicula|movie|film)\b)/;

const MB = 1024 * 1024;
// Por debajo no cabe ni una copia de móvil: 1 MB por minuto son 0,14 Mbps.
const MIN_MB_POR_MINUTO = 1;
// Sin duración conocida solo se descarta lo que no llega ni a tráiler.
const MIN_MB = 10;
// Unos pocos KB son un dato mal leído, no un tamaño.
const SIN_DATO_MB = 0.1;

/** Minutos de «142 min» o «2h 22min», o 0. */
export function minutosDe(duracion) {
  const texto = String(duracion ?? '');
  const horas = Number(texto.match(/(\d+)\s*h/i)?.[1]) || 0;
  const minutos = Number(texto.match(/(\d+)\s*m/i)?.[1] ?? (horas ? 0 : texto.match(/^\s*(\d+)\s*$/)?.[1])) || 0;
  return horas * 60 + minutos;
}

/** ¿El release de una película contiene su título pero es otra cosa? `idiomas`: los que declara la fuente. */
export function noEsLaPelicula(nombre, bytes, titulo, duracion, idiomas = '') {
  const megas = Number(bytes) / MB;
  if (megas > SIN_DATO_MB && megas < (minutosDe(duracion) * MIN_MB_POR_MINUTO || MIN_MB)) return true;
  const buscado = comparableTitle(titulo);
  // Etiquetas de delante («[Grupo] Título», «www.sitio.com - Título») fuera.
  const limpio = comparableTitle(String(nombre || '').replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').replace(/^\s*(?:www\.)?[\w-]+\.(?:com|net|org|to|tv|re|mx|ms)\s*[-_|]+\s*/i, ''));
  const donde = ` ${limpio} `.indexOf(` ${buscado} `);
  if (!buscado || donde < 0) return false;
  const antes = limpio.slice(0, donde).trim();
  if (antes && FASCICULO.test(antes)) return true;
  const resto = `${antes} ${limpio.slice(donde + buscado.length)}`;
  if (VIDEO.test(resto) || idiomas) return false;
  if (OTRA_COSA.test(resto)) return true;
  // «San Agustín - La ciudad de Dios»: un nombre delante y nada que hable de vídeo ni de año.
  return Boolean(antes) && !PROPIO.test(antes) && !ANIO.test(resto);
}

// Detrás del título, estas palabras dicen que el torrent trae varias películas.
// «Criterion Collection» no: la palabra tiene que ir pegada al título.
const LOTE = /^(?:(?:the|la|el|complete|completa|full|ultimate|movies?|films?|peliculas?|\d{1,2}) )*(?:trilog|tetralog|quadrilog|quadrolog|pentalog|hexalog|heptalog|octalog|duolog|dilog|antholog|antolog|collection|coleccion|saga|box ?set|pack)[a-z]*(?: |$)/;
const NUMERADAS = /^(?:(?:parts?|movies?|films?|peliculas?) )?1 (?:(?:to|al?|and|y|e) )?[2-9](?: |$)/;
const RANGO = /(?<!\d)((?:19|20)\d{2})\s*[-–~]\s*((?:19|20)\d{2})(?!\d)/;

/**
 * ¿Trae varias películas («The Matrix 1-4 Pack 1999-2021»)? Sin saber cuál es el
 * archivo, Stremio abre el mayor, que suele ser otra.
 */
export function esPackDePeliculas(nombre, titulo) {
  const [rango, desde, hasta] = String(nombre || '').match(RANGO) || [];
  if (rango && Number(desde) < Number(hasta) && !String(titulo || '').includes(rango)) return true;
  const limpio = comparableTitle(nombre);
  const buscado = comparableTitle(titulo);
  const donde = ` ${limpio} `.indexOf(` ${buscado} `);
  if (!buscado || donde < 0) return false;
  const resto = limpio.slice(donde + buscado.length).trim();
  return LOTE.test(resto) || NUMERADAS.test(resto);
}

/**
 * Hashes de una serie de falsos: el mismo tamaño exacto anunciado en tres idiomas
 * o más. Dos doblajes nunca pesan lo mismo. Desde 1 GB no se mira, porque muchos
 * sitios redondean a 10 MB y ahí sí coinciden copias distintas.
 *
 * @param {Array<{infoHash:string, bytes:number, idiomas:string[]}>} releases
 */
export function copiasFalsas(releases) {
  const porTamano = new Map();
  for (const release of releases) {
    if (!(release.bytes > 50 * MB && release.bytes < 1024 * MB)) continue;
    if (!porTamano.has(release.bytes)) porTamano.set(release.bytes, []);
    porTamano.get(release.bytes).push(release);
  }
  const falsas = new Set();
  for (const grupo of porTamano.values()) {
    const idiomas = new Set(grupo.filter(item => item.idiomas.length === 1 && item.idiomas[0] !== 'unknown').map(item => item.idiomas[0]));
    if (idiomas.size >= 3) for (const { infoHash } of grupo) falsas.add(infoHash);
  }
  return falsas;
}
