import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, safeSeeders, sanitizeTrackers, urlWith
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import {
  endpoints, fetchDecodedHtml, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList, withMirrorFailover
} from './support.js';

const bigFanGroupCooldowns = new Map();
// Categorías no audiovisuales en BigFANGroup (`bigfangroup.yml`): Software (1), Juegos (5), Audio/Música (9,35,43..46,54,55), Libros (38), XXX (42).
const NON_VIDEO_CATEGORIES = new Set([1, 5, 9, 35, 38, 42, 43, 44, 45, 46, 54, 55]);
const EMPTY_MARKER_RE = /highlighted|bigfangroup|freebfg|browse\.php|ничего\s+не\s+найдено|нет\s+результатов/i;
const MAX_DETAILS = 4;

export function bigFanGroupBases(env = process.env) {
  return httpsMirrorUrls(env.BIGFANGROUP_BASE_URL?.trim(), endpoints.bigfangroup);
}

function normalizeCyrillicSize(raw) {
  return String(raw || '')
    .replace(/ГБ|Гб|гб/g, 'GB')
    .replace(/МБ|Мб|мб/g, 'MB')
    .replace(/КБ|Кб|кб/g, 'KB')
    .replace(/ТБ|Тб|тб/g, 'TB')
    .replace(/,/g, '.');
}

function normalizeRussianEpisodeTag(title) {
  const value = String(title || '');
  if (/\bS\d{1,2}[\s._-]*E\d{1,3}\b/i.test(value)) return value;
  const season = value.match(/[СсC]езон[а-яё]*\s*[:№]?\s*(\d{1,2})(?!\d)/i)?.[1]
    || value.match(/(?<!\d)(\d{1,2})\s*[СсC]езон/i)?.[1];
  const epRange = value.match(/(?:[СсC]ери[яий][а-яё]*|[Ээ]пизод[а-яё]*|[Вв]ыпуск[а-яё]*)\s*[:№]?\s*(\d{1,3})\s*[-–]\s*(\d{1,3})/i);
  if (epRange) return value; // Pack multi-episodio sin .torrent fileIdx: dejar sin SxxEyy suelto para que el filtro lo descarte.
  const episode = value.match(/(?:[СсC]ери[яий][а-яё]*|[Ээ]пизод[а-яё]*|[Вв]ыпуск[а-яё]*)\s*[:№]?\s*(\d{1,3})(?!\d)/i)?.[1]
    || value.match(/(?:^|[\s/(\[])(\d{1,3})\s*[СсC]ери[яий][а-яё]*/i)?.[1];
  if (!season || !episode) return value;
  return `${value} S${String(Number(season)).padStart(2, '0')}E${String(Number(episode)).padStart(2, '0')}`;
}

export function parseBigFanGroupSearchHtml(html, base = endpoints.bigfangroup[0]) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en BigFANGroup');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const [, tr] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    if (!/details\.php\?id=\d+/i.test(tr)) continue;
    const catMatch = tr.match(/browse\.php\?cat=(\d+)/i);
    const catId = catMatch ? Number(catMatch[1]) : 0;
    if (catId && NON_VIDEO_CATEGORIES.has(catId)) continue;

    let detailUrl = '';
    let rawTitle = '';
    for (const [, attrs, inner] of tr.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(attrs));
      if (!/details\.php\?id=\d+/i.test(href)) continue;
      let resolved;
      try { resolved = new URL(href, `${origin}/`); } catch { continue; }
      if (resolved.origin !== origin) continue;
      const txt = htmlText(inner).replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      detailUrl = resolved.href;
      rawTitle = txt;
      break;
    }
    if (!detailUrl || !rawTitle || seen.has(detailUrl)) continue;
    if (ADULT_RELEASE_TITLE.test(rawTitle) || /\bэротик/i.test(rawTitle)) continue;
    seen.add(detailUrl);

    const cells = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(m => htmlText(m[1]).trim());
    const sizeIdx = cells.findIndex(c => /^\d[\d.,]*\s*(?:[KMGT]i?B|ГБ|МБ|КБ|ТБ)$/i.test(c));
    const size = sizeIdx >= 0 ? parseSize(normalizeCyrillicSize(cells[sizeIdx])) : 0;
    const seedCell = sizeIdx >= 0 ? (cells[sizeIdx + 1] || '') : (cells[6] || '');
    const seeders = safeSeeders(seedCell.replace(/[^\d]/g, ''));
    const normalizedName = normalizeRussianEpisodeTag(rawTitle);
    const rowImdb = tr.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';

    rows.push({
      url: detailUrl,
      name: normalizedName,
      ...(rowImdb ? { imdb: rowImdb } : {}),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (rows.length >= 60) break;
  }

  requireSearchPage(source, rows.length > 0, EMPTY_MARKER_RE);
  rows.sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1));
  return rows;
}

