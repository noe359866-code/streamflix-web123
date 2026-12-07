import { AddonError, classifyError, withDeadline, validStreamId } from './errors.js';
import { formatStreamPresentation, isValidStreamStyle, signaturePresentation } from './presentation.js';
import { getArchiveStreams } from './archive.js';
import { getOpenCinemaStreams } from './open-cinema.js';
import { getDiscoveryMediaStreams } from './discovery-media.js';
import { queryYgg } from './ygg.js';
import { parseShowRssFeed, queryShowRss } from './showrss.js';
import { queryTorrentBy } from './torrentby.js';
import { queryTorrent9 } from './torrent9.js';
import { queryUindex } from './uindex.js';
import { queryRutrackerRu } from './rutracker-ru.js';
import { queryTorlock } from './torlock.js';
import { cinemetaCatalogs } from './catalog.js';
import { queryRargb } from './rargb.js';
import { isVideoPath, readTorrent, selectVideoFile } from './torrent-file.js';
import {
  PUBLIC_TRACKERS, createRequestGate, decodeXml, hashOf, htmlHref, htmlText, magnetUri, matches, normalize,
  parseSize, sanitizeTrackers, text, trackers, urlWith, xmlAttribute, xmlNamespacedText, xmlText
} from './common.js';
import { SPANISH_PROVIDERS, querySpanish } from './spanish.js';

export { matches, parseSize, createRequestGate } from './common.js';
export { parseTorrent, selectVideoFile } from './torrent-file.js';
export { parseTorrentByHtml, queryTorrentBy } from './torrentby.js';
export { parseTorrent9SearchHtml, parseTorrent9DetailMagnet, queryTorrent9 } from './torrent9.js';
export { parseUindexHtml, queryUindex } from './uindex.js';
export { parseRutrackerRuHtml, queryRutrackerRu, rutrackerRuEpisodeTag } from './rutracker-ru.js';
export { parseTorlockListHtml, parseTorlockMagnetHtml, queryTorlock } from './torlock.js';
export { parseRargbListHtml, parseRargbMagnetHtml, queryRargb } from './rargb.js';
export { parseShowRssFeed, queryShowRss } from './showrss.js';
export {
  decryptAcortalink, parseEliteTorrentDetail, parseEliteTorrentSearch,
  parseHackTorrentSerieHtml, parseImdbSpanishTitles,
  parseMejorTorrentSearch, parseMejorTorrentDetail, parseDivxTotalSearch,
  parseDivxTotalDetail, parsePasateaTorrentDetail, resolvePasateaTorrentUrl,
  querySpanishDirect
} from './spanish.js';

const manifest = {
  id: 'org.streamflix.torrents', version: '1.11.0', name: 'Torrent Pro',
  description: 'Catálogos por plataforma y región, torrents en varios idiomas y MP4 de Internet Archive.',
  behaviorHints: { configurable: true, p2p: true },
  // El manifiesto estático ya declara las listas sin clave; el servidor añade las de plataforma.
  resources: ['stream', 'catalog'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: cinemetaCatalogs()
};

const endpoints = {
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
  nyaa: ['https://nyaa.si', 'https://nyaa.media'],
  animegarden: 'https://api.animes.garden/resources',
  youplex: 'https://youplex.cc/api/torrents',
  tsukihime: 'https://api.tsukihime.org/v1/search/torrents',
  tsukihimeTorrents: 'https://api.tsukihime.org/v1/torrents'
};

async function json(fetcher, url, options = {}) {
  const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', ...options.headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new SyntaxError('Respuesta JSON inválida');
  return data;
}

export const LANGUAGE_BADGES = {
  latino: '🇲🇽 Latino',
  castellano: '🇪🇸 Castellano',
  espanol: '🇪🇸 Español',
  ingles: '🇬🇧 Inglés',
  frances: '🇫🇷 Francés',
  portugues: '🇵🇹 Portugués',
  'portugues-br': '🇧🇷 Portugués BR',
  aleman: '🇩🇪 Alemán',
  italiano: '🇮🇹 Italiano',
  japones: '🇯🇵 Japonés',
  coreano: '🇰🇷 Coreano',
  ruso: '🇷🇺 Ruso',
  chino: '🇨🇳 Chino',
  turco: '🇹🇷 Turco',
  arabe: '🇸🇦 Árabe',
  polaco: '🇵🇱 Polaco',
  hungaro: '🇭🇺 Húngaro',
  tailandes: '🇹🇭 Tailandés',
  holandes: '🇳🇱 Holandés',
  sueco: '🇸🇪 Sueco',
  danes: '🇩🇰 Danés',
  noruego: '🇳🇴 Noruego',
  finlandes: '🇫🇮 Finlandés',
  griego: '🇬🇷 Griego',
  hebreo: '🇮🇱 Hebreo',
  ucraniano: '🇺🇦 Ucraniano',
  rumano: '🇷🇴 Rumano',
  checo: '🇨🇿 Checo',
  tamil: '🇮🇳 Tamil',
  hindi: '🇮🇳 Hindi'
};
const SPANISH_AUDIO = new Set(['latino', 'castellano', 'espanol']);

function stream(item, style) {
  const infoHash = hashOf(item.hash) || hashOf(item.magnet);
  if (!infoHash) return null;
  const size = Number(item.size);
  const totalSize = Number(item.totalSize);
  const detected = languagesOf(`${item.name || ''} ${item.languages || ''}`);
  const badges = detected.filter(l => LANGUAGE_BADGES[l]).map(l => LANGUAGE_BADGES[l]);
  const sizeLabel = size > 0
    ? `💾 ${(size / 1073741824).toFixed(2)} GB${totalSize > size * 1.05 ? ` (pack ${(totalSize / 1073741824).toFixed(2)} GB)` : ''}`
    : '';
  const metaLine = [
    badges.length ? `🔊 ${badges.join(' · ')}` : '',
    item.source ? `⚡ ${item.source}` : '',
    Number.isFinite(Number(item.seeders)) ? `👤 ${Number(item.seeders)}` : '',
    sizeLabel
  ].filter(Boolean).join('  |  ');
  const details = [item.name, metaLine].filter(Boolean).join('\n');
  const sources = trackers(item.magnet);
  const hasFileIdx = Number.isInteger(item.fileIdx) && item.fileIdx >= 0;
  const formatted = style && style !== 'classic' && isValidStreamStyle(style)
    ? formatStreamPresentation(item, { style, resolution: quality(item), audio: badges })
    : { name: 'Torrent Pro', title: details };
  return {
    ...formatted,
    infoHash,
    ...(hasFileIdx ? { fileIdx: item.fileIdx } : {}),
    ...(sources.length ? { sources } : {}),
    _spanishAudio: detected.some(l => SPANISH_AUDIO.has(l))
  };
}

export const defaults = {
  providers: [
    'knaben', 'blackhole', 'torrentscsv', 'apibay', 'yts', 'solid', 'bitsearch', 'archive', 'loc', 'nasa', 'europeana', 'yggmy',
    'eztv', 'therarbg', 'bt4g', 'torrentdownload', 'torrentdownloads', 'limetorrents',
    'yourbittorrent', 'torrentfunk', 'torrentela', 'rutor',
    'nyaa', 'nekobt', 'animetosho', 'subsplease', 'tokyotosho', 'anirena', 'acgrip', 'animegarden', 'tsukihime', 'youplex',
    'torrentby', 'torrent9', 'uindex', 'rutrackerru', 'torlock', 'rargb', 'showrss', 'mejortorrent', 'dontorrent', 'divxtotal', 'elitetorrent', 'hacktorrent', 'pelispanda', 'pasateatorrent'
  ],
  languages: ['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino',
    'turco', 'arabe', 'polaco', 'hungaro', 'tailandes', 'holandes', 'sueco', 'danes', 'noruego',
    'finlandes', 'griego', 'hebreo', 'ucraniano', 'rumano', 'checo', 'tamil', 'hindi',
    'unknown'],
  qualities: ['2160p', '1080p', '720p', 'other'],
  sort: 'seeders',
  limit: 50
};
const KNOWN_PROVIDERS = [...defaults.providers, 'torznab'];

function validTorznabUrl(raw) {
  if (!raw) return null;
  try {
    const endpoint = new URL(String(raw).trim());
    if (!['http:', 'https:'].includes(endpoint.protocol) || !endpoint.hostname || endpoint.username || endpoint.password) return null;
    return endpoint;
  } catch { return null; }
}

// Todas las fuentes integradas están siempre activas; las de servidor se suman solas al definir sus variables de entorno.
export function serverProviders(env = process.env) {
  return validTorznabUrl(env.TORZNAB_URL) ? [...defaults.providers, 'torznab'] : [...defaults.providers];
}
export function serverConfig(env = process.env) {
  return { ...defaults, providers: serverProviders(env) };
}

export function parseConfig(token, env = process.env) {
  if (!token || token.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const c = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    const qualities = c.qualities ?? defaults.qualities, sort = c.sort ?? defaults.sort;
    const region = c.region ?? 'NI';
    let languages = c.languages ?? defaults.languages;
    if (c.languageVersion !== undefined && c.languageVersion !== 2) return null;
    if (c.languageVersion === undefined && languages.includes('portugues') && !languages.includes('portugues-br')) languages = [...languages, 'portugues-br'];
    const validList = (list, allowed, empty = false) => Array.isArray(list) && (empty || list.length > 0) && list.every(x => allowed.includes(x)) && new Set(list).size === list.length;
    // Los campos heredados providers/direct/formats se aceptan, pero no seleccionan fuentes ni opciones de reproducción.
    if (c.providers !== undefined && !validList(c.providers, KNOWN_PROVIDERS, true)) return null;
    if (!validList(qualities, defaults.qualities) || !validList(languages, defaults.languages) || !['seeders', 'quality'].includes(sort) || !/^[A-Z]{2}$/.test(region) || !Number.isInteger(c.limit) || c.limit < 1 || c.limit > 100) return null;
    if (c.streamStyle !== undefined && !isValidStreamStyle(c.streamStyle)) return null;
    return { providers: serverProviders(env), qualities, languages, sort, limit: c.limit, region, ...(c.streamStyle ? { streamStyle: c.streamStyle } : {}) };
  } catch { return null; }
}
// Detecta etiquetas habituales sin confundir el idioma de subtítulos con el del audio.
export function languagesOf(name, mediaTitle = '') {
  const raw = String(name || '');
  const normalizedRaw = raw.replace(/தமிழ்/gu, ' Tamil ').replace(/हिन्दी|हिंदी/gu, ' Hindi ');
  let text = normalize(normalizedRaw.replace(/[\/&]/g, ' and '));
  const normalizedTitle = normalize(String(mediaTitle || '').replace(/[\/&]/g, ' and '));
  if (normalizedTitle) {
    const titlePattern = new RegExp(`\\b${normalizedTitle.replace(/\s+/g, '\\s+')}\\b`, 'g');
    text = text.replace(titlePattern, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();
  const bracketText = [...normalizedRaw.matchAll(/\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g)]
    .map(match => normalize((match[1] ?? match[2] ?? match[3]).replace(/[\/&]/g, ' and ')))
    .filter(Boolean)
    .join(' ');
  const languageTerm = '(?:spanish\\s+(?:latin|latino|latina|latam)|latin\\s+spanish|espanol\\s+(?:latino|latina|latam)|es\\s+(?:la|mx|419|es)|(?:esp|spa)\\s+lat|(?:esp|spa)\\s+es|brazilian\\s+portuguese|portuguese\\s+(?:(?:from\\s+)?brazil|(?:from\\s+)?portugal|european)|portugues\\s+(?:(?:de|do)\\s+)?(?:brasil|brazil|portugal)|portugues\\s+(?:brasileiro|brasileira|europeu|europeia)|pt\\s+(?:br|pt)|por\\s+(?:br|pt)|ptbr|porbr|ptpt|porpt|french|francais|frances|portuguese|portugues|brazilian|german|deutsch|aleman|alemao|italian|italiano|italiana|japanese|japones|japonesa|korean|coreano|coreana|russian|ruso|rusa|chinese|chino|china|mandarin|cantonese|spanish|espanol|espanola|latino|latina|latam|castellano|castilian|spain|espana|english|ingles|eng|turkish|turco|turkce|arabic|arabe|arab|polish|polski|polaco|hindi|hungarian|magyar|hungaro|thai|tailandes|dutch|nederlands|holandes|swedish|svenska|sueco|danish|dansk|danes|norwegian|norsk|noruego|finnish|suomi|finlandes|greek|ellinika|griego|hebrew|ivrit|hebreo|ukrainian|ukrayinska|ucraniano|romanian|romana|rumano|czech|cestina|checo|tamil|tam|ta|hindi|hin|hi|fra|fre|por|deu|ger|ita|jpn|kor|rus|zho|chi|spa|esp|fr|pt|br|de|it|ja|jp|ko|kr|ru|zh|cn|tr|tur|ar|ara|pl|pol|hu|hun|th|tha|nl|nld|dut|sv|swe|da|dan|no|nor|nb|fi|fin|el|ell|gre|he|heb|uk|ukr|ro|ron|rum|cs|ces|cze)';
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
  // Bloque ampliado: idiomas habituales en releases de trackers internacionales. Se separan de los anteriores
  // para no alterar la detección existente (latino/castellano y los 10 idiomas ya soportados).
  // "Yerli" es el marcador con el que los trackers turcos etiquetan su propio cine
  // ("Yerli Film", "Yerli Dizi"): sin él, el título en turco quedaba como desconocido y se filtraba.
  const turkish = /\b(?:turkish|turco|turca|turkce|t(?:ur|r))\b/.test(text)
    || audioCode('tr|tur')
    || /\b(?:tr|tur|yerli)\b/.test(tags)
    || /\byerli\b/.test(text);
  const arabic = /\b(?:arabic|arabe|ara|arb)\b/.test(text)
    || audioCode('ar|ara')
    || /\b(?:ar|ara|arb)\b/.test(tags);
  const polish = /\b(?:polish|polski|polaco|polska)\b/.test(text)
    || audioCode('pl|pol')
    || /\b(?:pl|pol)\b/.test(tags);
  const hungarian = /\b(?:hungarian|magyar|hungaro|hungara)\b/.test(text)
    || audioCode('hu|hun')
    || /\b(?:hu|hun)\b/.test(tags);
  const thai = /\b(?:thai|tailandes|tailandesa|phasa thai)\b/.test(text)
    || audioCode('th|tha')
    || /\b(?:th|tha)\b/.test(tags);
  const dutch = /\b(?:dutch|nederlands|holandes|holandesa|flemish)\b/.test(text)
    || audioCode('nl|nld|dut')
    || /\b(?:nl|nld|dut)\b/.test(tags);
  const swedish = /\b(?:swedish|svenska|sueco|sueca)\b/.test(text)
    || audioCode('sv|swe')
    || /\b(?:sv|swe)\b/.test(tags);
  const danish = /\b(?:danish|dansk|danes|danesa)\b/.test(text)
    || audioCode('da|dan')
    || /\b(?:da|dan)\b/.test(tags);
  const norwegian = /\b(?:norwegian|norsk|noruego|noruega|bokmal)\b/.test(text)
    || audioCode('no|nor|nb|nob')
    || /\b(?:no|nor|nb|nob)\b/.test(tags);
  const finnish = /\b(?:finnish|suomi|finlandes|finlandesa)\b/.test(text)
    || audioCode('fi|fin')
    || /\b(?:fi|fin)\b/.test(tags);
  const greek = /\b(?:greek|ellinika|griego|griega)\b/.test(text)
    || audioCode('el|ell|gre')
    || /\b(?:el|ell|gre)\b/.test(tags);
  const hebrew = /\b(?:hebrew|ivrit|hebreo|hebrea)\b/.test(text)
    || audioCode('he|heb')
    || /\b(?:he|heb|iw)\b/.test(tags);
  const ukrainian = /\b(?:ukrainian|ukrayinska|ucraniano|ucraniana|ukrajinska)\b/.test(text)
    || audioCode('uk|ukr')
    || /\b(?:uk|ukr)\b/.test(tags);
  const romanian = /\b(?:romanian|romana|rumano|rumana)\b/.test(text)
    || audioCode('ro|ron|rum')
    || /\b(?:ro|ron|rum)\b/.test(tags);
  const czech = /\b(?:czech|cestina|checo|checa)\b/.test(text)
    || audioCode('cs|ces|cze')
    || /\b(?:cs|ces|cze)\b/.test(tags);
  const tamil = /\b(?:tamil|tam)\b/.test(text)
    || audioCode('ta|tam')
    || /\b(?:ta|tam)\b/.test(tags);
  const hindi = /\b(?:hindi|hin)\b/.test(text)
    || audioCode('hi|hin')
    || /\b(?:hi|hin)\b/.test(tags);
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
  if (turkish) languages.push('turco');
  if (arabic) languages.push('arabe');
  if (polish) languages.push('polaco');
  if (hungarian) languages.push('hungaro');
  if (thai) languages.push('tailandes');
  if (dutch) languages.push('holandes');
  if (swedish) languages.push('sueco');
  if (danish) languages.push('danes');
  if (norwegian) languages.push('noruego');
  if (finnish) languages.push('finlandes');
  if (greek) languages.push('griego');
  if (hebrew) languages.push('hebreo');
  if (ukrainian) languages.push('ucraniano');
  if (romanian) languages.push('rumano');
  if (czech) languages.push('checo');
  if (tamil) languages.push('tamil');
  if (hindi) languages.push('hindi');
  return languages.length ? languages : ['unknown'];
}
function quality(item) {
  const name = item.name || '';
  // 1080i, 1080 y HD sin sufijo son Full HD igual que 1080p: antes caían en «otra» y se perdían
  // cuando el usuario marcaba solo las resoluciones concretas.
  if (/\b(2160[pi]?|4k|uhd)\b/i.test(name)) return '2160p';
  if (/\b1080[pi]?\b/i.test(name)) return '1080p';
  if (/\b720[pi]?\b/i.test(name)) return '720p';
  return 'other';
}
const cinemetaMetaGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 60_000, maxEntries: 1000 });
const tokyoToshoGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 30 });
const nyaaGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
const nekoBtGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
const animeToshoGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
const subsPleaseGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
const theRarbgGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
const eztvGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
const ytsGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 400 });
const bitsearchGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 2000, hourlyCap: 180, windowMs: 24 * 60 * 60_000 });
const solidGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
const bt4gGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
const torrentDownloadGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
const torrentDownloadsGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
const limeTorrentsGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// YourBittorrent y TorrentFunk piden caché de 15 min en búsquedas y 5 min en `latest`; un fallo se reintenta pronto.
const yourBittorrentGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
const torrentFunkGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// Torrentela no documenta API: se consulta su página de resultados por título con moderación.
const torrentelaGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
const rutorGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// AniRena y ACG.RIP no publican el infoHash en sus listas: hay que leer el .torrent de cada resultado.
const aniRenaGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
const acgRipGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
const animeGardenGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
const youplexGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
const torrentByGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// torrent9 necesita una ficha por resultado para el magnet: intervalo alto y caché larga.
const torrent9Gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
const uindexGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
const rutrackerRuGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// Torlock y rargb necesitan una ficha por resultado: mismo patrón que torrent9.
const torlockGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
const rargbGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// showRSS publica un único feed global que cambia cada pocos minutos: caché corta y coalescing.
const showRssGate = createRequestGate({ propagateErrors: true, ttlMs: 10 * 60_000, emptyTtlMs: 2 * 60_000, minIntervalMs: 1000 });
const tsukihimeGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000 });
const tsukihimeTorrentGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 5 * 60_000, maxEntries: 200 });
const tsukihimeApiGate = createRequestGate({ propagateErrors: true, ttlMs: 1, emptyTtlMs: 1, maxEntries: 1000, minIntervalMs: 350 });
let tsukihimeCooldownUntil = 0;

