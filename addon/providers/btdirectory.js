import { checkCancellation, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, parseSize, text, urlWith
} from '../common.js';
import { bracketLanguageTags } from '../language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, withMirrorFailover } from './support.js';

const btDirectoryCooldowns = new Map();
const VIDEO_EXT_RE = /\.(?:mkv|mp4|m4v|avi|ts|m2ts|mov|wmv|webm|mpg|mpeg)\b/i;
const VIDEO_BADGE_RE = /^(?:video|影视|视频|电影|剧集|动漫)$/i;
const NON_VIDEO_BADGE_RE = /^(?:archive|software|audio|music|image|document|ebook|android)$/i;
const JAV_OR_ADULT_RE = /\b(?:fc2[\s_-]*ppv|uncensored|carib(?:beancom)?|1pondo|heyzo|tokyo[\s_-]*hot)\b/i;
const EMPTY_MARKER_RE = /btmulu|bt\s*directory|\/en\/search|search\.html|no\s+results/i;

function btDirectoryLanguageTags(title) {
  const raw = String(title || '');
  const tags = [];
  if (/国配|中配|国语|粤语|粤配/.test(raw)) tags.push('[Chinese]');
  else if (/中字|简繁|简体|繁体|繁體|中英字幕|\b(?:cht|chs)\b/i.test(raw)) tags.push('[Sub Chinese]');
  const bracketed = bracketLanguageTags(raw);
  if (bracketed) tags.push(bracketed);
  return tags.join(' ').trim();
}

export function btDirectoryBases(env = process.env) {
  return httpsMirrorUrls(env.BTDIRECTORY_BASE_URL?.trim(), endpoints.btdirectory);
}

export function parseBtDirectoryHtml(html) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en BT Directory');
  const items = [];
  const seen = new Set();

  for (const [, article] of source.matchAll(/<article\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*>([\s\S]*?)<\/article\s*>/gi)) {
    let hash = '';
    for (const [, attrs] of article.matchAll(/<a\b([^>]*)>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      const match = href.match(/\/(?:en\/)?hash\/([a-f0-9]{40})\.html/i);
      if (match) {
        hash = hashOf(match[1]);
        if (hash) break;
      }
    }
    if (!hash || seen.has(hash)) continue;

    const h4Raw = article.match(/<h4\b[^>]*>([\s\S]*?)<\/h4\s*>/i)?.[1] || '';
    const badge = htmlText(h4Raw.match(/<span\b[^>]*>([\s\S]*?)<\/span\s*>/i)?.[1] || '').trim();
    const cleanH4 = htmlText(h4Raw.replace(/<span\b[^>]*>[\s\S]*?<\/span\s*>/gi, ' ')).replace(/\s+/g, ' ').trim();
    if (!cleanH4 || cleanH4.length > 260) continue;
    if (ADULT_RELEASE_TITLE.test(cleanH4) || JAV_OR_ADULT_RE.test(cleanH4)) continue;

    const fileListText = [...article.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)].map(m => htmlText(m[1])).join(' ');
    const hasVideoFile = VIDEO_EXT_RE.test(cleanH4) || VIDEO_EXT_RE.test(fileListText);
    if (NON_VIDEO_BADGE_RE.test(badge) && !hasVideoFile) continue;
    if (!VIDEO_BADGE_RE.test(badge) && !hasVideoFile) continue;

    const plain = htmlText(article);
    const size = parseSize(plain.match(/Size\s*[：:]\s*([\d.,]+\s*[KMGT]i?B)/i)?.[1] || '');
    const languages = btDirectoryLanguageTags(cleanH4);

    seen.add(hash);
    items.push({
      source: 'BT Directory',
      name: cleanH4,
      hash,
      magnet: magnetUri(hash, cleanH4, PUBLIC_TRACKERS),
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= 60) break;
  }

  requireSearchPage(source, items.length > 0, EMPTY_MARKER_RE);
  return items;
}

export async function queryBtDirectory(fetcher, query, trackHealth = false, env = process.env) {
  const search = String(query || '').trim().slice(0, 120);
  if (!search) return [];
  const bases = btDirectoryBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, btDirectoryCooldowns, trackHealth, async base => {
    const html = await text(
      fetcher,
      urlWith(`${base}/en/search.html`, { name: search }),
      'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      8000
    );
    checkCancellation();
    return parseBtDirectoryHtml(html);
  });
}
