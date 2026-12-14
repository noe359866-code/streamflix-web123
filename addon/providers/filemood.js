import { checkCancellation, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, parseSize, safeSeeders, text, urlWith
} from '../common.js';
import { bracketLanguageTags } from '../language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, withMirrorFailover } from './support.js';

const fileMoodCooldowns = new Map();
const NON_VIDEO_EXT_RE = /\.(?:exe|msi|dmg|apk|ipa|iso|rar|zip|7z|mp3|flac|wav|epub|pdf|mobi|azw3)$/i;
const EMPTY_MARKER_RE = /filemood|dn-size|result|no results|0 results/i;

export function fileMoodBases(env = process.env) {
  return httpsMirrorUrls(env.FILEMOOD_BASE_URL?.trim(), [endpoints.filemood]);
}

export function parseFileMoodHtml(html) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en FileMood');
  const items = [];
  const seen = new Set();

  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    let hash = '';
    let name = '';
    for (const [, attrs, inner] of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      const hashMatch = href.match(/(?:^|[-=/])([a-f0-9]{40})(?:\.html|[&#?]|$)/i);
      if (hashMatch && !hash) hash = hashOf(hashMatch[1]);
      const titleAttr = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim();
      if (titleAttr && !name) name = titleAttr;
      else if (!name && hashMatch) {
        const txt = htmlText(inner).trim();
        if (txt && !/^(?:download|dl|magnet)$/i.test(txt)) name = txt;
      }
    }
    if (!name) {
      const titleCell = row.match(/<td\b[^>]*class=["'][^"']*\bdn-title\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1] || '';
      name = htmlText(titleCell).trim();
    }
    if (!hash || !name || seen.has(hash)) continue;
    name = name.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 260 || ADULT_RELEASE_TITLE.test(name) || NON_VIDEO_EXT_RE.test(name)) continue;

    const sizeCell = row.match(/<td\b[^>]*class=["'][^"']*\bdn-size\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1] || '';
    const statusCell = row.match(/<td\b[^>]*class=["'][^"']*\bdn-status\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1] || '';
    const size = parseSize(htmlText(sizeCell));
    const seedersMatch = htmlText(statusCell).match(/^\s*(\d[\d,]*)\s*\//);
    const seeders = seedersMatch ? safeSeeders(seedersMatch[1].replace(/,/g, '')) : undefined;
    const languages = bracketLanguageTags(name);

    seen.add(hash);
    items.push({
      source: 'FileMood',
      name,
      hash,
      magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= 60) break;
  }

  requireSearchPage(source, items.length > 0, EMPTY_MARKER_RE);
  return items;
}

export async function queryFileMood(fetcher, query, trackHealth = false, env = process.env) {
  const search = String(query || '').trim().slice(0, 120);
  if (!search) return [];
  const bases = fileMoodBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, fileMoodCooldowns, trackHealth, async base => {
    const html = await text(
      fetcher,
      urlWith(`${base}/result`, { q: `${search} in:title` }),
      'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      8000,
      { Referer: `${base}/` }
    );
    checkCancellation();
    return parseFileMoodHtml(html);
  });
}
