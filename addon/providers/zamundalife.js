import { checkCancellation, objectRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, magnetUri,
  parseSize, safeBytes, sanitizeTrackers, urlWith
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { endpoints, httpsMirrorUrls, json, magnetTrackerList, withMirrorFailover } from './support.js';

const zamundaCooldowns = new Map();
const VIDEO_CATEGORY_RE = /^(?:Филми|Сериали|Анимации|Blu-ray|Видео|Спорт)/i;
const REJECT_CATEGORY_RE = /XXX|Еротика|Игри|Музика|Програми|Книги|Други/i;

export function zamundaLifeBases(env = process.env) {
  return httpsMirrorUrls(env.ZAMUNDALIFE_BASE_URL?.trim(), [endpoints.zamundalife]);
}

export function parseZamundaLifeResults(data, type = 'movie') {
  const rows = objectRows(Array.isArray(data) ? data : data?.results, 50);
  const items = [];
  const seen = new Set();

  for (const row of rows) {
    const category = String(row?.category || '').trim();
    if (!category || REJECT_CATEGORY_RE.test(category) || !VIDEO_CATEGORY_RE.test(category)) continue;
    const rawName = String(row?.title || row?.name || '').replace(/\s+/g, ' ').trim();
    if (!rawName || ADULT_RELEASE_TITLE.test(rawName)) continue;

    if (type === 'movie' && /^Сериали/i.test(category)) continue;
    if (type === 'series' && /^Филми/i.test(category) && !/\bS\d{1,2}[\s._-]*E\d{1,3}\b/i.test(rawName)) continue;

    const rawMagnet = String(row?.link || row?.magnet || '').trim();
    const hash = consistentHash(row?.infohash, rawMagnet);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);

    const trackers = sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]);
    const size = safeBytes(row?.size_bytes ?? row?.bytes) || parseSize(String(row?.size || ''));
    const hasEn = /\b(?:eng|english|dual)\b/i.test(rawName);
    const hasBgSub = /\b(?:bgsub|bg[\s._-]*subs?)\b|бг[\s._-]*суб/i.test(rawName);
    const languages = mergeLanguageTags(hasEn ? '[English]' : '', hasBgSub ? '[Sub Bulgarian]' : '', bracketLanguageTags(rawName));

    items.push({
      source: 'Zamunda.life',
      name: rawName,
      hash,
      magnet: magnetUri(hash, rawName, trackers),
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return items;
}

export async function queryZamundaLife(fetcher, type, query, trackHealth = false, env = process.env) {
  const search = String(query || '').trim().slice(0, 120);
  if (!search) return [];
  const bases = zamundaLifeBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, zamundaCooldowns, trackHealth, async base => {
    const data = await json(fetcher, urlWith(`${base}/api/torrents`, { q: search, limit: '50' }));
    checkCancellation();
    return parseZamundaLifeResults(data, type);
  });
}
