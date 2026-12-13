import { checkCancellation, collectResults, objectRows } from './provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, matches, normalize, parseSize, safeBytes, sanitizeTrackers, text, urlWith
} from './common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, json, magnetTrackerList, withMirrorFailover } from './providers/support.js';

const SITE_PREFIX_RE = /^(?:www\.)?(?:1?tamilmv|tamilblasters|tamilrockers)\.[a-z0-9]+\s*[-–]\s*/i;
const EXCLUDED_TITLES_RE = /\b(?:(?:official\s+)?(?:theatrical\s+)?trailers?(?!\s*park\b)|teasers?|samples?|video\s+songs?|lyric(?:al)?\s+videos?|music\s+videos?|(?:full\s+)?albums?|(?:audio|music)\s+(?:launch|release|jukebox)|(?:motion\s+picture\s+)?soundtracks?|background\s+scores?|first\s+look|glimpse|promos?|sneak\s+peek|making\s+videos?|interview\s+with|(?:movie|public|audience|trailer)\s+(?:reviews?|reactions?))\b/i;
const EXCLUDED_FORUM_RE = /video[- ]songs?|mp3[- ]songs?|cinema[- ]news|general[- ]videos|watch[- ].*?[- ]online|request[- ]section|members[- ]lounge/i;
const MAX_TOPICS = 3;
const tamilMvCooldown = new Map();

export function tamilMvBases(env = process.env) {
  return httpsMirrorUrls(env.TAMILMV_BASE_URL?.trim(), endpoints.tamilmv);
}

export function slugifyTamilMv(title) {
  const decoded = decodeXml(String(title || ''));
  const slug = decoded
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 't';
}

function expandIndianLanguageTags(name) {
  const sample = String(name || '');
  const hints = [];
  if (/\b(?:tam|tamil)\b/i.test(sample)) hints.push('[Tamil]');
  if (/\b(?:hin|hindi)\b/i.test(sample)) hints.push('[Hindi]');
  if (/\b(?:eng|english)\b/i.test(sample)) hints.push('[English]');
  if (/\b(?:esub|esubs|msub|msubs)\b/i.test(sample)) hints.push('[Sub English]');
  return hints.join(' ');
}

export function parseTamilMvSearchJson(data, base = endpoints.tamilmv[0]) {
  const rows = objectRows(data?.results, 50);
  const origin = new URL(base).origin;
  const topics = [];
  const seen = new Set();

  for (const item of rows) {
    const tid = Number(item.tid);
    if (!Number.isInteger(tid) || tid < 1000 || seen.has(tid)) continue;
    const starterRole = typeof item.starter_role === 'string' ? item.starter_role.trim() : '';
    if (!starterRole) continue;
    const rawTitle = htmlText(String(item.title || '')).replace(SITE_PREFIX_RE, '').trim();
    if (!rawTitle || EXCLUDED_TITLES_RE.test(rawTitle) || ADULT_RELEASE_TITLE.test(rawTitle)) continue;
    seen.add(tid);
    topics.push({
      tid,
      title: rawTitle,
      url: `${origin}/index.php?/forums/topic/${tid}-${slugifyTamilMv(rawTitle)}/`
    });
  }
  return topics;
}

export function parseTamilMvTopicHtml(html, fallbackTitle = '') {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en 1TamilMV');
  const raw = String(html || '');
  if (!/ipsLayout|cPost|magnet:\?xt=urn:btih:/i.test(raw)) {
    throw new SyntaxError('Tema de 1TamilMV inválido');
  }
  if (EXCLUDED_FORUM_RE.test(raw.slice(0, 12000))) return [];

  const heading = htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '') || fallbackTitle;
  const items = [];
  const seen = new Set();

  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(match[1])).trim();
    if (!/^magnet:\?/i.test(href)) continue;
    const hash = hashOf(href);
    if (!hash || seen.has(hash)) continue;

    let dn = '';
    let xl = 0;
    try {
      const parsed = new URL(href);
      dn = parsed.searchParams.get('dn') || '';
      xl = safeBytes(parsed.searchParams.get('xl'));
    } catch { /* ignorar */ }

    const beforeSlice = raw.slice(Math.max(0, (match.index || 0) - 320), match.index || 0);
    const contextLabel = htmlText(beforeSlice.split(/<\/a\s*>/i).pop() || beforeSlice)
      .replace(SITE_PREFIX_RE, '')
      .trim();
    const cleanDn = dn.replace(SITE_PREFIX_RE, '').replace(/\s+/g, ' ').trim();
    const baseName = cleanDn || contextLabel || heading;
    if (!baseName || EXCLUDED_TITLES_RE.test(baseName) || ADULT_RELEASE_TITLE.test(baseName)) continue;

    const langHints = expandIndianLanguageTags(`${baseName} ${heading}`);
    const name = [baseName, langHints].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const size = xl || parseSize(baseName.match(/(?:^|[^\w.])(\d+(?:\.\d+)?\s*(?:GB|MB|KB|GiB|MiB))\b/i)?.[1] || '');
    seen.add(hash);

    items.push({
      source: '1TamilMV',
      name,
      hash,
      magnet: magnetUri(hash, cleanDn || baseName, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(href)])),
      ...(size > 0 ? { size } : {}),
      ...(langHints ? { languages: langHints } : {})
    });
  }
  return items;
}

function topicMatchesWork(topic, type, meta, season) {
  if (!meta?.name) return true;
  const normWanted = normalize(meta.name);
  const normTitle = normalize(topic.title);
  if (normWanted && !normTitle.includes(normWanted)) return false;
  if (type === 'movie') {
    if (/\b(?:s0?\d{1,2}(?:e\d{1,3}|\b)|season\s+\d{1,2})\b/i.test(topic.title)) return false;
    if (meta.year) {
      const years = [...topic.title.matchAll(/\b((?:19|20)\d{2})\b/g)].map(m => Number(m[1]));
      if (years.length === 1 && Math.abs(years[0] - meta.year) > 1) return false;
    }
  } else if (season > 0) {
    const seasonTag = topic.title.match(/\b(?:s0?(\d{1,2})|season\s+0?(\d{1,2}))\b/i);
    if (seasonTag && Number(seasonTag[1] || seasonTag[2]) !== season) return false;
  }
  return true;
}

export async function queryTamilMv(fetcher, type, meta, season, episode, query, live = false, env = process.env) {
  const search = String(query || meta?.name || '').trim();
  if (!search) return [];
  return withMirrorFailover(tamilMvBases(env), tamilMvCooldown, live, async base => {
    const searchUrl = urlWith(`${base}/search/api/search.php`, { q: search, page: '1', per_page: '40', sort: 'newest' });
    const data = await json(fetcher, searchUrl);
    checkCancellation();
    const topics = parseTamilMvSearchJson(data, base)
      .filter(topic => topicMatchesWork(topic, type, meta, season))
      .slice(0, MAX_TOPICS);
    if (!topics.length) return [];
    const collected = await collectResults(topics.map(async topic => {
      const html = await text(fetcher, topic.url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 7000, { Referer: `${base}/` });
      checkCancellation();
      return parseTamilMvTopicHtml(html, topic.title)
        .filter(item => !meta?.name || matches(meta.name, item.name, type, season, episode, meta.year));
    }));
    const seen = new Set();
    return collected.filter(item => {
      if (!item || seen.has(item.hash)) return false;
      seen.add(item.hash);
      return true;
    });
  });
}
