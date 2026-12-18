import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from './provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './providers/support.js';

const BLOCKED_CATEGORIES = /^(?:음악|만화|게임|모바일|유틸리티|전자북(?:·강좌)?|성인|19금|music|manga|comics?|games?|mobile|software|ebooks?|xxx|adult)$/i;
const KOREAN_AUDIO_CATEGORIES = /^(?:한국영화|한국드라마|예능·오락)$/;
const EMPTY_PAGE_MARKER = /page-list|검색\s*결과|결과가\s*없습니다/i;
const MAX_DETAILS = 4;

export function torrenttipBases(env = process.env) {
  return httpsMirrorUrls(env.TORRENTTIP_BASE_URL?.trim(), [endpoints.torrenttip]);
}

function koreanLanguageHints(name, category = '') {
  const sample = String(name || '');
  const korSub = /\bkorsub\b|한국어\s*자막|한글\s*자막|\[[^\]]*자막[^\]]*\]|\bkor\.?sub\b|\.smi\b/i.test(sample);
  const korAudio = KOREAN_AUDIO_CATEGORIES.test(category) || /\b(?:kor(?:ean)?\s*(?:audio|dub)|더빙|우리말\s*녹음)\b/i.test(sample);
  return mergeLanguageTags(
    korAudio ? '[Korean]' : '',
    korSub ? '[Sub Korean]' : '',
    bracketLanguageTags(sample)
  );
}

export function parseTorrenttipListHtml(html, base = endpoints.torrenttip) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en Torrenttip');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const match of raw.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)) {
    const block = match[1];
    if (!/\.html["'\s>]/i.test(block)) continue;
    const plain = htmlText(block);
    // "[  ]" (que htmlText colapsa a "[ ]") marca entradas caducadas/eliminadas en Torrenttip.
    if (/\[\s*\]/.test(plain)) continue;
    const category = plain.match(/\[\s*([^\[\]]+?)\s*\]/)?.[1]?.trim() || '';
    if (category && BLOCKED_CATEGORIES.test(category)) continue;

    let detailUrl = '';
    let name = '';
    for (const anchor of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const attrs = anchor[1];
      const href = decodeXml(htmlHref(attrs));
      if (!href || !/\.html(?:\?.*)?$/i.test(href)) continue;
      let parsed;
      try { parsed = new URL(href, origin); } catch { continue; }
      if (parsed.origin !== origin) continue;
      const titleAttr = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim();
      const candidate = titleAttr || htmlText(anchor[2]).trim();
      if (!candidate) continue;
      detailUrl = parsed.href;
      name = candidate;
      break;
    }
    if (!detailUrl || !name || seen.has(detailUrl) || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(detailUrl);
    rows.push({ name, category, detailUrl });
  }

  requireSearchPage(raw, rows.length > 0, EMPTY_PAGE_MARKER);
  return rows;
}

export function parseTorrenttipDetailHtml(html, fallbackRow = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha Torrenttip');
  const raw = String(html || '');
  const rawMagnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  const plain = htmlText(raw);
  const hash = consistentHash(
    rawMagnet,
    plain.match(/\bhash\s*:\s*([a-f\d]{40})\b/i)?.[1] || '',
    raw.match(/fa-magnet[\s\S]{0,240}?\b([a-f\d]{40})\b/i)?.[1] || ''
  );
  if (!hash) throw new SyntaxError('Ficha Torrenttip sin hash válido');

  const torrentTitle = plain.match(/([^\n<>]{4,240}?\.torrent)\b/i)?.[1]?.replace(/\.torrent$/i, '').trim()
    || htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '').trim()
    || String(fallbackRow.name || '').trim();
  if (!torrentTitle || ADULT_RELEASE_TITLE.test(torrentTitle)) return null;

  const size = parseSize(plain.match(/\bsize\s*:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '');
  const languages = koreanLanguageHints(torrentTitle, fallbackRow.category || '');
  const name = [torrentTitle, languages].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const magnet = magnetUri(hash, torrentTitle, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]));
  return {
    source: 'Torrenttip',
    name,
    hash,
    magnet,
    ...(size > 0 ? { size } : {}),
    ...(languages ? { languages } : {})
  };
}

export async function queryTorrenttip(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = torrenttipBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search`, { q: clean, sort: 'time', page: '1' });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseTorrenttipListHtml(listHtml, base);
  const selected = selectDetailRows(rows, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (!selected.length) return [];

  const details = await collectResults(selected.map(async row => {
    const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/` });
    checkCancellation();
    return parseTorrenttipDetailHtml(detailHtml, row);
  }));

  const seen = new Set();
  return details.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
