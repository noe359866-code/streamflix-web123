import { checkCancellation, collectResults, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, decodeXml, htmlHref, htmlText, matches, normalize, parseSize, safeSeeders
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import {
  endpoints, fetchDecodedHtml, httpsMirrorUrls, isAntiBotChallenge, withMirrorFailover
} from './support.js';

const nnmClubCooldowns = new Map();
const NON_VIDEO_CATEGORY_TEXT_RE = /эротик|xxx|порно|игр[ыа]|музык|аудиокниг|книг|журнал|софт|программ|ос\s+windows|драйвер|обои/i;
const EMPTY_MARKER_RE = /nnmclub|nnm-club|tracker\.php|не\s+найдено|нет\s+результатов|forumline/i;
const MAX_TORRENTS = 4;

export function nnmClubBases(env = process.env) {
  return httpsMirrorUrls(env.NNMCLUB_BASE_URL?.trim(), [endpoints.nnmclub]);
}

export function encodeWindows1251Form(input) {
  let out = '';
  for (const ch of String(input || '')) {
    const code = ch.codePointAt(0);
    if (ch === ' ') out += '+';
    else if (
      (code >= 0x30 && code <= 0x39)
      || (code >= 0x41 && code <= 0x5a)
      || (code >= 0x61 && code <= 0x7a)
      || ch === '-' || ch === '_' || ch === '.'
    ) {
      out += ch;
    } else if (code === 0x0401) out += '%A8'; // Ё
    else if (code === 0x0451) out += '%B8'; // ё
    else if (code >= 0x0410 && code <= 0x044f) {
      out += `%${(code - 0x0410 + 0xc0).toString(16).toUpperCase().padStart(2, '0')}`;
    } else if (code < 0x80) {
      out += `%${code.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

function normalizeCyrillicSize(raw) {
  return String(raw || '')
    .replace(/ГБ|Гб|гб/g, 'GB')
    .replace(/МБ|Мб|мб/g, 'MB')
    .replace(/КБ|Кб|кб/g, 'KB')
    .replace(/ТБ|Тб|тб/g, 'TB')
    .replace(/,/g, '.');
}

function normalizeRussianSeriesMarkers(title) {
  let value = String(title || '');
  const season = value.match(/[СсC]езон[а-яё]*\s*[:№]?\s*(\d{1,2})(?!\d)/i)?.[1]
    || value.match(/(?<!\d)(\d{1,2})\s*[СсC]езон/i)?.[1];
  const singleEp = value.match(/(?:[СсC]ери[яий][а-яё]*|[Ээ]пизод[а-яё]*|[Вв]ыпуск[а-яё]*)\s*[:№]?\s*(\d{1,3})(?!\s*[-–]|\d)/i)?.[1];
  if (season && singleEp && !/\bS\d{1,2}E\d{1,3}\b/i.test(value)) {
    value = `${value} S${String(Number(season)).padStart(2, '0')}E${String(Number(singleEp)).padStart(2, '0')}`;
  } else if (season && !/\bS\d{1,2}\b/i.test(value)) {
    value = `${value} S${String(Number(season)).padStart(2, '0')}`;
  }
  return value.replace(/\s+/g, ' ').trim();
}

export function parseNnmClubSearchHtml(html, base = endpoints.nnmclub) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en NNM-Club');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const [, tr] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    if (!/viewtopic\.php\?t=\d+/i.test(tr) || !/download\.php\?id=\d+/i.test(tr)) continue;
    const catAnchor = tr.match(/<a\b[^>]*href=["'][^"']*tracker\.php\?f=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a\s*>/i);
    const catText = htmlText(catAnchor?.[1] || '');
    if (catText && NON_VIDEO_CATEGORY_TEXT_RE.test(catText)) continue;

    let rawTitle = '';
    let downloadUrl = '';
    for (const [, attrs, inner] of tr.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      if (!rawTitle && /viewtopic\.php\?t=\d+/i.test(href)) {
        const txt = htmlText(inner).trim();
        if (txt) rawTitle = txt;
      } else if (!downloadUrl && /download\.php\?id=\d+/i.test(href)) {
        try {
          const resolved = new URL(href, `${origin}/forum/`);
          if (resolved.protocol === 'https:' && resolved.origin === origin) downloadUrl = resolved.href;
        } catch { /* ignorar */ }
      }
    }
    if (!rawTitle || !downloadUrl || seen.has(downloadUrl)) continue;
    if (ADULT_RELEASE_TITLE.test(rawTitle) || NON_VIDEO_CATEGORY_TEXT_RE.test(rawTitle)) continue;
    seen.add(downloadUrl);

    const seedCell = tr.match(/<td\b[^>]*class=["'][^"']*\bseedmed\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1] || '';
    const seeders = safeSeeders(htmlText(seedCell).replace(/[^\d]/g, ''));
    const sizeMatch = htmlText(tr).match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|ГБ|МБ|КБ|ТБ))\b/i);
    const declaredSize = sizeMatch ? parseSize(normalizeCyrillicSize(sizeMatch[1])) : 0;

    rows.push({
      title: normalizeRussianSeriesMarkers(rawTitle),
      downloadUrl,
      ...(declaredSize > 0 ? { declaredSize } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (rows.length >= 60) break;
  }

  requireSearchPage(source, rows.length > 0, EMPTY_MARKER_RE);
  rows.sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1));
  return rows;
}

export async function queryNnmClub(fetcher, type, meta, season, episode, query, trackHealth = false, env = process.env) {
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const encodedQuery = encodeWindows1251Form(search);
  if (!encodedQuery) return [];
  const bases = nnmClubBases(env);
  if (!bases.length) return [];
  const normWanted = normalize(meta?.name || search);

  return withMirrorFailover(bases, nnmClubCooldowns, trackHealth, async base => {
    // sds=4 restringe la consulta a lanzamientos «золотые/серебряные» descargables sin cuenta; o=10&s=2 ordena por seeders DESC.
    const body = `f[]=-1&o=10&s=2&tm=-1&shf=1&sha=1&ta=-1&sns=-1&sds=4&nm=${encodedQuery}&submit=%CF%EE%E8%F1%EA`;
    const listHtml = await fetchDecodedHtml(fetcher, `${base}/forum/tracker.php`, {
      fallbackEncoding: 'windows-1251',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `${base}/forum/tracker.php`
      },
      body
    });
    checkCancellation();

    const candidates = parseNnmClubSearchHtml(listHtml, base).filter(row => {
      if (normWanted && !(` ${normalize(row.title)} `.includes(` ${normWanted} `))) return false;
      if (type === 'movie') {
        if (/\bS\d{1,2}(?:E\d{1,3})?\b/i.test(row.title)) return false;
        if (meta?.year) {
          const years = row.title.match(/\b(?:19|20)\d{2}\b/g);
          if (years && !years.some(y => Math.abs(Number(y) - Number(meta.year)) <= 1)) return false;
        }
      } else if (type === 'series' && season) {
        const sMatch = row.title.match(/\bS0?(\d{1,2})\b/i);
        if (sMatch && Number(sMatch[1]) !== season) return false;
      }
      return true;
    }).slice(0, MAX_TORRENTS);
    if (!candidates.length) return [];

    const collected = await collectResults(candidates.map(async row => {
      const torrent = await readTorrent(fetcher, row.downloadUrl);
      checkCancellation();
      const selection = selectVideoFile(torrent, { type, season, episode });
      if (!selection) return [];

      const hasOriginalEn = /\b(?:original|eng|english|sub)\b/i.test(row.title);
      const languages = mergeLanguageTags('[Russian]', hasOriginalEn ? '[English]' : '', bracketLanguageTags(row.title));
      const epTag = type === 'series' ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
      const cleanRowTitle = type === 'series' ? row.title.replace(/\(\s*S\d{1,2}\s*\)/gi, ' ') : row.title;
      const name = [
        cleanRowTitle,
        epTag && !/\bS\d{1,2}E\d{1,3}\b/i.test(cleanRowTitle) ? epTag : '',
        selection.fileName || '',
        languages
      ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      if (ADULT_RELEASE_TITLE.test(name)) return [];

      return [{
        source: 'NNM-Club',
        verified: true,
        name,
        hash: torrent.infoHash,
        magnet: torrent.magnet,
        size: selection.size,
        ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
        ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
        ...(languages ? { languages } : {})
      }];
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
