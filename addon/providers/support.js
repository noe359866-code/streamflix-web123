import { AddonError, classifyError, getRequestSignal, remainingRequestMs } from '../errors.js';
import { checkCancellation, isAntiBotHtml, sourceUnavailable } from '../provider-support.js';
import { assertCompleteResponse, fetchUpstream } from '../request.js';
// Transporte y política compartida de los adaptadores externos.

export const endpoints = {
  knaben: 'https://api.knaben.org/v1',
  blackhole: 'https://theblackholebay.lol/api/search',
  torrentscsv: 'https://torrents-csv.com/service/search',
  apibay: 'https://apibay.org/q.php',
  yts: ['https://movies-api.accel.li/api/v2/list_movies.json', 'https://yts.pw/api/v2/list_movies.json'],
  solid: 'https://solidtorrents.eu/api/v1/search',
  bitsearch: 'https://bitsearch.eu/api/v1/search',
  bt4g: 'https://bt4gprx.com/search',
  torrentdownload: 'https://www.torrentdownload.info/feed',
  torrentdownloads: 'https://www.torrentdownloads.pro/rss.xml',
  limetorrents: 'https://www.limetorrents.fun/searchrss',
  yourbittorrent: 'https://yourbittorrent.com/api/search.json',
  torrentfunk: 'https://www.torrentfunk.com/api/search.json',
  torrentela: 'https://torrentela.com',
  rutor: ['https://rutor.info', 'https://rutor.is'],
  eztv: 'https://eztvx.to/api/get-torrents',
  therarbgBases: ['https://therarbg.com', 'https://torrentgalaxy.info'],
  animetosho: 'https://feed.animetosho.net/json',
  subsplease: 'https://subsplease.org/api/',
  nekobt: 'https://nekobt.to/api/torznab/api',
  tokyotosho: 'https://www.tokyotosho.info/rss.php',
  anirena: 'https://www.anirena.com',
  acgrip: 'https://acg.rip',
  acgnx: 'https://www.acgnx.se/rss.xml',
  dmhy: 'https://share.dmhy.org',
  nyaa: ['https://nyaa.si', 'https://nyaa.media'],
  animegarden: 'https://api.animes.garden/resources',
  youplex: 'https://youplex.cc/api/torrents',
  tsukihime: 'https://api.tsukihime.org/v1/search/torrents',
  tsukihimeTorrents: 'https://api.tsukihime.org/v1/torrents',
  torrentsome: 'https://torrentsome276.com',
  kickass: 'https://kkat.net',
  x1337x: 'https://1337x.to',
  tpbrun: 'https://tpb.run',
  btsow: 'https://btsow.yachts',
  mikan: 'https://mikanani.me',
  torrentgalaxy: ['https://torrentgalaxy.online', 'https://torrentgalaxy.info'],
  extratorrent: 'https://extratorrent.st',
  extto: 'https://ext.to',
  trk: 'https://trk.st',
  dhtso: 'https://dht.so',
  zeromag: 'https://0mag.net',
  torrentquest: 'https://torrentquest.com',
  damag: 'https://damag.net',
  cinecalidad: 'https://www.cinecalidad.my',
  hdrtorrent: ['https://hdrtorrents.net', 'https://apachetorrents.com', 'https://redestorrents.com'],
  torrenttip: 'https://torrenttip256.top',
  bangumimoe: 'https://bangumi.moe',
  anilibria: 'https://aniliberty.top',
  anibt: 'https://anibt.net',
  shanaproject: 'https://www.shanaproject.com',
  seadex: ['https://seadex.moe', 'https://releases.moe'],
  zamundalife: 'https://zamunda.life',
  filemood: 'https://filemood.com',
  sktorrent: 'https://sktorrent.eu',
  btdirectory: ['https://www.btmulu.cyou', 'https://www.btmulu.cfd', 'https://www.btmulu.help', 'https://www.btmulu.beauty'],
  bigfangroup: ['https://bigfangroup.org', 'https://www.freebfg.org'],
  comando: ['https://comando1.com', 'https://comando.la'],
  bt1lou: 'https://www.1lou.me',
  nnmclub: 'https://nnmclub.to',
  srrdb: 'https://api.srrdb.com/v1',
  xrel: 'https://api.xrel.to/v2'
};

