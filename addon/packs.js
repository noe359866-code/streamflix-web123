/**
 * Episodios en español dentro de packs de temporada.
 *
 * Muchas series dobladas solo existen como «Los Simpson Español latino temporadas
 * 1-10»: ningún índice las devuelve al pedir S10E05. Se buscan los packs por el
 * título, se lee la lista de archivos de su .torrent y se apunta al vídeo exacto
 * (`fileIdx`). Si el episodio no se identifica en esa lista, el pack no se ofrece.
 */
import { comparableTitle, magnetUri, sanitizeTrackers } from './common.js';
import { normalizeSeasonWords, seasonNumbers } from './episodes.js';
import { SPANISH_AUDIO, languagesOf } from './languages.js';
import { pareceOtraSerie } from './series-title.js';
import { loadTitleCandidates } from './spanish.js';
import { readTorrent, selectVideoFile } from './torrent-file.js';

const CACHES = [hash => `https://itorrents.net/torrent/${hash}.torrent`, hash => `https://itorrents.org/torrent/${hash}.torrent`];
// Cada pack cuesta una descarga: bastan los que tienen más semillas.
const MAX_PACKS = 3;
const MAX_TITULOS = 3;
const TODAS = /(?<![\p{L}])(?:serie\s+(?:completa|entera)|todas\s+las\s+temporadas|temporadas\s+completas)(?![\p{L}])/iu;
const RANGOS = [
  /(?<![\p{L}])temporadas?\s*(\d{1,2})\s*(?:-|–|al?|hasta(?:\s+la)?)\s*(\d{1,2})(?![\dpx])/iu,
  /(?<!\d)(\d{1,2})\s*[ªº]?\s*(?:-|–|al?)\s*(\d{1,2})\s*[ªº]?\s*temporadas?(?![\p{L}])/iu
];
const LISTA = /(?<!\d)((?:\d{1,2}\s*[ªº]?\s*(?:,|y|&|\s)\s*)+\d{1,2})\s*[ªº]?\s*temporadas(?![\p{L}])/iu;
const EPISODIO = /\b[ST]\d{1,2}[\s._-]*[EC]\d{1,4}|\b\d{1,2}x\d{1,3}(?!\d)|(?<![\p{L}])cap(?:[ií]tul)?/iu;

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

async function leerArchivos(fetcher, hash) {
  for (const url of CACHES) {
    try {
      const torrent = await readTorrent(fetcher, url(hash.toUpperCase()), 3500);
      if (torrent.infoHash === hash) return torrent;
    } catch { /* la siguiente caché */ }
  }
  return null;
}

/**
 * @param {(consulta: string) => Promise<Array<{name:string, hash:string, seeders?:number}>>} buscar
 */
export async function queryPacksEnEspanol(fetcher, { imdb, meta, season, episode }, buscar) {
  const titulos = (await loadTitleCandidates(fetcher, imdb, meta)).filter(titulo => comparableTitle(titulo).length >= 4).slice(0, MAX_TITULOS);
  const packs = new Map();
  await Promise.all(titulos.map(async titulo => {
    const buscado = ` ${comparableTitle(titulo)} `;
    for (const item of await buscar(`${titulo} temporada`).catch(() => [])) {
      const hash = String(item?.hash || '').toLowerCase();
      if (!/^[a-f0-9]{40}$/.test(hash) || typeof item.name !== 'string' || packs.has(hash)) continue;
      if (!` ${comparableTitle(item.name)} `.includes(buscado) || pareceOtraSerie(item.name, titulo) || !packTraeTemporada(item.name, season)) continue;
      // «Temporada» también es portugués: tiene que decir que el audio es español.
      if (!languagesOf(item.name, titulo).some(id => SPANISH_AUDIO.has(id))) continue;
      packs.set(hash, { ...item, hash });
    }
  }));
  const elegidos = [...packs.values()].sort((a, b) => (Number(b.seeders) || 0) - (Number(a.seeders) || 0)).slice(0, MAX_PACKS);
  const encontrados = await Promise.all(elegidos.map(async pack => {
    const torrent = await leerArchivos(fetcher, pack.hash);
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
  return encontrados.filter(Boolean);
}