const NYAA_TRACKERS = [
  'http://nyaa.tracker.wf:7777/announce',
  ...PUBLIC_TRACKERS.slice(0, 4)
];
// Anime y Live Action subtitulados/raw; excluye AMV (1_1), Idol/PV (4_2), audio, libros, imágenes y software.
// El nombre de categoría se verifica además para no admitir IDs equivalentes de Sukebei si se cambia el dominio.
const NYAA_ALLOWED_CATEGORIES = new Set(['1_2', '1_3', '1_4', '4_1', '4_3', '4_4']);
function nyaaCategoryAllowed(categoryId, categoryName) {
  if (categoryId && !NYAA_ALLOWED_CATEGORIES.has(categoryId)) return false;
  const cleaned = String(categoryName || '').replace(/^Category:\s*/i, '').trim();
  if (cleaned) return /^(?:Anime|Live Action) - (?:English-translated|Non-English-translated|Raw)$/i.test(cleaned);
  return NYAA_ALLOWED_CATEGORIES.has(categoryId);
}
function nyaaMagnet(hash, name) {
  return magnetUri(hash, name, NYAA_TRACKERS);
}
export function parseNyaaRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const categoryId = xmlNamespacedText(block, 'categoryId');
    const category = xmlNamespacedText(block, 'category');
    if (!nyaaCategoryAllowed(categoryId, category)) continue;
    const name = xmlText(block, 'title');
    const rawMagnet = block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '';
    const feedMagnet = decodeXml(rawMagnet);
    const hash = hashOf(xmlNamespacedText(block, 'infoHash')) || hashOf(feedMagnet);
    if (!name || !hash) continue;
    const magnet = hashOf(feedMagnet) === hash ? feedMagnet : nyaaMagnet(hash, name);
    const seeders = Math.max(0, Number(xmlNamespacedText(block, 'seeders')) || 0);
    const size = parseSize(xmlNamespacedText(block, 'size'));
    items.push({ source: 'Nyaa', name, hash, magnet, size, seeders });
    if (items.length >= 75) break;
  }
  return items;
}
export function parseNyaaHtml(html) {
  const items = [];
  const rowPattern = /<tr\b[^>]*class=(["'])[^"']*\b(?:default|success|danger)\b[^"']*\1[^>]*>([\s\S]*?)<\/tr\s*>/gi;
  for (const [, , row] of String(html).matchAll(rowPattern)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => match[1]);
    if (cells.length < 7) continue;
    const categoryId = cells[0].match(/[?&]c=(\d+_\d+)/i)?.[1] || '';
    const category = decodeXml(cells[0].match(/\balt=(["'])(.*?)\1/i)?.[2] || '');
    if (!nyaaCategoryAllowed(categoryId, category)) continue;
    const titleLinks = [...cells[1].matchAll(/<a\b[^>]*href=(["'])[^"']*\/view\/\d+\1[^>]*>([\s\S]*?)<\/a\s*>/gi)];
    const name = htmlText(titleLinks.at(-1)?.[2] || '');
    const magnet = decodeXml(cells[2].match(/href=(["'])(magnet:\?[^"']+)\1/i)?.[2] || '');
    const hash = hashOf(magnet);
    if (!name || !hash) continue;
    const size = parseSize(htmlText(cells[3]));
    const seeders = Math.max(0, Number(htmlText(cells[5])) || 0);
    items.push({ source: 'Nyaa', name, hash, magnet, size, seeders });
    if (items.length >= 75) break;
  }
  return items;
}
function nyaaBaseUrls() {
  const configured = process.env.NYAA_BASE_URL?.trim();
  const bases = [];
  for (const candidate of configured ? [configured] : endpoints.nyaa) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password && !bases.includes(url.origin)) bases.push(url.origin);
    } catch { /* ignorar dominio inválido */ }
  }
  return bases;
}
const NYAA_COOLDOWN_MS = 10 * 60_000;
const nyaaCooldownUntil = new Map();
const isAntiBotChallenge = body => /ddos-guard|just a moment|cf-chl|checking your browser/i.test(String(body).slice(0, 5000));
async function queryNyaaBase(fetcher, base, query, timeoutMs) {
  // 1) RSS: nyaa.si incluye <nyaa:infoHash>; un <rss> sin <item> es una búsqueda válida sin resultados.
  try {
    const xml = await text(fetcher, urlWith(`${base}/`, { page: 'rss', q: query, c: '0_0', f: '0' }), 'application/xml, text/xml;q=0.9, */*;q=0.8', timeoutMs);
    if (isAntiBotChallenge(xml)) return null; // Desafío anti-bot en este dominio: saltar directo al siguiente.
    const items = parseNyaaRss(xml);
    const completeFeed = !/<item\b/i.test(xml) || /<(?:[\w.-]+:)?infohash\b/i.test(xml) || /magnet:\?/i.test(xml);
    if (completeFeed) return items;
    // Proxies como nyaa.media publican <item> sin infoHash: continuar con la tabla HTML.
  } catch { /* probar HTML y luego el siguiente dominio */ }
  // 2) HTML: expone magnets con trackers incluso en proxies que recortan el RSS.
  try {
    const html = await text(fetcher, urlWith(`${base}/`, { q: query, c: '0_0', f: '0', s: 'seeders', o: 'desc' }), 'text/html, */*;q=0.8', timeoutMs);
    if (!/<table\b/i.test(html) || isAntiBotChallenge(html)) return null;
    return parseNyaaHtml(html);
  } catch { return null; }
}
async function queryNyaa(fetcher, query, trackHealth = false) {
  const all = nyaaBaseUrls();
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (nyaaCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) return []; // Todos en pausa: no repetir timeouts hasta que venza el cooldown.
  for (const base of bases.length ? bases : all) {
    const result = await queryNyaaBase(fetcher, base, query, trackHealth ? 5000 : 8000);
    if (result !== null) {
      if (trackHealth) nyaaCooldownUntil.delete(base);
      return result;
    }
    if (trackHealth) nyaaCooldownUntil.set(base, Date.now() + NYAA_COOLDOWN_MS);
  }
  return [];
}

// Solo Anime (1), Raws (7), Drama (8) y Non-English (10); nunca Hentai (4, 12-14), JAV (15) ni packs Batch (11).
const TOKYOTOSHO_ALLOWED_CATEGORIES = new Set(['anime', 'raws', 'drama', 'non-english']);
export function parseTokyoToshoRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const category = xmlText(block, 'category').toLowerCase();
    if (!TOKYOTOSHO_ALLOWED_CATEGORIES.has(category)) continue;
    const name = xmlText(block, 'title');
    const magnet = decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(magnet);
    if (!name || !hash) continue;
    const description = xmlText(block, 'description');
    const size = parseSize(description.match(/\bSize:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i)?.[1] || '');
    // El RSS de TokyoTosho no publica seeders: se deja undefined para no mostrar un "👤 0" engañoso.
    items.push({ source: 'TokyoTosho', name, hash, magnet, size });
    if (items.length >= 50) break;
  }
  return items;
}
async function queryTokyoTosho(fetcher, query) {
  const url = urlWith(endpoints.tokyotosho, { filter: '1,7,8,10', magnet: '1', terms: query });
  // TokyoTosho responde HTTP 500 cuando la búsqueda no tiene resultados; text() lanza y el llamador devuelve [].
  const xml = await text(fetcher, url, 'application/xml, text/xml;q=0.9, */*;q=0.8');
  return parseTokyoToshoRss(xml);
}

function parseTorznabItems(xml, sourceName = 'Torznab') {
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
    items.push({ source: sourceName, name, hash: hashMatch?.[1] || undefined, magnet: magnet || undefined, size, seeders, languages: values('language').map(language => `[${language}]`).join(' ') });
    if (items.length >= 100) break;
  }
  return items;
}

const NEKOBT_AUDIO_CODES = {
  es419: 'Latino', 'es-419': 'Latino', esla: 'Latino', 'es-la': 'Latino', esmx: 'Latino', 'es-mx': 'Latino',
  eses: 'Castellano', 'es-es': 'Castellano',
  es: 'Español', spa: 'Español',
  en: 'English', eng: 'English', enm: 'English',
  fr: 'French', frfr: 'French', 'fr-fr': 'French',
  pt: 'Portuguese', ptpt: 'Portuguese', 'pt-pt': 'Portuguese',
  ptbr: 'PT-BR', 'pt-br': 'PT-BR',
  de: 'German', dede: 'German', 'de-de': 'German',
  it: 'Italian', itit: 'Italian', 'it-it': 'Italian',
  ja: 'Japanese', jp: 'Japanese', jpn: 'Japanese',
  ko: 'Korean', kr: 'Korean',
  ru: 'Russian',
  zh: 'Chinese', zhhans: 'Chinese', zhhant: 'Chinese', 'zh-hans': 'Chinese', 'zh-hant': 'Chinese', yue: 'Chinese',
  tr: 'Turkish', tur: 'Turkish',
  ar: 'Arabic', ara: 'Arabic',
  pl: 'Polish', pol: 'Polish',
  hu: 'Hungarian', hun: 'Hungarian',
  th: 'Thai', tha: 'Thai',
  nl: 'Dutch', nld: 'Dutch',
  sv: 'Swedish', swe: 'Swedish',
  da: 'Danish', dan: 'Danish',
  no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian',
  fi: 'Finnish', fin: 'Finnish',
  el: 'Greek', ell: 'Greek', gre: 'Greek',
  he: 'Hebrew', heb: 'Hebrew',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  ro: 'Romanian', ron: 'Romanian',
  cs: 'Czech', ces: 'Czech',
  hi: 'Hindi', hin: 'Hindi', 'hi-in': 'Hindi',
  ta: 'Tamil', tam: 'Tamil', 'ta-in': 'Tamil'
};

export function parseNekoBtTitle(rawTitle) {
  const raw = String(rawTitle || '').trim();
  const tagBlock = raw.match(/\s*\{Tags:([^}]*)\}\s*$/i);
  if (!tagBlock) return { name: raw, languages: '' };
  const cleanName = raw.slice(0, tagBlock.index).trim();
  const audioField = tagBlock[1].match(/(?:^|;)A=([^;]*)/i)?.[1] || '';
  const mapped = [];
  for (const code of audioField.split(',').map(c => c.trim().toLowerCase()).filter(Boolean)) {
    const label = NEKOBT_AUDIO_CODES[code];
    if (label && !mapped.includes(label)) mapped.push(label);
  }
  return {
    name: cleanName || raw,
    languages: mapped.map(label => `[${label}]`).join(' ')
  };
}

// AniRena y ACG.RIP publican el hash solo dentro del .torrent: se leen como máximo dos y se deduce el idioma del audio.
// Ojo: las listas de ambos sitios rotulan los subtítulos (MultiSub, 简繁日外挂), no el audio.
const HARDSUB_TAG = /(?:软|硬|外挂|内封|内嵌|簡繁|简繁|繁日|简日|简繁日|繁化|中字|字幕|CHS|CHT|GB|BIG5)/i;
// Los subtítulos no son idioma de audio: se reconocen para no confundirlos, pero no se anuncian como doblaje.
const LATIN_SUB_TAG = /Multi-?Subs?|Multi-?Sub/i;
const DUAL_AUDIO_TAG = /Dual-?Audio|Multi-?Audio|DUAL\b/i;
const ENGLISH_SUB_TAG = /\bEN\b|Eng(?:lish)?Sub|\[EN\]/i;
const CHINESE_SUBTITLE_TEXT = /[\u4e00-\u9fff]/;

// El RSS de AniRena solo publica título, categoría, enlace a la ficha y fecha: ni hash ni seeders.
// El .torrent está en la ruta hermana (/torrents/<uuid>.torrent), así que se deriva sin pedir la ficha.
export function parseAniRenaRss(xml) {
  if (!/<(?:rss|feed)\b/i.test(String(xml))) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const topicUrl = xmlText(block, 'link').replace(/^http:/i, 'https:');
    const uuid = /\/torrent\/([0-9a-f][0-9a-f-]{15,})/i.exec(topicUrl)?.[1] || '';
    if (!name || !uuid) continue;
    items.push({
      source: 'AniRena',
      name,
      size: 0,
      detailUrl: `https://www.anirena.com/torrent/${uuid}`,
      torrentUrl: `https://www.anirena.com/torrents/${uuid}.torrent`
    });
    if (items.length >= 60) break;
  }
  return items;
}

export function parseAcgRipXml(xml) {
  if (!/<(?:rss|feed)\b/i.test(String(xml))) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    // <title> es el único campo fiable: la <description> trae HTML e imágenes.
    const name = xmlText(block, 'title');
    const pageUrl = xmlText(block, 'link').replace(/^http:/i, 'https:');
    const id = /\/t\/(\d+)/i.exec(pageUrl)?.[1] || '';
    if (!name || !id) continue;
    const size = Math.max(0, Number(xmlText(block, 'size')) || 0);
    items.push({ source: 'ACG.RIP', name, size, torrentUrl: `https://acg.rip/t/${id}.torrent` });
    if (items.length >= 6) break;
  }
  return items;
}

// AniRena y ACG.RIP numeran sin temporada ("Serie - 10", "2nd Season - 10"), cosa que `matches` rechaza a propósito.
// Aquí se acepta, pero se descartan números de resolución/bitrate y la numeración absoluta de series largas.
export function animeReleaseMatches(title, name, type, season, episode, year) {
  if (matches(title, name, type, season, episode, year)) return true;
  if (type !== 'series') return false;
  const normalizedTitle = normalize(title);
  if (!normalizedTitle || !(` ${normalize(name)} `.includes(` ${normalizedTitle} `))) return false;
  if (!episodeNumberInTitle(name, episode)) return false;
  const declared = name.match(/\b(\d{1,2})(?:nd|rd|th|st)\s+season\b/i) || name.match(/\brec?(\d{1,2})\b/i);
  if (!declared && Number(episode) >= 100) return false; // Igual que `matches`: no se admite numeración absoluta.
  return !declared || Number(declared[1]) === season;
}

function episodeNumberInTitle(name, episode) {
  const target = Number(episode);
  if (!Number.isInteger(target) || target < 1) return false;
  // "- 10", "[10]", " - 10v2", "第10集"; nunca "1080p", "10bit", "10.5 GB".
  const patterns = [/(?:^|[\s._\[(\-])(\d{1,3})(?:v\d+)?(?!\d|p\b|kb|mb|gb|bit)/gi, /第\s*(\d{1,3})\s*[集话話]/g];
  for (const pattern of patterns) {
    for (const [, digits] of String(name || '').matchAll(pattern)) {
      if (Number(digits) === target) return true;
    }
  }
  return false;
}

function tagNames(torrent, meta, type, season, episode) {
  const all = String(torrent?.name || '')
    .split('/').join(' ')
    .replace(/\.[a-z0-9]{2,4}\b/gi, ' ');
  const episodePattern = new RegExp(`\\bS0*${season}E0*${episode}(?!\\d)`, 'i');
  const parts = all.split(/\s+/);
  const tags = [];
  for (let i = 0; i < parts.length; i++) {
    if ((parts[i].startsWith('S') && episodePattern.test(parts[i])) || (type === 'movie' && parts[i].includes(String(meta?.year || '')))) {
      tags.push(...parts.slice(i + 1));
      break;
    }
  }
  // Los fansubs chinos ponen la temporada al final: "Título 2nd Season - 10 [..]".
  return tags.length || type === 'movie' ? tags : parts;
}

// AniRena lista el grupo entre corchetes: "[Erai-raws] Título - 10 [1080p ..]".
export function anirenaCandidateTitle(name) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const parts = clean.split(' ');
  const multiWordGroup = !/^(?:\[[^\]]+\]\s*)+/.test(clean) && /^[A-Z][\w-]*$/.test(parts[0] || '');
  const cut = multiWordGroup ? 1 : 0;
  return parts.slice(cut).join(' ').replace(/^\s*-\s*/, '').trim();
}

async function readTorrentHashes(fetcher, candidates) {
  const picked = await Promise.all(candidates.slice(0, 2).map(async item => {
    try {
      const torrent = await readTorrent(fetcher, item.torrentUrl, fetcher === fetch ? 6000 : 8000);
      return { ...item, hash: torrent.infoHash, torrent };
    } catch { return null; }
  }));
  return picked.filter(Boolean);
}

// Devuelve solo AUDIO: los subtítulos se reconocen pero nunca cuentan como doblaje.
// AniRena/ACG.RIP publican audio japonés salvo que digan "Dual-Audio" (japonés + inglés).
function animeLanguages(item, { hasChineseSubs = false } = {}) {
  const name = String(item.name || '');
  const tags = tagNames(item.torrent, item.meta, item.type, item.season, item.episode);
  const joined = `${name} ${tags.join(' ')}`;
  const languages = [];
  if (DUAL_AUDIO_TAG.test(joined)) languages.push('Japonés', 'Inglés');
  else if (!CHINESE_SUBTITLE_TEXT.test(name)) languages.push('Japonés');
  // Con subtítulos en chino el audio puede ser japonés o mandarín; se anuncia el idioma del subtítulo.
  if (HARDSUB_TAG.test(joined) || hasChineseSubs || CHINESE_SUBTITLE_TEXT.test(name)) languages.push('Chino');
  // "[MultiSub]" (Erai-raws) suele incluir subtítulo en español de España y Latinoamérica.
  if (LATIN_SUB_TAG.test(joined)) languages.push('Español');
  if (ENGLISH_SUB_TAG.test(joined)) languages.push('Inglés');
  return languages.length ? `[${[...new Set(languages)].join('] [')}]` : '';
}

async function queryAniRenaStreams(fetcher, type, meta, season, episode, query) {
  const xml = await text(fetcher, urlWith(`${endpoints.anirena}/rss`, { q: query }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  const candidates = parseAniRenaRss(xml)
    .filter(item => animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, 2);
  const hashes = await readTorrentHashes(fetcher, candidates);
  const items = [];
  for (const item of hashes) {
    const enriched = { ...item, meta, type, season, episode };
    const languages = animeLanguages(enriched);
    const selection = type === 'series' ? selectVideoFile(item.torrent, { type, season, episode }) : null;
    items.push({
      source: 'AniRena',
      name: item.name,
      hash: item.hash,
      // Ya validado con animeReleaseMatches: la numeración de anime no pasa el `matches` genérico.
      verified: true,
      magnet: magnetUri(item.hash, item.name, [...PUBLIC_TRACKERS, ...item.torrent.trackers]),
      size: selection?.size || item.size || item.torrent.size,
      ...(item.seeders !== undefined ? { seeders: item.seeders } : {}),
      ...(selection?.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return items;
}

async function queryAcgRipStreams(fetcher, type, meta, season, episode, query) {
  const xml = await text(fetcher, urlWith(`${endpoints.acgrip}/.xml`, { term: query }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  const candidates = parseAcgRipXml(xml)
    .filter(item => animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, 2);
  const hashes = await readTorrentHashes(fetcher, candidates);
  const items = [];
  for (const item of hashes) {
    const enriched = { ...item, meta, type, season, episode };
    const languages = animeLanguages(enriched, { hasChineseSubs: true });
    const selection = type === 'series' ? selectVideoFile(item.torrent, { type, season, episode }) : null;
    items.push({
      source: 'ACG.RIP',
      name: item.name,
      hash: item.hash,
      verified: true,
      magnet: magnetUri(item.hash, item.name, [...PUBLIC_TRACKERS, ...item.torrent.trackers]),
      size: selection?.size || item.size || item.torrent.size,
      ...(selection?.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return items;
}

function magnetTrackerList(magnet) {
  try { return new URL(String(magnet || '')).searchParams.getAll('tr'); }
  catch { return []; }
}

function trackerFragmentList(fragment) {
  return new URLSearchParams(String(fragment || '').replace(/^[?&]+/, '')).getAll('tr');
}

function animeGardenBangumiId(meta) {
  const candidates = [meta?.bangumi_id, meta?.bangumiId, meta?.bangumi_subject_id, meta?.bangumiSubjectId, meta?.bangumi?.id];
  for (const value of candidates) {
    const subjectId = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (Number.isSafeInteger(subjectId) && subjectId > 0) return subjectId;
  }
  return undefined;
}

async function queryAnimeGardenStreams(fetcher, type, meta, season, episode) {
  const search = String(meta?.name || '').trim();
  if (!search) return [];
  const params = { type: '动画', pageSize: 100, tracker: 'true' };
  const subject = animeGardenBangumiId(meta);
  if (subject) params.subject = subject;
  else params.search = search;
  const url = urlWith(endpoints.animegarden, params);
  const data = await json(fetcher, url);
  const items = new Map();
  for (const resource of Array.isArray(data?.resources) ? data.resources : []) {
    const name = String(resource?.title || '').trim();
    const sourceMagnet = String(resource?.magnet || '').trim();
    const hash = hashOf(sourceMagnet);
    if (!name || !hash || !animeReleaseMatches(search, name, type, season, episode, meta.year)) continue;

    const sourceTrackers = sanitizeTrackers([
      ...magnetTrackerList(sourceMagnet),
      ...trackerFragmentList(resource.tracker)
    ]).slice(0, 24);
    const existing = items.get(hash);
    if (existing) {
      existing.magnet = magnetUri(hash, existing.name, [
        ...magnetTrackerList(existing.magnet), ...sourceTrackers, ...PUBLIC_TRACKERS
      ]);
      const size = Number(resource.size);
      if (!existing.size && Number.isFinite(size) && size > 0) existing.size = size;
      continue;
    }

    const size = Number(resource.size);
    const providerName = ({ dmhy: 'DMHY', mikan: 'Mikan', moe: 'Bangumi Moe', ani: 'ANi' })[resource.provider];
    const languages = animeLanguages({ name, meta, type, season, episode });
    items.set(hash, {
      source: providerName ? `AnimeGarden · ${providerName}` : 'AnimeGarden',
      name,
      hash,
      verified: true,
      magnet: magnetUri(hash, name, [...sourceTrackers, ...PUBLIC_TRACKERS]),
      ...(Number.isFinite(size) && size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return [...items.values()];
}

const TSUKIHIME_AUDIO_LANGUAGE_LABELS = {
  ar: 'Arabic', 'ar-sa': 'Arabic', ara: 'Arabic',
  cs: 'Czech', ces: 'Czech', cze: 'Czech',
  da: 'Danish', dan: 'Danish',
  de: 'German', 'de-de': 'German', deu: 'German', ger: 'German',
  el: 'Greek', ell: 'Greek', gre: 'Greek',
  en: 'English', 'en-us': 'English', 'en-gb': 'English', eng: 'English', enm: 'English',
  es: 'Spanish', spa: 'Spanish',
  'es-419': 'Latin Spanish', es419: 'Latin Spanish', 'es-la': 'Latin Spanish', esla: 'Latin Spanish', 'es-mx': 'Latin Spanish', esmx: 'Latin Spanish',
  'es-es': 'Castilian Spanish', eses: 'Castilian Spanish',
  fi: 'Finnish', fin: 'Finnish',
  fr: 'French', 'fr-fr': 'French', fra: 'French', fre: 'French',
  he: 'Hebrew', heb: 'Hebrew',
  hu: 'Hungarian', hun: 'Hungarian',
  it: 'Italian', 'it-it': 'Italian', ita: 'Italian',
  ja: 'Japanese', jpn: 'Japanese', jp: 'Japanese',
  ko: 'Korean', 'ko-kr': 'Korean', kor: 'Korean', kr: 'Korean',
  nl: 'Dutch', nld: 'Dutch', dut: 'Dutch',
  no: 'Norwegian', nb: 'Norwegian', nob: 'Norwegian', nor: 'Norwegian',
  pl: 'Polish', pol: 'Polish',
  pt: 'Portuguese', por: 'Portuguese', 'pt-pt': 'Portuguese', ptpt: 'Portuguese',
  'pt-br': 'Brazilian Portuguese', ptbr: 'Brazilian Portuguese',
  ro: 'Romanian', ron: 'Romanian', rum: 'Romanian',
  ru: 'Russian', 'ru-ru': 'Russian', rus: 'Russian',
  sv: 'Swedish', swe: 'Swedish',
  th: 'Thai', tha: 'Thai',
  tr: 'Turkish', tur: 'Turkish',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  zh: 'Chinese', 'zh-cn': 'Chinese', 'zh-tw': 'Chinese', 'zh-hans': 'Chinese', 'zh-hant': 'Chinese', zho: 'Chinese', chi: 'Chinese', cn: 'Chinese',
  hi: 'Hindi', hin: 'Hindi', 'hi-in': 'Hindi',
  ta: 'Tamil', tam: 'Tamil', 'ta-in': 'Tamil'
};

const TSUKIHIME_MAX_DETAIL_REQUESTS = 10;

function tsukihimeAudioLanguages(codes) {
  const labels = [];
  for (const code of Array.isArray(codes) ? codes : []) {
    const label = TSUKIHIME_AUDIO_LANGUAGE_LABELS[String(code || '').trim().toLowerCase().replace(/_/g, '-')];
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels.map(label => `[${label}]`).join(' ');
}

function tsukihimeNormalizeTitle(value) {
  return String(value || '').normalize('NFKC').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’ʼ`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function tsukihimeTitleMatchesText(title, candidate) {
  const target = tsukihimeNormalizeTitle(title);
  const normalizedCandidate = tsukihimeNormalizeTitle(candidate);
  if (!target || !normalizedCandidate) return false;
  return target === normalizedCandidate
    || ` ${normalizedCandidate} `.includes(` ${target} `)
    || ` ${target} `.includes(` ${normalizedCandidate} `);
}

function tsukihimeAnimeTitleMatches(title, anime) {
  return [anime?.english_title, anime?.title].some(candidate => tsukihimeTitleMatchesText(title, candidate));
}

function tsukihimeIsAnimationMeta(meta) {
  const genres = Array.isArray(meta?.genres) ? meta.genres : String(meta?.genres || '').split(/[,/|]/);
  return genres.some(genre => /\b(?:animation|anime)\b/i.test(String(genre || '').trim()));
}

function tsukihimeSeasonNumbers(value) {
  const source = String(value || '');
  const seasons = [];
  const patterns = [
    /\bS0*(\d{1,2})(?:E\d{1,3})?\b/gi,
    /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/gi,
    /\bseason\s+0*(\d{1,2})\b/gi,
    /\b0*(\d{1,2})(?:ª|º)?\s+temporada\b/gi
  ];
  for (const pattern of patterns) {
    for (const [, digits] of source.matchAll(pattern)) seasons.push(Number(digits));
  }
  return seasons;
}

function tsukihimeFileSeasonMatches(path, season) {
  const parts = String(path || '').replace(/\\/g, '/').split('/');
  const basename = parts.pop() || '';
  const basenameSeasons = tsukihimeSeasonNumbers(basename);
  if (basenameSeasons.length) return basenameSeasons.every(value => value === Number(season));
  for (const part of parts.reverse()) {
    const folderSeasons = tsukihimeSeasonNumbers(part);
    if (folderSeasons.length) return folderSeasons.every(value => value === Number(season));
  }
  return Number(season) === 1;
}

function tsukihimeAdultFlagIsSafe(value) {
  return value === false || value === 0 || String(value).trim() === '0' || String(value).toLowerCase() === 'false';
}

function tsukihimeAnimeTypeMatches(anime, type) {
  const value = anime?.is_movie;
  const isMovie = value === true || value === 1 || ['1', 'true'].includes(String(value).toLowerCase());
  const isSeries = value === false || value === 0 || ['0', 'false'].includes(String(value).toLowerCase());
  return type === 'movie' ? isMovie : isSeries;
}

function tsukihimeSource(entry) {
  if (entry?.animetosho === true || entry?.animetosho === 1) return 'Tsukihime · AnimeTosho';
  return ({ 1: 'Tsukihime · Nyaa', 2: 'Tsukihime · Sukebei', 3: 'Tsukihime · nekoBT' })[Number(entry?.main_source)] || 'Tsukihime';
}

function tsukihimeSearchCandidates(data, meta, type) {
  const results = Array.isArray(data?.results) ? data.results : [];
  const title = String(meta?.name || '').trim();
  if (!title || !['movie', 'series'].includes(type) || !tsukihimeIsAnimationMeta(meta)) return [];

  const candidates = [];
  const seenHashes = new Set();
  for (const entry of results.slice(0, 100)) {
    const name = String(entry?.name || '').replace(/\s+/g, ' ').trim();
    const anime = entry?.anime;
    const id = Number(entry?.id);
    const animeId = Number(anime?.id);
    const filecount = Number(entry?.filecount);
    const hash = hashOf(entry?.btih);
    if (!name || !anime || !hash || !Number.isSafeInteger(id) || id < 1
      || !Number.isSafeInteger(animeId) || animeId < 1
      || !Number.isSafeInteger(filecount) || filecount < 1 || filecount > 2000
      || String(entry?.state || '').toLowerCase() !== 'completed'
      || !tsukihimeAdultFlagIsSafe(entry?.is_adult)
      || Number(entry?.main_source) === 2
      || !tsukihimeAnimeTitleMatches(title, anime)
      || seenHashes.has(hash)) continue;

    if (type === 'movie' && (tsukihimeSeasonNumbers(name).length
      || /\bS\d{1,2}E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\b(?:episode|ep)\s*\d+/i.test(name))) continue;

    seenHashes.add(hash);
    // `episode_no` can be null for packs; file-list verification below is the source of truth for episode selection.
    candidates.push({ entry, id, animeId, name, hash, filecount });
  }
  return candidates;
}

function projectTsukihimeTorrent(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.files)) return null;
  const files = data.files.slice(0, 2000).map(file => ({
    state: String(file?.state || '').toLowerCase(),
    filename: String(file?.filename || file?.path || '').trim(),
    size: Number(file?.size ?? file?.length)
  }));
  if (!files.length || files.some(file => !file.filename)) return null;
  const anime = data.anime && typeof data.anime === 'object' ? data.anime : {};
  return {
    id: Number(data.id),
    state: String(data.state || '').toLowerCase(),
    main_source: data.main_source,
    animetosho: data.animetosho,
    btih: data.btih,
    is_adult: data.is_adult,
    totalsize: Number(data.totalsize),
    filecount: Number(data.filecount),
    audiolangs: Array.isArray(data.audiolangs) ? data.audiolangs : [],
    seeders: data.seeders ?? data.seeds,
    anime: {
      id: Number(anime.id),
      title: String(anime.title || ''),
      english_title: String(anime.english_title || ''),
      is_movie: anime.is_movie,
      release_year: Number(anime.release_year)
    },
    files
  };
}

function tsukihimeRetryAfterMs(response) {
  const header = String(response.headers?.get?.('retry-after') || '').trim();
  const seconds = Number(header);
  if (header && Number.isFinite(seconds) && seconds >= 0) return Math.min(30 * 60_000, Math.max(1000, seconds * 1000));
  const date = Date.parse(header);
  return Math.min(30 * 60_000, Math.max(1000, Number.isFinite(date) ? date - Date.now() : 60_000));
}

async function tsukihimeJson(fetcher, key, url) {
  const request = async () => {
    if (Date.now() < tsukihimeCooldownUntil) return [];
    const response = await fetcher(url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' }
    });
    if (response.status === 429) {
      tsukihimeCooldownUntil = Math.max(tsukihimeCooldownUntil, Date.now() + tsukihimeRetryAfterMs(response));
      return [];
    }
    if (!response.ok) throw new Error(`Tsukihime HTTP ${response.status}`);
    return [await response.json()];
  };
  const results = fetcher === fetch ? await tsukihimeApiGate(key, request) : await request();
  return results[0] ?? null;
}

async function tsukihimeTorrentDetail(fetcher, candidate) {
  const task = async () => {
    const data = await tsukihimeJson(
      fetcher,
      `torrent:${candidate.id}`,
      `${endpoints.tsukihimeTorrents}/${encodeURIComponent(candidate.id)}`
    );
    const detail = projectTsukihimeTorrent(data);
    return detail ? [detail] : [];
  };
  try {
    const details = fetcher === fetch ? await tsukihimeTorrentGate(String(candidate.id), task) : await task();
    return details[0] || null;
  } catch { return null; }
}

function parseTsukihimeCandidate(candidate, detail, meta, type, season, episode) {
  const { entry, id, animeId, name, hash, filecount } = candidate;
  const title = String(meta?.name || '').trim();
  if (!detail || detail.id !== id || detail.state !== 'completed'
    || hashOf(detail.btih) !== hash
    || !tsukihimeAdultFlagIsSafe(detail.is_adult)
    || Number(detail.main_source) === 2
    || !detail.anime || detail.anime.id !== animeId
    || !tsukihimeAnimeTitleMatches(title, detail.anime)
    || !tsukihimeAnimeTypeMatches(detail.anime, type)
    || !Array.isArray(detail.files) || detail.filecount !== detail.files.length
    || detail.filecount !== filecount) return null;

  const torrent = {
    isMultiFile: detail.files.length > 1,
    files: detail.files.map((file, index) => ({ index, path: file.filename, length: file.size }))
  };
  const selected = selectVideoFile(torrent, { type, season, episode });
  if (!selected) return null;
  const selectedIndex = Number.isInteger(selected.fileIdx) ? selected.fileIdx : 0;
  const selectedFile = detail.files[selectedIndex];
  if (!selectedFile || selectedFile.state !== 'completed' || !isVideoPath(selectedFile.filename)
    || !Number.isSafeInteger(selectedFile.size) || selectedFile.size <= 0) return null;

  if (type === 'series') {
    // Packs are accepted only when the actual selected file verifies the requested episode and season.
    if (!tsukihimeFileSeasonMatches(selectedFile.filename, season)) return null;
  } else {
    const names = `${name} ${selectedFile.filename}`;
    if (tsukihimeSeasonNumbers(names).length
      || /\bS\d{1,2}E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\b(?:episode|ep)\s*\d+/i.test(names)) return null;
    const knownTitles = [detail.anime.title, detail.anime.english_title].filter(Boolean);
    const videoFiles = detail.files.filter(file => isVideoPath(file.filename));
    if (videoFiles.length > 1 && !knownTitles.some(known => tsukihimeTitleMatchesText(known, selectedFile.filename))) return null;
    const requestedYear = Number(meta.year);
    const animeYear = Number(detail.anime.release_year);
    const nameYears = names.match(/\b(?:19|20)\d{2}\b/g) || [];
    if (requestedYear && animeYear && Math.abs(requestedYear - animeYear) > 1) return null;
    if (requestedYear && !animeYear && !nameYears.includes(String(requestedYear))) return null;
  }

  const hashFromMagnet = hashOf(entry?.magnetUrl || entry?.magnet || detail?.magnetUrl || detail?.magnet);
  const magnetUrl = String(entry?.magnetUrl || entry?.magnet || detail?.magnetUrl || detail?.magnet || '').trim();
  const rawSeeders = entry?.seeders ?? entry?.seeds ?? detail?.seeders;
  const seeders = rawSeeders === null || rawSeeders === undefined || rawSeeders === '' ? NaN : Number(rawSeeders);
  const languages = tsukihimeAudioLanguages(detail.audiolangs.length ? detail.audiolangs : entry?.audiolangs);
  const totalSize = Number(detail.totalsize || entry?.totalsize || 0);
  const magnetHash = hashFromMagnet && hashFromMagnet === hash ? magnetUrl : '';
  return {
    source: tsukihimeSource({ ...entry, ...detail }),
    name,
    hash,
    verified: true,
    ...(Number.isInteger(selected.fileIdx) && selected.fileIdx >= 0 ? { fileIdx: selected.fileIdx } : {}),
    magnet: magnetUri(hash, name, [...magnetTrackerList(magnetHash), ...PUBLIC_TRACKERS]),
    size: selectedFile.size,
    ...(Number.isSafeInteger(totalSize) && totalSize > selectedFile.size ? { totalSize } : {}),
    ...(Number.isFinite(seeders) ? { seeders: Math.max(0, Math.floor(seeders)) } : {}),
    ...(languages ? { languages } : {})
  };
}

export function parseTsukihimeResults(data, meta, type, season, episode, details = []) {
  const candidates = tsukihimeSearchCandidates(data, meta, type);
  const detailsById = new Map((Array.isArray(details) ? details : []).map(detail => [Number(detail?.id), detail]));
  const items = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const item = parseTsukihimeCandidate(candidate, detailsById.get(candidate.id), meta, type, season, episode);
    if (!item || seen.has(item.hash)) continue;
    seen.add(item.hash);
    items.push(item);
    if (items.length >= 50) break;
  }
  return items;
}

async function queryTsukihime(fetcher, type, meta, season, episode, rssQuery) {
  if (!tsukihimeIsAnimationMeta(meta)) return [];
  const query = type === 'series' ? rssQuery : `${rssQuery} ${meta.year || ''}`.trim();
  if (!query) return [];
  const params = { q: query.slice(0, 120), limit: '100', offset: '0', is_adult: '0' };
  const data = await tsukihimeJson(fetcher, `search:${params.q}`, urlWith(endpoints.tsukihime, params));
  const candidates = tsukihimeSearchCandidates(data, meta, type);
  if (!candidates.length) return [];
  const details = await Promise.all(candidates.slice(0, TSUKIHIME_MAX_DETAIL_REQUESTS).map(candidate => tsukihimeTorrentDetail(fetcher, candidate)));
  return parseTsukihimeResults(data, meta, type, season, episode, details.filter(Boolean));
}

async function queryNekoBt(fetcher, type, meta, season, episode, rssQuery) {
  const params = { t: 'search', batch: 'false' };
  const tvdbId = Number(meta?.tvdb_id);
  const tmdbId = Number(meta?.moviedb_id);
  if (type === 'series' && Number.isInteger(tvdbId) && tvdbId > 0) {
    params.tvdbid = String(tvdbId);
    params.q = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  } else if (type === 'movie' && Number.isInteger(tmdbId) && tmdbId > 0) {
    params.tmdbid = String(tmdbId);
  } else {
    params.q = rssQuery;
  }
  const xml = await text(fetcher, urlWith(endpoints.nekobt, params), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  return parseTorznabItems(xml, 'nekoBT').map(item => {
    const parsed = parseNekoBtTitle(item.name);
    return {
      ...item,
      name: parsed.name,
      languages: [item.languages, parsed.languages].filter(Boolean).join(' ')
    };
  });
}

async function queryEztv(fetcher, type, imdb) {
  if (type !== 'series') return [];
  const imdbDigits = String(imdb || '').replace(/^tt/i, '');
  if (!/^\d+$/.test(imdbDigits)) return [];
  const data = await json(fetcher, urlWith(endpoints.eztv, { imdb_id: imdbDigits, limit: '100', page: '1' }));
  const torrents = Array.isArray(data?.torrents) ? data.torrents : [];
  return torrents.slice(0, 100).map(t => ({
    source: 'EZTV',
    name: t.title || t.filename || '',
    hash: t.hash,
    magnet: t.magnet_url,
    size: Number(t.size_bytes) || 0,
    seeders: Number(t.seeds) || 0
  }));
}

export function parseTheRarbgStremioStreams(data, meta, type) {
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const items = [];
  for (const entry of streams.slice(0, 100)) {
    const hash = hashOf(entry?.infoHash);
    if (!hash) continue;
    const lines = String(entry.title || '').split('\n').map(l => l.trim()).filter(Boolean);
    const releaseTitle = lines[0] || '';
    const metaLine = lines.slice(1).join(' ');
    if (!releaseTitle) continue;
    if (meta?.name) {
      const normTitle = normalize(meta.name);
      const normRelease = normalize(releaseTitle);
      if (!normTitle || !(` ${normRelease} `.includes(` ${normTitle} `))) continue;
      if (type === 'series' && meta.year) {
        const years = releaseTitle.match(/\b(?:19|20)\d{2}\b/g);
        if (years && !years.some(y => Math.abs(Number(y) - Number(meta.year)) <= 1)) continue;
      }
    }
    const seedersMatch = metaLine.match(/👤\s*(\d+)/u);
    const sizeMatch = metaLine.match(/💾\s*([\d.,]+\s*[KMGT]i?B)/iu);
    const trackerUrls = sanitizeTrackers(
      (Array.isArray(entry.sources) ? entry.sources : [])
        .filter(s => typeof s === 'string' && s.startsWith('tracker:'))
        .map(s => s.slice('tracker:'.length))
    );
    const hasFileIdx = Number.isInteger(entry.fileIdx) && entry.fileIdx >= 0;
    const isVerifiedPack = type === 'series' && hasFileIdx && /✔\s*verified/i.test(metaLine);
    const resolutionTag = String(entry.name || '').match(/\b(2160p|1080p|720p)\b/i)?.[1] || '';
    const displayName = resolutionTag && !/\b(2160p|4k|1080p|720p)\b/i.test(releaseTitle)
      ? `${releaseTitle} ${resolutionTag}`
      : releaseTitle;
    items.push({
      source: 'TheRARBG',
      name: displayName,
      hash,
      magnet: magnetUri(hash, releaseTitle, [...PUBLIC_TRACKERS, ...trackerUrls]),
      size: sizeMatch ? parseSize(sizeMatch[1]) : 0,
      seeders: seedersMatch ? Number(seedersMatch[1]) : undefined,
      ...(hasFileIdx ? { fileIdx: entry.fileIdx } : {}),
      ...(isVerifiedPack ? { verified: true } : {})
    });
  }
  return items;
}

function httpsMirrorUrls(configured, fallbacks) {
  const bases = [];
  for (const candidate of configured ? [configured] : fallbacks) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password && !bases.includes(url.origin)) bases.push(url.origin);
    } catch { /* ignorar dominio inválido */ }
  }
  return bases;
}

const theRarbgCooldownUntil = new Map();
async function queryTheRarbgBase(fetcher, base, type, imdb, meta, season, episode, query) {
  const torznabUrl = `${base}/api/torznab`;
  const stremioUrl = `${base}/stremio/stream`;
  if (type === 'movie') {
    const xml = await text(fetcher, urlWith(torznabUrl, { t: 'movie', imdbid: imdb }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
    if (!/<rss\b/i.test(xml) || isAntiBotChallenge(xml)) throw new Error('Respuesta no RSS');
    return parseTorznabItems(xml, 'TheRARBG').map(item => ({ ...item, verified: true }));
  }
  const [torznabRes, stremioRes] = await Promise.allSettled([
    text(fetcher, urlWith(torznabUrl, { t: 'search', q: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8')
      .then(xml => {
        if (!/<rss\b/i.test(xml) || isAntiBotChallenge(xml)) throw new Error('Respuesta no RSS');
        return parseTorznabItems(xml, 'TheRARBG');
      }),
    json(fetcher, `${stremioUrl}/series/${encodeURIComponent(`${imdb}:${season}:${episode}`)}.json`)
      .then(data => parseTheRarbgStremioStreams(data, meta, type))
  ]);
  if (torznabRes.status === 'rejected' && stremioRes.status === 'rejected') throw torznabRes.reason;
  return [
    ...(stremioRes.status === 'fulfilled' ? stremioRes.value : []),
    ...(torznabRes.status === 'fulfilled' ? torznabRes.value : [])
  ];
}

async function queryTheRarbg(fetcher, type, imdb, meta, season, episode, query, trackHealth = false) {
  const all = httpsMirrorUrls(process.env.THERARBG_BASE_URL?.trim(), endpoints.therarbgBases);
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (theRarbgCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) return [];
  for (const base of bases.length ? bases : all) {
    try {
      const items = await queryTheRarbgBase(fetcher, base, type, imdb, meta, season, episode, query);
      if (trackHealth) theRarbgCooldownUntil.delete(base);
      return items;
    } catch {
      if (trackHealth) theRarbgCooldownUntil.set(base, Date.now() + NYAA_COOLDOWN_MS);
    }
  }
  return [];
}

const ytsCooldownUntil = new Map();
export function parseYtsMovies(data, imdb) {
  const movies = Array.isArray(data?.data?.movies) ? data.data.movies : [];
  const items = [];
  for (const movie of movies) {
    if (movie?.imdb_code && String(movie.imdb_code).toLowerCase() !== String(imdb || '').toLowerCase()) continue;
    const title = String(movie?.title_english || movie?.title || '').trim();
    const year = Number(movie?.year) || '';
    const langCode = String(movie?.language || '').toLowerCase();
    const langTag = langCode === 'en' ? '[English]'
      : langCode === 'es' ? '[Español]'
      : langCode === 'ja' ? '[Japanese]'
      : langCode === 'fr' ? '[French]'
      : langCode === 'de' ? '[German]'
      : langCode === 'it' ? '[Italian]'
      : langCode === 'pt' ? '[Portuguese]'
      : langCode === 'ko' ? '[Korean]'
      : langCode === 'ru' ? '[Russian]'
      : langCode === 'zh' || langCode === 'cn' ? '[Chinese]'
      : langCode === 'hi' ? '[Hindi]'
      : langCode === 'ta' ? '[Tamil]'
      : '';
    for (const t of Array.isArray(movie?.torrents) ? movie.torrents : []) {
      const hash = hashOf(t?.hash);
      if (!hash || !title) continue;
      const qualityStr = String(t.quality || '').trim();
      const typeStr = String(t.type || '').toUpperCase();
      const codecStr = String(t.video_codec || '').trim();
      const name = [title, year ? `(${year})` : '', qualityStr, typeStr, codecStr, 'YTS', langTag]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      items.push({
        source: 'YTS',
        verified: true,
        name,
        hash,
        magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
        size: Number(t.size_bytes) || parseSize(t.size),
        seeders: Number(t.seeds) || 0
      });
    }
  }
  return items;
}

async function queryYts(fetcher, type, imdb, trackHealth = false) {
  if (type !== 'movie' || !/^tt\d+$/i.test(String(imdb || ''))) return [];
  const configured = process.env.YTS_API_URL?.trim();
  const candidates = configured ? [configured] : endpoints.yts;
  const now = Date.now();
  const active = candidates.filter(u => !trackHealth || (ytsCooldownUntil.get(u) || 0) <= now);
  if (trackHealth && candidates.length && !active.length) return [];
  for (const apiUrl of active.length ? active : candidates) {
    try {
      const parsedUrl = new URL(apiUrl);
      if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) continue;
      const data = await json(fetcher, urlWith(apiUrl, { query_term: imdb }));
      if (trackHealth) ytsCooldownUntil.delete(apiUrl);
      return parseYtsMovies(data, imdb);
    } catch {
      if (trackHealth) ytsCooldownUntil.set(apiUrl, Date.now() + NYAA_COOLDOWN_MS);
    }
  }
  return [];
}

async function queryBitsearch(fetcher, type, query) {
  const data = await json(fetcher, urlWith(endpoints.bitsearch, { q: query, category: type === 'movie' ? '2' : '3', limit: '100' }));
  if (data?.success !== true || !Array.isArray(data.results)) return [];
  return data.results.slice(0, 100).flatMap(t => {
    const hash = hashOf(t?.infohash);
    const name = typeof t?.title === 'string' ? t.title.trim() : '';
    if (!hash || !name) return [];
    const size = Number(t.size);
    const seeders = Number(t.seeders);
    return [{ source: 'Bitsearch', name, hash, magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      ...(Number.isFinite(size) && size > 0 ? { size } : {}),
      ...(t.seeders != null && Number.isFinite(seeders) && seeders >= 0 ? { seeders } : {}) }];
  });
}

async function querySolidTorrents(fetcher, query) {
  const data = await json(fetcher, urlWith(endpoints.solid, { q: query, sort: 'seeders' }));
  const results = Array.isArray(data?.results) ? data.results : [];
  const items = [];
  for (const t of results.slice(0, 100)) {
    // category 1 = Video, 2 = Video/Movies/TV; rechazar explícitamente categorías ajenas si se informan (> 2).
    const cat = Number(t?.category);
    if (Number.isInteger(cat) && cat > 2) continue;
    const hash = hashOf(t?.infohash) || hashOf(t?.magnet);
    const name = String(t?.title || '').trim();
    if (!hash || !name) continue;
    const seeders = Number(t?.seeders ?? t?.swarm?.seeders) || 0;
    const size = Number(t?.size) || 0;
    const magnet = typeof t?.magnet === 'string' && t.magnet.startsWith('magnet:?')
      ? t.magnet
      : magnetUri(hash, name, PUBLIC_TRACKERS);
    items.push({ source: 'SolidTorrents', name, hash, magnet, size, seeders });
  }
  return items;
}

export function parseBt4gRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const link = xmlText(block, 'link');
    const rawMagnet = /^magnet:\?/i.test(link) ? link : decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const description = xmlText(block, 'description');
    const hash = hashOf(rawMagnet) || hashOf(description.match(/\b([a-f\d]{40})\b/i)?.[1]);
    if (!name || !hash) continue;
    if (/\b(?:xxx|porn|hentai|jav|adult)\b/i.test(description)) continue;
    const parts = description.split(/<br\s*\/?>/i).map(p => htmlText(p)).filter(Boolean);
    let size = 0;
    for (const part of parts) {
      const sizeToken = part.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1];
      if (sizeToken) { size = parseSize(sizeToken); if (size > 0) break; }
    }
    const existingTrackers = rawMagnet ? sanitizeTrackers((() => {
      try { return new URL(rawMagnet).searchParams.getAll('tr'); } catch { return []; }
    })()) : [];
    const magnet = magnetUri(hash, name, [...PUBLIC_TRACKERS, ...existingTrackers]);
    // El RSS de BT4G no incluye recuento de seeders: se deja undefined para no mostrar "👤 0" falso.
    items.push({ source: 'BT4G', name, hash, magnet, size });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryBt4g(fetcher, query) {
  const xml = await text(fetcher, urlWith(endpoints.bt4g, { q: query, category: 'movie', orderby: 'seeders', page: 'rss' }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseBt4gRss(xml);
}

export function parseTorrentDownloadRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const description = htmlText(xmlText(block, 'description'));
    const link = xmlText(block, 'link') || xmlText(block, 'guid');
    const hash = hashOf(description.match(/\bHash:\s*([a-f\d]{40})\b/i)?.[1])
      || hashOf(link.match(/\/([a-f\d]{40})\/?$/i)?.[1]);
    if (!name || !hash) continue;
    const size = parseSize(description.match(/\bSize:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i)?.[1] || '');
    const seedsMatch = description.match(/\bSeeds:\s*([\d,]+)/i);
    const seeders = seedsMatch ? Math.max(0, Number(seedsMatch[1].replace(/,/g, '')) || 0) : 0;
    items.push({
      source: 'TorrentDownload',
      name,
      hash,
      magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      size,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryTorrentDownload(fetcher, query) {
  const xml = await text(fetcher, urlWith(endpoints.torrentdownload, { q: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseTorrentDownloadRss(xml);
}

export function parseTorrentDownloadsRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const rawTitle = xmlText(block, 'title').replace(/^-\s+/, '').trim();
    const rawHash = xmlText(block, 'info_hash') || xmlText(block, 'infohash') || xmlText(block, 'hash');
    const rawMagnet = xmlText(block, 'magnetURI') || decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(rawHash) || hashOf(rawMagnet);
    if (!rawTitle || !hash) continue;
    const sizeText = xmlText(block, 'size');
    const size = /^\d+$/.test(sizeText) ? Number(sizeText) : parseSize(sizeText);
    const seeders = Math.max(0, Number(xmlText(block, 'seeders').replace(/,/g, '')) || 0);
    items.push({
      source: 'TorrentDownloads',
      name: rawTitle,
      hash,
      magnet: rawMagnet.startsWith('magnet:?') ? rawMagnet : magnetUri(hash, rawTitle, PUBLIC_TRACKERS),
      size: Number.isSafeInteger(size) ? size : 0,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryTorrentDownloads(fetcher, type, query) {
  const cid = type === 'series' ? '8' : '4';
  const xml = await text(fetcher, urlWith(endpoints.torrentdownloads, { type: 'search', cid, search: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseTorrentDownloadsRss(xml);
}

const LIMETORRENTS_BLOCKED_CATEGORIES = /^(?:applications|games|music|e-books|books|audio)$/i;
export function parseLimeTorrentsRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const category = xmlText(block, 'category').trim();
    if (category && LIMETORRENTS_BLOCKED_CATEGORIES.test(category)) continue;
    const name = xmlText(block, 'title');
    const enclosureTag = block.match(/<enclosure\b([^>]*)\/?\s*>/i)?.[1] || '';
    const enclosureUrl = xmlAttribute(enclosureTag, 'url');
    const rawMagnet = decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(rawMagnet)
      || hashOf(enclosureUrl.match(/\/([a-f\d]{40})\.torrent\b/i)?.[1])
      || hashOf(xmlText(block, 'info_hash'));
    if (!name || !hash) continue;
    const sizeTag = xmlText(block, 'size') || xmlAttribute(enclosureTag, 'length');
    const size = /^\d+$/.test(sizeTag) ? Number(sizeTag) : parseSize(sizeTag);
    const description = htmlText(xmlText(block, 'description'));
    const seedsMatch = description.match(/\bSeeds?\s*:\s*([\d,]+)/i);
    const seeders = seedsMatch ? Math.max(0, Number(seedsMatch[1].replace(/,/g, '')) || 0) : 0;
    items.push({
      source: 'LimeTorrents',
      name,
      hash,
      magnet: rawMagnet.startsWith('magnet:?') ? rawMagnet : magnetUri(hash, name, PUBLIC_TRACKERS),
      size: Number.isSafeInteger(size) ? size : 0,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryLimeTorrents(fetcher, query) {
  const safeTerm = encodeURIComponent(String(query || '').trim());
  if (!safeTerm) return [];
  const xml = await text(fetcher, `${endpoints.limetorrents}/${safeTerm}/`, 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseLimeTorrentsRss(xml);
}

// YourBittorrent y TorrentFunk comparten el mismo JSON público (sin clave, CORS abierto)
// y los mismos ids de categoría: 1 = Movies, 3 = Television, 6 = Anime, 7 = Adult.
// Se descartan música, juegos, software, libros y adultos aunque la API ya filtre por categoría.
const SEED_JSON_VIDEO_CATEGORIES = new Set([1, 3, 6]);

export function parseSeedJson(data, sourceName) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const results = Array.isArray(data.results) ? data.results : [];
  const items = [];
  for (const entry of results.slice(0, 100)) {
    const categoryId = Number(entry?.category_id);
    if (Number.isFinite(categoryId) && entry?.category_id !== null && entry?.category_id !== '' && !SEED_JSON_VIDEO_CATEGORIES.has(categoryId)) continue;
    const name = String(entry?.name || '').replace(/\s+/g, ' ').trim();
    const hash = hashOf(entry?.infohash) || hashOf(entry?.magnet);
    if (!name || !hash) continue;
    const rawMagnet = typeof entry?.magnet === 'string' && entry.magnet.startsWith('magnet:?') ? entry.magnet : '';
    let magnetTrackers = [];
    if (rawMagnet) {
      try { magnetTrackers = new URL(rawMagnet).searchParams.getAll('tr'); } catch { /* conservar hash */ }
    }
    const size = Number(entry?.size_bytes) || parseSize(entry?.size);
    // `seeds` es el nombre real del campo; `seeders` se acepta por si otra instancia usa el mismo formato.
    const seeders = Number(entry?.seeds ?? entry?.seeders);
    items.push({
      source: sourceName,
      name,
      hash,
      magnet: magnetUri(hash, name, [...PUBLIC_TRACKERS, ...magnetTrackers]),
      size: Number.isSafeInteger(size) && size > 0 ? size : 0,
      ...(Number.isFinite(seeders) ? { seeders: Math.max(0, seeders) } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

function querySeedJson(fetcher, endpoint, type, query) {
  const params = {
    q: String(query || '').slice(0, 100),
    category: type === 'series' ? 'television' : 'movies',
    sort: 'seeds',
    order: 'desc',
    limit: '50',
    page: '1'
  };
  return json(fetcher, urlWith(endpoint, params)).then(data => parseSeedJson(data, endpoint.includes('torrentfunk') ? 'TorrentFunk' : 'YourBittorrent'));
}

export function parseYouplexTorrents(data) {
  const results = Array.isArray(data?.torrents) ? data.torrents : [];
  const items = [];
  for (const entry of results.slice(0, 100)) {
    const name = String(entry?.title || entry?.name || '').replace(/\s+/g, ' ').trim();
    const rawMagnet = String(entry?.magnetUrl || entry?.magnet_url || entry?.magnet || '').trim();
    const hash = hashOf(entry?.infoHash) || hashOf(entry?.infohash) || hashOf(entry?.info_hash) || hashOf(rawMagnet);
    if (!name || !hash) continue;

    const rawSize = Number(entry?.rawSize ?? entry?.size_bytes ?? entry?.sizeBytes ?? entry?.size);
    const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : parseSize(entry?.size);
    const rawSeeders = entry?.seeders ?? entry?.seeds;
    const seeders = rawSeeders === null || rawSeeders === undefined || rawSeeders === '' ? NaN : Number(rawSeeders);
    items.push({
      source: 'Youplex',
      name,
      hash,
      magnet: magnetUri(hash, name, [...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS]),
      size: Number.isSafeInteger(size) && size > 0 ? size : 0,
      ...(Number.isFinite(seeders) ? { seeders: Math.max(0, Math.floor(seeders)) } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryYouplex(fetcher, type, meta, season, episode) {
  const title = String(meta?.name || '').trim();
  if (!title) return [];
  const params = {
    q: title.slice(0, 100),
    category: type === 'series' ? 'tv' : 'movies',
    limit: '40'
  };
  const year = Number(meta?.year);
  if (Number.isInteger(year) && year >= 1870 && year <= 2200) params.year = String(year);
  if (type === 'series') {
    params.season = String(season);
    // El cliente documenta `ep`, mientras que la ruta del API publicada lee `episode`; mandar ambos conserva compatibilidad.
    params.ep = String(episode);
    params.episode = String(episode);
  }
  const data = await json(fetcher, urlWith(endpoints.youplex, params));
  return parseYouplexTorrents(data);
}

// Torrentela no publica API ni feed de búsqueda: se lee su tabla de resultados por título.
export function parseTorrentelaSearch(html, base = 'https://torrentela.com') {
  const source = String(html || '');
  if (!source.trim() || isAntiBotChallenge(source)) throw new Error('HTML inválido');
  // La página de cero resultados mantiene la maqueta pero anuncia «0 Torrents» y no trae filas.
  if (/\b0\s+Torrents\b/i.test(source) || /No se encontraron resultados/i.test(source)) return [];
  const items = [];
  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => match[1]);
    if (cells.length < 4) continue;
    const detail = row.match(/href\s*=\s*(["'])([^"']*\/torrent\/\d+\/[^"']*)\1[^>]*>([\s\S]*?)<\/a\s*>/i);
    if (!detail) continue;
    const name = htmlText(detail[3]);
    const size = parseSize(htmlText(cells[2]));
    const seeders = Math.max(0, Number(htmlText(cells[3]).replace(/[^\d]/g, '')) || 0);
    const peers = cells[4] ? Math.max(0, Number(htmlText(cells[4]).replace(/[^\d]/g, '')) || 0) : 0;
    const uploader = cells[5] && !/^<\s*(?:img|svg|a)/i.test(cells[5].trim()) ? htmlText(cells[5]) : '';
    // La bandera de idioma es una imagen por cada fila; el texto alternativo no siempre viene en el HTML.
    const languageFlag = row.match(/(?:\/lang\/|images\/flags\/)([a-z]{2,3})\.(?:svg|png)/i)?.[1]?.toLowerCase() || '';
    const languageTags = languageFlag === 'es' ? ' [Español]'
      : languageFlag === 'e2' ? ' [Latino]'
      : languageFlag === 'en' ? ' [English]'
      : languageFlag === 'pt' ? ' [Portuguese]'
      : languageFlag === 'fr' ? ' [French]'
      : languageFlag === 'de' ? ' [German]'
      : languageFlag === 'it' ? ' [Italian]'
      : languageFlag === 'ru' ? ' [Russian]'
      : languageFlag === 'jp' ? ' [Japanese]'
      : languageFlag === 'zh' ? ' [Chinese]'
      : languageFlag === 'hi' ? ' [Hindi]'
      : languageFlag === 'ta' ? ' [Tamil]'
      : '';
    let detailHref;
    try {
      const url = new URL(detail[2], base);
      if (url.protocol !== 'https:' || url.hostname !== new URL(base).hostname) continue;
      detailHref = url.toString();
    } catch { continue; }
    items.push({
      source: 'Torrentela',
      name: `${name}${languageTags}`,
      // No hay magnet en la tabla: el detalle expone el .torrent. Sin hash no sirve como stream de Stremio.
      detailUrl: detailHref,
      seeders,
      ...(peers > 0 ? { peers } : {}),
      ...(uploader ? { uploader } : {}),
      size: Number.isSafeInteger(size) ? size : 0
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryTorrentela(fetcher, type, query, trackHealth = false) {
  const base = (process.env.TORRENTELA_BASE_URL?.trim() || endpoints.torrentela).replace(/\/+$/, '');
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return [];
  } catch { return []; }
  const slug = String(query || '').trim().toLowerCase().replace(/['’ʼ`´]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (!slug) return [];
  // `lang-all` no filtra por los idiomas del visitante: imprescindible para no perder los doblajes en español.
  const url = `${base}/all/torrents/${encodeURIComponent(slug)}/lang-all.html`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', trackHealth ? 5000 : 8000);
  return parseTorrentelaSearch(html, base);
}

// La ficha de Torrentela imprime el info-hash; el magnet y el .torrent viven en botones que no siempre están en el HTML.
export function parseTorrentelaDetail(html) {
  const source = String(html || '');
  if (!source || isAntiBotChallenge(source)) return null;
  const rawMagnet = source.match(/magnet:\?[^"'<>\s]+/i)?.[0] || '';
  const magnetHash = rawMagnet ? hashOf(decodeXml(rawMagnet)) : null;
  let trackersInMagnet = [];
  if (magnetHash) {
    try { trackersInMagnet = new URL(decodeXml(rawMagnet)).searchParams.getAll('tr'); } catch { /* conservar hash */ }
  }
  // El hash se muestra como texto plano (normalmente en mayúsculas) bajo el título del torrent.
  const textHash = source.match(/(?<![0-9a-f])([0-9a-f]{40})(?![0-9a-f])/i)?.[1] || '';
  const hash = magnetHash || hashOf(textHash);
  if (!hash) return null;
  return { hash, magnetTrackers: sanitizeTrackers(trackersInMagnet) };
}

async function queryTorrentelaStreams(fetcher, type, meta, season, episode, query) {
  const candidates = await queryTorrentela(fetcher, type, query, fetcher === fetch);
  const picked = candidates
    .filter(item => matches(meta.name, item.name, type, season, episode, meta.year))
    .sort((a, b) => (Number(b.seeders) || 0) - (Number(a.seeders) || 0))
    .slice(0, 3);
  const items = await Promise.all(picked.map(async item => {
    try {
      const html = await text(fetcher, item.detailUrl, 'text/html, */*;q=0.8', fetcher === fetch ? 6000 : 8000);
      const detail = parseTorrentelaDetail(html);
      if (!detail) return null;
      return {
        source: 'Torrentela',
        name: item.name,
        hash: detail.hash,
        magnet: magnetUri(detail.hash, item.name, [...PUBLIC_TRACKERS, ...detail.magnetTrackers]),
        size: item.size,
        seeders: item.seeders
      };
    } catch { return null; }
  }));
  return items.filter(Boolean);
}

export function parseAnimeToshoJson(list) {
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const entry of list.slice(0, 100)) {
    // En episodios individuales rechazamos packs multi-archivo cuando AnimeTosho expone num_files > 1 sin fileIdx.
    const numFiles = Number(entry?.num_files);
    if (Number.isInteger(numFiles) && numFiles > 2) continue;
    const rawMagnet = typeof entry?.magnet_uri === 'string' ? entry.magnet_uri : '';
    const hash = hashOf(entry?.info_hash) || hashOf(rawMagnet);
    if (!hash) continue;
    let magnetDn = '';
    let magnetTrackers = [];
    if (rawMagnet.startsWith('magnet:?')) {
      try {
        const u = new URL(rawMagnet);
        magnetDn = u.searchParams.get('dn') || '';
        magnetTrackers = u.searchParams.getAll('tr');
      } catch { /* ignorar magnet malformado */ }
    }
    const rawTitle = String(entry?.title || entry?.torrent_name || magnetDn || '').trim();
    if (!rawTitle) continue;
    const parsedTags = parseNekoBtTitle(magnetDn || rawTitle);
    const cleanTitle = parseNekoBtTitle(rawTitle).name || parsedTags.name;
    const trackersMerged = sanitizeTrackers([...NYAA_TRACKERS, ...magnetTrackers]);
    const size = Number(entry?.total_size) || 0;
    const seeders = Number.isFinite(Number(entry?.seeders)) ? Math.max(0, Number(entry.seeders)) : undefined;
    items.push({
      source: entry?.is_seadex ? 'AnimeTosho ★' : 'AnimeTosho',
      name: cleanTitle,
      hash,
      magnet: magnetUri(hash, cleanTitle, trackersMerged),
      size,
      ...(seeders !== undefined ? { seeders } : {}),
      ...(parsedTags.languages ? { languages: parsedTags.languages } : {})
    });
  }
  return items;
}

async function queryAnimeTosho(fetcher, rssQuery) {
  const data = await json(fetcher, urlWith(endpoints.animetosho, { q: rssQuery }));
  return parseAnimeToshoJson(data);
}

export function parseSubsPleaseJson(data, metaName, season, episode) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const normTarget = normalize(metaName);
  if (!normTarget) return [];
  const items = [];
  for (const entry of Object.values(data)) {
    if (!entry || typeof entry !== 'object') continue;
    const show = String(entry.show || '').trim();
    const epRaw = String(entry.episode || '').trim();
    // Rechazar packs batch ("01-10", "01-28") o especiales no numéricos.
    if (!show || !/^\d{1,3}(?:v\d+)?$/i.test(epRaw)) continue;
    const epNum = Number(epRaw.match(/^\d+/)?.[0]);
    if (epNum !== episode) continue;
    const seasonMatch = show.match(/\b(?:S|Season\s*)(\d{1,2})\s*$/i) || show.match(/\b(\d{1,2})(?:nd|rd|th)\s+Season\b/i);
    const showSeason = seasonMatch ? Number(seasonMatch[1]) : 1;
    if (showSeason !== season) continue;
    const baseShow = show
      .replace(/\s*\b(?:S|Season\s*)\d{1,2}\s*$/i, '')
      .replace(/\s*\b\d{1,2}(?:nd|rd|th)\s+Season\b/i, '')
      .trim();
    const normShow = normalize(baseShow);
    if (!normShow || (!(` ${normShow} `.includes(` ${normTarget} `)) && !(` ${normTarget} `.includes(` ${normShow} `)))) continue;
    const epCode = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
    for (const dl of Array.isArray(entry.downloads) ? entry.downloads : []) {
      const rawMagnet = String(dl?.magnet || '').trim();
      const hash = hashOf(rawMagnet);
      if (!hash) continue;
      let size = 0;
      let trList = [];
      try {
        const u = new URL(rawMagnet);
        const xl = Number(u.searchParams.get('xl'));
        if (Number.isSafeInteger(xl) && xl > 0) size = xl;
        trList = u.searchParams.getAll('tr');
      } catch { /* conservar hash */ }
      const resDigits = String(dl?.res || '').replace(/p$/i, '').trim();
      const resLabel = /^(?:2160|1080|720|480)$/.test(resDigits) ? `${resDigits}p` : '';
      const name = `[SubsPlease] ${metaName} - ${epCode}${resLabel ? ` (${resLabel})` : ''} [Japanese]`;
      items.push({
        source: 'SubsPlease',
        verified: true,
        name,
        hash,
        magnet: magnetUri(hash, name, sanitizeTrackers([...NYAA_TRACKERS, ...trList])),
        size,
        languages: '[Japanese]'
      });
    }
  }
  return items;
}

async function querySubsPlease(fetcher, type, meta, season, episode) {
  if (type !== 'series') return [];
  const cleanName = String(meta?.name || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!cleanName) return [];
  const epPadded = String(episode).padStart(2, '0');
  const q = season > 1 ? `${cleanName} S${season} ${epPadded}` : `${cleanName} ${epPadded}`;
  const data = await json(fetcher, urlWith(endpoints.subsplease, { f: 'search', tz: 'UTC', s: q }));
  return parseSubsPleaseJson(data, meta.name, season, episode);
}

const rutorCooldownUntil = new Map();
function normalizeRutorEpisodeTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/\[?\b[CС]езоны?\s*:?\s*(\d{1,2})\s*[,;/-]?\s*(?:[CС]ери[ияй]|Эпизод|Выпуски?)\s*:?\s*(\d{1,3})(?:\s*из\s*\d+)?\]?/giu, (_, s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`)
    .replace(/\[S(\d{1,2})x(\d{1,3})\]/gi, (_, s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`);
}

function rutorAudioTags(rawTitle) {
  const value = String(rawTitle || '');
  const hasCyrillic = /[\u0400-\u04FF]/.test(value);
  const pipeTail = value.includes('|') ? value.split('|').slice(1).join(' ') : '';
  const hasOriginalTrack = /\b(?:A|Original|Sub|Eng|English)\b/i.test(pipeTail) || /\b(?:Eng|English)\b/i.test(value);
  const hasRussianDub = hasCyrillic || /\b(?:D|P|P1|P2|L|L1|L2|Dub|Rus|Лицензия|Дубляж)\b/iu.test(pipeTail);
  const tags = [];
  if (hasRussianDub) tags.push('[Russian]');
  if (hasOriginalTrack) tags.push('[English]');
  return tags.join(' ');
}

export function parseRutorHtml(html) {
  const items = [];
  for (const [, row] of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    if (!/magnet:\?xt=urn:btih:/i.test(row)) continue;
    const rawMagnet = decodeXml(row.match(/href\s*=\s*(["'])(magnet:\?[^"']+)\1/i)?.[2] || '');
    const hash = hashOf(rawMagnet);
    if (!hash) continue;
    let title = '';
    for (const [, attrs, inner] of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = htmlHref(attrs);
      if (/^(?:https?:\/\/[^/]+)?\/torrent\/\d+/i.test(href)) {
        title = htmlText(inner);
        if (title) break;
      }
    }
    if (!title) continue;
    const normalizedTitle = normalizeRutorEpisodeTitle(title);
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => m[1]);
    let size = 0;
    for (const cell of cells) {
      const textCell = htmlText(cell);
      if (/^\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?)$/i.test(textCell)) {
        size = parseSize(textCell);
        if (size > 0) break;
      }
    }
    const greenMatch = row.match(/class=["'][^"']*\bgreen\b[^"']*["'][^>]*>([\s\S]*?)<\//i)
      || row.match(/arrowup\.gif["'][^>]*>\s*(?:&nbsp;|\s)*(\d+)/i);
    const seedersText = greenMatch ? htmlText(greenMatch[1]) : '';
    const seeders = Math.max(0, Number(seedersText.replace(/\D+/g, '')) || 0);
    let trList = [];
    try { trList = new URL(rawMagnet).searchParams.getAll('tr'); } catch { /* ignorar */ }
    const languages = rutorAudioTags(normalizedTitle);
    items.push({
      source: 'RuTor',
      name: normalizedTitle,
      hash,
      magnet: magnetUri(hash, normalizedTitle, sanitizeTrackers([...PUBLIC_TRACKERS, ...trList])),
      size,
      seeders,
      ...(languages ? { languages } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

async function queryRutor(fetcher, type, imdb, rssQuery, trackHealth = false) {
  const all = httpsMirrorUrls(process.env.RUTOR_BASE_URL?.trim(), endpoints.rutor);
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (rutorCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) return [];
  // En películas buscamos por IMDb ID exacto en título/descripción (010) ordenado por seeders (2);
  // en series buscamos por título + episodio en el nombre (100) para evitar descargar decenas de packs sin episodio individual.
  const searchPath = type === 'movie' && /^tt\d+$/i.test(String(imdb || ''))
    ? `/search/0/0/010/2/${encodeURIComponent(imdb)}`
    : `/search/0/0/100/2/${encodeURIComponent(rssQuery)}`;
  for (const base of bases.length ? bases : all) {
    try {
      const html = await text(fetcher, `${base}${searchPath}`, 'text/html, */*;q=0.8', trackHealth ? 5000 : 8000);
      if (!/<table\b/i.test(html) || isAntiBotChallenge(html)) throw new Error('HTML inválido');
      if (trackHealth) rutorCooldownUntil.delete(base);
      return parseRutorHtml(html);
    } catch {
      if (trackHealth) rutorCooldownUntil.set(base, Date.now() + NYAA_COOLDOWN_MS);
    }
  }
  return [];
}
async function fetchTorznab(fetcher, type, imdb, meta, season, episode, env = process.env) {
  const endpoint = validTorznabUrl(env.TORZNAB_URL);
  if (!endpoint) return [];
  const params = {
    t: type === 'series' ? 'tvsearch' : 'movie',
    q: meta.name,
    imdbid: imdb,
    limit: '100',
    offset: '0'
  };
  if (meta.year) params.year = String(meta.year);
  if (type === 'series') { params.season = String(season); params.ep = String(episode); }
  if (env.TORZNAB_API_KEY) params.apikey = env.TORZNAB_API_KEY;
  const response = await fetcher(urlWith(endpoint.toString(), params), {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8' }
  });
  if (!response.ok) throw new Error(`Torznab HTTP ${response.status}`);
  const xml = await response.text();
  if (typeof xml !== 'string' || xml.length > 2_000_000) return [];
  return parseTorznabItems(xml);
}
async function sources(fetcher, type, imdb, meta, season, episode, config, report = () => {}, diagnostics = null) {
  const query = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  const cleanName = String(meta.name || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const rssQuery = type === 'series' ? `${cleanName || meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : (cleanName || meta.name);
  const activeProviders = Array.isArray(config.providers) ? config.providers : [];
  const spanishActive = activeProviders.filter(p => SPANISH_PROVIDERS.includes(p));
  let spanishPromise;
  const spanishItems = providerKey => {
    spanishPromise ??= querySpanish(fetcher, { type, imdb, meta, season, episode, providers: spanishActive });
    return spanishPromise.then(list => list.filter(item => item.provider === providerKey));
  };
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
    yts: () => {
      const live = fetcher === fetch;
      const task = () => queryYts(fetcher, type, imdb, live);
      return live ? ytsGate(`${type}:${imdb}`, task) : task();
    },
    solid: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySolidTorrents(fetcher, searchQ);
      return fetcher === fetch ? solidGate(searchQ, task) : task();
    },
    eztv: () => {
      const task = () => queryEztv(fetcher, type, imdb);
      return fetcher === fetch ? eztvGate(`${type}:${imdb}`, task) : task();
    },
    therarbg: () => {
      const live = fetcher === fetch;
      const key = `${type}:${imdb}:${season || 0}:${episode || 0}`;
      const task = () => queryTheRarbg(fetcher, type, imdb, meta, season, episode, query, live);
      return live ? theRarbgGate(key, task) : task();
    },
    yggmy: () => queryYgg(fetcher, type, meta, season, episode),
    bitsearch: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBitsearch(fetcher, type, searchQ);
      return fetcher === fetch ? bitsearchGate(`${type}:${searchQ}`, task) : task();
    },
    bt4g: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBt4g(fetcher, searchQ);
      return fetcher === fetch ? bt4gGate(searchQ, task) : task();
    },
    torrentdownload: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTorrentDownload(fetcher, searchQ);
      return fetcher === fetch ? torrentDownloadGate(searchQ, task) : task();
    },
    torrentdownloads: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTorrentDownloads(fetcher, type, searchQ);
      return fetcher === fetch ? torrentDownloadsGate(`${type}:${searchQ}`, task) : task();
    },
    limetorrents: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryLimeTorrents(fetcher, searchQ);
      return fetcher === fetch ? limeTorrentsGate(searchQ, task) : task();
    },
    yourbittorrent: () => {
      // La API ya filtra por categoría y año no está disponible: se busca por título limpio y se valida en `matches`.
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySeedJson(fetcher, endpoints.yourbittorrent, type, searchQ);
      return fetcher === fetch ? yourBittorrentGate(`${type}:${searchQ}`, task) : task();
    },
    torrentfunk: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySeedJson(fetcher, endpoints.torrentfunk, type, searchQ);
      return fetcher === fetch ? torrentFunkGate(`${type}:${searchQ}`, task) : task();
    },
    torrentela: () => {
      const live = fetcher === fetch;
      const key = `${type}:${rssQuery}`;
      const task = () => queryTorrentelaStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? torrentelaGate(key, task) : task();
    },
    rutor: () => {
      const live = fetcher === fetch;
      const key = `${type}:${imdb}:${rssQuery}`;
      const task = () => queryRutor(fetcher, type, imdb, rssQuery, live);
      return live ? rutorGate(key, task) : task();
    },
    nyaa: () => {
      const live = fetcher === fetch;
      const task = () => queryNyaa(fetcher, rssQuery, live);
      return live ? nyaaGate(rssQuery, task) : task();
    },
    nekobt: () => {
      const key = `${type}:${meta.tvdb_id || meta.moviedb_id || rssQuery}:${season || 0}:${episode || 0}`;
      const task = () => queryNekoBt(fetcher, type, meta, season, episode, rssQuery);
      return fetcher === fetch ? nekoBtGate(key, task) : task();
    },
    animetosho: () => {
      const task = () => queryAnimeTosho(fetcher, rssQuery);
      return fetcher === fetch ? animeToshoGate(rssQuery, task) : task();
    },
    subsplease: () => {
      const key = `${type}:${meta.name}:${season || 0}:${episode || 0}`;
      const task = () => querySubsPlease(fetcher, type, meta, season, episode);
      return fetcher === fetch ? subsPleaseGate(key, task) : task();
    },
    tokyotosho: () => {
      const task = () => queryTokyoTosho(fetcher, rssQuery);
      return fetcher === fetch ? tokyoToshoGate(rssQuery, task) : task();
    },
    anirena: () => {
      const live = fetcher === fetch;
      const key = `${type}:${rssQuery}`;
      const task = () => queryAniRenaStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? aniRenaGate(key, task) : task();
    },
    acgrip: () => {
      const live = fetcher === fetch;
      const key = `${type}:${rssQuery}`;
      const task = () => queryAcgRipStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? acgRipGate(key, task) : task();
    },
    animegarden: () => {
      const live = fetcher === fetch;
      const key = `${type}:${normalize(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryAnimeGardenStreams(fetcher, type, meta, season, episode);
      return live ? animeGardenGate(key, task) : task();
    },
    tsukihime: () => {
      const live = fetcher === fetch;
      const key = `${type}:${tsukihimeNormalizeTitle(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryTsukihime(fetcher, type, meta, season, episode, rssQuery);
      return live ? tsukihimeGate(key, task) : task();
    },
    youplex: () => {
      const live = fetcher === fetch;
      const key = `${type}:${normalize(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryYouplex(fetcher, type, meta, season, episode);
      return live ? youplexGate(key, task) : task();
    },
    torrentby: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryTorrentBy(fetcher, searchQ);
      return live ? torrentByGate(key, task) : task();
    },
    torrent9: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryTorrent9(fetcher, searchQ);
      return live ? torrent9Gate(key, task) : task();
    },
    uindex: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryUindex(fetcher, searchQ);
      return live ? uindexGate(key, task) : task();
    },
    rutrackerru: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryRutrackerRu(fetcher, searchQ);
      return live ? rutrackerRuGate(key, task) : task();
    },
    torlock: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryTorlock(fetcher, type, searchQ);
      return live ? torlockGate(key, task) : task();
    },
    rargb: () => {
      const live = fetcher === fetch;
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryRargb(fetcher, type, searchQ);
      return live ? rargbGate(key, task) : task();
    },
    showrss: () => {
      // Solo series: el feed no tiene películas y solo lista episodios recién publicados.
      if (type !== 'series') return [];
      const task = () => queryShowRss(fetcher);
      return fetcher === fetch ? showRssGate('all', task) : task();
    },
    mejortorrent: () => spanishItems('mejortorrent'),
    dontorrent: () => spanishItems('dontorrent'),
    divxtotal: () => spanishItems('divxtotal'),
    elitetorrent: () => spanishItems('elitetorrent'),
    hacktorrent: () => spanishItems('hacktorrent'),
    pelispanda: () => spanishItems('pelispanda'),
    pasateatorrent: () => spanishItems('pasateatorrent'),
    torznab: async () => fetchTorznab(fetcher, type, imdb, meta, season, episode)
  };
  const results = await Promise.allSettled(activeProviders.filter(p => providers[p]).map(async p => {
    try { return await withDeadline(providers[p]); }
    catch (error) { report(p, error); throw error; }
  }));
  // `successes` permite distinguir un vacío real (alguna fuente respondió) de un fallo total:
  // con el vacío real el cliente muestra «sin resultados» en vez de un error 503 reintentable.
  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.successes = (diagnostics.successes ?? 0) + results.filter(result => result.status === 'fulfilled').length;
  }
  const seen = new Set();
  const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
    .filter(t => (t.verified || matches(meta.name, t.name || '', type, season, episode, meta.year)) && config.qualities.includes(quality(t)) && languagesOf(`${t.name || ''} ${t.languages || ''}`, meta.name).some(language => (config.languages || defaults.languages).includes(language)));
  const rank = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
  items.sort((a, b) => config.sort === 'quality' ? rank[quality(b)] - rank[quality(a)] || (Number(b.seeders) || 0) - (Number(a.seeders) || 0) : (Number(b.seeders) || 0) - (Number(a.seeders) || 0));
  const streams = items.map(item => stream(item, config.streamStyle)).filter(s => s && !seen.has(s.infoHash) && seen.add(s.infoHash));
  if (streams.length <= config.limit) return streams.map(stripInternal);
  // Los indexadores en castellano/latino no publican seeders: reservamos hasta 1/3 del cupo para que no queden ocultos tras el doblaje en inglés.
  const spanish = streams.filter(s => s._spanishAudio);
  if (!spanish.length || config.limit < 3) return streams.slice(0, config.limit).map(stripInternal);
  const topSpanish = spanish.slice(0, Math.min(spanish.length, Math.ceil(config.limit / 3)));
  const reserved = new Set(topSpanish);
  const picked = [...streams.slice(0, config.limit)];
  const missing = topSpanish.filter(s => !picked.includes(s));
  for (const s of missing) {
    for (let i = picked.length - 1; i >= 0; i--) {
      if (!reserved.has(picked[i]) && !picked[i]._spanishAudio) { reserved.add(s); picked[i] = s; break; }
    }
  }
  return picked.map(stripInternal);
}
function stripInternal({ _spanishAudio, ...streamObject }) {
  return streamObject;
}
export async function getStreams(type, id, fetcher = fetch, config, diagnostics) {
  const report = (source, error) => {
    if (Array.isArray(diagnostics?.errors)) diagnostics.errors.push({ source, code: classifyError(error).code });
  };
  if (!validStreamId(type, id)) return [];
  const match = String(id).match(/^(tt\d+)(?::(\d+):(\d+))?$/);
  if (!match || !['movie', 'series'].includes(type) || (type === 'series' && (!match[2] || !match[3] || +match[2] > 999 || +match[3] > 999 || +match[3] < 1)) || (type === 'movie' && match[2])) return [];
  const activeConfig = config
    ? { providers: config.providers ?? serverProviders(), qualities: config.qualities ?? defaults.qualities, languages: config.languages ?? defaults.languages, sort: config.sort ?? defaults.sort, limit: config.limit ?? defaults.limit, streamStyle: config.streamStyle }
    : serverConfig();
  const season = Number(match[2]), episode = Number(match[3]);
  const catalog = (async () => {
    if (!activeConfig.providers.length) return { torrents: [], archive: [], loc: [], discovery: [] };
    try {
      const metadataUrl = `https://v3-cinemeta.strem.io/meta/${type}/${match[1]}.json`;
      const loadMetadata = async () => {
        const data = await withDeadline(() => json(fetcher, metadataUrl), 8500);
        if (!data?.meta?.name) throw new AddonError('INVALID_RESPONSE', 'Metadatos no disponibles', 502);
        return data.meta?.name ? [data.meta] : [];
      };
      const metadata = fetcher === fetch
        ? await cinemetaMetaGate(`${type}:${match[1]}`, loadMetadata)
        : await loadMetadata();
      const meta = metadata[0] ? { ...metadata[0] } : null;
      if (!meta?.name) return { torrents: [], archive: [], loc: [], discovery: [] };
      meta.year = Number(meta.year || String(meta.releaseInfo || '').match(/\d{4}/)?.[0]) || undefined;
      const selectedDiscovery = activeConfig.providers.filter(provider => ['nasa', 'europeana'].includes(provider));
      const [torrents, archive, loc, discovery] = await Promise.allSettled([
        sources(fetcher, type, match[1], meta, season, episode, activeConfig, report, diagnostics),
        activeConfig.providers.includes('archive') ? withDeadline(() => getArchiveStreams(fetcher, type, meta)) : [],
        activeConfig.providers.includes('loc') ? withDeadline(() => getOpenCinemaStreams(fetcher, type, meta)) : [],
        selectedDiscovery.length ? withDeadline(() => getDiscoveryMediaStreams(fetcher, type, meta, selectedDiscovery)) : []
      ]);
      [torrents, archive, loc, discovery].forEach((result, i) => { if (result.status === 'rejected') report(['torrents', 'archive', 'loc', 'discovery'][i], result.reason); });
      return { torrents: torrents.status === 'fulfilled' ? torrents.value : [], archive: archive.status === 'fulfilled' ? archive.value : [], loc: loc.status === 'fulfilled' ? loc.value : [], discovery: discovery.status === 'fulfilled' ? discovery.value : [] };
    } catch (error) { report('metadata', error); return { torrents: [], archive: [], loc: [], discovery: [] }; }
  })();
  const { torrents, archive, loc, discovery } = await catalog;
  // Preserve at least one Internet Archive result alongside torrents when the limit allows it.
  if (torrents.length && archive.length && activeConfig.limit > 1) {
    const reserved = Math.min(archive.length, Math.max(1, Math.min(2, activeConfig.limit - 1)));
    const selectedTorrents = torrents.slice(0, activeConfig.limit - reserved);
    return [...selectedTorrents, ...archive.slice(0, activeConfig.limit - selectedTorrents.length), ...loc, ...discovery].slice(0, activeConfig.limit);
  }
  return [...torrents, ...archive, ...loc, ...discovery].slice(0, activeConfig.limit);
}
export { manifest };
