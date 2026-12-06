import { createHash } from 'node:crypto';
import { PUBLIC_TRACKERS, magnetUri, sanitizeTrackers } from './common.js';

export const MAX_TORRENT_BYTES = 4 * 1024 * 1024;
const MAX_DEPTH = 16;
const MAX_FILES = 2000;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

function decodeString(bytes) {
  try { return utf8.decode(bytes); } catch { return latin1.decode(bytes); }
}

// Decodificador bencode acotado que conserva los bytes exactos del diccionario `info` para calcular el SHA-1 v1.
function readValue(buf, pos, depth, onKey) {
  if (depth > MAX_DEPTH || pos >= buf.length) throw new Error('bencode inválido');
  const byte = buf[pos];
  if (byte === 0x69) { // 'i'
    const end = buf.indexOf(0x65, pos + 1); // 'e'
    if (end === -1 || end - pos > 24) throw new Error('entero inválido');
    const raw = latin1.decode(buf.subarray(pos + 1, end));
    if (!/^-?(?:0|[1-9]\d*)$/.test(raw)) throw new Error('entero inválido');
    const value = Number(raw);
    return { value: Number.isSafeInteger(value) ? value : 0, next: end + 1 };
  }
  if (byte === 0x6c) { // 'l'
    const list = [];
    let cursor = pos + 1;
    while (true) {
      if (cursor >= buf.length) throw new Error('lista sin cerrar');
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
      if (cursor >= buf.length) throw new Error('diccionario sin cerrar');
      if (buf[cursor] === 0x65) return { value: dict, next: cursor + 1 };
      const key = readValue(buf, cursor, depth + 1, null);
      if (!key.value?.bytes) throw new Error('clave no es cadena');
      const keyName = decodeString(key.value.bytes);
      const value = readValue(buf, key.next, depth + 1, onKey);
      dict[keyName] = value.value;
      if (depth === 0 && onKey) onKey(keyName, key.next, value.next);
      cursor = value.next;
    }
  }
  if (byte >= 0x30 && byte <= 0x39) { // dígito: cadena de bytes
    const colon = buf.indexOf(0x3a, pos); // ':'
    if (colon === -1 || colon - pos > 10) throw new Error('longitud inválida');
    const rawLen = latin1.decode(buf.subarray(pos, colon));
    if (!/^(?:0|[1-9]\d*)$/.test(rawLen)) throw new Error('longitud inválida');
    const length = Number(rawLen);
    const start = colon + 1;
    const end = start + length;
    if (end > buf.length) throw new Error('cadena truncada');
    return { value: { bytes: buf.subarray(start, end), length }, next: end };
  }
  throw new Error('tipo bencode desconocido');
}

const asText = value => value && value.bytes ? decodeString(value.bytes) : '';
const asInt = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

export function parseTorrent(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buf.length < 20 || buf.length > MAX_TORRENT_BYTES || buf[0] !== 0x64) throw new Error('Archivo .torrent inválido o demasiado grande');
  let infoSlice = null;
  const root = readValue(buf, 0, 0, (key, start, end) => {
    if (key === 'info' && !infoSlice) infoSlice = buf.subarray(start, end);
  });
  const info = root.value?.info;
  if (!infoSlice || !info || typeof info !== 'object') throw new Error('Falta diccionario info');
  const infoHash = createHash('sha1').update(infoSlice).digest('hex');
  const name = (asText(info['name.utf-8']) || asText(info.name)).replace(/[\u0000-\u001f/\\]/g, ' ').trim();
  if (!name) throw new Error('Torrent sin nombre');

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
  if (!files.length || size <= 0 || !Number.isSafeInteger(size)) throw new Error('Torrent sin archivos válidos');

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
  if (!/\.(?:mkv|mp4|m4v|avi|ts|wmv|mov|webm|mpg|mpeg)$/i.test(clean)) return false;
  const base = clean.split('/').pop();
  return !/(?:^|[.\s_-])sample[.\s_-]/i.test(base) && !/(?:^|\/)samples?\//i.test(clean);
}

