import { assertCompleteResponse, fetchUpstream } from '../request.js';
// Transporte y política compartida de los adaptadores externos.

export const endpoints = {
  knaben: 'https://api.knaben.org/v1',
  blackhole: 'https://theblackholebay.lol/api/search',
  torrentscsv: 'https://torrents-csv.com/service/search',
  apibay: 'https://apibay.org/q.php',
  yts: ['https://movies-api.accel.li/api/v2/list_movies.json', 'https://yts.pw/api/v2/list_movies.json'],
  solid: 'https://solidtorrents.eu/api/v1/search',
  x1337: 'https://1337x.to',
  btdig: 'https://btdig.com/search',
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
  bt52: ['https://7e1o9rbz.529075.xyz', 'https://is290ll2.529075.xyz', 'https://xrzocy76.529076.xyz'],
  kickass: 'https://kkat.net',
  btsow: 'https://btsow.yachts',
  mikan: 'https://mikanani.me'
};

export async function json(fetcher, url, options = {}) {
  const response = await fetchUpstream(fetcher, url, { ...options, headers: { Accept: 'application/json', ...options.headers } });
  assertCompleteResponse(response);
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new SyntaxError('Respuesta JSON inválida');
  return data;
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
  try { return new URL(String(magnet || '')).searchParams.getAll('tr'); }
  catch { return []; }
}

export const UPSTREAM_COOLDOWN_MS = 10 * 60_000;
export const isAntiBotChallenge = body => /ddos-guard|just a moment|cf-chl|checking your browser/i.test(String(body).slice(0, 5000));
