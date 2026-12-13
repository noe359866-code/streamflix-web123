import { checkCancellation, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, parseCount, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';

const BLOCKED_CATEGORIES = /^(?:adult(?:\s*\/\s*porn)?|porn|xxx|hentai|video|games?|pc\s+games?|other\s+games?|ps3|ps4|psp|nds|switch|wii|xbox360|software|windows|mac|linux|android|other\s+applications?|music|mp3|aac|lossless|audio(?:\s*\[[^\]]+\])?|audio\s+books?|radio\s+shows?|other\s+music|e-?books?|non-fiction|comics?|manga(?:\s*\[[^\]]+\])?|magazines?|pictures?|wallpapers?)$/i;
const EMPTY_PAGE_MARKER = /total\s+\d+\s+torrents\s+found|no\s+torrents\s+found|action=["']\/search\/["']/i;

export function extraTorrentBases(env = process.env) {
  return httpsMirrorUrls(env.EXTRATORRENT_BASE_URL?.trim(), [endpoints.extratorrent]);
}

export function parseExtraTorrentHtml(html) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ExtraTorrent');
  const raw = String(html || '');
  const rowMatches = [...raw.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)]
    .map(match => match[1])
    .filter(block => /magnet:\?xt=urn:btih:/i.test(block) && /\/torrent\//i.test(block));
  requireSearchPage(raw, rowMatches.length > 0, EMPTY_PAGE_MARKER);

  const items = [];
  const seen = new Set();
  for (const row of rowMatches) {
    const categoryRaw = htmlText(row.match(/<span\b[^>]*\bclass=["'][^"']*\bc_tor\b[^"']*["'][^>]*>([\s\S]*?)<\/span\s*>/i)?.[1] || '')
      .replace(/^in\s+/i, '')
      .trim();
    if (categoryRaw && BLOCKED_CATEGORIES.test(categoryRaw)) continue;

    let name = '';
    let rawMagnet = '';
    for (const anchor of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(anchor[1]));
      if (!rawMagnet && /^magnet:\?xt=urn:btih:/i.test(href)) {
        rawMagnet = href;
        continue;
      }
      if (!name && /(?:^|https?:\/\/[^/]+)\/torrent\//i.test(href) && !/comments\/?(?:#.*)?$/i.test(href)) {
        const candidate = htmlText(anchor[2]);
        if (candidate) name = candidate;
      }
    }
    const hash = hashOf(rawMagnet);
    if (!name || !hash || seen.has(hash) || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(hash);

    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td\s*>/gi)];
    let size = 0;
    let seeders;
    for (const [, attrs, cellHtml] of cells) {
      const cellText = htmlText(cellHtml);
      if (!size) {
        const sizeMatch = cellText.match(/^(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))$/i)?.[1];
        if (sizeMatch) size = parseSize(sizeMatch);
      }
      if (seeders === undefined && /\bclass=["'][^"']*\b(?:sy|sn)\b[^"']*["']/i.test(attrs)) {
        seeders = parseCount(cellText);
      }
    }
    const magnet = magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]));
    items.push({
      source: 'ExtraTorrent',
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

export async function queryExtraTorrent(fetcher, query, env = process.env) {
  const dotQuery = String(query || '').trim().split(/\s+/).filter(Boolean).join('.');
  if (!dotQuery) return [];
  const [base] = extraTorrentBases(env);
  if (!base) return [];
  const url = urlWith(`${base}/search/`, { srt: 'added', order: 'desc', search: dotQuery, new: '1', x: '0', y: '0' });
  const html = await text(fetcher, url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  return parseExtraTorrentHtml(html);
}
