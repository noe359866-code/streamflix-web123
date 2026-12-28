import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';

// EXT.to (ext.to): buscador público de torrents. La lista `/browse/` trae
// nombre, tamaño, ficheros, edad, seeds/leechs y origen; el info-hash viaja
// en el botón de magnet de cada fila (`a.search-magnet-btn[data-hash]`, el
// mismo selector que mantienen las definiciones públicas de indexadores) o,
// cuando la fila no lo trae, en la ficha pública (botón «Copy Magnet Link»).
// Sin hash verificable en ninguna de las dos rutas no se inventa magnet: la
// fila se descarta. Verificado por lectura pública el 28-dic-2026 (búsqueda
// y ficha de «The Matrix» con seeds/leechs, categoría e IMDb); la web usa
// JS anti-bot de forma intermitente, así que un reto se registra como fallo
// de esta fuente, nunca como vacío.
const MAX_DETAILS = 6;
const DETAIL_PATH_RE = /^\/[a-z0-9][a-z0-9._-]*-\d+\/?$/i;

export function exttoBases(env = process.env) {
  return httpsMirrorUrls(env.EXTTO_BASE_URL?.trim(), [endpoints.extto]);
}

function hashFromHtml(raw) {
  const textRaw = String(raw || '');
  const dataHash = textRaw.match(/\bdata-hash\s*=\s*["']([a-f\d]{40})["']/i)?.[1] || '';
  const dataMagnet = decodeXml(textRaw.match(/\bdata-magnet\s*=\s*["']([^"']+)["']/i)?.[1] || '');
  const rawMagnet = decodeXml(textRaw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '')
    || (/^magnet:\?/i.test(dataMagnet) ? dataMagnet : '');
  const plain = htmlText(textRaw);
  return consistentHash(
    rawMagnet,
    dataHash,
    plain.match(/\b(?:info[\s-]?hash|hash)\s*[:#]?\s*([a-f\d]{40})\b/i)?.[1] || '',
    textRaw.match(/magnet[\s\S]{0,240}?([a-f\d]{40})/i)?.[1] || ''
  );
}

function numericCellValues(cells) {
  const values = [];
  for (const cell of cells) {
    const trimmed = String(cell || '').trim();
    if (/^\d{1,3}(?:,\d{3})+$/.test(trimmed) || /^\d+$/.test(trimmed)) {
      values.push(Number(trimmed.replace(/,/g, '')));
    }
  }
  return values;
}

function parseRowCells(block) {
  const cells = [];
  for (const match of block.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)) {
    cells.push(htmlText(match[1]).replace(/\s+/g, ' ').trim());
  }
  return cells;
}

export function parseExttoListHtml(html, base = endpoints.extto) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en EXT.to');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const match of raw.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const block = match[1];
    let detailUrl = '';
    let name = '';
    for (const anchor of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const attrs = anchor[1];
      const href = decodeXml(htmlHref(attrs));
      if (!href) continue;
      let parsed;
      try { parsed = new URL(href, origin); } catch { continue; }
      if (parsed.origin !== origin || !DETAIL_PATH_RE.test(parsed.pathname)) continue;
      const titleAttr = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim();
      const candidate = htmlText(anchor[2]).trim() || titleAttr;
      if (!candidate) continue;
      detailUrl = parsed.href;
      name = candidate;
      break;
    }
    if (!detailUrl || !name || seen.has(detailUrl) || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(detailUrl);

    const cells = parseRowCells(block);
    const sizeCell = cells.find(cell => /^\d[\d.,]*\s*(?:[KMGT]i?B)\b/i.test(cell)) || '';
    const size = parseSize(sizeCell.match(/\d[\d.,]*\s*(?:[KMGT]i?B)\b/i)?.[0] || '');
    const numbers = numericCellValues(cells);
    const seeders = numbers.length >= 2 ? numbers[numbers.length - 2] : numbers[0];
    const leechers = numbers.length >= 2 ? numbers[numbers.length - 1] : undefined;
    rows.push({
      name,
      detailUrl,
      hash: hashFromHtml(block),
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) ? { seeders } : {}),
      ...(Number.isFinite(leechers) ? { leechers } : {})
    });
  }

  requireSearchPage(raw, rows.length > 0, /search results|torrents/i);
  return rows;
}

export function parseExttoDetailHtml(html, fallbackRow = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha EXT.to');
  const raw = String(html || '');
  const hash = hashFromHtml(raw);
  if (!hash) return null;
  const plain = htmlText(raw).replace(/\s+/g, ' ');
  const name = String(fallbackRow.name || '').trim()
    || htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '').trim();
  if (!name || ADULT_RELEASE_TITLE.test(name)) return null;
  const rawMagnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  const size = Number(fallbackRow.size) > 0
    ? Number(fallbackRow.size)
    : parseSize(plain.match(/\bsize\s*[:#]?\s*(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '');
  const seeders = Number.isFinite(Number(fallbackRow.seeders))
    ? Number(fallbackRow.seeders)
    : Number(plain.match(/seeders?\s*[:#]?\s*(\d[\d,]*)/i)?.[1]?.replace(/,/g, ''));
  const leechers = Number.isFinite(Number(fallbackRow.leechers))
    ? Number(fallbackRow.leechers)
    : Number(plain.match(/leechers?\s*[:#]?\s*(\d[\d,]*)/i)?.[1]?.replace(/,/g, ''));
  return {
    source: 'EXT.to',
    name,
    hash,
    magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS])),
    ...(size > 0 ? { size } : {}),
    ...(Number.isFinite(seeders) ? { seeders } : {}),
    ...(Number.isFinite(leechers) ? { leechers } : {})
  };
}

function rowToItem(row) {
  return {
    source: 'EXT.to',
    name: row.name,
    hash: row.hash,
    magnet: magnetUri(row.hash, row.name, [...PUBLIC_TRACKERS]),
    ...(row.size > 0 ? { size: row.size } : {}),
    ...(Number.isFinite(row.seeders) ? { seeders: row.seeders } : {}),
    ...(Number.isFinite(row.leechers) ? { leechers: row.leechers } : {})
  };
}

export async function queryExtto(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = exttoBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/browse/`, {
    q: clean,
    cat: type === 'series' ? '2' : '1',
    sort: 'seeds',
    order: 'desc'
  });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const rows = parseExttoListHtml(listHtml, base);
  const items = rows.filter(row => row.hash).map(rowToItem);

  // Sin hash en la fila (EXT lo sirve a veces solo tras el botón de la
  // ficha): se abren como mucho unas pocas fichas que ya pasan el filtro
  // de título/episodio, nunca toda la página de resultados.
  const withoutHash = rows.filter(row => !row.hash);
  const selected = selectDetailRows(withoutHash, { ...detailContext, type, query: clean, maxDetails: MAX_DETAILS });
  if (selected.length) {
    const details = await collectResults(selected.map(async row => {
      const detailHtml = await text(fetcher, row.detailUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 6000, { Referer: `${base}/browse/` });
      checkCancellation();
      return parseExttoDetailHtml(detailHtml, row);
    }));
    items.push(...details.filter(Boolean));
  }

  const seen = new Set();
  return items.filter(item => {
    if (!item?.hash || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
