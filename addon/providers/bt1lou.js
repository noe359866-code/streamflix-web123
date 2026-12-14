import { checkCancellation, collectResults, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, decodeXml, htmlHref, htmlText, matches, normalize, text
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, withMirrorFailover } from './support.js';

const bt1LouCooldowns = new Map();
const NON_TORRENT_FORUM_RE = /网盘|夸克|阿里|百度|迅雷云|UC盘|115|音乐|无损|游戏|软件|图书|写真|美图/i;
const EMPTY_MARKER_RE = /1lou|bt之家|search-|thread-|无结果|没有找到/i;
const MAX_DETAILS = 3;
const MAX_ATTACHMENTS_PER_THREAD = 2;

export function bt1LouBases(env = process.env) {
  const defaults = Array.isArray(endpoints.bt1lou) ? endpoints.bt1lou : [endpoints.bt1lou];
  return httpsMirrorUrls(env.BT1LOU_BASE_URL?.trim(), defaults);
}

export function encodeBt1LouKeyword(query) {
  const clean = String(query || '').trim().slice(0, 80);
  if (!clean) return '';
  return `_${encodeURIComponent(clean).replace(/%/g, '_')}`;
}

function bt1LouLanguageTags(sample) {
  const raw = String(sample || '');
  const tags = [];
  if (/国英|中英双音|双语配音|多音轨/i.test(raw)) tags.push('[Chinese]', '[English]');
  else {
    if (/国语|普通话|粤语|国配|台配/i.test(raw)) tags.push('[Chinese]');
    if (/英语|英音|\beng(?:lish)?\b/i.test(raw)) tags.push('[English]');
  }
  if (/日语|日音/i.test(raw)) tags.push('[Japanese]');
  if (/韩语|韩音/i.test(raw)) tags.push('[Korean]');
  if (!tags.includes('[Chinese]') && /中字|中英字幕|简繁|简体|繁体|繁體|\b(?:cht|chs)\b/i.test(raw)) tags.push('[Sub Chinese]');
  return mergeLanguageTags(tags.join(' '), bracketLanguageTags(raw));
}

function cleanBt1LouTitle(raw) {
  return String(raw || '')
    .replace(/^\s*\[BT之家[^\]]*\]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBt1LouSearchHtml(html, base = Array.isArray(endpoints.bt1lou) ? endpoints.bt1lou[0] : endpoints.bt1lou) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en 1LOU');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  const liBlocks = [...source.matchAll(/<li\b[^>]*class=["'][^"']*\bmedia\b[^"']*["'][^>]*>([\s\S]*?)<\/li\s*>/gi)].map(m => m[1]);
  const blocks = liBlocks.length ? liBlocks : [source];

  for (const block of blocks) {
    if (liBlocks.length) {
      const badges = [...block.matchAll(/<a\b[^>]*href=["'][^"']*forum-\d+[^"']*["'][^>]*>([\s\S]*?)<\/a\s*>/gi)]
        .map(m => htmlText(m[1])).join(' ');
      if (badges && NON_TORRENT_FORUM_RE.test(badges)) continue;
    }

    for (const [, attrs, inner] of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      if (!/thread-\d+\.htm/i.test(href)) continue;
      let url;
      try { url = new URL(href, `${origin}/`); } catch { continue; }
      if (url.origin !== origin || seen.has(url.href)) continue;
      const rawTitle = cleanBt1LouTitle(htmlText(inner));
      if (!rawTitle || rawTitle.length < 3 || ADULT_RELEASE_TITLE.test(rawTitle) || NON_TORRENT_FORUM_RE.test(rawTitle)) continue;
      seen.add(url.href);
      rows.push({ url: url.href, title: rawTitle });
      if (liBlocks.length) break;
    }
    if (rows.length >= 40) break;
  }

  requireSearchPage(source, rows.length > 0, EMPTY_MARKER_RE);
  return rows;
}

export function parseBt1LouThreadHtml(html, base = Array.isArray(endpoints.bt1lou) ? endpoints.bt1lou[0] : endpoints.bt1lou) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en hilo 1LOU');
  const origin = new URL(base).origin;
  const imdbId = source.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
  const attachments = [];
  const seen = new Set();

  for (const [, attrs, inner] of source.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(attrs));
    if (!/attach-download-\d+\.htm/i.test(href)) continue;
    let url;
    try { url = new URL(href, `${origin}/`); } catch { continue; }
    if (url.protocol !== 'https:' || url.origin !== origin || seen.has(url.href)) continue;
    const label = htmlText(inner).trim();
    if (label && /\.(?:zip|rar|7z|srt|ass|ssa|sub|nfo|txt)$/i.test(label) && !/\.torrent$/i.test(label)) continue;
    seen.add(url.href);
    attachments.push({ url: url.href, label });
    if (attachments.length >= MAX_ATTACHMENTS_PER_THREAD) break;
  }
  return { imdbId, attachments };
}

