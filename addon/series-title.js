/**
 * ¿Un release es de la serie pedida o de otra que solo contiene su título?
 * «Dragon Ball Super S01E60» casa por texto con «Dragon Ball», 1x60.
 */
import { comparableTitle } from './common.js';
import { normalizeSeasonWords } from './episodes.js';

// Lo que puede seguir al título de una serie sin ser parte de otro título.
const TRAS_TITULO = /^(?:\d{2,4}[pi]?|\d{1,2}x\d+|[st]\d{1,3}(?:[ec]\d+)?|(?:temporada|season|temp|serie|series|cap|capitulo|episodio|episode|ep|e)s?\d*|completa|complete|latino|castellano|espanol|spanish|dual|multi|audio|lat|cast|esp|web|webdl|webrip|hdtv|bluray|bdrip|brrip|bdremux|remux|dvd|dvdrip|hdrip|microhd|4k|uhd|hdr|sd|hd|fullhd|x26[45]|h26[45]|hevc|proper|repack)$/;
// En el buscador hay releases de todo el mundo: temporada en otros idiomas, el
// idioma antes del episodio y el país que distingue dos versiones de una serie.
const TRAS_TITULO_MUNDO = /^(?:us|usa|uk|gb|au|ca|nz|saison|staffel|stagione|sezon|sezona|seizoen|serija|seria|sasong|kausi|integrale|vol|volume|part|parte|partie|book|libro|disc|batch|tv|ova|uncut|uncensored|extended|remastered|dubbed|subbed|vostfr|truefrench|french|vff|german|deutsch|italian|ita|eng|english|rus|russian|hindi|tamil|telugu|korean|japanese|polish|pl|portuguese|dublado|legendado|nordic|swedish|danish|norwegian|dutch|flemish|sub|subs|amzn|nf|dsnp|hulu|hmax|max|atvp|pcok|10bit|avc|av1|internal|limited)$/;
const ARTICULOS = new Set(['the', 'a', 'an', 'el', 'la', 'los', 'las', 'marvel', 'marvels', 'marvel s']);
const ARTICULOS_MUNDO = new Set([...ARTICULOS, 'serie', 'series', 'tv', 'anime', 'le', 'les', 'il', 'die', 'der', 'das', 'dc', 'dc s', 'dcs', 'bbc', 'star wars']);
// Los corchetes del principio son el grupo o la web, no el título.
const PREFIJO = /^(?:\s*(?:\[[^\]]*\]|(?:www\.)?[\w-]+\.(?:com|net|org|to|mx|cat|lat)\s+-\s+))+/i;
// Lo que separa el título de su traducción: «La casa de papel (Money Heist)».
const SEPARADOR = /[()[\]{}|/]|\s[-–—]\s|(?<![\p{L}\p{N}])a\.?k\.?a(?![\p{L}\p{N}])/iu;

function sobra(texto, buscado, siguientes, previos) {
  const nombre = comparableTitle(texto);
  const donde = ` ${nombre} `.indexOf(` ${buscado} `);
  if (donde < 0) return null;
  const antes = nombre.slice(0, donde).trim();
  const despues = nombre.slice(donde + buscado.length).trim().split(' ')[0];
  return Boolean((antes && !previos.has(antes)) || (despues && !siguientes(despues)));
}

/**
 * Para aportar: a la menor palabra de más, es otra serie. Si el título no aparece
 * (viene traducido), no se puede decir.
 */
export function otraSerie(release, titulo) {
  const buscado = comparableTitle(titulo);
  const nombre = normalizeSeasonWords(String(release || '').replace(PREFIJO, ''));
  return Boolean(buscado) && sobra(nombre, buscado, palabra => TRAS_TITULO.test(palabra), ARTICULOS) === true;
}

/**
 * Para mostrar: solo si la palabra de más va pegada al título. Con una traducción
 * separada, otro idioma o un país delante del episodio, se queda.
 */
export function pareceOtraSerie(release, titulo) {
  const buscado = comparableTitle(titulo);
  if (!buscado) return false;
  const vale = palabra => TRAS_TITULO.test(palabra) || TRAS_TITULO_MUNDO.test(palabra) || !/^[a-z]/.test(palabra);
  const partes = normalizeSeasonWords(String(release || '').replace(PREFIJO, '')).split(SEPARADOR)
    .map(parte => sobra(parte, buscado, vale, ARTICULOS_MUNDO)).filter(valor => valor !== null);
  return partes.length > 0 && partes.every(Boolean);
}

/** Años que dice el nombre fuera del título. */
export function aniosDe(release, titulo) {
  const deTitulo = new Set(comparableTitle(titulo).split(' '));
  return (String(release || '').match(/(?<!\d)(?:19|20)\d{2}(?![\dpi])/g) || []).filter(anio => !deTitulo.has(anio)).map(Number);
}

/**
 * ¿Dice un año que no es el de la serie ni el del episodio? Es otra versión con el
 * mismo nombre: «One Piece S01E05 2023» no es el anime de 1999.
 */
export function otroAnio(release, titulo, anioSerie, anioEpisodio) {
  if (!anioSerie || !anioEpisodio) return false;
  const anios = aniosDe(release, titulo);
  return anios.length > 0 && !anios.some(anio => [anioSerie, anioEpisodio].some(otro => Math.abs(anio - otro) <= 1));
}
