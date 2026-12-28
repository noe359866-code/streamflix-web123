import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';

// ØMagnet (0mag.net): buscador de magnets por título. La búsqueda
// `/search?q=<q>` lista nombre, tamaño y fecha por resultado, con la ficha
// en `/!<código>`; la ficha publica el magnet directo («download by torrent
// client»), el hash, el tamaño, la fecha/hora y la lista de ficheros.
// Verificado por lectura pública el 28-dic-2026 (búsqueda de «The Matrix» y
// ficha con magnet/hash/tamaño/fecha en el HTML, sin cuenta). Es un índice
// sin categorías: mezcla contenidos, así que se descartan los títulos
// adultos conocidos y solo se abren las fichas que ya pasan el filtro de
// título/episodio; el bloque «You may like» de la ficha se ignora.
const MAX_DETAILS = 6;
const VIDEO_FILE_RE = /\.(?:mkv|mp4|avi|webm|mov|m4v)$/i;

export function zeroMagBases(env = process.env) {
  return httpsMirrorUrls(env.ZEROMAG_BASE_URL?.trim(), [endpoints.zeromag]);
}

function isoFromParts(year, month, day, hour = 0, minute = 0, second = 0) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return '';
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (!Number.isFinite(date.getTime())
    || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return '';
  return date.toISOString();
}

export function parseZeroMagSearchHtml(html, base = endpoints.zeromag) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ØMagnet');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const anchors = [];
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(match[1]));
    if (!href) continue;
    let parsed;
    try { parsed = new URL(href, origin); } catch { continue; }
    if (parsed.origin !== origin || !/^\/![A-Za-z0-9]+\/?$/.test(parsed.pathname)) continue;
    const name = htmlText(match[2]).trim();
    if (name) anchors.push({ index: match.index, name, detailUrl: parsed.href });
  }

  const rows = [];
  const seen = new Set();
  anchors.forEach((anchor, i) => {
    if (seen.has(anchor.detailUrl) || ADULT_RELEASE_TITLE.test(anchor.name)) return;
    seen.add(anchor.detailUrl);
    const segment = htmlText(raw.slice(anchor.index, anchors[i + 1]?.index ?? raw.length));
    const size = parseSize(segment.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B))\b/)?.[1] || '');
    const dateMatch = segment.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    const publishedAt = dateMatch ? isoFromParts(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])) : '';
    rows.push({
      name: anchor.name,
      detailUrl: anchor.detailUrl,
      ...(size > 0 ? { size } : {}),
      ...(publishedAt ? { publishedAt } : {})
    });
  });

  requireSearchPage(raw, rows.length > 0, /\b\d+\s+results\b|no results/i);
  return rows;
}

export function parseZeroMagDetailHtml(html, fallbackRow = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha ØMagnet');
  const raw = String(html || '');
  const plain = htmlText(raw);
  const hashField = plain.match(/\bhash\s*:\s*([a-f\d]{40})\b/i)?.[1] || '';
  const magnets = [...raw.matchAll(/magnet:\?xt=urn:btih:[^\s"'<>]+/gi)].map(m => decodeXml(m[0]));
  const rawMagnet = magnets.find(magnet => hashField && magnet.toLowerCase().includes(hashField.toLowerCase())) || magnets[0] || '';
  const hash = consistentHash(rawMagnet, hashField);
  if (!hash) return null;

  const files = [];
  for (const match of raw.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*>([\s\S]*?)<\/td\s*>\s*<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)) {
    const path = htmlText(match[1]).trim();
    const size = parseSize(htmlText(match[2]));
    if (path && VIDEO_FILE_RE.test(path)) files.push({ path, size });
  }
  files.sort((a, b) => b.size - a.size);
  const fileName = files[0]?.path.split(/[\\/]/).pop().replace(VIDEO_FILE_RE, '').trim() || '';
  const heading = htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '')
    || htmlText(raw.match(/<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/i)?.[1] || '').trim();
  const name = fileName || heading || String(fallbackRow.name || '').trim();
  if (!name || ADULT_RELEASE_TITLE.test(name)) return null;

  const size = files[0]?.size > 0 ? files[0].size : parseSize(plain.match(/\bsize\s*:\s*(\d[\d.,]*\s*(?:[KMGT]i?B))/i)?.[1] || '');
  const dateMatch = plain.match(/\bdate\s*:\s*(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i);
  const publishedAt = dateMatch
    ? isoFromParts(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]), Number(dateMatch[4] || 0), Number(dateMatch[5] || 0), Number(dateMatch[6] || 0))
    : String(fallbackRow.publishedAt || '');
  const magnet = magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS]));

  return {
    source: 'ØMagnet',
    name,
    hash,
    magnet,
    ...(size > 0 ? { size } : {}),
    ...(publishedAt ? { publishedAt } : {})
  };
}

export async function queryZeroMag(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = zeroMagBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search`, { q: clean });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseZeroMagSearchHtml(listHtml, base);
  const selected = selectDetailRows(rows, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (!selected.length) return [];

  const details = await collectResults(selected.map(async row => {
    const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/search` });
    checkCancellation();
    return parseZeroMagDetailHtml(detailHtml, row);
  }));

  const seen = new Set();
  return details.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