export async function queryBt1Lou(fetcher, type, imdb, meta, season, episode, query, trackHealth = false, env = process.env) {
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim();
  const encoded = encodeBt1LouKeyword(search);
  if (!encoded) return [];
  const bases = bt1LouBases(env);
  if (!bases.length) return [];
  const cleanImdb = String(imdb || '').toLowerCase();
  const normWanted = normalize(meta?.name || search);

  return withMirrorFailover(bases, bt1LouCooldowns, trackHealth, async base => {
    const listHtml = await text(fetcher, `${base}/search-${encoded}.htm`, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 8000);
    checkCancellation();
    const candidates = parseBt1LouSearchHtml(listHtml, base).filter(row => {
      if (normWanted && !(` ${normalize(row.title)} `.includes(` ${normWanted} `))) return false;
      if (type === 'movie' && meta?.year) {
        const years = row.title.match(/\b(?:19|20)\d{2}\b/g);
        if (years && !years.some(y => Math.abs(Number(y) - Number(meta.year)) <= 1)) return false;
      }
      return true;
    }).slice(0, MAX_DETAILS);
    if (!candidates.length) return [];

    const collected = await collectResults(candidates.map(async row => {
      const threadHtml = await text(fetcher, row.url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 8000);
      checkCancellation();
      const { imdbId, attachments } = parseBt1LouThreadHtml(threadHtml, base);
      if (imdbId && cleanImdb && imdbId !== cleanImdb) return [];
      if (!attachments.length) return [];

      const exactImdb = Boolean(imdbId && cleanImdb && imdbId === cleanImdb);
      return collectResults(attachments.map(async att => {
        const torrent = await readTorrent(fetcher, att.url);
        checkCancellation();
        const selection = selectVideoFile(torrent, { type, season, episode });
        if (!selection) return [];
        const languages = bt1LouLanguageTags(`${row.title} ${torrent.name}`);
        const qualityMatch = `${row.title} ${torrent.name} ${selection.fileName || ''}`.match(/\b(2160p|4k|1080p|720p)\b/i)?.[1] || '';
        const epTag = type === 'series' ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
        const name = [
          row.title,
          epTag && !/\bS\d{1,2}E\d{1,3}\b/i.test(row.title) ? epTag : '',
          qualityMatch && !/\b(2160p|4k|1080p|720p)\b/i.test(row.title) ? qualityMatch : '',
          selection.fileName || '',
          languages
        ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        if (ADULT_RELEASE_TITLE.test(name)) return [];
        if (!exactImdb && meta?.name && !matches(meta.name, `${row.title} ${selection.fileName || ''}`, type, season, episode, meta.year)) {
          return [];
        }
        return [{
          source: '1LOU',
          name,
          hash: torrent.infoHash,
          magnet: torrent.magnet,
          size: selection.size,
          ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
          ...(languages ? { languages } : {}),
          ...(exactImdb ? { verified: true } : {})
        }];
      }));
    }));

    const seen = new Set();
    return collected.filter(item => {
      if (!item) return false;
      const key = `${item.hash}:${item.fileIdx ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
}
