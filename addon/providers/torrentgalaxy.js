import { feedItems } from '../feed.js';
import { checkCancellation, requireRss } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlText, magnetUri,
  parseCount, parseSize, sanitizeTrackers, text, urlWith, xmlLink, xmlText
} from '../common.js';
import { endpoints, httpsMirrorUrls, magnetTrackerList, withMirrorFailover } from './support.js';

const BLOCKED_CATEGORIES = /^(?:xxx|adult|porn|hentai|jav|games?|pc|console|apps?|applications?|software|music|audio|books?|e-?books?|comics?|other)$/i;
const torrentGalaxyCooldown = new Map();

export function torrentGalaxyBases(env = process.env) {
  return httpsMirrorUrls(env.TORRENTGALAXY_BASE_URL?.trim(), endpoints.torrentgalaxy);
}

export function parseTorrentGalaxyRss(xml) {
  requireRss(xml);
  const items = [];
  const seen = new Set();
  for (const block of feedItems(xml)) {
    const category = decodeXml(xmlText(block, 'category')).trim();
    if (category && BLOCKED_CATEGORIES.test(category)) continue;
    const name = decodeXml(xmlText(block, 'title')).replace(/\s+/g, ' ').trim();
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;
    const link = xmlLink(block);
    const rawMagnet = /^magnet:\?/i.test(link) ? link : decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const description = htmlText(xmlText(block, 'description'));
    const hash = consistentHash(
      xmlText(block, 'infoHash'), xmlText(block, 'info_hash'), xmlText(block, 'guid'),
      rawMagnet, description.match(/\b([a-f\d]{40})\b/i)?.[1] || ''
    );
    if (!hash || seen.has(hash)) continue;
    if (/\b(?:xxx|porn|hentai|jav|onlyfans)\b/i.test(description)) continue;
    seen.add(hash);
    const size = parseSize(xmlText(block, 'size'))
      || parseSize(description.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '');
    const seedsMatch = description.match(/\b([\d,]+)\s*seeders?\b/i);
    const seeders = parseCount(xmlText(block, 'seeders')) ?? (seedsMatch ? parseCount(seedsMatch[1]) : undefined);
    const magnet = magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]));
    items.push({
      source: 'TorrentGalaxy',
      name,
      hash,
      magnet,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryTorrentGalaxy(fetcher, query, live = false, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  return withMirrorFailover(torrentGalaxyBases(env), torrentGalaxyCooldown, live, async base => {
    const xml = await text(fetcher, urlWith(`${base}/api/rss/search/`, { q: clean }), 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8');
    checkCancellation();
    return parseTorrentGalaxyRss(xml);
  });
}
