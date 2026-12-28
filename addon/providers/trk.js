import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';

// TRK (trk.st): tracker público con foro integrado. Su buscador de temas
// (`/search?keywords=…&sf=titleonly&sr=topics`, estilo phpBB) devuelve los
// hilos que coinciden con el título; la ficha `/topic/<id>` publica nombre,
// categoría, tamaño, info-hash, peers, fecha de registro e IMDb, y el magnet
// completo en el propio enlace. Verificado por lectura pública el
// 28-dic-2026 (búsqueda de «The Matrix» y fichas de película y serie con
// magnet/hash/tamaño/peers en el HTML, sin cuenta). El magnet trae como
// primer tracker el propio `trk.st/bt/announce?uk=…` («passkey» de invitado):
// se excluye siempre, junto a cualquier tracker con query, y el magnet se
// reconstruye con los públicos. Sin hash verificable en la ficha, la fila
// se descarta.
const MAX_DETAILS = 6;
const BLOCKED_CATEGORY = /^(?:music|manga|comics?|games?|mobile|software|ebooks?|audiobooks?|xxx|adult)\b/i;
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

export function trkBases(env = process.env) {
  return httpsMirrorUrls(env.TRK_BASE_URL?.trim(), [endpoints.trk]);
}

export function parseTrkSearchHtml(html, base = endpoints.trk) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en TRK');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const anchor of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attrs = anchor[1];
    const href = decodeXml(htmlHref(attrs));
    if (!href) continue;
    let parsed;
    try { parsed = new URL(href, origin); } catch { continue; }
    if (parsed.origin !== origin || !/^\/topic\/\d+\/?$/.test(parsed.pathname)) continue;
    const titleAttr = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim();
    const name = htmlText(anchor[2]).trim() || titleAttr;
    if (!name || seen.has(parsed.pathname) || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(parsed.pathname);
    rows.push({ name, detailUrl: parsed.href });
  }

  requireSearchPage(raw, rows.length > 0, /search found \d+ matches?|no matches|no results/i);
  return rows;
}

function isoFromParts(year, month, day, hour, minute, second = 0) {
  const date = new Date(Date.UTC(year, month, day, hour, minute, second));
  if (!Number.isFinite(date.getTime())
    || date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day
    || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return '';
  return date.toISOString();
}

// La ficha publica «Registered: Mon Dec 28, 2026 3:45 AM» (y, en algunos
// hilos, «Added: 2026-12-28 03:18 UTC»). Se interpreta en UTC, igual que el
// resto de fechas de proveedores; si los componentes no cuadran, sin fecha.
function parseTrkDate(plain) {
  const registered = plain.match(/\bRegistered\s*:?\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2}),\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)?\b/i);
  if (registered) {
    let hour = Number(registered[4]);
    const meridiem = String(registered[6] || '').toUpperCase();
    if (meridiem === 'AM' && hour === 12) hour = 0;
    else if (meridiem === 'PM' && hour < 12) hour += 12;
    return isoFromParts(Number(registered[3]), MONTHS[registered[1].toLowerCase()], Number(registered[2]), hour, Number(registered[5]));
  }
  const added = plain.match(/\bAdded\s*:?\s+(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*UTC\b/i);
  if (added) {
    return isoFromParts(Number(added[1]), Number(added[2]) - 1, Number(added[3]), Number(added[4]), Number(added[5]), Number(added[6] || 0));
  }
  return '';
}

function publicTrackersFrom(rawMagnet, base) {
  let ownHost = '';
  try { ownHost = new URL(base).hostname; } catch { /* sin exclusión por host */ }
  return magnetTrackerList(rawMagnet).filter(tr => {
    if (tr.includes('?')) return false;
    try { return !ownHost || new URL(tr).hostname !== ownHost; } catch { return false; }
  });
}

function stripVideoExtension(name) {
  return String(name || '').trim().replace(/\.(?:mkv|mp4|avi|webm|mov|m4v)$/i, '').trim();
}

export function parseTrkDetailHtml(html, fallbackRow = {}, base = endpoints.trk) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha TRK');
  const raw = String(html || '');
  const rawMagnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  const plain = htmlText(raw);
  const hash = consistentHash(
    rawMagnet,
    plain.match(/info\s*hash\s*:?\s*([a-f\d]{40})\b/i)?.[1] || ''
  );
  if (!hash) return null;

  const category = plain.match(/\bCategory\s*:?\s+([^\n]+)/i)?.[1]?.trim() || '';
  if (BLOCKED_CATEGORY.test(category)) return null;

  let magnetName = '';
  try { magnetName = decodeURIComponent(new URL(rawMagnet).searchParams.get('dn') || ''); } catch { /* se usa el resto de fuentes */ }
  let fileName = '';
  for (const anchor of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = decodeXml(htmlHref(anchor[1]));
    if (!/\/dl\/\d+\/files/i.test(href)) continue;
    fileName = htmlText(anchor[2]).trim();
    if (fileName) break;
  }
  const name = stripVideoExtension(magnetName)
    || stripVideoExtension(fileName)
    || htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '').trim()
    || String(fallbackRow.name || '').trim();
  if (!name || ADULT_RELEASE_TITLE.test(name)) return null;

  const size = parseSize(plain.match(/\bsize\s*:\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))/i)?.[1] || '');
  const seeders = Number(plain.match(/\bseeders?\s*:\s*([\d,]+)/i)?.[1]?.replace(/,/g, ''));
  const leechers = Number(plain.match(/\bleechers?\s*:\s*([\d,]+)/i)?.[1]?.replace(/,/g, ''));
  const publishedAt = parseTrkDate(plain);
  const magnet = magnetUri(hash, name, sanitizeTrackers([...publicTrackersFrom(rawMagnet, base), ...PUBLIC_TRACKERS]));

  return {
    source: 'TRK',
    name,
    hash,
    magnet,
    ...(size > 0 ? { size } : {}),
    ...(Number.isFinite(seeders) ? { seeders } : {}),
    ...(Number.isFinite(leechers) ? { leechers } : {}),
    ...(publishedAt ? { publishedAt } : {})
  };
}

export async function queryTrk(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = trkBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search`, { keywords: clean, sf: 'titleonly', sr: 'topics' });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseTrkSearchHtml(listHtml, base);
  const selected = selectDetailRows(rows, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (!selected.length) return [];

  const details = await collectResults(selected.map(async row => {
    const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/` });
    checkCancellation();
    return parseTrkDetailHtml(detailHtml, row, base);
  }));

  const seen = new Set();
  return details.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
