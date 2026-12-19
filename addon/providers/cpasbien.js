import { checkCancellation, collectResults, requireSearchPage, selectDetailRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref,
  htmlText, magnetUri, matches, normalize, parseCount, parseSize, sanitizeTrackers
} from '../common.js';
import { isAntiBotChallenge, magnetTrackerList } from './support.js';
import { budgetMs } from '../errors.js';
import { assertCompleteResponse, fetchUpstream } from '../request.js';
import { validCpasbienBaseUrl } from '../config.js';

const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ROWS = 60;
const MAX_DETAILS = 6;
const NON_VIDEO_CATEGORY = /\b(?:musique|audio|logiciels?|jeux(?:\s+pc)?|ebooks?|livres?|adult|xxx|porn|hentai)\b/i;
const EMPTY_MARKER_RE = /aucun r[ée]sultat|pas de r[ée]sultat|rien \u00e0 afficher|no results/i;

const cleanName = value => htmlText(value).replace(/\s+/g, ' ').trim().slice(0, 250);

export function cpasbienBase(env = process.env) {
  return validCpasbienBaseUrl(env.CPASBIEN_BASE_URL)?.origin || '';
}

async function requestHtml(fetcher, initialUrl, { method = 'GET', body, headers = {} } = {}) {
  let url = new URL(initialUrl);
  const origin = url.origin;
  let requestMethod = method.toUpperCase();
  let requestBody = body;
  const requestHeaders = new Headers({
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'User-Agent': USER_AGENT,
    ...headers
  });
  // El POST de búsqueda puede redirigir a /recherche/<consulta>. Se siguen
  // como máximo dos saltos y siempre dentro del origen configurado.
  for (let redirects = 0; ; redirects++) {
    checkCancellation();
    const response = await fetchUpstream(fetcher, url, {
      method: requestMethod,
      body: requestBody,
      headers: requestHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(budgetMs(9000)),
      maxBytes: 2_000_000
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.get?.('location');
      Promise.resolve(response.body?.cancel?.()).catch(() => {});
      if (!location || redirects >= 2) throw new SyntaxError('Redirección de Cpasbien no permitida');
      const next = new URL(location, url);
      if (next.origin !== origin || next.username || next.password) throw new SyntaxError('Redirección de Cpasbien a otro origen');
      if (([301, 302].includes(response.status) && requestMethod === 'POST') || (response.status === 303 && requestMethod !== 'HEAD')) {
        requestMethod = 'GET';
        requestBody = undefined;
        for (const header of ['content-type', 'content-length', 'transfer-encoding']) requestHeaders.delete(header);
      }
      url = next;
      continue;
    }
    // Un 429 se propaga como error de proveedor; `sources` lo aísla y conserva
    // las respuestas de los demás adaptadores.
    assertCompleteResponse(response, 'Cpasbien');
    const source = await response.text();
    if (isAntiBotChallenge(source)) throw new SyntaxError('Desaf\u00edo anti-bot en Cpasbien');
    return source;
  }
}

function detailPath(href, base) {
  try {
    const origin = new URL(base).origin;
    const url = new URL(decodeXml(href), `${origin}/`);
    if (url.origin !== origin || !/^\/detail\/\d+\/?$/.test(url.pathname)) return '';
    return url.pathname;
  } catch {
    return '';
  }
}

/** Extrae sólo las fichas `/detail/<id>` del resultado de búsqueda. */
export function parseCpasbienSearchHtml(html, base = 'https://www.cpasbien.ws') {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desaf\u00edo anti-bot en Cpasbien');
  const rows = [];
  const seen = new Set();
  for (const [, attrs, inner] of source.matchAll(/<a\b([^>]*\bhref=["'][^"']+["'][^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const path = detailPath(htmlHref(attrs), base);
    const titleAttribute = attrs.match(/\btitle\s*=\s*(["'])(.*?)\1/i)?.[2] || '';
    const name = cleanName(titleAttribute || inner).replace(/\s+[-|]\s*Torrent sur Cpasbien\s*$/i, '');
    if (!path || !name || seen.has(path) || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(path);
    rows.push({ path, name });
    if (rows.length >= MAX_ROWS) break;
  }
  requireSearchPage(source, rows.length > 0, EMPTY_MARKER_RE);
  return rows;
}

function frenchSize(value) {
  const normalized = String(value || '')
    .replace(/\bKo\b/gi, 'KB').replace(/\bMo\b/gi, 'MB')
    .replace(/\bGo\b/gi, 'GB').replace(/\bTo\b/gi, 'TB')
    .replace(/\boctets?\b/gi, 'bytes');
  return parseSize(normalized);
}

/**
 * La ficha publica el info-hash en `/get_torrents/<hash>`; si también hay un
 * magnet, ambos deben coincidir. No se descarga ni se sigue `/get_torrents`.
 */
export function parseCpasbienDetailHtml(html, row = {}) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desaf\u00edo anti-bot en ficha Cpasbien');
  const title = cleanName(source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '')
    .replace(/\s+[-|]\s*Torrent sur Cpasbien\s*$/i, '');
  if (ADULT_RELEASE_TITLE.test(title) || ADULT_RELEASE_TITLE.test(row.name || '')) return null;
  const categoryMatch = source.match(/\/category\/([a-z0-9-]+)(?:[/?#&"']|$)/i);
  const plain = htmlText(source);
  // Limitar el texto a los valores de categoría conocidos evita que una palabra
  // de la sinopsis posterior se confunda con una categoría no audiovisual.
  const textCategory = plain.match(/(?:Cat[ée]gorie|Category)\s*:?\s*(musique|jeux-pc|ebooks|logiciels|adult|xxx|porn|films?|series?|video)\b/i)?.[1] || '';
  if (NON_VIDEO_CATEGORY.test(categoryMatch?.[1] || '') || NON_VIDEO_CATEGORY.test(textCategory)) return null;
  const category = categoryMatch?.[1] || textCategory;

  let rawMagnet = '';
  for (const [, attrs] of source.matchAll(/<a\b([^>]*\bhref=["'][^"']+["'][^>]*)>/gi)) {
    const href = htmlHref(attrs);
    if (/^magnet:\?/i.test(href)) { rawMagnet = href; break; }
  }
  if (!rawMagnet) rawMagnet = decodeXml(source.match(/(magnet:\?[^"'<>\s]+)/i)?.[1] || '');
  const declaredHashes = [
    ...[...source.matchAll(/\/get_torrents\/([a-f\d]{40}|[a-z2-7]{32})(?:[/?#&"']|$)/gi)].map(match => match[1]),
    source.match(/(?:info[\s-]*hash|btih)\s*:?\s*(?:<[^>]+>\s*)*([a-f\d]{40}|[a-z2-7]{32})/i)?.[1] || '',
    ...(rawMagnet ? [rawMagnet] : [])
  ].filter(Boolean);
  const hash = consistentHash(...declaredHashes);
  if (!hash) return null;

  const sizeMatch = plain.match(/Poids\s+du\s+fichier\s*:?\s*(\d[\d.,]*\s*(?:Ko|Mo|Go|To|KB|MB|GB|TB|octets?))/i);
  const seedMatch = source.match(/<span\b[^>]*class=["'][^"']*\bseed_ok\b[^"']*["'][^>]*>([\s\S]*?)<\/span\s*>/i)
    || plain.match(/\bSeeds\s*:?\s*(\d[\d.,]*)/i);
  const seedValue = seedMatch?.[1] || '';
  const name = title && title !== 'Cpasbien' ? title : (row.name || '');
  return {
    hash,
    trackers: magnetTrackerList(rawMagnet),
    ...(name ? { name } : {}),
    ...(category ? { category } : {}),
    ...(sizeMatch ? { size: frenchSize(sizeMatch[1]) } : {}),
    ...(seedValue ? { seeders: parseCount(htmlText(seedValue).replace(/[^\d.,]/g, '')) } : {})
  };
}

function combinedName(rowName, detailName) {
  if (!rowName) return detailName || '';
  if (!detailName) return rowName;
  const a = normalize(rowName);
  const b = normalize(detailName);
  if (a && b && (a.includes(b) || b.includes(a))) return a.includes(b) ? rowName : detailName;
  return `${rowName} ${detailName}`.replace(/\s+/g, ' ').trim();
}

/**
 * Contrato documentado por un tercero: POST `/` con `torrentSearch`, fichas
 * `/detail/<id>` e info-hash en `/get_torrents/<hash>`. El origen no tiene
 * valor por defecto y sólo se activa con `CPASBIEN_BASE_URL` HTTPS válido.
 */
export async function queryCpasbien(fetcher, type, query, context = {}, env = process.env) {
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const base = cpasbienBase(env);
  if (!search || !base) return [];
  const body = new URLSearchParams({ torrentSearch: search }).toString();
  const listHtml = await requestHtml(fetcher, `${base}/`, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  const rows = parseCpasbienSearchHtml(listHtml, base);
  checkCancellation();
  const wantedSeason = context.season ?? context.meta?.season;
  const wantedEpisode = context.episode ?? context.meta?.episode;
  const ordered = selectDetailRows(rows, {
    type, query: search, meta: context.meta || null,
    season: wantedSeason, episode: wantedEpisode, maxDetails: MAX_DETAILS
  });
  if (!ordered.length) return [];

  return collectResults(ordered.map(async row => {
    const detail = parseCpasbienDetailHtml(await requestHtml(fetcher, `${base}${row.path}`), row);
    if (!detail || NON_VIDEO_CATEGORY.test(detail.category || '')) return [];
    const category = detail.category || '';
    if ((type === 'movie' && /\b(?:series?|tv)\b/i.test(category))
      || (type === 'series' && /\b(?:films?|movies?)\b/i.test(category))) return [];
    const name = combinedName(row.name, detail.name);
    if (!name) return [];
    if (context.meta?.name && !matches(context.meta.name, name, type, wantedSeason, wantedEpisode, context.meta.year)) return [];
    return [{
      source: 'Cpasbien', name, hash: detail.hash,
      magnet: magnetUri(detail.hash, name, sanitizeTrackers([...detail.trackers, ...PUBLIC_TRACKERS])),
      ...(detail.size ? { size: detail.size } : {}),
      ...(detail.seeders !== undefined ? { seeders: detail.seeders } : {})
    }];
  }));
}
