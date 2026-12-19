import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml,
  htmlText, magnetUri, matches, parseCount, parseSize, sanitizeTrackers, text
} from '../common.js';
import { endpoints, httpsMirrorUrls, magnetTrackerList } from './support.js';

// Contrato publicado por hemantapkh/1337x: la búsqueda devuelve filas HTML y la
// ficha pública contiene el magnet. No se usa cloudscraper ni se resuelven retos:
// el transporte habitual del addon simplemente registra un bloqueo como fallo.
export const X1337X_BASE = 'https://1337x.to';
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ROWS = 30;
const MAX_DETAILS = 12;
const NON_VIDEO_CATEGORY = /\b(?:games?|music|audio|applications?|adult|xxx|porn|hentai|e-?books?|comics?|manga)\b/i;

function cleanName(value) {
  return htmlText(value).replace(/\s+/g, ' ').trim().slice(0, 250);
}

function detailPath(href, base) {
  const raw = decodeXml(String(href || '').trim());
  if (!raw) return '';
  try {
    const url = new URL(raw, `${base}/`);
    const baseUrl = new URL(base);
    // Un enlace absoluto de otro origen no se convierte en una solicitud a ese
    // origen: sólo se conserva su ruta y siempre se consulta el mirror configurado.
    if (url.origin !== baseUrl.origin && !['1337x.to', 'www.1337x.to'].includes(url.hostname)) return '';
    return /^\/torrent\/\d+\//.test(url.pathname) ? url.pathname : '';
  } catch {
    return '';
  }
}

function firstNumber(value) {
  const match = String(value || '').trim().match(/^\d[\d.,\s\u00a0]*/);
  return match ? parseCount(match[0]) : undefined;
}

function detailMatchesMeta(meta, name, type, season, episode) {
  if (!meta?.name || !name) return true;
  const wantedSeason = season ?? meta.season;
  const wantedEpisode = episode ?? meta.episode;
  if (matches(meta.name, name, type, wantedSeason, wantedEpisode, meta.year)) return true;
  // Algunas fichas titulan sólo la serie; el episodio correcto ya está en la fila
  // y se valida allí. Si el encabezado declara otro episodio, no se admite.
  if (type === 'series' && !/\bS\d{1,3}[\s._-]*E\d{1,3}(?!\d)|\b\d{1,3}x\d{1,3}(?!\d)/i.test(name)
    && Number.isInteger(wantedSeason) && Number.isInteger(wantedEpisode)) {
    return matches(meta.name, `${name} S${String(wantedSeason).padStart(2, '0')}E${String(wantedEpisode).padStart(2, '0')}`, type, wantedSeason, wantedEpisode, meta.year);
  }
  return false;
}

