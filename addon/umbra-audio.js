/**
 * Idioma real del audio de un torrent, y su origen (Blu-ray, WEB-DL…) cuando el
 * nombre no lo dice, preguntando a quien ya ha leído el archivo. No se descarga vídeo:
 *
 *  - RemuxDB: base comunitaria, sin clave. Se consulta por el ID de IMDb.
 *  - TorrentClaw: solo si hay `TORRENTCLAW_API_KEY`, porque sin clave no da el
 *    info-hash. Su uso está limitado al personal: https://torrentclaw.com/terms
 *
 * Un idioma solo vale para el mismo info-hash: nunca se deduce por el parecido del
 * nombre. Lo que ninguna sabe queda sin respuesta; aquí no se supone nada. El origen
 * se averigua en `umbra-origen.js`.
 */
import { randomUUID } from 'node:crypto';
import { audioLanguageLabel } from './language-codes.js';
import { averiguarOrigen, leerVersiones } from './umbra-origen.js';

export const REMUXDB_BASE = 'https://remuxdb.1632022.xyz';
export const TORRENTCLAW_BASE = 'https://torrentclaw.com';
const USER_AGENT = 'streamflix-web123/1.0';
// Los títulos populares traen cientos de versiones: se han medido 2,7 MB.
const MAX_BYTES = 24 * 1024 * 1024;
const TIMEOUT_MS = 25_000;
// Fallos seguidos con los que se deja de preguntar a una fuente en esta tanda.
const MAX_FALLOS = 3;
const MAX_CACHE = 40;

const IDS = {
  'Latin Spanish': 'latino', 'Castilian Spanish': 'castellano', Spanish: 'espanol', English: 'ingles', French: 'frances', German: 'aleman',
  Italian: 'italiano', Portuguese: 'portugues', 'Brazilian Portuguese': 'portugues-br', Japanese: 'japones', Korean: 'coreano', Chinese: 'chino',
  Russian: 'ruso', Arabic: 'arabe', Hindi: 'hindi', Turkish: 'turco', Polish: 'polaco', Thai: 'tailandes', Swedish: 'sueco', Danish: 'danes',
  Norwegian: 'noruego', Finnish: 'finlandes'
};
export const ESPANOL = ['latino', 'castellano', 'espanol'];
const SIN_IDIOMA = new Set(['', 'und', 'unk', 'unknown', 'mul', 'mis', 'zxx', 'qaa']);
const LATINO = /(?<![a-z])(?:latin[oa]?s?|latam|latinoam[eé]rica\w*|latinoamerican\w*|hispanoam[eé]rica|m[eé]xico|mexican[oa]?|lat|es-?(?:419|mx|la|lat)|dual[\s._-]*lat(?:ino)?)(?![a-z])/i;
const CASTELLANO = /(?<![a-z])(?:castellano|castilian\w*|castiliano|castizo|ib[eé]ric\w*|peninsular|spain|espa[nñ]a|european|es-?es|dual[\s._-]*cast(?:ellano)?)(?![a-z])/i;
// La pista de comentarios o la audiodescripción no es el doblaje de la película.
const SECUNDARIA = /coment|comment|audio\s*desc|descriptive|description|descripci[oó]n|narrat/i;

/** El release o la pista dicen que hay español, pero no si es latino o castellano. */
export const sinVariante = ids => ids.includes('espanol') && !ids.includes('latino') && !ids.includes('castellano');

/** ¿Se conoce la variante exacta de español (latino o castellano)? */
export const tieneVarianteExplicita = ids => Array.isArray(ids) && (ids.includes('latino') || ids.includes('castellano'));

/**
 * Idioma de una pista, `'otro'` si es uno que UMBRA no lista o `null` si no lo
 * dice. En español manda el título de la pista: el código suele ser un `spa` que
 * vale para los dos doblajes.
 */
