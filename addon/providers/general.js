import { episodeMatches, seasonNumbers } from '../episodes.js';
import { requireArray, sourceUnavailable, checkCancellation } from '../provider-support.js';
import { PUBLIC_TRACKERS, hashOf, magnetUri, normalize, parseSize, sanitizeTrackers, text, urlWith } from '../common.js';
import { endpoints, json, httpsMirrorUrls, magnetTrackerList, UPSTREAM_COOLDOWN_MS, isAntiBotChallenge } from './support.js';
import { parseTorznabItems } from './torznab.js';

export async function queryEztv(fetcher, type, imdb) {
  if (type !== 'series') return [];
  const imdbDigits = String(imdb || '').replace(/^tt/i, '');
  if (!/^\d+$/.test(imdbDigits)) return [];
  const data = await json(fetcher, urlWith(endpoints.eztv, { imdb_id: imdbDigits, limit: '100', page: '1' }));
  const torrents = data.torrents_count === 0 && data.torrents == null ? [] : requireArray(data.torrents);
  return torrents.slice(0, 100).map(t => ({
    source: 'EZTV',
    name: t.title || t.filename || '',
    hash: t.hash,
    magnet: t.magnet_url,
    size: Number(t.size_bytes) || 0,
    seeders: Number(t.seeds) || 0
  }));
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
    if (type === 'series' && Number.isInteger(season)) {
      if (seasonNumbers(releaseTitle).some(value => value !== season)) continue;
      if (/\bS\d{1,3}[\s._-]*E\d{1,3}|\b\d{1,3}x\d{1,3}/i.test(releaseTitle)
        && !episodeMatches(releaseTitle, season, episode)) continue;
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
  const now = Date.now();
  const bases = all.filter(base => !trackHealth || (theRarbgCooldownUntil.get(base) || 0) <= now);
  if (trackHealth && all.length && !bases.length) throw sourceUnavailable();
  let lastError = sourceUnavailable();
  for (const base of bases.length ? bases : all) {
    try {
      const items = await queryTheRarbgBase(fetcher, base, type, imdb, meta, season, episode, query);
      if (trackHealth) theRarbgCooldownUntil.delete(base);
      return items;
    } catch (error) {
      checkCancellation();
      lastError = error;
      if (trackHealth) theRarbgCooldownUntil.set(base, Date.now() + UPSTREAM_COOLDOWN_MS);
    }
  }
  throw lastError;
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
        // Sin IMDb explícito se exige después título/año, no basta con que la consulta usase el ID.
        ...(String(movie.imdb_code || '').toLowerCase() === String(imdb || '').toLowerCase() ? { verified: true } : {}),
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

export async function queryYts(fetcher, type, imdb, trackHealth = false) {
  if (type !== 'movie' || !/^tt\d+$/i.test(String(imdb || ''))) return [];
  const configured = process.env.YTS_API_URL?.trim();
  const candidates = configured ? [configured] : endpoints.yts;
  const now = Date.now();
  const active = candidates.filter(u => !trackHealth || (ytsCooldownUntil.get(u) || 0) <= now);
  if (trackHealth && candidates.length && !active.length) throw sourceUnavailable();
  let lastError = sourceUnavailable();
  for (const apiUrl of active.length ? active : candidates) {
    try {
      const parsedUrl = new URL(apiUrl);
      if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) continue;
      const data = await json(fetcher, urlWith(apiUrl, { query_term: imdb }));
      if (data.status === 'error' || !data.data || (!Array.isArray(data.data.movies) && data.data.movie_count !== 0)) throw new SyntaxError('Respuesta YTS inválida');
      if (trackHealth) ytsCooldownUntil.delete(apiUrl);
      return parseYtsMovies(data, imdb);
    } catch (error) {
      checkCancellation();
      lastError = error;
      if (trackHealth) ytsCooldownUntil.set(apiUrl, Date.now() + UPSTREAM_COOLDOWN_MS);
    }
  }
  throw lastError;
}

export async function queryBitsearch(fetcher, type, query) {
  const data = await json(fetcher, urlWith(endpoints.bitsearch, { q: query, category: type === 'movie' ? '2' : '3', limit: '100' }));
  if (data?.success !== true) throw new SyntaxError('Respuesta Bitsearch inválida');
  requireArray(data.results);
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

export async function querySolidTorrents(fetcher, query) {
  const data = await json(fetcher, urlWith(endpoints.solid, { q: query, sort: 'seeders' }));
  const results = requireArray(data?.results);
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

export function querySeedJson(fetcher, endpoint, type, query) {
  const params = {
    q: String(query || '').slice(0, 100),
    category: type === 'series' ? 'television' : 'movies',
    sort: 'seeds',
    order: 'desc',
    limit: '50',
    page: '1'
  };
  return json(fetcher, urlWith(endpoint, params)).then(data => { requireArray(data.results); return parseSeedJson(data, endpoint.includes('torrentfunk') ? 'TorrentFunk' : 'YourBittorrent'); });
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
