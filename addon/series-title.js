/**
 * ¿Un release es de la serie pedida o de otra que solo contiene su título?
 * «Dragon Ball Super S01E60» casa por texto con «Dragon Ball», 1x60.
 */
import { comparableTitle } from './common.js';
import { normalizeSeasonWords } from './episodes.js';

// Lo que puede seguir al título de una serie sin ser parte de otro título.
const TRAS_TITULO = /^(?:\d{2,4}[pi]?|\d{1,2}x\d+|[st]\d{1,3}(?:[ec]\d+|x\d+)?|(?:temporada|season|temp|serie|series|cap|capitulo|episodio|episode|ep|e)s?\d*|completa|complete|latino|latina|latam|latin|latinoamerican[oa]|latinoamerica|castellano|castilian|castiliano|castizo|iberico|peninsular|neutro|espanol|spanish|dual(?:[\s._-]?(?:lat(?:ino|am|in)?|la|mx|419|neutro|cast(?:ellano|ilian|iliano|izo)?|cas|esp(?:a|anol)?|spa|es))?|multi|audio|lat|cast|cas|esp|spa|es|espa|web|webdl|webrip|hdtv|bluray|bdrip|brrip|bdremux|remux|dvd|dvdrip|hdrip|microhd|4k|uhd|hdr|sd|hd|fullhd|x26[45]|h26[45]|hevc|proper|repack)$/;
// En el buscador hay releases de todo el mundo: temporada en otros idiomas, el
// idioma antes del episodio y el país que distingue dos versiones de una serie.
const TRAS_TITULO_MUNDO = /^(?:md|us|usa|uk|gb|au|ca|nz|saison|staffel|stagione|sezon|sezona|seizoen|serija|seria|sasong|kausi|integrale|vol|volume|part|parte|partie|book|libro|disc|batch|tv|ova|uncut|uncensored|extended|remastered|dubbed|subbed|vostfr|truefrench|french|vff|german|deutsch|italian|ita|eng|english|rus|russian|hindi|tamil|telugu|korean|japanese|polish|pl|portuguese|dublado|legendado|nordic|swedish|danish|norwegian|dutch|flemish|sub|subs|amzn|nf|dsnp|hulu|hmax|max|atvp|pcok|10bit|avc|av1|internal|limited|custom|swesub|nordicsubs)$/;
// «Dark WEB-DL» es «Dark»; «Dark Web Exposed» es otra serie. Detrás de «web» solo
// puede ir otro dato técnico.
const TRAS_WEB = /^(?:dl|dlrip|rip|cap|h|x|hdr\d*|dv|aac|ac3|eac3|ddp|dd|atmos|amzn|nf|dsnp|hulu|hmax|max|atvp|pcok|avc|av1|vp9|internal|[a-z]{0,4}\d.*)$/;
const ARTICULOS = new Set(['the', 'a', 'an', 'el', 'la', 'los', 'las', 'marvel', 'marvels', 'marvel s']);
const ARTICULOS_MUNDO = new Set([...ARTICULOS, 'serie', 'series', 'tv', 'anime', 'le', 'les', 'il', 'die', 'der', 'das', 'dc', 'dc s', 'dcs', 'dr', 'doctor', 'bbc', 'star wars']);
// «Www UIndex org The Simpsons»: la web que lo publicó, sin sus puntos.
const WEB = /(?:^www |(?:^| )[a-z0-9]+ (?:com|org|net|to|pl|tv|me|cc|ws|info|se)$)/;
// Los corchetes del principio son el grupo o la web, no el título.
const PREFIJO = /^(?:\s*(?:\[[^\]]*\]|(?:www\.)?[\w-]+\.(?:com|net|org|to|mx|cat|lat)\s+-\s+))+/i;
// Lo que separa el título de su traducción: «La casa de papel (Money Heist)».
const SEPARADOR = /[()[\]{}|/]|\s[-–—]\s|(?<![\p{L}\p{N}])a\.?k\.?a(?![\p{L}\p{N}])/iu;

