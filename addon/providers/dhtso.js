import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge } from './support.js';

// DHT.so (dht.so): índice DHT de recursos públicos. La búsqueda
// `/search?q=<q>` lista nombre (carpeta raíz), tamaño, ficheros, fecha de
// indexado, última vez visto y conteo de observaciones, con el info-hash
// completo en la URL de cada resultado (`/torrent/<40-hex>`); la ficha
// publica el magnet directo y la lista de ficheros con tamaños. Verificado
// por lectura pública el 28-dic-2026 (búsqueda de «The Matrix»: 1.607
// coincidencias, ficha con magnet y lista de ficheros en el HTML, sin
// cuenta). No publica seeders: el conteo de observaciones solo ordena qué
// fichas abrir primero, nunca se presenta como semillas. Los nombres son
// la carpeta raíz del recurso; con un único fichero de vídeo se usa su
// nombre (sin extensión), que suele traer calidad y grupo.
const MAX_DETAILS = 6;
const VIDEO_FILE_RE = /\.(?:mkv|mp4|avi|webm|mov|m4v)$/i;

export function dhtsoBases(env = process.env) {
  return httpsMirrorUrls(env.DHTSO_BASE_URL?.trim(), [endpoints.dhtso]);
}

function parseIndexedDate(plain) {
  const match = String(plain || '').match(/\bIndexed\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*,\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*GMT\s*([+-])(\d{1,2})(?::(\d{2}))?/i);
  if (!match) return '';
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  const meridiem = String(match[6] || '').toUpperCase();
  if (meridiem === 'AM' && hour === 12) hour = 0;
  else if (meridiem === 'PM' && hour < 12) hour += 12;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return '';
  const offsetMinutes = (match[7] === '-' ? -1 : 1) * (Number(match[8]) * 60 + Number(match[9] || 0));
  const utc = Date.UTC(year, month - 1, day, hour, minute) - offsetMinutes * 60_000;
  const date = new Date(utc);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

export function parseDhtsoSearchHtml(html, base = endpoints.dhtso) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en DHT.so');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const anchors = [];
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(match[1]));
    if (!href) continue;
    let parsed;
    try { parsed = new URL(href, origin); } catch { continue; }
    const hash = parsed.pathname.match(/^\/torrent\/([a-f\d]{40})\/?$/i)?.[1]?.toLowerCase();
    if (parsed.origin !== origin || !hash) continue;
    const name = htmlText(match[2]).replace(/\\_/g, '_').trim();
    if (name) anchors.push({ index: match.index, hash, name, detailUrl: `${origin}/torrent/${hash}` });
  }

  const rows = [];
  const seen = new Set();
  anchors.forEach((anchor, i) => {
    if (seen.has(anchor.hash) || ADULT_RELEASE_TITLE.test(anchor.name)) return;
    seen.add(anchor.hash);
    const segment = htmlText(raw.slice(anchor.index, anchors[i + 1]?.index ?? raw.length)).replace(/\\_/g, '_');
    const size = parseSize(segment.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B))\b/)?.[1] || '');
    const observations = Number(segment.match(/observation count\s*[:：]?\s*([\d,]+)/i)?.[1]?.replace(/,/g, ''));
    rows.push({
      name: anchor.name,
      hash: anchor.hash,
      detailUrl: anchor.detailUrl,
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(observations) ? { observations } : {}),
      publishedAt: parseIndexedDate(segment)
    });
  });

  requireSearchPage(raw, rows.length > 0, /\bmatches\b|no results/i);
  return rows;
}

export function parseDhtsoDetailHtml(html, fallbackRow = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha DHT.so');
  const raw = String(html || '');
  const rawMagnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  const hash = consistentHash(rawMagnet, String(fallbackRow.hash || ''));
  if (!hash) return null;

  const files = [];
  for (const match of raw.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*>([\s\S]*?)<\/td\s*>\s*<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)) {
    const path = htmlText(match[1]).replace(/\\_/g, '_').trim();
    const size = parseSize(htmlText(match[2]));
    if (path) files.push({ path, size });
  }
  const videos = files.filter(file => VIDEO_FILE_RE.test(file.path));
  let name = String(fallbackRow.name || '').replace(/\\_/g, '_').trim();
  if (videos.length === 1) {
    const only = videos[0].path.split(/[\\/]/).pop().replace(VIDEO_FILE_RE, '').trim();
    if (only) name = only;
  }
  if (!name || ADULT_RELEASE_TITLE.test(name)) return null;

  const plain = htmlText(raw).replace(/\\_/g, '_');
  const totalSize = parseSize(plain.match(/\bTotal size\s*:?\s*(\d[\d.,]*\s*(?:[KMGT]i?B))/i)?.[1] || '');
  const size = totalSize > 0 ? totalSize : (Number(fallbackRow.size) > 0 ? Number(fallbackRow.size) : 0);
  const publishedAt = parseIndexedDate(plain) || String(fallbackRow.publishedAt || '');

  return {
    source: 'DHT.so',
    name,
    hash,
    magnet: magnetUri(hash, name, sanitizeTrackers(PUBLIC_TRACKERS)),
    ...(size > 0 ? { size } : {}),
    ...(publishedAt ? { publishedAt } : {})
  };
}

export async function queryDhtso(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = dhtsoBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search`, { q: clean });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseDhtsoSearchHtml(listHtml, base);
  // Lo más observado en la red DHT es lo más sano; ese orden solo decide qué
  // fichas se abren entre las que ya pasan el filtro de título/episodio.
  const byObservations = [...rows].sort((a, b) => (b.observations ?? -1) - (a.observations ?? -1));
  const selected = selectDetailRows(byObservations, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (!selected.length) return [];

  const details = await collectResults(selected.map(async row => {
    const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/search` });
    checkCancellation();
    return parseDhtsoDetailHtml(detailHtml, row);
  }));

  const seen = new Set();
  return details.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
