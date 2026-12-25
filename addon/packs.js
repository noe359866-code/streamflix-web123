/**
 * Episodios en español dentro de packs de temporada.
 *
 * Muchas series dobladas solo existen como «Los Simpson Español latino temporadas
 * 1-10»: ningún índice las devuelve al pedir S10E05. Se buscan los packs por el
 * título, se lee la lista de archivos de su .torrent y se apunta al vídeo exacto
 * (`fileIdx`). Si el episodio no se identifica en esa lista, el pack no se ofrece.
 */
import { runWithRequestContext } from './errors.js';
import { comparableTitle, magnetUri, sanitizeTrackers } from './common.js';
import { normalizeSeasonWords, seasonNumbers } from './episodes.js';
import { SPANISH_AUDIO, languagesOf } from './languages.js';
import { pareceOtraSerie } from './series-title.js';
import { loadTitleCandidates } from './spanish.js';
import { readTorrent, selectVideoFile } from './torrent-file.js';

// itorrents.org solo redirige aquí.
const cache = hash => `https://itorrents.net/torrent/${hash.toUpperCase()}.torrent`;
// Cada pack cuesta una descarga: bastan los que tienen más semillas.
const MAX_PACKS = 3;
const MAX_TITULOS = 3;
// La caché tarda unos 11 s por torrent, y el doble si se le piden dos a la vez: se
// leen de uno en uno, sin que el buscador espere más de `ESPERA_MS`. Lo que no llegue
// a tiempo queda leído para la siguiente vez, y sirve para toda la temporada.
const LECTURA_MS = 22_000;
const ESPERA_MS = 5_500;
const GUARDAR_MS = 12 * 3_600_000;
const REINTENTAR_MS = 5 * 60_000;
const MAX_GUARDADOS = 200;
const MAX_COLA = 12;
const TODAS = /(?<![\p{L}])(?:serie\s+(?:completa|entera)|todas\s+las\s+temporadas|temporadas\s+completas)(?![\p{L}])/iu;
const RANGOS = [
  /(?<![\p{L}])temporadas?\s*(\d{1,2})\s*(?:-|–|al?|hasta(?:\s+la)?)\s*(\d{1,2})(?![\dpx])/iu,
  /(?<!\d)(\d{1,2})\s*[ªº]?\s*(?:-|–|al?)\s*(\d{1,2})\s*[ªº]?\s*temporadas?(?![\p{L}])/iu
];
const LISTA = /(?<!\d)((?:\d{1,2}\s*[ªº]?\s*(?:,|y|&|\s)\s*)+\d{1,2})\s*[ªº]?\s*temporadas(?![\p{L}])/iu;
const EPISODIO = /\b[ST]\d{1,3}[\s._-]*[EC]\d{1,4}|\b[ST]\d{1,3}x\d{1,4}(?!\d)|\b\d{1,2}x\d{1,3}(?!\d)|(?<![\p{L}])(?:cap(?:[ií]tulo?)?|episodio|episode|ep)[.\s_-]*\d{1,4}(?!\d)/iu;

/** ¿Un pack con ese nombre trae la temporada? */
export function packTraeTemporada(nombre, temporada) {
  if (EPISODIO.test(nombre)) return false;
  for (const patron of RANGOS) {
    const [, desde, hasta] = String(nombre).match(patron) || [];
    if (desde) return Number(desde) <= temporada && temporada <= Number(hasta);
  }
  const lista = String(nombre).match(LISTA)?.[1];
  if (lista) return lista.match(/\d+/g).map(Number).includes(temporada);
  const temporadas = seasonNumbers(normalizeSeasonWords(nombre));
  return temporadas.length ? temporadas.includes(temporada) : TODAS.test(nombre);
}

const SIN_LEER = Symbol('sin leer');
const lectores = new WeakMap();

