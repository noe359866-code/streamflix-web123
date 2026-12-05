import { getDirectStreams } from './direct.js';
const manifest = {
  id: 'org.streamflix.torrents', version: '1.4.0', name: 'Torrent Pro',
  description: 'Torrents y vídeo directo opcional en HLS y MP4.',
  behaviorHints: { configurable: true, p2p: true },
  resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: []
};

const endpoints = {
  knaben: 'https://api.knaben.org/v1',
  blackhole: 'https://theblackholebay.lol/api/search',
  torrentscsv: 'https://torrents-csv.com/service/search',
  apibay: 'https://apibay.org/q.php'
};

async function json(fetcher, url, options = {}) {
  const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', ...options.headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function urlWith(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
function hashOf(value) {
  if (typeof value !== 'string') return null;
  let hash = value.match(/^(?:[a-f\d]{40}|[a-z2-7]{32})$/i)?.[0];
  if (!hash && value.startsWith('magnet:?')) {
    try {
      const xt = new URL(value).searchParams.getAll('xt').find(x => /^urn:btih:(?:[a-f\d]{40}|[a-z2-7]{32})$/i.test(x));
      hash = xt?.slice(9);
    } catch { return null; }
  }
  if (!hash) return null;
  if (hash.length === 40) return hash.toLowerCase();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, buffer = 0, hex = '';
  for (const c of hash.toUpperCase()) {
    buffer = (buffer << 5) | alphabet.indexOf(c); bits += 5;
    if (bits >= 8) { bits -= 8; hex += ((buffer >>> bits) & 255).toString(16).padStart(2, '0'); }
  }
  return hex;
}
function trackers(magnet) {
  if (typeof magnet !== 'string' || !magnet.startsWith('magnet:?')) return [];
  try {
    return [...new Set(new URL(magnet).searchParams.getAll('tr').filter(tr => {
      try { const u = new URL(tr); return ['udp:', 'http:', 'https:'].includes(u.protocol) && !!u.hostname && !u.username && !u.password && tr.length <= 512; } catch { return false; }
    }).map(tr => `tracker:${tr}`))].slice(0, 30);
  } catch { return []; }
}
function normalize(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function matches(title, name, type, season, episode, year) {
  const normalizedTitle = normalize(title), normalizedName = normalize(name);
  if (!normalizedTitle || !(` ${normalizedName} `.includes(` ${normalizedTitle} `))) return false;
  if (type === 'series') {
    const match = name.match(/\bS(\d{1,2})E(\d{1,3})(?!\d)/i) || name.match(/\b(\d{1,2})x(\d{1,3})(?!\d)/i);
    // No fileIdx is available: reject multi-episode releases to avoid playing the wrong file.
    if (/\bS\d{1,2}E\d{1,3}(?:E\d{1,3}|-E?\d{1,3})/i.test(name) || /\b\d{1,2}x\d{1,3}[-x]\d{1,3}/i.test(name)) return false;
    return !!match && Number(match[1]) === season && Number(match[2]) === episode;
  }
  if (/\bS\d{1,2}(?:E\d{1,3})?\b/i.test(name)) return false;
  const years = name.match(/\b(?:19|20)\d{2}\b/g);
  return !year || !years || years.includes(String(year));
}
function stream(item) {
  const infoHash = hashOf(item.hash) || hashOf(item.magnet);
  if (!infoHash) return null;
  const size = Number(item.size);
  const details = [item.name, Number.isFinite(Number(item.seeders)) ? `👤 ${Number(item.seeders)}` : '', size > 0 ? `💾 ${(size / 1073741824).toFixed(2)} GB` : ''].filter(Boolean).join('\n');
  const sources = trackers(item.magnet);
  return { name: 'Torrent Pro', title: details, infoHash, ...(sources.length ? { sources } : {}) };
}
export const defaults = { providers: ['knaben', 'blackhole', 'torrentscsv', 'apibay'], direct: [], formats: ['hls', 'mp4'], languages: ['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino', 'unknown'], qualities: ['2160p', '1080p', '720p', 'other'], sort: 'seeders', limit: 30 };
const optionalProviders = ['torznab'];
export function parseConfig(token) {
  if (!token || token.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const c = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    const providers = c.providers === undefined ? (Array.isArray(c.direct) && c.direct.length ? [] : [...defaults.providers]) : c.providers;
    const direct = c.direct ?? [], formats = c.formats ?? defaults.formats;
    const qualities = c.qualities ?? defaults.qualities, sort = c.sort ?? defaults.sort;
    let languages = c.languages ?? defaults.languages;
    if (c.languageVersion !== undefined && c.languageVersion !== 2) return null;
    if (c.languageVersion === undefined && languages.includes('portugues') && !languages.includes('portugues-br')) languages = [...languages, 'portugues-br'];
    const validList = (list, allowed, empty = false) => Array.isArray(list) && (empty || list.length > 0) && list.every(x => allowed.includes(x)) && new Set(list).size === list.length;
    if (!validList(providers, [...defaults.providers, ...optionalProviders, 'yts', 'solid'], true) || !validList(direct, ['videoapp', 'vimeus'], true) || !validList(formats, defaults.formats, !direct.length) || !validList(qualities, defaults.qualities) || !validList(languages, defaults.languages) || !['seeders', 'quality'].includes(sort) || !Number.isInteger(c.limit) || c.limit < 1 || c.limit > 100) return null;
    const activeProviders = providers.filter(p => defaults.providers.includes(p) || optionalProviders.includes(p));
    if (!activeProviders.length && !direct.length && !providers.some(p => p === 'yts' || p === 'solid')) return null;
    return { providers: activeProviders, direct, formats, qualities, languages, sort, limit: c.limit };
  } catch { return null; }
}
// Detecta etiquetas habituales sin confundir el idioma de subtítulos con el del audio.
export function languagesOf(name, mediaTitle = '') {
  const raw = String(name || '');
  let text = normalize(raw.replace(/[\/&]/g, ' and '));
  const normalizedTitle = normalize(String(mediaTitle || '').replace(/[\/&]/g, ' and '));
  if (normalizedTitle) {
    const titlePattern = new RegExp(`\\b${normalizedTitle.replace(/\s+/g, '\\s+')}\\b`, 'g');
    text = text.replace(titlePattern, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();
  const bracketText = [...raw.matchAll(/\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g)]
    .map(match => normalize((match[1] ?? match[2] ?? match[3]).replace(/[\/&]/g, ' and ')))
    .filter(Boolean)
    .join(' ');
  const languageTerm = '(?:spanish\\s+(?:latin|latino|latina|latam)|latin\\s+spanish|espanol\\s+(?:latino|latina|latam)|es\\s+(?:la|mx|419|es)|(?:esp|spa)\\s+lat|(?:esp|spa)\\s+es|brazilian\\s+portuguese|portuguese\\s+(?:(?:from\\s+)?brazil|(?:from\\s+)?portugal|european)|portugues\\s+(?:(?:de|do)\\s+)?(?:brasil|brazil|portugal)|portugues\\s+(?:brasileiro|brasileira|europeu|europeia)|pt\\s+(?:br|pt)|por\\s+(?:br|pt)|ptbr|porbr|ptpt|porpt|french|francais|frances|portuguese|portugues|brazilian|german|deutsch|aleman|alemao|italian|italiano|italiana|japanese|japones|japonesa|korean|coreano|coreana|russian|ruso|rusa|chinese|chino|china|mandarin|cantonese|spanish|espanol|espanola|latino|latina|latam|castellano|castilian|spain|espana|english|ingles|eng|fra|fre|por|deu|ger|ita|jpn|kor|rus|zho|chi|spa|esp|fr|pt|br|de|it|ja|jp|ko|kr|ru|zh|cn)';
  const languageList = `${languageTerm}(?:\\s+(?:and|y|or|o)\\s+${languageTerm})*`;
  const subtitleMarker = '(?:sub|subs|subbed|subtitle|subtitles|softsub|softsubs|hardsub|hardsubs|subtitulos|subtitulo|subtitulado|subtitulada)';
  const stripSubtitleLanguages = value => value
    .replace(new RegExp(`\\b${subtitleMarker}\\b(?:\\s+(?:in|en|language))?\\s+${languageList}\\b`, 'g'), ' ')
    .replace(new RegExp(`\\b${languageList}\\s+\\b${subtitleMarker}\\b`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = stripSubtitleLanguages(text);
  const tags = stripSubtitleLanguages(bracketText);
  const audioCode = codes => new RegExp(`\\b(?:audio|dub|dubbed|dublado|idioma|language)\\s+(?:${codes})\\b`).test(text);
  const latino = /\b(?:latino|latina|latam|spanish\s+latin|spanish\s+latam|latin\s+spanish|espanol\s+latino|espanol\s+latam|(?:es|esp|spa)\s+(?:la|lat|latam|mx|419))\b/.test(text)
    || /\b(?:lat|latam|latino|latina|es\s+(?:la|mx|419)|(?:esp|spa)\s+lat)\b/.test(tags);
  const castellano = /\b(?:castellano|castilian|spain\s+spanish|spanish\s+spain|espanol\s+(?:de\s+)?espana|espana\s+spanish|(?:es|esp|spa)\s+es)\b/.test(text)
    || /\b(?:cast|castellano|castilian|es\s+es|(?:esp|spa)\s+es)\b/.test(tags);
  const spanish = /\b(?:spanish|espanol|espanola|spa|esp)\b/.test(text)
    || audioCode('es|spa|esp')
    || /\b(?:es|spa|esp)\b/.test(tags);
  const english = /\b(?:english|ingles|eng)\b/.test(text)
    || audioCode('en|eng')
    || /\b(?:en|eng)\b/.test(tags);
  const french = /\b(?:french|francais|frances|fra|fre)\b/.test(text)
    || audioCode('fr|fra|fre')
    || /\b(?:fr|fra|fre)\b/.test(tags);
  const portugueseBrazil = /\b(?:brazilian(?:\s+portuguese)?|portuguese\s+(?:(?:from\s+)?brazil)|portugues\s+(?:(?:de|do)\s+)?(?:brasil|brazil)|portugues\s+(?:brasileiro|brasileira)|pt\s+br|por\s+br|ptbr|porbr)\b/.test(text)
    || audioCode('pt\\s+br|por\\s+br|ptbr|porbr|br|bra')
    || /\b(?:pt\s+br|por\s+br|ptbr|porbr|br|bra)\b/.test(tags);
  const portuguesePortugal = /\b(?:european\s+portuguese|portuguese\s+(?:(?:from\s+)?portugal|european)|portugues\s+(?:(?:de|do)\s+)?portugal|portugues\s+(?:europeu|europeia)|pt\s+pt|por\s+pt|ptpt|porpt)\b/.test(text)
    || audioCode('pt\\s+pt|por\\s+pt|ptpt|porpt')
    || /\b(?:pt\s+pt|por\s+pt|ptpt|porpt)\b/.test(tags);
  const portuguese = /\b(?:portuguese|portugues|por)\b/.test(text)
    || audioCode('pt|por')
    || /\b(?:pt|por)\b/.test(tags);
  const german = /\b(?:german|deutsch|aleman|alemao|deu|ger)\b/.test(text)
    || audioCode('de|deu|ger')
    || /\b(?:de|deu|ger)\b/.test(tags);
  const italian = /\b(?:italian|italiano|italiana|ita)\b/.test(text)
    || audioCode('it|ita')
    || /\b(?:it|ita)\b/.test(tags);
  const japanese = /\b(?:japanese|japones|japonesa|jpn)\b/.test(text)
    || audioCode('ja|jp|jpn')
    || /\b(?:ja|jp|jpn)\b/.test(tags);
  const korean = /\b(?:korean|coreano|coreana|kor)\b/.test(text)
    || audioCode('ko|kr|kor')
    || /\b(?:ko|kr|kor)\b/.test(tags);
  const russian = /\b(?:russian|ruso|rusa|rus)\b/.test(text)
    || audioCode('ru|rus')
    || /\b(?:ru|rus)\b/.test(tags);
  const chinese = /\b(?:chinese|chino|china|mandarin|cantonese|zho|chi)\b/.test(text)
    || audioCode('zh|zho|chi|cn')
    || /\b(?:zh|zho|chi|cn)\b/.test(tags);
  const languages = [];
  if (latino) languages.push('latino');
  if (castellano) languages.push('castellano');
  if (spanish && !latino && !castellano) languages.push('espanol');
  if (english) languages.push('ingles');
  if (french) languages.push('frances');
  if (portuguesePortugal || (portuguese && !portugueseBrazil)) languages.push('portugues');
  if (portugueseBrazil) languages.push('portugues-br');
  if (german) languages.push('aleman');
  if (italian) languages.push('italiano');
  if (japanese) languages.push('japones');
  if (korean) languages.push('coreano');
  if (russian) languages.push('ruso');
  if (chinese) languages.push('chino');
  return languages.length ? languages : ['unknown'];
}
function quality(item) {
  const name = item.name || '';
  if (/\b(2160p|4k)\b/i.test(name)) return '2160p';
  if (/\b1080p\b/i.test(name)) return '1080p';
  if (/\b720p\b/i.test(name)) return '720p';
  return 'other';
}
function decodeXml(value) {
  return String(value || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([\da-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity]);
}
function xmlText(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i'));
  return match ? decodeXml(match[1]).trim() : '';
}
function xmlAttribute(attributes, name) {
  const match = String(attributes).match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match ? decodeXml(match[2]) : '';
}
function parseTorznabItems(xml) {
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const attributes = [];
    for (const [, raw] of block.matchAll(/<(?:[\w.-]+:)?attr\b([^>]*)\/?>/gi)) {
      attributes.push({ name: xmlAttribute(raw, 'name').toLowerCase(), value: xmlAttribute(raw, 'value') });
    }
    const values = name => attributes.filter(attribute => attribute.name === name).map(attribute => attribute.value);
    const link = xmlText(block, 'link');
    const enclosure = block.match(/<enclosure\b([^>]*)\/?\s*>/i);
    const candidates = [link, enclosure && xmlAttribute(enclosure[1], 'url'), ...values('magneturl'), ...values('download')].filter(Boolean);
    const magnet = candidates.find(value => /^magnet:\?/i.test(value)) || '';
    const rawHash = values('infohash')[0] || values('hash')[0] || '';
    const hashMatch = rawHash.match(/(?:urn:btih:)?([a-f\d]{40}|[a-z2-7]{32})/i);
    const seeders = Number(values('seeders')[0] ?? xmlText(block, 'seeders'));
    const size = Number(xmlText(block, 'size') || values('size')[0]);
    const name = xmlText(block, 'title');
    if (!name || (!hashMatch && !hashOf(magnet))) continue;
    items.push({ name, hash: hashMatch?.[1] || undefined, magnet: magnet || undefined, size, seeders, languages: values('language').map(language => `[${language}]`).join(' ') });
    if (items.length >= 100) break;
  }
  return items;
}
async function fetchTorznab(fetcher, type, imdb, meta, season, episode) {
  const configuredUrl = process.env.TORZNAB_URL?.trim();
  if (!configuredUrl) return [];
  let endpoint;
  try { endpoint = new URL(configuredUrl); } catch { return []; }
  if (!['http:', 'https:'].includes(endpoint.protocol) || !endpoint.hostname || endpoint.username || endpoint.password) return [];
  const params = {
    t: type === 'series' ? 'tvsearch' : 'movie',
    q: meta.name,
    imdbid: imdb,
    limit: '100',
    offset: '0'
  };
  if (meta.year) params.year = String(meta.year);
  if (type === 'series') { params.season = String(season); params.ep = String(episode); }
  if (process.env.TORZNAB_API_KEY) params.apikey = process.env.TORZNAB_API_KEY;
  const response = await fetcher(urlWith(endpoint.toString(), params), {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8' }
  });
  if (!response.ok) throw new Error(`Torznab HTTP ${response.status}`);
  const xml = await response.text();
  if (typeof xml !== 'string' || xml.length > 2_000_000) return [];
  return parseTorznabItems(xml);
}
async function sources(fetcher, type, imdb, meta, season, episode, config) {
  const query = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  const providers = {
    knaben: async () => {
      const data = await json(fetcher, endpoints.knaben, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 100, hide_unsafe: true, hide_xxx: true }) });
      return (data.hits || []).map(t => ({ source: 'Knaben', name: t.title, hash: t.hash, magnet: t.magnetUrl, size: t.bytes, seeders: t.liveSeeders ?? t.seeders }));
    },
    blackhole: async () => {
      const data = await json(fetcher, urlWith(endpoints.blackhole, { q: query, category: '200' }));
      return (data.results || []).map(t => ({ source: 'Black Hole Bay', name: t.name, hash: t.info_hash, magnet: t.magnet, size: t.size, seeders: t.seeders }));
    },
    torrentscsv: async () => {
      const data = await json(fetcher, urlWith(endpoints.torrentscsv, { q: query, size: 100 }));
      return (Array.isArray(data.torrents) ? data.torrents : []).slice(0, 100).map(t => ({
        source: 'Torrents-CSV', name: t.name, hash: t.infohash || t.info_hash || t.hash,
        magnet: t.magnet, size: t.size_bytes ?? t.size, seeders: t.seeders ?? t.seeds
      }));
    },
    apibay: async () => {
      const data = await json(fetcher, urlWith(endpoints.apibay, { q: query, cat: 200 }));
      return (Array.isArray(data) ? data : []).slice(0, 100).map(t => ({
        source: 'APiBay', name: t.name, hash: t.info_hash || t.infohash || t.hash,
        magnet: t.magnet || t.magnet_url, size: t.size_bytes ?? t.size, seeders: t.seeders ?? t.seeds
      }));
    },
    torznab: async () => fetchTorznab(fetcher, type, imdb, meta, season, episode)
  };
  const results = await Promise.allSettled(config.providers.map(p => providers[p]()));
  const seen = new Set();
  const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
    .filter(t => matches(meta.name, t.name || '', type, season, episode, meta.year) && config.qualities.includes(quality(t)) && languagesOf(`${t.name || ''} ${t.languages || ''}`, meta.name).some(language => (config.languages || defaults.languages).includes(language)));
  const rank = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
  items.sort((a, b) => config.sort === 'quality' ? rank[quality(b)] - rank[quality(a)] || (Number(b.seeders) || 0) - (Number(a.seeders) || 0) : (Number(b.seeders) || 0) - (Number(a.seeders) || 0));
  return items.map(stream).filter(s => s && !seen.has(s.infoHash) && seen.add(s.infoHash)).slice(0, config.limit);
}
export async function getStreams(type, id, fetcher = fetch, config = defaults) {
  const match = String(id).match(/^(tt\d+)(?::(\d+):(\d+))?$/);
  if (!match || !['movie', 'series'].includes(type) || (type === 'series' && (!match[2] || !match[3] || +match[2] > 999 || +match[3] > 999 || +match[3] < 1)) || (type === 'movie' && match[2])) return [];
  const season = Number(match[2]), episode = Number(match[3]);
  const direct = getDirectStreams(type, match[1], season, episode, config, fetcher);
  const torrents = (async () => {
    if (!config.providers.length) return [];
    try {
      const data = await json(fetcher, `https://v3-cinemeta.strem.io/meta/${type}/${match[1]}.json`);
      const meta = data.meta;
      if (!meta?.name) return [];
      meta.year = Number(meta.year || String(meta.releaseInfo || '').match(/\d{4}/)?.[0]) || undefined;
      return await sources(fetcher, type, match[1], meta, season, episode, config);
    } catch { return []; }
  })();
  const [torrentStreams, directStreams] = await Promise.all([torrents, direct]);
  // Reserve room for both kinds when a user enables direct video.
  const combined = [...torrentStreams, ...directStreams];
  if (torrentStreams.length && directStreams.length && config.limit > 1 && torrentStreams.length >= config.limit) {
    return [...torrentStreams.slice(0, config.limit - 1), directStreams[0]];
  }
  return combined.slice(0, config.limit);
}
export { manifest, matches };
