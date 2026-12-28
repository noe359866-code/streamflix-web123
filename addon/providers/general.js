import { episodeMatches, seasonNumbers } from '../episodes.js';
import { normalizeImdbId, requireArray, sourceUnavailable } from '../provider-support.js';
import { PUBLIC_TRACKERS, comparableTitle, consistentHash, hashOf, impliesAnotherMovie, magnetUri, normalize, parseSize, safeBytes, safeSeeders, sanitizeTrackers, text, urlWith } from '../common.js';
import { audioLanguageLabel } from '../language-codes.js';
import { endpoints, json, httpsMirrorUrls, magnetTrackerList, isAntiBotChallenge, withMirrorFailover } from './support.js';
import { parseTorznabItems } from './torznab.js';

export async function queryEztv(fetcher, type, imdb) {
  if (type !== 'series') return [];
  const imdbDigits = String(imdb || '').replace(/^tt/i, '');
  if (!/^\d+$/.test(imdbDigits)) return [];
  const data = await json(fetcher, urlWith(endpoints.eztv, { imdb_id: imdbDigits, limit: '100', page: '1' }));
  const torrents = data.torrents_count === 0 && data.torrents == null ? [] : requireArray(data.torrents);
  return torrents.slice(0, 100).flatMap(t => {
    const hash = consistentHash(t?.hash, t?.magnet_url);
    if (!hash) return [];
    const size = safeBytes(t.size_bytes);
    const seeders = safeSeeders(t.seeds);
    return [{
      source: 'EZTV',
      name: t.title || t.filename || '',
      hash,
      magnet: t.magnet_url,
      size,
      ...(seeders !== undefined ? { seeders } : {})
    }];
  });
}

