import { AddonError } from '../errors.js';
import { requireArray, collectResults } from '../provider-support.js';
import { fetchUpstream } from '../request.js';
import { PUBLIC_TRACKERS, hashOf, magnetUri, normalize, urlWith } from '../common.js';
import { endpoints, json, magnetTrackerList } from './support.js';
import { isVideoPath, selectVideoFile } from '../torrent-file.js';
import { tsukihimeApiGate, tsukihimeTorrentGate } from '../provider-gates.js';

let tsukihimeCooldownUntil = 0;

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

export function tsukihimeNormalizeTitle(value) {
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
    if (fetcher === fetch && Date.now() < tsukihimeCooldownUntil) throw new AddonError('RATE_LIMITED', 'Fuente en pausa temporal.', 503);
    const response = await fetchUpstream(fetcher, url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' }
    });
    if (response.status === 429) {
      if (fetcher === fetch) tsukihimeCooldownUntil = Math.max(tsukihimeCooldownUntil, Date.now() + tsukihimeRetryAfterMs(response));
      throw new AddonError('RATE_LIMITED', 'La fuente alcanzó su límite temporal de consultas.', 503);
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
    if (!detail) throw new SyntaxError('Detalle de torrent inválido');
    return [detail];
  };
  const details = fetcher === fetch ? await tsukihimeTorrentGate(String(candidate.id), task) : await task();
  return details[0] || null;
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

export async function queryTsukihime(fetcher, type, meta, season, episode, rssQuery) {
  if (!tsukihimeIsAnimationMeta(meta)) return [];
  const query = type === 'series' ? rssQuery : `${rssQuery} ${meta.year || ''}`.trim();
  if (!query) return [];
  const params = { q: query.slice(0, 120), limit: '100', offset: '0', is_adult: '0' };
  const data = await tsukihimeJson(fetcher, `search:${params.q}`, urlWith(endpoints.tsukihime, params));
  requireArray(data?.results);
  const candidates = tsukihimeSearchCandidates(data, meta, type);
  if (!candidates.length) return [];
  const details = await collectResults(candidates.slice(0, TSUKIHIME_MAX_DETAIL_REQUESTS).map(candidate => tsukihimeTorrentDetail(fetcher, candidate)));
  return parseTsukihimeResults(data, meta, type, season, episode, details.filter(Boolean));
}
