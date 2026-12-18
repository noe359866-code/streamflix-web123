import { checkCancellation, collectResults, isKnownNonAnimationMeta, objectRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, magnetUri, matches,
  normalize, safeBytes, safeSeeders, sanitizeTrackers, urlWith
} from '../common.js';
import { seasonNumbers } from '../episodes.js';
import { endpoints, httpsMirrorUrls, json, magnetTrackerList } from './support.js';

const MAX_RELEASES = 3;

export function anilibriaBases(env = process.env) {
  return httpsMirrorUrls(env.ANILIBRIA_BASE_URL?.trim(), [endpoints.anilibria]);
}

export function anilibriaEpisodeMatches(description, episode) {
  const wanted = Number(episode);
  if (!Number.isInteger(wanted) || wanted < 1) return false;
  const raw = String(description || '').trim();
  if (!raw) return false;
  for (const part of raw.split(/[,;/]+/)) {
    const range = part.match(/(?:^|[^\d.])0*(\d{1,4})\s*[-–~]\s*0*(\d{1,4})(?![\d.])/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (wanted >= Math.min(start, end) && wanted <= Math.max(start, end)) return true;
      continue;
    }
    const single = part.match(/^\s*(?:ep(?:isode)?\.?\s*|серия\s*)?0*(\d{1,4})\s*(?:\[[^\]]*\])?\s*$/i);
    if (single && Number(single[1]) === wanted) return true;
  }
  return false;
}

function releaseMatchesMeta(rel, type, meta, season) {
  if (!rel || typeof rel !== 'object') return false;
  if (rel.age_rating?.is_adult === true) return false;
  const kind = String(rel.type?.value || '').toUpperCase();
  if (type === 'movie' && kind && kind !== 'MOVIE') return false;
  if (type === 'series' && kind === 'MOVIE') return false;

  const candidates = [rel.name?.english, rel.name?.main, rel.name?.alternative]
    .map(v => String(v || '').trim())
    .filter(Boolean);
  if (!candidates.length) return false;
  if (candidates.some(c => ADULT_RELEASE_TITLE.test(c))) return false;

  const relYear = Number(rel.year) || undefined;
  if (type === 'movie' && meta?.year && relYear && Math.abs(relYear - meta.year) > 1) return false;

  if (!meta?.name) return true;
  const wantedNorm = normalize(meta.name);
  const titleMatched = candidates.some(candidate => {
    const norm = normalize(candidate);
    if (norm === wantedNorm) return true;
    return matches(meta.name, candidate, 'movie', 0, 0);
  });
  if (!titleMatched) {
    // Para temporadas > 1 AniLibria suele añadir sufijos ("2nd Season", "Season 2", "ТВ-2").
    if (type !== 'series' || season <= 1) return false;
    const prefixMatched = candidates.some(candidate => normalize(candidate).startsWith(`${wantedNorm} `));
    if (!prefixMatched) return false;
  }

  if (type === 'series' && season > 0) {
    const explicitSeasons = new Set();
    for (const candidate of candidates) {
      for (const s of seasonNumbers(candidate)) explicitSeasons.add(s);
      const tvRu = candidate.match(/\bТВ\s*[-–]?\s*(\d{1,2})\b/i);
      if (tvRu) explicitSeasons.add(Number(tvRu[1]));
    }
    if (explicitSeasons.size > 0 && !explicitSeasons.has(season)) return false;
    if (explicitSeasons.size === 0 && season > 1) return false;
  }
  return true;
}

export function parseAnilibriaSearch(data, { type = 'series', meta = null, season = 1 } = {}) {
  const rows = objectRows(data, 25);
  const matched = [];
  const seen = new Set();
  for (const row of rows) {
    const id = Number(row.id);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    if (!releaseMatchesMeta(row, type, meta, season)) continue;
    seen.add(id);
    matched.push({
      id,
      year: Number(row.year) || undefined,
      title: String(row.name?.english || row.name?.main || meta?.name || '').trim()
    });
    if (matched.length >= MAX_RELEASES) break;
  }
  return matched;
}

export function parseAnilibriaTorrents(payload, release, { type = 'series', season = 1, episode = 1 } = {}) {
  const list = Array.isArray(payload) ? payload : payload?.data;
  const rows = objectRows(list, 30);
  const items = [];
  const seen = new Set();

  for (const row of rows) {
    const description = String(row.description || '');
    if (type === 'series' && !anilibriaEpisodeMatches(description, episode)) continue;
    const isRange = /(?:^|[^\d.])0*\d{1,4}\s*[-–~]\s*0*\d{1,4}(?![\d.])/.test(description);
    const fileIdx = Number.isInteger(row.fileIdx) && row.fileIdx >= 0 ? row.fileIdx : undefined;
    // La descripción «1-28» sólo dice que el episodio está dentro del pack. Sin
    // fileIdx Stremio abriría el primer archivo y no el episodio solicitado.
    if (type === 'series' && isRange && fileIdx === undefined) continue;
    const rawMagnet = typeof row.magnet === 'string' ? row.magnet.trim() : '';
    const hash = consistentHash(String(row.hash || ''), rawMagnet);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);

    const quality = String(row.quality?.value || row.quality?.description || '').trim();
    const codec = String(row.codec?.value || row.codec?.label || '').trim();
    const epTag = type === 'series' ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : (release?.year || '');
    const baseLabel = String(row.label || release?.title || '').replace(/\s+/g, ' ').trim();
    if (!baseLabel || ADULT_RELEASE_TITLE.test(baseLabel)) continue;

    const name = [baseLabel, epTag, quality, codec, '[Russian]'].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const size = safeBytes(row.size);
    const seeders = safeSeeders(row.seeders);
    const magnet = magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]));
    // Para packs multi-episodio de AniLibria, `size` corresponde al pack completo: se declara en `totalSize`.
    items.push({
      source: 'AniLibria',
      verified: true,
      name,
      hash,
      magnet,
      languages: '[Russian]',
      ...(fileIdx !== undefined ? { fileIdx } : {}),
      ...(size > 0 ? (isRange && type === 'series' ? { totalSize: size } : { size }) : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
  }
  return items;
}

export async function queryAnilibria(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = anilibriaBases(env);
  if (!base) return [];
  const searchData = await json(fetcher, urlWith(`${base}/api/v1/app/search/releases`, { query: search }));
  checkCancellation();
  const releases = parseAnilibriaSearch(searchData, { type, meta, season });
  if (!releases.length) return [];

  const collected = await collectResults(releases.map(async rel => {
    const torrentsData = await json(fetcher, `${base}/api/v1/anime/torrents/release/${rel.id}`);
    checkCancellation();
    return parseAnilibriaTorrents(torrentsData, rel, { type, season, episode });
  }));

  const seen = new Set();
  return collected.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