// Anime: "Serie - 10", "Serie 10 [1080p]" o "第10集" sin temporada explícita.
function absoluteEpisodeInName(base, episode) {
  const patterns = [/(?:^|[\s._\[(\-])(\d{1,3})(?:v\d+)?(?!\d|p\b|kb|mb|gb|bit)/gi, /第\s*(\d{1,3})\s*[集话話]/g];
  for (const pattern of patterns) {
    for (const [, digits] of String(base).matchAll(pattern)) {
      if (Number(digits) === Number(episode)) return true;
    }
  }
  return false;
}

function fileMatchesEpisode(filePath, season, episode) {
  const clean = String(filePath).replace(/\\/g, '/');
  const base = clean.split('/').pop().replace(/\.[^.]+$/, '');
  const s = String(season).padStart(2, '0'), e = String(episode).padStart(2, '0');
  const sePattern = new RegExp(`(?:^|[^a-z0-9])s0*${season}e0*${episode}(?!\\d)`, 'i');
  const xPattern = new RegExp(`(?:^|[^a-z0-9])0*${season}x0*${episode}(?!\\d)`, 'i');
  const capPattern = new RegExp(`(?:^|[^a-z0-9])cap(?:itulo)?[.\\s_-]*0*${season}${e}(?!\\d)`, 'i');
  const multiEpisode = /\bS\d{1,2}E\d{1,3}(?:E\d{1,3}|-E?\d{1,3})(?![\dp])/i.test(base)
    || /\b\d{1,2}x\d{1,3}[-x]\d{1,3}(?!\d)/i.test(base)
    || /\bcap(?:itulo)?[.\s_-]*\d{3,4}(?:[._-]|al|\s+al\s+)\d{3,4}(?!\d)/i.test(base);
  if (!multiEpisode && (sePattern.test(base) || xPattern.test(base) || capPattern.test(base))) return true;
  // Anime sin temporada en el nombre: "[Grupo] Serie - 10 [1080p]". Se veta la numeración absoluta (>=100).
  if (!multiEpisode && Number(episode) < 100 && absoluteEpisodeInName(base, episode)) return true;
  // Carpetas o nombres con temporada explícita y numeración tipo "02 - Episodio.mkv", "E02.mkv" o "Cap.02.mkv".
  const seasonFolder = new RegExp(`(?:temporada|season|temp|s)\\s*0*${season}(?!\\d)`, 'i').test(clean.slice(0, -base.length));
  if (!seasonFolder) return false;
  if (new RegExp(`(?:^|[^a-z0-9])(?:e|ep|episodio|capitulo|cap)[.\\s_-]*0*${episode}(?!\\d)`, 'i').test(base)) return true;
  return new RegExp(`^0*${episode}(?:[\\s._-]|$)`, 'i').test(base)
    || new RegExp(`(?:^|[^0-9])${s}${e}(?!\\d)`, 'i').test(base)
    || absoluteEpisodeInName(base, episode);
}

// Devuelve fileIdx y tamaño del vídeo concreto; rechaza packs ambiguos o releases solo en RAR/ZIP.
export function selectVideoFile(torrent, { type, season, episode }) {
  const singleWithoutExt = !torrent.isMultiFile && torrent.files.length === 1
    && !/\.[a-z0-9]{2,5}$/i.test(torrent.files[0].path)
    && !/\b(?:rar|zip|7z|iso|img|exe|txt|nfo|srt|sub|jpg|png)\b/i.test(torrent.files[0].path)
    && torrent.files[0].length >= 50 * 1024 * 1024;
  const videos = torrent.files.filter(file => (isVideoPath(file.path) || singleWithoutExt) && file.length > 0);
  if (!videos.length) return null;
  if (type === 'series') {
    const matching = videos.filter(file => fileMatchesEpisode(file.path, season, episode));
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
  const chosen = [...videos].sort((a, b) => b.length - a.length)[0];
  return { fileIdx: torrent.isMultiFile ? chosen.index : undefined, size: chosen.length, fileName: chosen.path.split('/').pop() };
}

export async function readTorrent(fetcher, url, timeoutMs = 4500) {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/x-bittorrent, application/octet-stream;q=0.9, */*;q=0.5' }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_TORRENT_BYTES) throw new Error('Torrent demasiado grande');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_TORRENT_BYTES) throw new Error('Torrent demasiado grande');
  return parseTorrent(buffer);
}