export async function json(fetcher, url, options = {}) {
  const response = await fetchUpstream(fetcher, url, { ...options, headers: { Accept: 'application/json', ...options.headers } });
  assertCompleteResponse(response);
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new SyntaxError('Respuesta JSON inválida');
  return data;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
const DECODERS = new Map([['windows-1251', new TextDecoder('windows-1251')]]);

export function decodeHtmlBytes(input, contentType = '', fallbackEncoding = 'windows-1251') {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  const headerCharset = String(contentType || '').match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]?.toLowerCase() || '';
  if (headerCharset.includes('1251')) {
    return (DECODERS.get('windows-1251') || new TextDecoder('windows-1251')).decode(bytes);
  }
  try {
    return strictUtf8.decode(bytes);
  } catch {
    let decoder = DECODERS.get(fallbackEncoding);
    if (!decoder) {
      decoder = new TextDecoder(fallbackEncoding);
      DECODERS.set(fallbackEncoding, decoder);
    }
    return decoder.decode(bytes);
  }
}

export async function fetchDecodedHtml(fetcher, url, { fallbackEncoding = 'windows-1251', ...options } = {}) {
  const response = await fetchUpstream(fetcher, url, {
    ...options,
    headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', ...options.headers }
  });
  assertCompleteResponse(response);
  if (typeof response.arrayBuffer === 'function') {
    const ab = await response.arrayBuffer();
    const ct = typeof response.headers?.get === 'function' ? (response.headers.get('content-type') || '') : '';
    return decodeHtmlBytes(ab, ct, fallbackEncoding);
  }
  return response.text();
}

export function httpsMirrorUrls(configured, fallbacks) {
  const bases = [];
  for (const candidate of configured ? [configured] : fallbacks) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password && !bases.includes(url.origin)) bases.push(url.origin);
    } catch { /* ignorar dominio inválido */ }
  }
  return bases;
}

export function magnetTrackerList(magnet) {
  if (typeof magnet !== 'string' || !magnet.startsWith('magnet:?')) return [];
  const query = magnet.slice(8).split('#')[0];
  if (!query) return [];
  const out = [];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq !== 2) continue;
    const key = part.slice(0, 2);
    if (key !== 'tr' && key !== 'TR' && key.toLowerCase() !== 'tr') continue;
    const rawVal = part.slice(3);
    if (!rawVal) continue;
    try {
      out.push(decodeURIComponent(rawVal.includes('+') ? rawVal.replace(/\+/g, ' ') : rawVal));
    } catch {
      /* parámetro tr malformado */
    }
  }
  return out;
}

export const UPSTREAM_COOLDOWN_MS = 10 * 60_000;
export const isAntiBotChallenge = body => isAntiBotHtml(String(body || ''), 6000);

/**
 * Conmutación unificada entre espejos HTTPS con enfriamiento adaptativo (`Retry-After`),
 * poda automática de entradas caducadas y corte inmediato ante aborto o agotamiento de plazo.
 */
export async function withMirrorFailover(candidates, cooldownMap, trackHealth, fn, {
  cooldownMs = UPSTREAM_COOLDOWN_MS,
  abortOnTimeout = false
} = {}) {
  const all = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
  if (!all.length) return [];
  const now = Date.now();
  let earliestExpiry = Infinity;
  if (trackHealth && cooldownMap) {
    for (const [key, until] of cooldownMap) {
      if (until <= now) cooldownMap.delete(key);
      else if (until < earliestExpiry) earliestExpiry = until;
    }
  }
  const active = trackHealth && cooldownMap
    ? all.filter(candidate => (cooldownMap.get(candidate) || 0) <= now)
    : all;
  if (trackHealth && cooldownMap && !active.length) {
    const retryAfterMs = Number.isFinite(earliestExpiry) ? Math.max(1_000, earliestExpiry - now) : undefined;
    throw new AddonError(
      'UPSTREAM_UNAVAILABLE',
      'La fuente no está disponible temporalmente.',
      503,
      retryAfterMs ? { retryAfterMs } : undefined
    );
  }
  let lastError = null;
  for (const candidate of active.length ? active : all) {
    checkCancellation();
    if (remainingRequestMs() <= 0) {
      throw new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
    }
    try {
      const result = await fn(candidate);
      if (trackHealth && cooldownMap) cooldownMap.delete(candidate);
      return result;
    } catch (error) {
      checkCancellation();
      const classified = classifyError(error);
      if (getRequestSignal()?.aborted || remainingRequestMs() <= 0 || (abortOnTimeout && classified.code === 'UPSTREAM_TIMEOUT')) {
        throw error;
      }
      if (!lastError || classifyError(lastError).code !== 'RATE_LIMITED' || classified.code === 'RATE_LIMITED') {
        lastError = error;
      }
      if (trackHealth && cooldownMap) {
        const penalty = Math.min(30 * 60_000, Math.max(cooldownMs, classified.retryAfterMs || 0));
        cooldownMap.set(candidate, Date.now() + penalty);
      }
    }
  }
  throw lastError || sourceUnavailable();
}
