import { episodeMatches, seasonNumbers } from './episodes.js';
import { budgetMs } from './errors.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { createHash } from 'node:crypto';
import { PUBLIC_TRACKERS, createRequestGate, magnetUri, sanitizeTrackers } from './common.js';
import { isLiveFetcher } from './compat.js';

export const MAX_TORRENT_BYTES = 4 * 1024 * 1024;
const MAX_DEPTH = 16;
const MAX_FILES = 2000;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

// Los .torrent son archivos inmutables por URL en los adaptadores. Compartir su
// lectura entre fuentes evita descargar dos veces el mismo pack y coalesce ráfagas.
// Los fetchers inyectados (pruebas/integraciones) no usan esta caché global.
const torrentReadGate = createRequestGate({
  propagateErrors: true,
  ttlMs: 6 * 3_600_000,
  emptyTtlMs: 6 * 3_600_000,
  maxEntries: 512
});

function decodeString(bytes) {
  try { return utf8.decode(bytes); } catch { return latin1.decode(bytes); }
}

// Decodificador bencode acotado que conserva los bytes exactos del diccionario `info` para calcular el SHA-1 v1.
function readValue(buf, pos, depth, onKey) {
  if (depth > MAX_DEPTH || pos >= buf.length) throw new SyntaxError('bencode inválido');
  const byte = buf[pos];
  if (byte === 0x69) { // 'i'
    const end = buf.indexOf(0x65, pos + 1); // 'e'
    if (end === -1 || end - pos > 24) throw new SyntaxError('entero inválido');
    const raw = latin1.decode(buf.subarray(pos + 1, end));
    if (!/^-?(?:0|[1-9]\d*)$/.test(raw)) throw new SyntaxError('entero inválido');
    const value = Number(raw);
    return { value: Number.isSafeInteger(value) ? value : 0, next: end + 1 };
  }
  if (byte === 0x6c) { // 'l'
    const list = [];
    let cursor = pos + 1;
    while (true) {
      if (cursor >= buf.length) throw new SyntaxError('lista sin cerrar');
      if (buf[cursor] === 0x65) return { value: list, next: cursor + 1 };
      const item = readValue(buf, cursor, depth + 1, onKey);
      if (list.length < MAX_FILES * 4) list.push(item.value);
      cursor = item.next;
    }
  }
  if (byte === 0x64) { // 'd'
    const dict = Object.create(null);
    let cursor = pos + 1;
    while (true) {
      if (cursor >= buf.length) throw new SyntaxError('diccionario sin cerrar');
      if (buf[cursor] === 0x65) return { value: dict, next: cursor + 1 };
      const key = readValue(buf, cursor, depth + 1, null);
      if (!key.value?.bytes) throw new SyntaxError('clave no es cadena');
      const keyName = decodeString(key.value.bytes);
      const value = readValue(buf, key.next, depth + 1, onKey);
      if (Object.hasOwn(dict, keyName)) throw new SyntaxError('Clave bencode duplicada');
      dict[keyName] = value.value;
      if (depth === 0 && onKey) onKey(keyName, key.next, value.next);
      cursor = value.next;
    }
  }
  if (byte >= 0x30 && byte <= 0x39) { // dígito: cadena de bytes
    const colon = buf.indexOf(0x3a, pos); // ':'
    if (colon === -1 || colon - pos > 10) throw new SyntaxError('longitud inválida');
    const rawLen = latin1.decode(buf.subarray(pos, colon));
    if (!/^(?:0|[1-9]\d*)$/.test(rawLen)) throw new SyntaxError('longitud inválida');
    const length = Number(rawLen);
    const start = colon + 1;
    const end = start + length;
    if (end > buf.length) throw new SyntaxError('cadena truncada');
    return { value: { bytes: buf.subarray(start, end), length }, next: end };
  }
  throw new SyntaxError('tipo bencode desconocido');
}

const asText = value => value && value.bytes ? decodeString(value.bytes) : '';
const asInt = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

export function parseTorrent(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buf.length < 20 || buf.length > MAX_TORRENT_BYTES || buf[0] !== 0x64) throw new SyntaxError('Archivo .torrent inválido o demasiado grande');
  let infoSlice = null;
  const root = readValue(buf, 0, 0, (key, start, end) => {
    if (key === 'info' && !infoSlice) infoSlice = buf.subarray(start, end);
  });
  if (root.next !== buf.length) throw new SyntaxError('Datos tras el bencode');
  const info = root.value?.info;
  if (!infoSlice || !info || typeof info !== 'object') throw new SyntaxError('Falta diccionario info');
  if (info['meta version'] === 2 && !info.pieces?.bytes) throw new SyntaxError('Torrent v2 sin hash v1');
  if (Array.isArray(info.files) && info.files.length > MAX_FILES) throw new SyntaxError('Demasiados archivos');
  const infoHash = createHash('sha1').update(infoSlice).digest('hex');
  const name = (asText(info['name.utf-8']) || asText(info.name)).replace(/[\u0000-\u001f/\\]/g, ' ').trim();
  if (!name) throw new SyntaxError('Torrent sin nombre');

  const files = [];
  let size = 0;
  if (Array.isArray(info.files)) {
    for (let i = 0; i < info.files.length && i < MAX_FILES; i++) {
      const entry = info.files[i];
      if (!entry || typeof entry !== 'object') continue;
      const rawPath = Array.isArray(entry['path.utf-8']) && entry['path.utf-8'].length ? entry['path.utf-8'] : entry.path;
      const parts = Array.isArray(rawPath) ? rawPath.map(asText).filter(p => p && p !== '.' && p !== '..') : [];
      const path = parts.join('/');
      const length = asInt(entry.length);
      if (!path) continue;
      files.push({ index: i, path, length });
      size += length;
    }
  } else {
    size = asInt(info.length);
    files.push({ index: 0, path: name, length: size });
  }
  if (!files.length || size <= 0 || !Number.isSafeInteger(size)) throw new SyntaxError('Torrent sin archivos válidos');

  const trackerList = [];
  if (root.value.announce) trackerList.push(asText(root.value.announce));
  if (Array.isArray(root.value['announce-list'])) {
    for (const tier of root.value['announce-list']) {
      if (Array.isArray(tier)) for (const tr of tier) trackerList.push(asText(tr));
      else trackerList.push(asText(tier));
    }
  }
  const torrentTrackers = sanitizeTrackers(trackerList).filter(tr => !PUBLIC_TRACKERS.includes(tr));
  const trackers = sanitizeTrackers([...PUBLIC_TRACKERS, ...torrentTrackers]);
  const isMultiFile = Array.isArray(info.files);
  return { infoHash, name, size, files, trackers, isMultiFile, magnet: magnetUri(infoHash, name, trackers) };
}

