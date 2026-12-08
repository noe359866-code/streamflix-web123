import { PUBLIC_TRACKERS, decodeXml, hashOf, htmlText, magnetUri, parseSize, sanitizeTrackers, text, urlWith, xmlAttribute, xmlText } from '../common.js';
import { endpoints, isAntiBotChallenge } from './support.js';

export function parseBt4gRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const link = xmlText(block, 'link');
    const rawMagnet = /^magnet:\?/i.test(link) ? link : decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const description = xmlText(block, 'description');
    const hash = hashOf(rawMagnet) || hashOf(description.match(/\b([a-f\d]{40})\b/i)?.[1]);
    if (!name || !hash) continue;
    if (/\b(?:xxx|porn|hentai|jav|adult)\b/i.test(description)) continue;
    const parts = description.split(/<br\s*\/?>/i).map(p => htmlText(p)).filter(Boolean);
    let size = 0;
    for (const part of parts) {
      const sizeToken = part.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1];
      if (sizeToken) { size = parseSize(sizeToken); if (size > 0) break; }
    }
    const existingTrackers = rawMagnet ? sanitizeTrackers((() => {
      try { return new URL(rawMagnet).searchParams.getAll('tr'); } catch { return []; }
    })()) : [];
    const magnet = magnetUri(hash, name, [...PUBLIC_TRACKERS, ...existingTrackers]);
    // El RSS de BT4G no incluye recuento de seeders: se deja undefined para no mostrar "👤 0" falso.
    items.push({ source: 'BT4G', name, hash, magnet, size });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryBt4g(fetcher, query) {
  const xml = await text(fetcher, urlWith(endpoints.bt4g, { q: query, category: 'movie', orderby: 'seeders', page: 'rss' }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseBt4gRss(xml);
}

export function parseTorrentDownloadRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const name = xmlText(block, 'title');
    const description = htmlText(xmlText(block, 'description'));
    const link = xmlText(block, 'link') || xmlText(block, 'guid');
    const hash = hashOf(description.match(/\bHash:\s*([a-f\d]{40})\b/i)?.[1])
      || hashOf(link.match(/\/([a-f\d]{40})\/?$/i)?.[1]);
    if (!name || !hash) continue;
    const size = parseSize(description.match(/\bSize:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i)?.[1] || '');
    const seedsMatch = description.match(/\bSeeds:\s*([\d,]+)/i);
    const seeders = seedsMatch ? Math.max(0, Number(seedsMatch[1].replace(/,/g, '')) || 0) : 0;
    items.push({
      source: 'TorrentDownload',
      name,
      hash,
      magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      size,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryTorrentDownload(fetcher, query) {
  const xml = await text(fetcher, urlWith(endpoints.torrentdownload, { q: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseTorrentDownloadRss(xml);
}

export function parseTorrentDownloadsRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const rawTitle = xmlText(block, 'title').replace(/^-\s+/, '').trim();
    const rawHash = xmlText(block, 'info_hash') || xmlText(block, 'infohash') || xmlText(block, 'hash');
    const rawMagnet = xmlText(block, 'magnetURI') || decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(rawHash) || hashOf(rawMagnet);
    if (!rawTitle || !hash) continue;
    const sizeText = xmlText(block, 'size');
    const size = /^\d+$/.test(sizeText) ? Number(sizeText) : parseSize(sizeText);
    const seeders = Math.max(0, Number(xmlText(block, 'seeders').replace(/,/g, '')) || 0);
    items.push({
      source: 'TorrentDownloads',
      name: rawTitle,
      hash,
      magnet: rawMagnet.startsWith('magnet:?') ? rawMagnet : magnetUri(hash, rawTitle, PUBLIC_TRACKERS),
      size: Number.isSafeInteger(size) ? size : 0,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryTorrentDownloads(fetcher, type, query) {
  const cid = type === 'series' ? '8' : '4';
  const xml = await text(fetcher, urlWith(endpoints.torrentdownloads, { type: 'search', cid, search: query }), 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseTorrentDownloadsRss(xml);
}

const LIMETORRENTS_BLOCKED_CATEGORIES = /^(?:applications|games|music|e-books|books|audio)$/i;
export function parseLimeTorrentsRss(xml) {
  if (!/<rss\b/i.test(xml)) throw new Error('Respuesta no RSS');
  const items = [];
  for (const [, block] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const category = xmlText(block, 'category').trim();
    if (category && LIMETORRENTS_BLOCKED_CATEGORIES.test(category)) continue;
    const name = xmlText(block, 'title');
    const enclosureTag = block.match(/<enclosure\b([^>]*)\/?\s*>/i)?.[1] || '';
    const enclosureUrl = xmlAttribute(enclosureTag, 'url');
    const rawMagnet = decodeXml(block.match(/magnet:\?[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(rawMagnet)
      || hashOf(enclosureUrl.match(/\/([a-f\d]{40})\.torrent\b/i)?.[1])
      || hashOf(xmlText(block, 'info_hash'));
    if (!name || !hash) continue;
    const sizeTag = xmlText(block, 'size') || xmlAttribute(enclosureTag, 'length');
    const size = /^\d+$/.test(sizeTag) ? Number(sizeTag) : parseSize(sizeTag);
    const description = htmlText(xmlText(block, 'description'));
    const seedsMatch = description.match(/\bSeeds?\s*:\s*([\d,]+)/i);
    const seeders = seedsMatch ? Math.max(0, Number(seedsMatch[1].replace(/,/g, '')) || 0) : 0;
    items.push({
      source: 'LimeTorrents',
      name,
      hash,
      magnet: rawMagnet.startsWith('magnet:?') ? rawMagnet : magnetUri(hash, name, PUBLIC_TRACKERS),
      size: Number.isSafeInteger(size) ? size : 0,
      seeders
    });
    if (items.length >= 75) break;
  }
  return items;
}

export async function queryLimeTorrents(fetcher, query) {
  const safeTerm = encodeURIComponent(String(query || '').trim());
  if (!safeTerm) return [];
  const xml = await text(fetcher, `${endpoints.limetorrents}/${safeTerm}/`, 'application/xml, text/xml;q=0.9, */*;q=0.8');
  if (isAntiBotChallenge(xml)) throw new Error('Anti-bot');
  return parseLimeTorrentsRss(xml);
}
