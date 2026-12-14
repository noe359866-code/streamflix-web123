import { checkCancellation, isKnownNonAnimationMeta, requireArray } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, hashOf, magnetUri, safeBytes, urlWith
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { selectVideoFile } from '../torrent-file.js';
import { filterAnimeItems } from './anime.js';
import { endpoints, httpsMirrorUrls, json, withMirrorFailover } from './support.js';

const seadexCooldowns = new Map();
const STOP_WORDS = new Set(['the', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'with']);

export function seadexBases(env = process.env) {
  return httpsMirrorUrls(env.SEADEX_BASE_URL?.trim(), endpoints.seadex);
}

export function buildSeaDexFilter(query) {
  const words = String(query || '')
    .replace(/['’ʼ`´"\\]/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .map(w => w.trim())
    .filter(w => w.length >= 2);
  if (!words.length) return '';
  const meaningful = words.filter(w => !STOP_WORDS.has(w.toLowerCase()));
  const picked = (meaningful.length ? meaningful : words).slice(0, 4);
  return picked.map(token => `files ~ "${token}"`).join(' && ');
}

export function parseSeaDexRecords(data, { type = 'series', season = 1, episode = 1 } = {}) {
  const records = requireArray(data?.items);
  const items = [];
  const seen = new Set();

  for (const rec of records.slice(0, 50)) {
    const hash = hashOf(rec?.infoHash);
    if (!hash) continue;
    const rawFiles = Array.isArray(rec?.files) ? rec.files : [];
    const files = rawFiles
      .map((entry, index) => ({
        index,
        path: String(entry?.name || '').replace(/\\/g, '/').trim(),
        length: safeBytes(entry?.length)
      }))
      .filter(entry => entry.path && entry.length > 0);
    if (!files.length) continue;

    const firstParts = files[0].path.split('/').filter(Boolean);
    const folderName = firstParts.length > 1 ? firstParts[0] : firstParts[0].replace(/\.[a-z0-9]{2,5}$/i, '');
    const torrentLike = {
      isMultiFile: files.length > 1,
      name: folderName,
      files
    };
    const selection = selectVideoFile(torrentLike, { type, season, episode });
    if (!selection) continue;

    const dedupeKey = `${hash}:${selection.fileIdx ?? ''}`;
    if (seen.has(dedupeKey)) continue;

    const group = String(rec?.releaseGroup || '').replace(/[\[\]\r\n]/g, '').trim();
    const audio = rec?.dualAudio ? '[Japanese] [English]' : '[Japanese]';
    const fileLabel = selection.fileName || folderName;
    const baseLabel = firstParts.length > 1 && !fileLabel.toLowerCase().includes(folderName.slice(0, 8).toLowerCase())
      ? `${folderName} ${fileLabel}`
      : fileLabel;
    const groupPrefix = group && !baseLabel.toLowerCase().includes(group.toLowerCase()) ? `[${group}] ` : '';
    const languages = mergeLanguageTags(audio, bracketLanguageTags(baseLabel));
    const name = `${groupPrefix}${baseLabel} ${languages}`.replace(/\s+/g, ' ').trim();
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;

    seen.add(dedupeKey);
    items.push({
      source: 'SeaDex',
      name,
      hash,
      magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      size: selection.size,
      ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return items;
}

export async function querySeaDex(fetcher, type, meta, season, episode, query, trackHealth = false, env = process.env) {
  if (isKnownNonAnimationMeta(meta)) return [];
  const filter = buildSeaDexFilter(query || meta?.name);
  if (!filter) return [];
  const bases = seadexBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, seadexCooldowns, trackHealth, async base => {
    const url = urlWith(`${base}/api/collections/torrents/records`, {
      perPage: '50',
      skipTotal: '1',
      filter
    });
    const data = await json(fetcher, url);
    checkCancellation();
    const parsed = parseSeaDexRecords(data, { type, season, episode });
    return filterAnimeItems(parsed, { type, meta, season, episode });
  });
}
