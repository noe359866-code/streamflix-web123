import { collectResults, requireSearchPage } from '../provider-support.js';
import {
  PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText, magnetUri,
  matches, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, isAntiBotChallenge } from './support.js';

const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro public index search)';
const HTML_HEADERS = {
  Accept: 'text/html, */*;q=0.8',
  'User-Agent': USER_AGENT
};
const MAX_RESULTS = 100;
const MAX_1337X_DETAILS = 6;

function classNames(attributes) {
  const match = String(attributes || '').match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return String(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').split(/\s+/).filter(Boolean);
}

function tagsWithClass(html, tag, className) {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  return [...String(html || '').matchAll(pattern)].filter(([, attributes]) => classNames(attributes).includes(className));
}

function innerOfFirstClass(html, tag, className) {
  const opening = tagsWithClass(html, tag, className)[0];
  if (!opening) return '';
  const start = opening.index + opening[0].length;
  const close = String(html).indexOf(`</${tag}`, start);
  return String(html).slice(start, close < 0 ? undefined : close);
}

function anchors(html, { max = 200, magnetsFirst = false } = {}) {
  const found = [];
  const magnets = [];
  for (const [, attributes, inner] of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = htmlHref(attributes);
    if (magnetsFirst && /^magnet:\?/i.test(href)) {
      magnets.push({ href, name: htmlText(inner) });
      continue;
    }
    if (found.length < max) found.push({ href, name: htmlText(inner) });
    else if (!magnetsFirst) break;
  }
  return magnetsFirst ? [...magnets.slice(0, 10), ...found] : found;
}

function blockedPage(html) {
  const body = String(html || '').slice(0, 6000);
  return isAntiBotChallenge(body) || /captcha|verify you are human|access denied/i.test(body);
}

function countOf(value) {
  const raw = htmlText(value).replace(/,/g, '').trim();
  if (!/^\d+$/.test(raw)) return undefined;
  const count = Number(raw);
  return Number.isSafeInteger(count) ? count : undefined;
}

function sizeOf(value) {
  const match = htmlText(value).match(/\b(\d[\d.,]*\s*(?:bytes?|[KMGT]i?B))\b/i);
  return match ? parseSize(match[1]) : 0;
}

function hrefHash(href) {
  const value = decodeXml(String(href || ''));
  const magnetHash = hashOf(value);
  if (magnetHash) return magnetHash;
  const match = value.match(/(?:^|[^a-z\d])([a-f\d]{40}|[a-z2-7]{32})(?=$|[^a-z\d])/i);
  return hashOf(match?.[1] || '');
}

function magnetFrom(html) {
  // El magnet suele ir tras cientos de enlaces de navegación: no debe perderse por el tope de 200.
  const anchor = anchors(html, { magnetsFirst: true }).find(({ href }) => /^magnet:\?/i.test(href));
  const raw = anchor?.href || String(html || '').match(/magnet:\?[^\s"'<>]+/i)?.[0] || '';
  return decodeXml(raw);
}

function trackersFrom(magnet) {
  try { return sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')); }
  catch { return []; }
}

/** Busca listados de 1337x; la ficha con magnet se solicita por separado. */
export function parse1337xSearch(html, base = endpoints.x1337) {
  const source = String(html || '');
  if (!source.trim() || blockedPage(source)) throw new SyntaxError('Página 1337x bloqueada o inválida');
  const origin = new URL(base).origin;
  const items = [];
  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(([, cell]) => cell);
    let detailUrl = '';
    let name = '';
    for (const [, attributes, inner] of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = htmlHref(attributes);
      if (!href) continue;
      try {
        const url = new URL(href, origin);
        if (url.protocol !== 'https:' || url.origin !== origin || !/^\/torrent\/\d+(?:\/|$)/i.test(url.pathname)) continue;
        const title = htmlText(inner);
        if (title) { detailUrl = url.toString(); name = title; break; }
      } catch { /* ignorar enlaces malformados */ }
    }
    if (!detailUrl || !name || name.length > 512) continue;
    const size = sizeOf(cells[3] || row.match(/<td\b[^>]*class=["'][^"']*\bcoll-4\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i)?.[1]);
    const seeders = countOf(cells[1] || row.match(/<td\b[^>]*class=["'][^"']*\bcoll-2\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i)?.[1]);
    const leechers = countOf(cells[2] || row.match(/<td\b[^>]*class=["'][^"']*\bcoll-3\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i)?.[1]);
    items.push({ name, detailUrl, ...(size > 0 ? { size } : {}), ...(seeders !== undefined ? { seeders } : {}), ...(leechers !== undefined ? { leechers } : {}) });
    if (items.length >= MAX_RESULTS) break;
  }
  requireSearchPage(source, items.length > 0, /table-list|no results|no torrents|sin resultados/i);
  return items;
}

/** Extrae el magnet y los metadatos disponibles de una ficha 1337x. */
export function parse1337xDetail(html) {
  const source = String(html || '');
  if (!source.trim() || blockedPage(source)) throw new SyntaxError('Ficha 1337x bloqueada o inválida');
  const info = innerOfFirstClass(source, 'div', 'box-info-heading');
  if (!info && !/<h1\b/i.test(source)) throw new SyntaxError('Ficha 1337x no reconocida');
  const name = htmlText(info.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1]
    || source.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '');
  const magnet = magnetFrom(source);
  const hash = hashOf(magnet);
  if (!hash) return null;
  const sizeText = innerOfFirstClass(source, 'div', 'file-size') || innerOfFirstClass(source, 'span', 'file-size');
  const seedText = innerOfFirstClass(source, 'span', 'seeds');
  const leechText = innerOfFirstClass(source, 'span', 'leeches');
  const size = sizeOf(sizeText);
  const seeders = countOf(seedText);
  const leechers = countOf(leechText);
  return {
    hash,
    name,
    trackers: trackersFrom(magnet),
    ...(size > 0 ? { size } : {}),
    ...(seeders !== undefined ? { seeders } : {}),
    ...(leechers !== undefined ? { leechers } : {})
  };
}

export async function query1337x(fetcher, type, meta, season, episode, query) {
  const url = `${endpoints.x1337}/search/${encodeURIComponent(String(query || '').trim())}/1/`;
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', 8000, HTML_HEADERS);
  const candidates = parse1337xSearch(html)
    .filter(item => matches(meta.name, item.name, type, season, episode, meta.year))
    .sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0))
    .slice(0, MAX_1337X_DETAILS);
  return collectResults(candidates.map(async candidate => {
    const detailHtml = await text(fetcher, candidate.detailUrl, 'text/html, */*;q=0.8', 8000, HTML_HEADERS);
    const detail = parse1337xDetail(detailHtml);
    if (!detail) return null;
    const name = detail.name || candidate.name;
    if (!matches(meta.name, name, type, season, episode, meta.year)) return null;
    return {
      source: '1337x',
      name,
      hash: detail.hash,
      magnet: magnetUri(detail.hash, name, [...PUBLIC_TRACKERS, ...detail.trackers]),
      ...(detail.size || candidate.size ? { size: detail.size || candidate.size } : {}),
      ...(detail.seeders !== undefined || candidate.seeders !== undefined ? { seeders: detail.seeders ?? candidate.seeders } : {})
    };
  }));
}

function btdigBlocks(html) {
  const source = String(html || '');
  const openings = tagsWithClass(source, 'div', 'one_result');
  return openings.slice(0, MAX_RESULTS).map((opening, index) => {
    const start = opening.index;
    const end = openings[index + 1]?.index ?? source.length;
    return source.slice(start, end);
  });
}

/** BTDig publica DHT results; cuando no publica seeders no se inventa un recuento. */
export function parseBtdigSearch(html) {
  const source = String(html || '');
  if (!source.trim() || blockedPage(source)) throw new SyntaxError('Página BTDig bloqueada o inválida');
  const items = [];
  const seen = new Set();
  for (const block of btdigBlocks(source)) {
    const nameRegion = innerOfFirstClass(block, 'div', 'torrent_name') || block;
    const title = anchors(nameRegion).find(anchor => anchor.name && !/^magnet:\?/i.test(anchor.href));
    const name = title?.name?.trim() || '';
    if (!name || name.length > 512) continue;
    const magnet = magnetFrom(block);
    const hash = hashOf(magnet) || hrefHash(title?.href);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    const size = sizeOf(innerOfFirstClass(block, 'div', 'torrent_size')
      || innerOfFirstClass(block, 'span', 'torrent_size')
      || innerOfFirstClass(block, 'div', 'torrent_stats')
      || htmlText(block));
    const trackers = trackersFrom(magnet);
    items.push({
      source: 'BTDig',
      name,
      hash,
      magnet: magnetUri(hash, name, [...PUBLIC_TRACKERS, ...trackers]),
      ...(size > 0 ? { size } : {})
    });
  }
  requireSearchPage(source, items.length > 0, /one_result|no results|no torrents|nothing found/i);
  return items;
}

export async function queryBtdig(fetcher, type, meta, season, episode, query) {
  const url = urlWith(endpoints.btdig, { q: String(query || '').trim(), order: '0' });
  const html = await text(fetcher, url, 'text/html, */*;q=0.8', 8000, HTML_HEADERS);
  return parseBtdigSearch(html).filter(item => matches(meta.name, item.name, type, season, episode, meta.year));
}
