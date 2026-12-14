import { checkCancellation, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, parseSize, safeSeeders, text, urlWith
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, withMirrorFailover } from './support.js';

const skTorrentCooldowns = new Map();
// Categorías audiovisuales de Sk-CzTorrent (`sktorrent-org.yml`); excluye xXx (9), juegos, música, libros y software.
const VIDEO_CATEGORIES = new Set([1, 3, 5, 14, 15, 16, 17, 19, 20, 22, 24, 28, 29, 31, 42, 43, 44]);
const SERIES_CATEGORIES = new Set([16, 17, 42, 44]);
const EMPTY_MARKER_RE = /torrents_v2\.php|sktorrent|[žz]iadne\s+torrenty/i;

export function skTorrentBases(env = process.env) {
  return httpsMirrorUrls(env.SKTORRENT_BASE_URL?.trim(), [endpoints.sktorrent]);
}

function skLanguageTags(name, categoryId) {
  const value = String(name || '');
  const hasCz = categoryId === 1 || categoryId === 31 || /\b(?:cz|czech|dabing|czdab)\b/i.test(value);
  const hasEn = /\b(?:en|eng|english)\b/i.test(value);
  const hasSubCz = /\b(?:tit|titulky|cztit|czsub)\b/i.test(value);
  return mergeLanguageTags(
    hasCz ? '[Czech]' : '',
    hasEn ? '[English]' : '',
    !hasCz && hasSubCz ? '[Sub Czech]' : '',
    bracketLanguageTags(value)
  );
}

export function parseSkTorrentHtml(html, type = 'movie') {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en SkTorrent');
  const items = [];
  const seen = new Set();

  const blocks = [...source.matchAll(/<td\b[^>]*class=["'][^"']*\blista\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => m[1]);
  const candidates = blocks.length ? blocks : [...source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(m => m[1]);

  for (const block of candidates) {
    if (!/details\.php\?/i.test(block)) continue;
    const catMatch = block.match(/torrents_v2\.php\?category=(\d+)/i);
    const categoryId = catMatch ? Number(catMatch[1]) : 0;
    if (!VIDEO_CATEGORIES.has(categoryId)) continue;

    let hash = '';
    let rawTitle = '';
    for (const [, attrs, inner] of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      const idMatch = href.match(/details\.php\?[^"']*?\bid=([a-f0-9]{40})\b/i);
      if (!idMatch) continue;
      hash = hashOf(idMatch[1]);
      const attrTitle = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim();
      const linkText = htmlText(inner).trim();
      rawTitle = (attrTitle || linkText).replace(/^stiahni\s+si\s+/i, '').trim();
      if (rawTitle) break;
    }
    if (!hash || !rawTitle || seen.has(hash)) continue;
    if (ADULT_RELEASE_TITLE.test(rawTitle)) continue;

    if (type === 'movie' && SERIES_CATEGORIES.has(categoryId) && /\bS\d{1,2}[\s._-]*E\d{1,3}\b/i.test(rawTitle)) continue;

    const plain = htmlText(block);
    const size = parseSize(plain.match(/Ve[ľl]kos[ťt]\s*:?\s*([\d.,]+\s*[KMGT]i?B)/i)?.[1] || '');
    const seeders = safeSeeders(plain.match(/Odosielaj[úu]\s*:\s*(\d+)/i)?.[1]);
    const languages = skLanguageTags(rawTitle, categoryId);
    const name = languages && !rawTitle.includes('[Czech]') && languages.includes('[Czech]')
      ? `${rawTitle} ${languages}`.replace(/\s+/g, ' ').trim()
      : rawTitle;

    seen.add(hash);
    items.push({
      source: 'SkTorrent',
      name,
      hash,
      magnet: magnetUri(hash, rawTitle, PUBLIC_TRACKERS),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= 60) break;
  }

  requireSearchPage(source, items.length > 0, EMPTY_MARKER_RE);
  return items;
}

export async function querySkTorrent(fetcher, type, query, trackHealth = false, env = process.env) {
  const search = String(query || '').trim().slice(0, 120);
  if (!search) return [];
  const bases = skTorrentBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, skTorrentCooldowns, trackHealth, async base => {
    const url = urlWith(`${base}/torrent/torrents_v2.php`, {
      search,
      category: '0',
      active: '1',
      order: 'seeders',
      by: 'DESC'
    });
    const html = await text(fetcher, url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 8000);
    checkCancellation();
    return parseSkTorrentHtml(html, type);
  });
}