export function isVideoPath(path) {
  const clean = String(path || '').replace(/\\/g, '/');
  if (!/\.(?:mkv|mp4|m4v|avi|m?ts|m2ts|wmv|mov|webm|mpg|mpeg)$/i.test(clean)) return false;
  const base = clean.split('/').pop();
  return !/(?:^|[.\s_-])sample[.\s_-]/i.test(base) && !/(?:^|\/)samples?\//i.test(clean);
}

function fileMatchesEpisode(filePath, season, episode, torrentName = '') {
  const parts = String(filePath).replace(/\\/g, '/').split('/');
  const base = parts.pop() || '';
  const folders = parts.join('/');
  // La carpeta más específica tiene prioridad sobre el título genérico de un pack completo.
  const context = seasonNumbers(folders).length ? folders
    : (!seasonNumbers(base).length && !/\b\d{1,3}x\d{1,3}/i.test(base) ? torrentName : '');
  return episodeMatches(base, season, episode, context);
}

// Años del nombre del archivo; «1920x1080» es una resolución.
const aniosDelArchivo = path => (path.split('/').pop().match(/(?<!\d)(?:19|20)\d{2}(?![\dx])/gi) || []);

/**
 * En una saga cada película dice su año. Se queda la del año pedido y, si no se
 * sabe cuál es, ninguna: la mayor suele ser otra.
 */
function sinOtrasPeliculas(videos, year) {
  const mayor = Math.max(...videos.map(file => file.length));
  const fechados = videos.filter(file => file.length >= mayor / 5).map(file => ({ file, anios: aniosDelArchivo(file.path) })).filter(({ anios }) => anios.length);
  const saga = fechados.some(({ anios }) => anios.every(anio => !fechados[0].anios.includes(anio)));
  if (!saga) return videos;
  const pedido = String(year || '').match(/(?:19|20)\d{2}/)?.[0];
  return pedido ? fechados.filter(({ anios }) => anios.includes(pedido)).map(({ file }) => file) : [];
}

// Devuelve fileIdx y tamaño del vídeo concreto; rechaza packs ambiguos o releases solo en RAR/ZIP.
export function selectVideoFile(torrent, { type, season, episode, year }) {
  const singleWithoutExt = !torrent.isMultiFile && torrent.files.length === 1
    && !/\.[a-z0-9]{2,5}$/i.test(torrent.files[0].path)
    && !/\b(?:rar|zip|7z|iso|img|exe|txt|nfo|srt|sub|jpg|png)\b/i.test(torrent.files[0].path)
    && torrent.files[0].length >= 50 * 1024 * 1024;
  const videos = torrent.files.filter(file => (isVideoPath(file.path) || singleWithoutExt) && file.length > 0);
  if (!videos.length) return null;
  if (type === 'series') {
    const matching = videos.filter(file => fileMatchesEpisode(file.path, season, episode, torrent.name));
    if (!matching.length) return null;
    matching.sort((a, b) => b.length - a.length);
    const chosen = matching[0];
    return { fileIdx: torrent.isMultiFile ? chosen.index : undefined, size: chosen.length, fileName: chosen.path.split('/').pop() };
  }
  if (videos.length === 1) {
    const chosen = videos[0];
    return { fileIdx: torrent.isMultiFile ? chosen.index : undefined, size: chosen.length, fileName: chosen.path.split('/').pop() };
  }
  // Varias pistas de vídeo (p. ej. versión extendida + cine): fijamos explícitamente la mayor, igual que haría Stremio.
  const chosen = sinOtrasPeliculas(videos, year).sort((a, b) => b.length - a.length)[0];
  if (!chosen) return null;
  return { fileIdx: torrent.isMultiFile ? chosen.index : undefined, size: chosen.length, fileName: chosen.path.split('/').pop() };
}

async function downloadTorrent(fetcher, url, timeoutMs) {
  const response = await fetchUpstream(fetcher, url, {
    maxBytes: MAX_TORRENT_BYTES,
    priority: 'low',
    hopMs: Math.max(8000, timeoutMs),
    signal: AbortSignal.timeout(budgetMs(timeoutMs)),
    headers: { Accept: 'application/x-bittorrent, application/octet-stream;q=0.9, */*;q=0.5' }
  });
  assertCompleteResponse(response);
  if (Number(response.headers.get('content-length')) > MAX_TORRENT_BYTES) throw new Error('Torrent demasiado grande');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_TORRENT_BYTES) throw new Error('Torrent demasiado grande');
  return parseTorrent(buffer);
}

export async function readTorrent(fetcher, url, timeoutMs = 4500) {
  const load = () => downloadTorrent(fetcher, url, timeoutMs);
  return isLiveFetcher(fetcher) ? torrentReadGate(String(url), load) : load();
}
