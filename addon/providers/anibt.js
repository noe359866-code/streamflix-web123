import { feedItems } from '../feed.js';
import { checkCancellation, isKnownNonAnimationMeta, requireRss } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, magnetUri,
  parseSize, safeBytes, sanitizeTrackers, text, urlWith, xmlAttribute, xmlText
} from '../common.js';
import { dmhyLanguageTags } from './dmhy.js';
import { filterAnimeItems } from './anime.js';
import { NYAA_TRACKERS } from './nyaa.js';
import { endpoints, httpsMirrorUrls, magnetTrackerList } from './support.js';

const BLOCKED_TYPES = /^(?:manga|music|stage|books?|comics?|games?|audio|xxx|hentai|adult)$/i;
const BATCH_TITLE = /季度全集|全集|合集|打包|\b(?:complete\s+)?batch\b|(?<![\d.])\d{1,3}\s*[-~–—]\s*\d{1,3}(?![\d.])/i;

export function anibtBases(env = process.env) {
  return httpsMirrorUrls(env.ANIBT_BASE_URL?.trim(), [endpoints.anibt]);
}

export function parseAnibtRss(xml) {
  requireRss(xml);
  const items = [];
  const seen = new Set();
  for (const block of feedItems(xml)) {
    const itemType = decodeXml(xmlText(block, 'type') || xmlText(block, 'category')).trim();
    if (itemType && BLOCKED_TYPES.test(itemType)) continue;
    const name = decodeXml(xmlText(block, 'title')).replace(/\s+/g, ' ').trim();
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;

    let enclosureUrl = '';
    for (const [, attrs] of String(block).matchAll(/<enclosure\b([^>]*)\/?\s*>/gi)) {
      const candidate = xmlAttribute(attrs, 'url');
      if (/^magnet:\?/i.test(candidate)) { enclosureUrl = candidate; break; }
    }
    const rawMagnet = enclosureUrl || decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = consistentHash(xmlText(block, 'infoHash'), xmlText(block, 'info_hash'), rawMagnet);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);

    const fileSizeRaw = xmlText(block, 'fileSize') || xmlText(block, 'size');
    const size = /^\d+$/.test(fileSizeRaw) ? safeBytes(fileSizeRaw) : parseSize(fileSizeRaw);
    const languages = dmhyLanguageTags(name);
    const magnet = magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...NYAA_TRACKERS, ...PUBLIC_TRACKERS]));
    // AniBT no publica seeders reales en su RSS: se deja undefined.
    items.push({
      source: 'AniBT',
      name,
      hash,
      magnet,
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= 60) break;
  }
  return items;
}

export async function queryAnibt(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = anibtBases(env);
  if (!base) return [];
  const xml = await text(fetcher, urlWith(`${base}/rss/magnets.xml`, { q: search }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
  checkCancellation();
  const candidates = parseAnibtRss(xml).filter(item => type !== 'series' || !BATCH_TITLE.test(item.name));
  return filterAnimeItems(candidates, { type, meta, season, episode });
}