/** Extrae las filas `coll-1`…`coll-5` sin depender de los estilos de la tabla. */
export function parseX1337xSearchHtml(html, base = X1337X_BASE) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const anchor = row.match(/<a\b([^>]*\bhref=["'][^"']*\/torrent\/\d+\/[^"']*["'][^>]*)>([\s\S]*?)<\/a\s*>/i);
    if (!anchor) continue;
    const href = anchor[1].match(/\bhref=["']([^"']+)["']/i)?.[1] || '';
    const path = detailPath(href, base);
    const name = cleanName(anchor[1].match(/\btitle=["']([^"']+)["']/i)?.[1] || anchor[2]);
    if (!path || !name || seen.has(path) || ADULT_RELEASE_TITLE.test(name)) continue;

    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td\s*>/gi)];
    let seeders;
    let size = 0;
    for (const [, attrs, body] of cells) {
      const value = htmlText(body);
      if (seeders === undefined && /\bclass=["'][^"']*\bcoll-2\b[^"']*["']/i.test(attrs)) {
        seeders = firstNumber(value);
      }
      if (!size) {
        const sizeMatch = value.match(/^(\d[\d.,]*\s*(?:[KMGT]i?B|bytes?))/i);
        if (sizeMatch) size = parseSize(sizeMatch[1]);
      }
    }
    seen.add(path);
    items.push({
      path,
      name,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= MAX_ROWS) break;
  }
  return items;
}

/**
 * Lee el magnet y, si la ficha lo publica, el infohash independiente. Si ambos
 * discrepan se rechaza la fila en lugar de mezclar identificadores de torrents.
 */
export function parseX1337xDetailHtml(html, row = {}) {
  const source = String(html || '');
  const magnetMatch = source.match(/<a\b[^>]*\bhref=["'](magnet:\?[^"']+)["'][^>]*>/i)
    || source.match(/(magnet:\?[^"'<>\s]+)/i);
  const rawMagnet = decodeXml(magnetMatch?.[1] || '').replace(/&amp;/g, '&');
  const hashBox = source.match(/<div\b[^>]*\bclass=["'][^"']*\binfohash-box\b[^"']*["'][^>]*>[\s\S]*?<span\b[^>]*>([\s\S]*?)<\/span\s*>/i);
  const declaredHash = hashBox?.[1]
    ? htmlText(hashBox[1])
    : source.match(/Infohash\s*:?\s*([a-f\d]{40}|[a-z2-7]{32})/i)?.[1] || '';
  const hash = consistentHash(rawMagnet, declaredHash);
  if (!hash) return null;
  const category = cleanName(source.match(/<div\b[^>]*\bclass=["'][^"']*\btorrent-category\b[^"']*["'][^>]*>([\s\S]*?)<\/div\s*>/i)?.[1] || '');
  const name = cleanName(source.match(/<div\b[^>]*\bclass=["'][^"']*\bbox-info-heading\b[^"']*["'][^>]*>([\s\S]*?)<\/div\s*>/i)?.[1] || row.name || '');
  return {
    hash,
    trackers: magnetTrackerList(rawMagnet),
    ...(name ? { name } : {}),
    ...(category ? { category } : {})
  };
}

export async function queryX1337x(fetcher, type, query, context = {}, env = process.env) {
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = httpsMirrorUrls(env.X1337X_BASE_URL?.trim(), [endpoints.x1337x || X1337X_BASE]);
  if (!base) return [];
  const headers = { 'User-Agent': USER_AGENT };
  const listHtml = await text(
    fetcher,
    `${base}/search/${encodeURIComponent(search)}/1/`,
    'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    9000,
    headers
  );
  const rows = parseX1337xSearchHtml(listHtml, base);
  requireSearchPage(listHtml, rows.length > 0, /No results were returned|No results|Nothing found|<table\b/i);
  checkCancellation();

  // La consulta de series conserva SxxEyy: se priorizan las fichas del episodio
  // antes de abrir como máximo 12 detalles, sin descargar ningún .torrent.
  const ordered = selectDetailRows(rows, {
    type,
    query: search,
    meta: context.meta || null,
    season: context.season,
    episode: context.episode,
    maxDetails: MAX_DETAILS
  });
  if (!ordered.length) return [];
  return collectResults(ordered.map(async row => {
    const body = await text(
      fetcher,
      `${base}${row.path}`,
      'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      9000,
      headers
    );
    const detail = parseX1337xDetailHtml(body, row);
    if (!detail || (detail.category && NON_VIDEO_CATEGORY.test(detail.category))) return [];
    // El encabezado de la ficha también debe pertenecer a la obra; la fila
    // conserva el episodio para la validación final de `selectStreams`.
    if (!detailMatchesMeta(context.meta, detail.name, type, context.season, context.episode)) return [];
    const name = row.name;
    return [{
      source: '1337x',
      name,
      hash: detail.hash,
      magnet: magnetUri(detail.hash, name, sanitizeTrackers([...detail.trackers, ...PUBLIC_TRACKERS])),
      ...(row.size ? { size: row.size } : {}),
      ...(row.seeders !== undefined ? { seeders: row.seeders } : {})
    }];
  }));
}
