/**
 * Otras películas cuyo título contiene el de la pedida: «The Matrix Reloaded» para
 * «The Matrix». Muchos releases no dicen el año, o dicen el que no es, y se
 * colaban como si fueran la primera. Los títulos salen de la búsqueda de Cinemeta.
 */
import { isLiveFetcher } from './compat.js';
import { comparableTitle, normalize } from './common.js';
import { withDeadline } from './errors.js';
import { registerGate } from './provider-gates.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';

const ESPERA_MS = 3500;
const gate = registerGate('cinemeta-search', { ttlMs: 24 * 3_600_000, emptyTtlMs: 60 * 60_000, minIntervalMs: 200, maxEntries: 400 });
// «The Batman» no añade nada a «Batman», y «Dune Extended» es una edición de «Dune».
const VACIAS = /^(?:the|a|an|el|la|los|las|un|una|and|y|de|of|movie|film|pelicula|part|one|1|i|edition|cut|version|extended|unrated|directors?|director|s|theatrical|remastered|special|final|ultimate|uncut|imax|3d|4k|hd|uhd|\d{4})$/;

/** Títulos comparables que son otra película; los del mismo año pueden ser la misma. */
export function titulosAjenos(metas, { imdb, titulo, anio }) {
  const propio = comparableTitle(titulo);
  if (!propio || !anio) return [];
  const ajenos = new Set();
  for (const meta of Array.isArray(metas) ? metas : []) {
    const otro = comparableTitle(meta?.name);
    const suyo = Number(String(meta?.releaseInfo || meta?.year || '').match(/(?:19|20)\d{2}/)?.[0]);
    if (!suyo || suyo === Number(anio) || String(meta?.imdb_id || meta?.id) === imdb) continue;
    const donde = ` ${otro} `.indexOf(` ${propio} `);
    if (donde < 0 || otro === propio) continue;
    const resto = `${otro.slice(0, donde)} ${otro.slice(donde + propio.length)}`.trim().split(/\s+/);
    if (resto.some(palabra => !VACIAS.test(palabra))) ajenos.add(otro);
  }
  return [...ajenos];
}

const TRAS_EL_TITULO = /^(?:$|(?:19|20)\d{2}|\d{3,4}[pi]|4k|uhd|hdr|web|bluray|blu|bdrip|brrip|remux|dvd|hdtv|dual(?:[ -](?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas|esp(?:anol)?|spa|es|la|mx|419))?|lat(?:ino|am)?|cast(?:ellano|ilian|izo)?|cas|latam|castizo|iberico|peninsular|esp(?:anol|a)?|spa|es\b|spanish|neutro|hispano)/;

/** ¿Hay algo entre el título y el año o la calidad? Si no, no hace falta preguntar. */
export function puedeSerOtra(nombre, titulo) {
  const propio = comparableTitle(titulo);
  const limpio = comparableTitle(nombre);
  if (!propio || !` ${limpio} `.includes(` ${propio} `)) return false;
  return !(limpio === propio || (limpio.startsWith(`${propio} `) && TRAS_EL_TITULO.test(limpio.slice(propio.length + 1))));
}

/** `[]` si Cinemeta no responde a tiempo: es una ayuda, no un requisito. */
export async function otrasPeliculasDe(fetcher, meta, imdb) {
  const titulo = String(meta?.name || '').trim();
  const anio = Number(String(meta?.year || meta?.releaseInfo || '').match(/(?:19|20)\d{2}/)?.[0]) || 0;
  if (!titulo || !anio) return [];
  const buscar = async () => {
    const response = await fetchUpstream(fetcher, `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(titulo)}.json`, {
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ESPERA_MS), maxBytes: 750_000
    });
    assertCompleteResponse(response);
    const data = await response.json();
    return Array.isArray(data?.metas) ? data.metas.slice(0, 60) : [];
  };
  try {
    const metas = await withDeadline(() => (isLiveFetcher(fetcher) ? gate(normalize(titulo), buscar) : buscar()), ESPERA_MS);
    return titulosAjenos(metas, { imdb, titulo, anio });
  } catch {
    return [];
  }
}

/** ¿El nombre del release lleva entero el título de una de esas otras películas? */
export function esOtraPelicula(nombre, ajenos) {
  if (!ajenos?.length) return false;
  const limpio = ` ${comparableTitle(nombre)} `;
  return ajenos.some(otro => limpio.includes(` ${otro} `));
}
