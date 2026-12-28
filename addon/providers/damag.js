import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge } from './support.js';

// DaMagNet (damag.net): índice DHT de recursos públicos (decenas de millones).
// La búsqueda vive en la portada: `/?q=<q>` lista nombre, número de ficheros
// y tamaño, con la ficha en `/<código>`; la ficha publica el nombre del
// recurso («Resource»), el info-hash y el magnet directo (sin trackers), más
// la lista de ficheros con tamaños en bytes. Verificado por lectura pública
// el 28-dic-2026 (búsqueda de «The Matrix» y ficha con hash/magnet en el
// HTML, sin cuenta). No publica seeders ni fecha: el resultado solo lleva
// nombre, hash, magnet reconstruido con trackers públicos y tamaño.
const MAX_DETAILS = 6;

export function damagBases(env = process.env) {
  return httpsMirrorUrls(env.DAMAGNET_BASE_URL?.trim(), [endpoints.damag]);
}

export function parseDamagSearchHtml(html, base = endpoints.damag) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en DaMagNet');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const anchors = [];
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(match[1]));
    if (!href) continue;
    let parsed;
    try { parsed = new URL(href, origin); } catch { continue; }
    if (parsed.origin !== origin || !/^\/[A-Za-z0-9]{5,10}\/?$/.test(parsed.pathname)) continue;
    const name = htmlText(match[2]).replace(/\\_/g, '_').trim();
    if (name) anchors.push({ index: match.index, name, detailUrl: parsed.href });
  }

  const rows = [];
  const seen = new Set();
  anchors.forEach((anchor, i) => {
    if (seen.has(anchor.detailUrl) || ADULT_RELEASE_TITLE.test(anchor.name)) return;
    seen.add(anchor.detailUrl);
    const segment = htmlText(raw.slice(anchor.index, anchors[i + 1]?.index ?? raw.length));
    const size = parseSize(segment.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B))\b/)?.[1] || '');
    rows.push({
      name: anchor.name,
      detailUrl: anchor.detailUrl,
      ...(size > 0 ? { size } : {})
    });
  });

  requireSearchPage(raw, rows.length > 0, /<table\b|no results/i);
  return rows;
}

export function parseDamagDetailHtml(html, fallbackRow = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha DaMagNet');
  const raw = String(html || '');
  const rawMagnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  const plain = htmlText(raw).replace(/\\_/g, '_');
  const hash = consistentHash(
    rawMagnet,
    plain.match(/\binfo\s*-?\s*hash\s*[:·\-–—]*\s*([a-f\d]{40})\b/i)?.[1] || ''
  );
  if (!hash) return null;

  const resource = plain.match(/\bResource(?:\s|[:·\-–—])+(.+?)(?=\s+(?:Infohash|Info hash|Magnet Link|Magnet)\b|$)/i)?.[1]?.trim().replace(/\s+/g, ' ') || '';
  const name = resource || String(fallbackRow.name || '').trim();
  if (!name || ADULT_RELEASE_TITLE.test(name)) return null;

  const size = Number(fallbackRow.size) > 0 ? Number(fallbackRow.size) : 0;
  return {
    source: 'DaMagNet',
    name,
    hash,
    magnet: magnetUri(hash, name, sanitizeTrackers(PUBLIC_TRACKERS)),
    ...(size > 0 ? { size } : {})
  };
}

export async function queryDamag(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = damagBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/`, { q: clean });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseDamagSearchHtml(listHtml, base);
  const selected = selectDetailRows(rows, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (!selected.length) return [];

  const details = await collectResults(selected.map(async row => {
    const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/` });
    checkCancellation();
    return parseDamagDetailHtml(detailHtml, row);
  }));

  const seen = new Set();
  return details.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