/** El torrent del pack, `null` si la caché no lo tiene o `SIN_LEER` si hay demasiada cola. Sigue leyendo aunque nadie espere. */
function leerPack(fetcher, hash) {
  let lector = lectores.get(fetcher);
  if (!lector) lectores.set(fetcher, lector = { guardados: new Map(), cola: Promise.resolve(), pendientes: 0 });
  const { guardados } = lector;
  const previa = guardados.get(hash);
  if (previa && previa.caduca > Date.now()) return previa.lectura;
  if (lector.pendientes >= MAX_COLA) return Promise.resolve(SIN_LEER);
  guardados.delete(hash);
  if (guardados.size >= MAX_GUARDADOS) guardados.delete(guardados.keys().next().value);
  const entrada = { caduca: Infinity };
  lector.pendientes += 1;
  // Fuera de la petición: si el cliente se va o se agota su plazo, la lectura acaba igual.
  entrada.lectura = lector.cola.then(() => runWithRequestContext(null, () => readTorrent(fetcher, cache(hash), LECTURA_MS)))
    .then(torrent => (torrent.infoHash === hash ? torrent : null), () => null)
    .then(torrent => {
      lector.pendientes -= 1;
      entrada.caduca = Date.now() + (torrent ? GUARDAR_MS : REINTENTAR_MS);
      return torrent;
    });
  lector.cola = entrada.lectura;
  guardados.set(hash, entrada);
  return entrada.lectura;
}

/** «Los Simpsons Temporada 16» también es «Los Simpson». */
function tituloEn(nombre, titulo) {
  const acolchado = ` ${comparableTitle(nombre)} `;
  return [titulo, `${titulo}s`].find(variante => acolchado.includes(` ${comparableTitle(variante)} `));
}

/**
 * @param {(consulta: string) => Promise<Array<{name:string, hash:string, seeders?:number}>>} buscar
 * @param {{esperaMs?: number, alQuedarPendiente?: () => void}} [opciones] `alQuedarPendiente`: algún pack aún
 *   se está leyendo, así que esta respuesta no debe guardarse como definitiva.
 */
export async function queryPacksEnEspanol(fetcher, { imdb, meta, season, episode }, buscar, { esperaMs = ESPERA_MS, alQuedarPendiente } = {}) {
  const titulos = (await loadTitleCandidates(fetcher, imdb, meta)).filter(titulo => comparableTitle(titulo).length >= 4).slice(0, MAX_TITULOS);
  const packs = new Map();
  await Promise.all(titulos.map(async titulo => {
    for (const item of await buscar(`${titulo} temporada`).catch(() => [])) {
      const hash = String(item?.hash || '').toLowerCase();
      if (!/^[a-f0-9]{40}$/.test(hash) || typeof item.name !== 'string' || packs.has(hash)) continue;
      const variante = tituloEn(item.name, titulo);
      if (!variante || pareceOtraSerie(item.name, variante) || !packTraeTemporada(item.name, season)) continue;
      // «Temporada» también es portugués: tiene que decir que el audio es español.
      if (!languagesOf(item.name, variante).some(id => SPANISH_AUDIO.has(id))) continue;
      packs.set(hash, { ...item, hash, titulo: variante });
    }
  }));
  const elegidos = [...packs.values()].sort((a, b) => (Number(b.seeders) || 0) - (Number(a.seeders) || 0)).slice(0, MAX_PACKS);
  let reloj;
  const plazo = new Promise(resolve => { reloj = setTimeout(resolve, esperaMs, SIN_LEER); });
  const encontrados = await Promise.all(elegidos.map(async pack => {
    const torrent = await Promise.race([leerPack(fetcher, pack.hash), plazo]);
    if (torrent === SIN_LEER) { alQuedarPendiente?.(); return null; }
    const archivo = torrent && selectVideoFile(torrent, { type: 'series', season, episode });
    if (!archivo) return null;
    const name = `${pack.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
    return {
      ...pack,
      name,
      magnet: magnetUri(pack.hash, name, sanitizeTrackers(torrent.trackers)),
      size: archivo.size,
      totalSize: torrent.size,
      fileIdx: archivo.fileIdx,
      verified: true
    };
  }));
  clearTimeout(reloj);
  return encontrados.filter(Boolean);
}