function sobra(texto, buscado, siguientes, previos) {
  const nombre = comparableTitle(texto);
  const acolchado = ` ${nombre} `;
  // «The Office The Office S03E04»: vale la última vez que aparece el título.
  let donde = acolchado.indexOf(` ${buscado} `);
  if (donde < 0) return null;
  while (acolchado.startsWith(` ${buscado} `, donde + buscado.length + 1)) donde += buscado.length + 1;
  const antes = nombre.slice(0, donde).trim();
  const [despues, luego] = nombre.slice(donde + buscado.length).trim().split(' ');
  if (despues === 'web' && luego && !TRAS_WEB.test(luego) && !siguientes(luego)) return true;
  return Boolean((antes && !previos(antes)) || (despues && !siguientes(despues)));
}

/**
 * Para aportar: a la menor palabra de más, es otra serie. Si el título no aparece
 * (viene traducido), no se puede decir.
 */
export function otraSerie(release, titulo) {
  const buscado = comparableTitle(titulo);
  const nombre = normalizeSeasonWords(String(release || '').replace(PREFIJO, ''));
  return Boolean(buscado) && sobra(nombre, buscado, palabra => TRAS_TITULO.test(palabra), previo => ARTICULOS.has(previo)) === true;
}

/**
 * Para mostrar: solo si la palabra de más va pegada al título. Con una traducción
 * separada, otro idioma o un país delante del episodio, se queda.
 */
export function pareceOtraSerie(release, titulo) {
  const buscado = comparableTitle(titulo);
  if (!buscado) return false;
  const vale = palabra => TRAS_TITULO.test(palabra) || TRAS_TITULO_MUNDO.test(palabra) || !/^[a-z]/.test(palabra);
  const previo = palabras => ARTICULOS_MUNDO.has(palabras) || palabras === buscado || WEB.test(palabras);
  // «浴血黑帮.Peaky.Blinders»: un título en otro alfabeto delante es su traducción.
  const nombre = normalizeSeasonWords(String(release || '').replace(PREFIJO, '')).replace(/\bU[. ]S[. ]/g, 'US ').replace(/\bM[. ]D(?:[. ]|$)/g, 'MD ').replace(/[^\p{L}\p{N}\p{P}\p{Z}]|[^\0-\u024f]/gu, '|');
  const partes = nombre.split(SEPARADOR)
    .map(parte => sobra(parte, buscado, vale, previo)).filter(valor => valor !== null);
  return partes.length > 0 && partes.every(Boolean);
}

const PAISES = { us: 'united states', usa: 'united states', uk: 'united kingdom', gb: 'united kingdom', au: 'australia', nz: 'new zealand' };

/**
 * ¿El país pegado al título es el de otra versión? «The Office UK» no es la
 * estadounidense. Solo entre estos países, que es donde los releases lo ponen.
 */
export function otroPais(release, titulo, pais) {
  const suyo = String(pais || '').toLowerCase().replace(/\busa\b/, 'united states').replace(/\buk\b/, 'united kingdom');
  const buscado = comparableTitle(titulo);
  if (!buscado || !Object.values(PAISES).some(nombre => suyo.includes(nombre))) return false;
  const nombre = ` ${comparableTitle(String(release || '').replace(/\bU[. ]([SK])\b/g, 'U$1'))} `;
  const donde = nombre.indexOf(` ${buscado} `);
  const dicho = donde < 0 ? null : PAISES[nombre.slice(donde + buscado.length + 2).split(' ')[0]];
  return Boolean(dicho) && !suyo.includes(dicho);
}

/** Años que dice el nombre fuera del título. */
export function aniosDe(release, titulo) {
  const deTitulo = new Set(comparableTitle(titulo).split(' '));
  // «ITA-maurizio1992» es una persona, no un año.
  return (String(release || '').match(/(?<![\p{L}\p{N}])(?:19|20)\d{2}(?![\p{L}\p{N}])/gu) || []).filter(anio => !deTitulo.has(anio)).map(Number);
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
