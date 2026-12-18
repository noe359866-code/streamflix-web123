import { checkCancellation, isKnownNonAnimationMeta, objectRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, magnetUri, matches,
  parseSize, safeBytes, safeSeeders, sanitizeTrackers
} from '../common.js';
import { selectVideoFile } from '../torrent-file.js';
import { dmhyLanguageTags } from './dmhy.js';
import { filterAnimeItems } from './anime.js';
import { NYAA_TRACKERS } from './nyaa.js';
import { endpoints, httpsMirrorUrls, json, magnetTrackerList } from './support.js';

// Categorías no audiovisuales en Bangumi.moe (Music, Comic, Game).
const BLOCKED_CATEGORY_IDS = new Set([
  '549eef6ffe682f7549f1ea8b',
  '549eefebfe682f7549f1ea8c',
  '549ef015fe682f7549f1ea8d'
]);

export function bangumiMoeBases(env = process.env) {
  return httpsMirrorUrls(env.BANGUMIMOE_BASE_URL?.trim(), [endpoints.bangumimoe]);
}

function packTitleMatchesMeta(title, metaName) {
  const cleanTitle = String(title || '')
    .replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+\s*/u, '')
    .trim();
  const segments = [cleanTitle, ...cleanTitle.split('/')].map(s => s.trim()).filter(Boolean);
  return segments.some(seg => matches(metaName, seg, 'movie', 0, 0));
}

export function parseBangumiMoeResults(data, { type = 'movie', meta = null, season = 0, episode = 0 } = {}) {
  const rows = objectRows(data?.torrents, 80);
  const singleItems = [];
  const packItems = [];
  const seen = new Set();

  for (const row of rows) {
    const categoryId = String(row.category_tag_id || '').trim();
    if (categoryId && BLOCKED_CATEGORY_IDS.has(categoryId)) continue;
    const rawTitle = String(row.title || '').replace(/\s+/g, ' ').trim();
    if (!rawTitle || ADULT_RELEASE_TITLE.test(rawTitle)) continue;
    const rawMagnet = typeof row.magnet === 'string' ? row.magnet.trim() : '';
    const hash = consistentHash(String(row.infoHash || ''), String(row.info_hash || ''), rawMagnet);
    if (!hash || seen.has(hash)) continue;

    const totalSize = typeof row.size === 'number' ? safeBytes(row.size) : parseSize(String(row.size || ''));
    const seeders = safeSeeders(row.seeders);
    const languages = dmhyLanguageTags(rawTitle);
    const magnet = magnetUri(hash, rawTitle, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...NYAA_TRACKERS, ...PUBLIC_TRACKERS]));

    if (type === 'series' && meta?.name && Array.isArray(row.content) && row.content.length > 1) {
      const files = row.content.slice(0, 500).map((entry, index) => {
        const filePath = Array.isArray(entry) ? String(entry[0] || '') : String(entry?.path || '');
        const sizeText = Array.isArray(entry) ? String(entry[1] || '') : String(entry?.size || '');
        return { index, path: filePath.replace(/\\/g, '/'), length: parseSize(sizeText) || 1 };
      }).filter(f => f.path);
      if (files.length > 1 && packTitleMatchesMeta(rawTitle, meta.name)) {
        const selection = selectVideoFile({ name: rawTitle, isMultiFile: true, files }, { type: 'series', season, episode });
        if (selection) {
          seen.add(hash);
          packItems.push({
            source: 'Bangumi.moe',
            verified: true,
            name: rawTitle,
            hash,
            magnet,
            ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
            ...(selection.size > 1 ? { size: selection.size } : {}),
            ...(totalSize > 0 ? { totalSize } : {}),
            ...(seeders !== undefined ? { seeders } : {}),
            ...(languages ? { languages } : {})
          });
          continue;
        }
      }
    }

    seen.add(hash);
    singleItems.push({
      source: 'Bangumi.moe',
      name: rawTitle,
      hash,
      magnet,
      ...(totalSize > 0 ? { size: totalSize } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(languages ? { languages } : {})
    });
  }

  const filteredSingles = meta?.name ? filterAnimeItems(singleItems, { type, meta, season, episode }) : singleItems;
  return [...packItems, ...filteredSingles];
}

export async function queryBangumiMoe(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = bangumiMoeBases(env);
  if (!base) return [];
  const data = await json(fetcher, `${base}/api/v2/torrent/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: search })
  });
  checkCancellation();
  return parseBangumiMoeResults(data, { type, meta, season, episode });
}