export function idiomaDePista({ language, title } = {}) {
  const codigo = String(language || '').trim().toLowerCase();
  const titulo = String(title || '');
  // TorrentClaw escribe así lo que adivina de una muestra: no es un dato del archivo.
  if (/\[detected:/i.test(titulo)) return null;
  const vacio = SIN_IDIOMA.has(codigo);
  const id = IDS[audioLanguageLabel(vacio ? titulo : codigo)] || null;
  // `lat` es el código del latín, y hay quien lo usa para «latino».
  if (ESPANOL.includes(id) || ((vacio || codigo === 'lat') && !id)) {
    const latino = LATINO.test(titulo);
    const castellano = CASTELLANO.test(titulo);
    if (latino !== castellano) return latino ? 'latino' : 'castellano';
    if (id) return id;
  }
  return id || (vacio || codigo === 'lat' ? null : 'otro');
}

/** `{ idiomas, completo }` de las pistas de un archivo; `null` si no dicen nada. */
export function idiomasDePistas(pistas) {
  const todas = Array.isArray(pistas) ? pistas : [];
  const principales = todas.filter(pista => !SECUNDARIA.test(String(pista?.title || '')));
  const ids = (principales.length ? principales : todas).map(idiomaDePista);
  const idiomas = [...new Set(ids.filter(id => id && id !== 'otro'))];
  // `completo`: se sabe el idioma de todas, así que se puede decir lo que NO hay.
  return ids.some(Boolean) ? { idiomas, completo: ids.every(Boolean) } : null;
}

const hashDe = valor => (/^[a-f0-9]{40}$/i.test(String(valor || '')) ? String(valor).toLowerCase() : null);

/** Respuesta de RemuxDB → `Map{ info-hash => { idiomas, completo } }`. */
export function leerRemuxdb(versiones) {
  const mapa = new Map();
  const duraciones = new Map();
  for (const version of Array.isArray(versiones) ? versiones : []) {
    const dato = idiomasDePistas((version?.tracks || []).filter(pista => pista?.kind === 'audio' && !pista.is_external));
    if (!dato) continue;
    for (const fuente of version.sources || []) {
      const hash = hashDe(fuente?.torrent_info_hash);
      // Con varios vídeos en un torrent manda el más largo, no la muestra ni el extra.
      const duracion = Number(version.duration) || 0;
      if (!hash || duracion < (duraciones.get(hash) ?? -1)) continue;
      duraciones.set(hash, duracion);
      mapa.set(hash, dato);
    }
  }
  return mapa;
}

/** Igual para TorrentClaw, solo con los archivos que ha analizado de verdad. */
export function leerTorrentclaw(datos, imdb) {
  const mapa = new Map();
  for (const obra of Array.isArray(datos?.results) ? datos.results : []) {
    if (obra?.imdbId !== imdb) continue;
    for (const torrent of obra.torrents || []) {
      const hash = hashDe(torrent?.infoHash);
      // `languages` mezcla lo leído con lo que dice el nombre: solo cuentan las pistas.
      const dato = torrent?.scanStatus === 'success' ? idiomasDePistas(torrent.audioTracks?.map(({ lang, title }) => ({ language: lang, title }))) : null;
      if (hash && dato) mapa.set(hash, dato);
    }
  }
  return mapa;
}

/**
 * Lo que TorrentClaw sabe del origen de cada torrent: `Map{ info-hash => { nombre,
 * tipo, medidas } }`. Un pack de temporada no trae la duración de un episodio concreto.
 */
export function leerFichas(datos, { imdb, episode = null }) {
  const mapa = new Map();
  for (const obra of Array.isArray(datos?.results) ? datos.results : []) {
    if (obra?.imdbId !== imdb) continue;
    for (const torrent of obra.torrents || []) {
      const hash = hashDe(torrent?.infoHash);
      if (!hash) continue;
      const video = torrent.scanStatus === 'success' && (!episode || Number(torrent.episode) === Number(episode)) ? torrent.videoInfo : null;
      const duracion = Number(video?.duration) || 0;
      const [medidas] = duracion ? leerVersiones([{ duration: duracion, bitrate: Number(torrent.sizeBytes) * 8 / duracion, tracks: [{ kind: 'video', codec: video.codec, width: video.width }], sources: [{ filename: torrent.rawTitle }] }]) : [];
      mapa.set(hash, { nombre: String(torrent.rawTitle || ''), tipo: torrent.sourceType || '', medidas: medidas ? { ...medidas, total: true } : null });
    }
  }
  return mapa;
}

/**
 * Consultor para una tanda. Guarda cada título en memoria (una petición por
 * título y fuente, nada en disco) y deja de insistir a una fuente caída.
 *
 * `activas` es la lista de fuentes: vacía si `UMBRA_REMUXDB` no es `1` ni hay clave.
 */
export function crearConsultorAudio({ fetcher, env = {}, cachePersistente = null } = {}) {
  const cliente = randomUUID();
  const clave = String(env.TORRENTCLAW_API_KEY || '').trim();
  const fuentes = [
    String(env.UMBRA_REMUXDB || '').trim() === '1' && {
      nombre: 'RemuxDB',
      url: ({ imdb, season, episode }) => `${REMUXDB_BASE}/api/media/${encodeURIComponent(season && episode ? `${imdb}:${season}:${episode}` : imdb)}/versions`,
      headers: { 'X-Client-Id': cliente },
      leer: datos => ({ idiomas: leerRemuxdb(datos), versiones: leerVersiones(datos) })
    },
    clave && {
      nombre: 'TorrentClaw',
      url: ({ imdb, season }) => `${TORRENTCLAW_BASE}/api/v1/search?imdbid=${encodeURIComponent(imdb)}&limit=1${season ? `&season=${season}` : ''}`,
      headers: { Authorization: `Bearer ${clave}` },
      leer: (datos, obra) => ({ idiomas: leerTorrentclaw(datos, obra.imdb), fichas: leerFichas(datos, obra) })
    }
  ].filter(Boolean).map(fuente => ({ ...fuente, consultas: 0, fallos: 0, seguidos: 0, apagada: '' }));
  const cache = new Map();
  let ahorrosCache = 0;

  async function pedir(fuente, obra) {
    if (fuente.apagada) return {};
    fuente.consultas += 1;
    let detalle = '';
    // Un corte suelto se repite una vez: el título se quedaría siete días sin mirar.
    for (let intento = 0; intento < 2; intento++) {
      try {
        const respuesta = await fetcher(fuente.url(obra), {
          method: 'GET', headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...fuente.headers }, signal: AbortSignal.timeout(TIMEOUT_MS)
        });
        const status = Number(respuesta?.status) || 0;
        if (status === 404) { fuente.seguidos = 0; return {}; }
        if ([401, 403, 429].includes(status)) {
          // Clave no válida o cupo agotado: los demás títulos acabarían igual.
          fuente.fallos += 1;
          fuente.apagada = status === 429 ? 'cupo agotado' : `acceso rechazado (${status})`;
          return {};
        }
        if (status !== 200) { detalle = `HTTP ${status}`; continue; }
        const texto = await respuesta.text();
        if (texto.length > MAX_BYTES) { detalle = 'respuesta demasiado grande'; break; }
        const leido = fuente.leer(JSON.parse(texto), obra);
        fuente.seguidos = 0;
        return leido;
      } catch (error) {
        detalle = error?.name === 'TimeoutError' ? 'no respondió a tiempo' : error instanceof SyntaxError ? 'respuesta ilegible' : 'error de red';
      }
    }
    fuente.fallos += 1;
    fuente.seguidos += 1;
    if (fuente.seguidos >= MAX_FALLOS) fuente.apagada = detalle;
    return {};
  }

  /** Todo lo que las fuentes saben de una obra: `{ idiomas, versiones, fichas }`. */
  async function saber({ imdb, season = null, episode = null } = {}) {
    const total = { idiomas: new Map(), versiones: [], fichas: new Map() };
    if (!/^tt\d+$/.test(String(imdb || '')) || !fuentes.length) return total;
    const obra = { imdb, season, episode };
    const id = `${imdb}:${season || ''}:${episode || ''}`;
    if (cache.has(id)) return cache.get(id);
    if (cachePersistente?.getAudio) {
      const guardado = cachePersistente.getAudio(id);
      if (guardado && Array.isArray(guardado.pares)) {
        ahorrosCache += 1;
        total.idiomas = new Map(guardado.pares);
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
        cache.set(id, total);
        return total;
      }
    }
    for (const fuente of fuentes) {
      const { idiomas = [], versiones, fichas } = await pedir(fuente, obra);
      if (versiones) total.versiones = versiones;
      if (fichas) total.fichas = fichas;
      for (const [hash, dato] of idiomas) {
        const previo = total.idiomas.get(hash);
        // La segunda fuente solo corrige a la primera si concreta más.
        if (previo && (!sinVariante(previo.idiomas) || sinVariante(dato.idiomas) || !dato.idiomas.some(idioma => ESPANOL.includes(idioma)))) continue;
        total.idiomas.set(hash, { ...dato, fuente: fuente.nombre });
      }
    }
    if (cachePersistente?.setAudio && fuentes.some(f => !f.apagada)) {
      cachePersistente.setAudio(id, { pares: [...total.idiomas] });
    }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(id, total);
    return total;
  }

  /** Idiomas de los torrents de una obra: `Map{ hash => { idiomas, completo, fuente } }`. */
  const deObra = async obra => (await saber(obra)).idiomas;

  return {
    activas: fuentes.map(fuente => fuente.nombre),
    deObra,
    deTorrent: async (hash, obra) => (await deObra(obra)).get(String(hash || '').toLowerCase()) || null,
    /** Origen de un torrent que no lo dice (ver `averiguarOrigen`), o `null`. */
    origenDe: async (hash, obra, { bytes = 0 } = {}) => {
      const { versiones, fichas } = await saber(obra);
      return averiguarOrigen(versiones, { hash, bytes, ficha: fichas.get(String(hash || '').toLowerCase()) });
    },
    ahorrosCache: () => ahorrosCache,
    resumen: () => fuentes.map(({ nombre, consultas, fallos, apagada }) => ({ fuente: nombre, consultas, fallos, ...(apagada ? { apagada } : {}) }))
  };
}
