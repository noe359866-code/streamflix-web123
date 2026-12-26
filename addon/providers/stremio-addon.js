import { objectRows } from '../provider-support.js';
import { ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, magnetUri, parseSize, safeBytes, safeSeeders, sanitizeTrackers } from '../common.js';
import { json } from './support.js';

/**
 * Addons de Stremio de terceros que devuelven torrents por info-hash.
 * Solo se consulta `/stream/{type}/{id}.json` con IMDb; la respuesta se
 * convierte en magnets y se valida igual que el resto de fuentes torrent.
 * Cada origen activo puede cambiarse con su variable `*_BASE_URL` (solo HTTPS).
 *
 * Estado por defecto (decisión del propietario, 26-dic-2026, sin variables repo):
 * - Activos: TorrentsDB, FreeClaw, Magnetio y LatinoBox (este último verificado
 *   en vivo el 26-dic-2026 con la URL pública de su configurador en modo P2P:
 *   `org.latinobox.torbox` v1.3.1, "cascade_latino" — la consulta devolvió
 *   streams con infoHash, seeders y tamaño).
 * - Inactivos por defecto (la aportación no los toca, cero peticiones):
 *   Torrentio (inestable, 502; desde runners de GitHub casi siempre),
 *   Peerflix (HTTP 524 desde el 23-dic-2026),
 *   Comet (la instancia pública de ElfHosted devuelve sobre todo debrid) y
 *   MediaFusion (P2P depende del perfil de la instancia).
 *   Para reactivar cualquiera, fijar su `*_BASE_URL` con una URL HTTPS válida
 *   (origen + ruta, como Magnetio) en las variables del repositorio; `off` lo omite.
 */
export const STREMIO_ADDON_PROVIDERS = Object.freeze({
  torrentio: Object.freeze({ id: 'torrentio', source: 'Torrentio', urlEnv: 'TORRENTIO_BASE_URL', defaultBase: '' }),
  peerflix: Object.freeze({ id: 'peerflix', source: 'Peerflix', urlEnv: 'PEERFLIX_BASE_URL', defaultBase: '' }),
  torrentsdb: Object.freeze({ id: 'torrentsdb', source: 'TorrentsDB', urlEnv: 'TORRENTSDB_BASE_URL', defaultBase: 'https://torrentsdb.com' }),
  freeclaw: Object.freeze({ id: 'freeclaw', source: 'FreeClaw', urlEnv: 'FREECLAW_BASE_URL', defaultBase: 'https://freeclaw.duckbuck812.workers.dev' }),
  magnetio: Object.freeze({ id: 'magnetio', source: 'Magnetio', urlEnv: 'MAGNETIO_BASE_URL', defaultBase: 'https://magnetio.peterdsp.dev/sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|languages=es|subtitleLanguages=es' }),
  comet: Object.freeze({ id: 'comet', source: 'Comet', urlEnv: 'COMET_BASE_URL', defaultBase: '' }),
  mediafusion: Object.freeze({ id: 'mediafusion', source: 'MediaFusion', urlEnv: 'MEDIAFUSION_BASE_URL', defaultBase: '' }),
  // LatinoBox (español latino y castellano, P2P sin cuenta): URL pública
  // instalada por defecto depuis el configurador (https://latinobox.daleplay.biz/configure).
  // El base64url es {"userKey":"usr_p2p_...","torboxApiKey":"","resolutions":["2160p","1080p","720p","480p"],"maxSizeGB":120,"allowCam":false,"onlyCached":false,"langMode":"cascade_latino"}.
  // Si el servicio la rota o cambias de modo, fija `LATINOBOX_BASE_URL` con la tuya; `off` lo omite.
  latinobox: Object.freeze({ id: 'latinobox', source: 'LatinoBox', urlEnv: 'LATINOBOX_BASE_URL', defaultBase: 'https://latinobox.daleplay.biz/c/eyJ1c2VyS2V5IjoidXNyX3AycF8wOTJlMzAwOWM3MjdkZWE2NTViIiwidG9yYm94QXBpS2V5IjoiIiwicmVzb2x1dGlvbnMiOlsiMjE2MHAiLCIxMDgwcCIsIjcyMHAiLCI0ODBwIl0sIm1heFNpemVHQiI6MTIwLCJhbGxvd0NhbSI6ZmFsc2UsIm9ubHlDYWNoZWQiOmZhbHNlLCJsYW5nTW9kZSI6ImNhc2NhZGVfbGF0aW5vIn0' })
});

const MAX_STREAMS = 100;

export function validStremioBase(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function stremioBase(spec, env = process.env) {
  const configured = String(env?.[spec.urlEnv] ?? '').trim();
  if (configured) return validStremioBase(configured);
  return validStremioBase(spec.defaultBase);
}

function cleanText(value, max = 250) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Convierte `streams[]` de un addon de Stremio en filas de torrent con BTIH válido. */
export function parseStremioStreams(data, source) {
  if (!data || !Array.isArray(data.streams)) throw new SyntaxError(`Formato de respuesta ${source} inválido`);
  const items = [];
  const seen = new Set();
  for (const entry of objectRows(data.streams)) {
    const hash = typeof entry?.infoHash === 'string' && /^[a-f0-9]{40}$/i.test(entry.infoHash.trim())
      ? entry.infoHash.trim().toLowerCase()
      : null;
    if (!hash || seen.has(hash)) continue;
    const lines = String(entry.title || '').split('\n').map(line => cleanText(line)).filter(Boolean);
    const name = cleanText(entry?.behaviorHints?.filename || lines[0] || '', 250);
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(hash);
    const stats = lines.join(' ');
    const seeders = safeSeeders(stats.match(/(?:👤|👥)\s*([\d.,]+)/u)?.[1]?.replace(/[.,]/g, ''));
    const declaredSize = parseSize(stats.match(/💾\s*([\d.,]+\s*[KMGT]i?B)/iu)?.[1] ?? '');
    // Algunos addons solo informan el tamaño del archivo en behaviorHints.videoSize.
    const videoSize = safeBytes(entry?.behaviorHints?.videoSize);
    const size = declaredSize || videoSize;
    const trackers = (Array.isArray(entry.sources) ? entry.sources : [])
      .filter(value => typeof value === 'string' && value.startsWith('tracker:'))
      .map(value => value.slice('tracker:'.length).replace(/[\u0000-\u0020\u007f\u200b-\u200d\ufeff]+/g, ''));
    items.push({
      source,
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= MAX_STREAMS) break;
  }
  return items;
}

export async function queryStremioAddon(fetcher, spec, { type, imdb, season, episode }, env = process.env) {
  const base = stremioBase(spec, env);
  if (!base || !['movie', 'series'].includes(type)) return [];
  if (typeof imdb !== 'string' || !/^tt\d{1,10}$/.test(imdb)) return [];
  let id = imdb;
  if (type === 'series') {
    const s = Number(season);
    const e = Number(episode);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < 1 || s > 999 || e > 999) return [];
    id = `${imdb}:${s}:${e}`;
  }
  const data = await json(fetcher, `${base}/stream/${type}/${id}.json`);
  return parseStremioStreams(data, spec.source);
}