const EXPLICIT_EPISODE_RE = /\bS\d{1,3}[\s._-]*E\d{1,3}|\b\d{1,3}x\d{1,3}/i;
const EPISODE_WORD_RE = /\b(?:episode|episodio|ep\.?|cap(?:[ií]tulo)?|cap)\s*[._-]?\s*\d{1,4}\b/i;
const CJK_EPISODE_RE = /第\s*(?:\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*[集話话]|제\s*\d{1,3}\s*화/i;
const EPISODE_RANGE_RE = /(?:^|[^0-9A-Za-z])(?:(?:episode|episodio|ep|cap(?:[ií]tulo)?|cap|e)\s*[._-]*)?0*(\d{1,3})(?:v\d+)?\s*[-–~]\s*(?:e)?0*(\d{1,3})(?:v\d+)?(?=$|[^0-9A-Za-z])/gi;
const COMPACT_EPISODE_PACK_RE = /\bS(\d{1,3})[\s._-]*((?:E\d{1,3}){2,})(?![-–~\d])/gi;
const EXPLICIT_EPISODE_TAG_RE = /\bS(\d{1,3})[\s._-]*E(\d{1,3})(?!\d)|\b(\d{1,3})x(\d{1,3})(?!\d)/gi;

// Los packs verificados de TheRARBG pueden no llevar SxxEyy: el fileIdx selecciona
// el archivo. Pero un título que sí declara otro episodio no puede usar ese permiso.
// Se retiran sólo los marcadores de temporada antes de buscar números sueltos para no
// confundir «Season 2» con el episodio 2; años, resoluciones y codecs no entran en el patrón.
function verifiedSeriesTitleMatches(releaseTitle, meta, season, episode, seasons) {
  if (seasons.some(value => value !== season)) return false;
  if (meta?.name && impliesAnotherMovie(releaseTitle, comparableTitle(meta.name))) return false;
  const withoutSeason = String(releaseTitle)
    .replace(/\b(?:season|temporada|temp|s)[\s._-]*0*\d{1,3}(?!\d)/gi, ' ')
    .replace(/\b\d{1,3}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/第\s*(?:\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*季/g, ' ')
    .replace(/시즌\s*0*\d{1,3}(?!\d)/g, ' ');
  const compactPacks = [...releaseTitle.matchAll(COMPACT_EPISODE_PACK_RE)];
  if (compactPacks.length) {
    const wanted = Number(episode);
    return compactPacks.some(match => Number(match[1]) === season
      && [...match[2].matchAll(/E(\d{1,3})/gi)].some(ep => Number(ep[1]) === wanted));
  }
  const explicitTags = [...releaseTitle.matchAll(EXPLICIT_EPISODE_TAG_RE)];
  if (explicitTags.length > 1) {
    const wanted = Number(episode);
    return explicitTags.every(tag => Number(tag[1] || tag[3]) === season)
      && explicitTags.some(tag => Number(tag[2] || tag[4]) === wanted);
  }
  const ranges = [...withoutSeason.matchAll(EPISODE_RANGE_RE)];
  if (ranges.length) {
    // Un rango sí es un pack válido cuando fileIdx selecciona una de sus entradas.
    // Sin temporada explícita sólo podemos atribuirlo a la primera temporada.
    if (!seasons.length && season !== 1) return false;
    const wanted = Number(episode);
    const contains = (start, end, value) => value >= Math.min(start, end) && value <= Math.max(start, end);
    if (explicitTags.length === 1) {
      const tag = explicitTags[0];
      const tagSeason = Number(tag[1] || tag[3]);
      const tagEpisode = Number(tag[2] || tag[4]);
      if (tagSeason !== season || !ranges.some(match => contains(Number(match[1]), Number(match[2]), tagEpisode))) return false;
    }
    return ranges.some(match => contains(Number(match[1]), Number(match[2]), wanted));
  }
  if (EXPLICIT_EPISODE_RE.test(releaseTitle)) return episodeMatches(releaseTitle, season, episode);
  const hasEpisodeLabel = EPISODE_WORD_RE.test(releaseTitle)
    || CJK_EPISODE_RE.test(releaseTitle)
    || /(?:^|[\s._-])(?:[-–]\s*)?\d{1,3}(?:v\d+)?(?=$|[\s._\[\]()])/i.test(withoutSeason);
  // Sin temporada declarada sólo se admite una numeración que episodeMatches
  // pueda comprobar; una temporada declarada sin episodio puede ser un pack.
  return hasEpisodeLabel || !seasons.length ? episodeMatches(releaseTitle, season, episode) : true;
}

export function parseTheRarbgStremioStreams(data, meta, type, season, episode) {
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const items = [];
  for (const entry of streams.slice(0, 100)) {
    const hash = hashOf(entry?.infoHash);
    if (!hash) continue;
    const lines = String(entry.title || '').split('\n').map(l => l.trim()).filter(Boolean);
    const releaseTitle = lines[0] || '';
    const metaLine = lines.slice(1).join(' ');
    if (!releaseTitle) continue;
    const hasFileIdx = Number.isInteger(entry.fileIdx) && entry.fileIdx >= 0;
    const isVerifiedPack = type === 'series' && hasFileIdx && /✔\s*verified/i.test(metaLine);
    if (type === 'series' && Number.isInteger(season)) {
      const seasons = seasonNumbers(releaseTitle);
      if (seasons.some(value => value !== season)) continue;
      if (isVerifiedPack) {
        if (!verifiedSeriesTitleMatches(releaseTitle, meta, season, episode, seasons)) continue;
      } else if (EXPLICIT_EPISODE_RE.test(releaseTitle) && !episodeMatches(releaseTitle, season, episode)) continue;
    }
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

const theRarbgCooldownUntil = new Map();
async function queryTheRarbgBase(fetcher, base, type, imdb, meta, season, episode, query) {
  const torznabUrl = `${base}/api/torznab`;
  const stremioUrl = `${base}/stremio/stream`;
  if (type === 'movie') {
    const xml = await text(fetcher, urlWith(torznabUrl, { t: 'movie', imdbid: imdb }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
    if (!/<rss\b/i.test(xml) || isAntiBotChallenge(xml)) throw new Error('Respuesta no RSS');
    // El filtro por IMDb de la petición no prueba que todos los ítems recibidos coincidan.
    return parseTorznabItems(xml, 'TheRARBG');
  }
  const [torznabRes, stremioRes] = await Promise.allSettled([
    text(fetcher, urlWith(torznabUrl, { t: 'search', q: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8')
      .then(xml => {
        if (!/<rss\b/i.test(xml) || isAntiBotChallenge(xml)) throw new Error('Respuesta no RSS');
        return parseTorznabItems(xml, 'TheRARBG');
      }),
    json(fetcher, `${stremioUrl}/series/${encodeURIComponent(`${imdb}:${season}:${episode}`)}.json`)
      .then(data => { requireArray(data.streams); return parseTheRarbgStremioStreams(data, meta, type, season, episode); })
  ]);
  if (torznabRes.status === 'rejected' && stremioRes.status === 'rejected') throw torznabRes.reason;
  return [
    ...(stremioRes.status === 'fulfilled' ? stremioRes.value : []),
    ...(torznabRes.status === 'fulfilled' ? torznabRes.value : [])
  ];
}

export async function queryTheRarbg(fetcher, type, imdb, meta, season, episode, query, trackHealth = false) {
  const all = httpsMirrorUrls(process.env.THERARBG_BASE_URL?.trim(), endpoints.therarbgBases);
  return withMirrorFailover(all, theRarbgCooldownUntil, trackHealth, base =>
    queryTheRarbgBase(fetcher, base, type, imdb, meta, season, episode, query)
  );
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
    const langLabel = langCode === 'es' ? 'Español' : langCode === 'cn' ? 'Chinese' : audioLanguageLabel(langCode);
    const langTag = langLabel ? `[${langLabel}]` : '';
    for (const t of Array.isArray(movie?.torrents) ? movie.torrents : []) {
      const hash = hashOf(t?.hash);
      if (!hash || !title) continue;
      const qualityStr = String(t.quality || '').trim();
      const typeStr = String(t.type || '').toUpperCase();
      const codecStr = String(t.video_codec || '').trim();
      const name = [title, year ? `(${year})` : '', qualityStr, typeStr, codecStr, 'YTS', langTag]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      const seeders = safeSeeders(t.seeds);
      items.push({
        source: 'YTS',
        // Sin IMDb explícito se exige después título/año, no basta con que la consulta usase el ID.
        ...(String(movie.imdb_code || '').toLowerCase() === String(imdb || '').toLowerCase() ? { verified: true } : {}),
        name,
        hash,
        magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
        size: safeBytes(t.size_bytes) || parseSize(t.size),
        ...(seeders !== undefined ? { seeders } : {})
      });
    }
  }
  return items;
}

export async function queryYts(fetcher, type, imdb, trackHealth = false) {
  if (type !== 'movie' || !/^tt\d+$/i.test(String(imdb || ''))) return [];
  const configured = process.env.YTS_API_URL?.trim();
  const validUrls = (configured ? [configured] : endpoints.yts).filter(apiUrl => {
    try {
      const parsedUrl = new URL(apiUrl);
      return parsedUrl.protocol === 'https:' && !parsedUrl.username && !parsedUrl.password;
    } catch { return false; }
  });
  if (!validUrls.length) throw sourceUnavailable();
  return withMirrorFailover(validUrls, ytsCooldownUntil, trackHealth, async apiUrl => {
    const data = await json(fetcher, urlWith(apiUrl, { query_term: imdb }));
    if (data.status === 'error' || !data.data || (!Array.isArray(data.data.movies) && data.data.movie_count !== 0)) {
      throw new SyntaxError('Respuesta YTS inválida');
    }
    return parseYtsMovies(data, imdb);
  });
}

// Bitsearch y SolidTorrents comparten la taxonomía pública: 1 = Other (hay que
// mirar subCategory), 2 = Movies, 3 = TV, 4 = Anime; 5..10 son software, juegos,
// música, audiolibros, ebooks y adultos. Una fila sin categoría conserva el
// fallback de identidad del selector central.
function isVideoSearchResult(entry, type) {
  const rawCategory = entry?.category;
  if (rawCategory === undefined || rawCategory === null || rawCategory === '') return true;
  const category = Number(rawCategory);
  if (!Number.isInteger(category)) return false;

  const rawSubcategory = entry?.subCategory ?? entry?.subcategory;
  const hasSubcategory = rawSubcategory !== undefined && rawSubcategory !== null && rawSubcategory !== '';
  const subcategory = Number(rawSubcategory);
  const knownSubcategory = hasSubcategory && Number.isInteger(subcategory);

  if (category === 1) return knownSubcategory && subcategory === 2; // Other / Video
  if (category === 2) return type === 'movie';
  if (category === 3) return type === 'series';
  if (category === 4) {
    // Anime es vídeo. Las subcategorías de formato (dub, subs, raw) o géneros
    // pueden pertenecer a una película o a una serie; las demás sí la distinguen.
    if (!hasSubcategory) return true;
    if (!knownSubcategory) return false;
    if (subcategory === 4) return type === 'movie'; // Movie
    if (subcategory === 5 || subcategory === 6) return type === 'series'; // Series/Season, OVA/ONA
    return true;
  }
  return false;
}

export async function queryBitsearch(fetcher, type, query) {
  const data = await json(fetcher, urlWith(endpoints.bitsearch, { q: query, category: type === 'movie' ? '2' : '3', limit: '100' }));
  if (data?.success !== true) throw new SyntaxError('Respuesta Bitsearch inválida');
  requireArray(data.results);
  return data.results.slice(0, 100).flatMap(t => {
    if (!isVideoSearchResult(t, type)) return [];
    const hash = hashOf(t?.infohash);
    const name = typeof t?.title === 'string' ? t.title.trim() : '';
    if (!hash || !name) return [];
    const size = safeBytes(t.size);
    const seeders = safeSeeders(t.seeders);
    return [{ source: 'Bitsearch', name, hash, magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}) }];
  });
}

export async function querySolidTorrents(fetcher, query, type = 'movie') {
  const data = await json(fetcher, urlWith(endpoints.solid, { q: query, sort: 'seeders' }));
  const results = requireArray(data?.results);
  const items = [];
  for (const t of results.slice(0, 100)) {
    if (!isVideoSearchResult(t, type)) continue;
    const hash = consistentHash(t?.infohash, t?.magnet);
    const name = String(t?.title || '').trim();
    if (!hash || !name) continue;
    const seeders = safeSeeders(t?.seeders ?? t?.swarm?.seeders);
    const size = safeBytes(t?.size) || (/^\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?)$/i.test(String(t?.size || '').trim()) ? parseSize(t.size) : 0);
    const magnet = typeof t?.magnet === 'string' && t.magnet.startsWith('magnet:?')
      ? t.magnet
      : magnetUri(hash, name, PUBLIC_TRACKERS);
    items.push({ source: 'SolidTorrents', name, hash, magnet, size, ...(seeders !== undefined ? { seeders } : {}) });
  }
  return items;
}

// YourBittorrent y TorrentFunk comparten el mismo JSON público (sin clave, CORS abierto)
// y los mismos ids de categoría: 1 = Movies, 3 = Television, 6 = Anime, 7 = Adult.
// Se descartan música, juegos, software, libros y adultos aunque la API ya filtre por categoría.
const SEED_JSON_VIDEO_CATEGORIES = new Set([1, 3, 6]);

export function parseSeedJson(data, sourceName, imdb = '') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const results = Array.isArray(data.results) ? data.results : [];
  const items = [];
  const wantedImdb = normalizeImdbId(imdb);
  for (const entry of results.slice(0, 100)) {
    const rowImdb = normalizeImdbId(entry?.imdb);
    // Si el índice identifica otra obra, no la dejemos pasar por título parecido.
    // Un IMDb ausente o inválido conserva el fallback de título/año/episodio.
    if (wantedImdb && rowImdb && rowImdb !== wantedImdb) continue;
    const categoryId = Number(entry?.category_id);
    if (Number.isFinite(categoryId) && entry?.category_id !== null && entry?.category_id !== '' && !SEED_JSON_VIDEO_CATEGORIES.has(categoryId)) continue;
    const name = String(entry?.name || '').replace(/\s+/g, ' ').trim();
    const hash = consistentHash(entry?.infohash, entry?.magnet);
    if (!name || !hash) continue;
    const rawMagnet = typeof entry?.magnet === 'string' && entry.magnet.startsWith('magnet:?') ? entry.magnet : '';
    let magnetTrackers = [];
    if (rawMagnet) {
      try { magnetTrackers = new URL(rawMagnet).searchParams.getAll('tr'); } catch { /* conservar hash */ }
    }
    const size = safeBytes(entry?.size_bytes) || parseSize(entry?.size);
    // `seeds` es el nombre real del campo; `seeders` se acepta por si otra instancia usa el mismo formato.
    const seeders = safeSeeders(entry?.seeds ?? entry?.seeders);
    items.push({
      source: sourceName,
      name,
      hash,
      magnet: magnetUri(hash, name, [...PUBLIC_TRACKERS, ...magnetTrackers]),
      size,
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

export function querySeedJson(fetcher, endpoint, type, query, imdb = '') {
  const params = {
    q: String(query || '').slice(0, 100),
    category: type === 'series' ? 'television' : 'movies',
    sort: 'seeds',
    order: 'desc',
    limit: '50',
    page: '1'
  };
  return json(fetcher, urlWith(endpoint, params)).then(data => { requireArray(data.results); return parseSeedJson(data, endpoint.includes('torrentfunk') ? 'TorrentFunk' : 'YourBittorrent', imdb); });
}

export function parseYouplexTorrents(data) {
  const results = Array.isArray(data?.torrents) ? data.torrents : [];
  const items = [];
  for (const entry of results.slice(0, 100)) {
    const name = String(entry?.title || entry?.name || '').replace(/\s+/g, ' ').trim();
    const rawMagnet = String(entry?.magnetUrl || entry?.magnet_url || entry?.magnet || '').trim();
    const hash = consistentHash(entry?.infoHash, entry?.infohash, entry?.info_hash, rawMagnet);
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

export async function queryYouplex(fetcher, type, meta, season, episode) {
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
  if (data.success === false) throw new SyntaxError('Youplex informó un error de búsqueda');
  requireArray(data.torrents);
  return parseYouplexTorrents(data);
}