export function parseBigFanGroupDetailHtml(html) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en ficha BigFANGroup');
  const rawMagnet = decodeXml(source.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1] || '');
  const declaredHashes = [
    source.match(/(?:Хэш\s+релиза|Info\s*hash|(?<![:a-z0-9])BTIH)[\s\S]{0,260}?([a-f0-9]{40})\b/i)?.[1] || '',
    source.match(/>\s*([a-f0-9]{40})\s*</i)?.[1] || ''
  ];
  const hash = consistentHash(rawMagnet, ...declaredHashes);
  if (!hash) return null;
  const imdbId = source.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
  const trackers = rawMagnet ? magnetTrackerList(rawMagnet) : [];
  return { hash, trackers, imdbId };
}

export async function queryBigFanGroup(fetcher, type, imdb, query, context = {}, trackHealth = false, env = process.env) {
  const search = String(query || context.meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const bases = bigFanGroupBases(env);
  if (!bases.length) return [];
  const cleanImdb = String(imdb || '').toLowerCase();

  return withMirrorFailover(bases, bigFanGroupCooldowns, trackHealth, async base => {
    const searchUrl = urlWith(`${base}/browse.php`, {
      ajax: '1',
      search,
      cat: '0',
      incldead: '0',
      year: '0',
      format: '0'
    });
    const listHtml = await fetchDecodedHtml(fetcher, searchUrl, {
      fallbackEncoding: 'windows-1251',
      headers: { Referer: `${base}/browse.php` }
    });
    checkCancellation();
    const rows = parseBigFanGroupSearchHtml(listHtml, base)
      .filter(row => !cleanImdb || !row.imdb || row.imdb === cleanImdb);
    const wanted = selectDetailRows(rows, {
      type,
      query,
      meta: context.meta,
      season: context.season,
      episode: context.episode,
      maxDetails: MAX_DETAILS
    });
    if (!wanted.length) return [];

    return collectResults(wanted.map(async row => {
      const detailHtml = await fetchDecodedHtml(fetcher, row.url, {
        fallbackEncoding: 'windows-1251',
        headers: { Referer: `${base}/browse.php` }
      });
      checkCancellation();
      const found = parseBigFanGroupDetailHtml(detailHtml);
      if (!found) return [];
      if (found.imdbId && cleanImdb && found.imdbId !== cleanImdb) return [];
      const hasOriginalEn = /\b(?:original|eng|english|sub)\b/i.test(row.name);
      const languages = mergeLanguageTags('[Russian]', hasOriginalEn ? '[English]' : '', bracketLanguageTags(row.name));
      const name = `${row.name} ${languages}`.replace(/\s+/g, ' ').trim();
      return [{
        source: 'BigFANGroup',
        name,
        hash: found.hash,
        magnet: magnetUri(found.hash, row.name, sanitizeTrackers([...PUBLIC_TRACKERS, ...found.trackers])),
        ...(row.size ? { size: row.size } : {}),
        ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
        ...(languages ? { languages } : {}),
        ...(found.imdbId && cleanImdb && found.imdbId === cleanImdb && type === 'movie' ? { verified: true } : {})
      }];
    }));
  });
}
