import { requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';

// TorrentQuest (torrentquest.com): buscador clásico de magnets. La búsqueda
// `/search/?q=<q>` devuelve cada resultado en una sola petición con el
// magnet directo en el icono de la fila, el nombre completo en el atributo
// `title` del enlace a `/file/<id>/…`, y edad relativa, categoría, ficheros,
// tamaño, seeders y leechers en las celdas siguientes. Verificado por
// lectura pública el 28-dic-2026 (búsqueda de «The Matrix»: 779 resultados
// con magnet/hash/tamaño/seeds en el HTML, sin cuenta). Las categorías
// ajenas al vídeo (música, juegos, software, libros) se descartan en la
// fila; la edad relativa («5 months») se conserva como `ageText` igual que
// en Kickass, sin inventar una fecha.
const BLOCKED_CATEGORY = /^(?:music|games?|software|e-?books?)$/i;
const TAIL_RE = /(\d+\s+(?:minutes?|hours?|days?|weeks?|months?|years?))\s+(Movie|TV|Music|Games?|Software|E-Books?|Books?|Anime)\s+(\d+)\s+(\d[\d.,]*\s*(?:[KMGT]i?B))\s+(\d+)\s+(\d+)\b/i;

export function torrentquestBases(env = process.env) {
  return httpsMirrorUrls(env.TORRENTQUEST_BASE_URL?.trim(), [endpoints.torrentquest]);
}

export function parseTorrentquestSearchHtml(html, base = endpoints.torrentquest) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en TorrentQuest');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const magnets = [...raw.matchAll(/magnet:\?xt=urn:btih:[^\s"'<>]+/gi)];
  const rows = [];
  const seen = new Set();

  magnets.forEach((match, i) => {
    const rawMagnet = decodeXml(match[0]);
    const hash = consistentHash(rawMagnet);
    if (!hash || seen.has(hash)) return;
    const segment = raw.slice(match.index, magnets[i + 1]?.index ?? raw.length);

    let title = '';
    for (const anchor of segment.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const href = decodeXml(htmlHref(anchor[1]));
      let parsed;
      try { parsed = new URL(href, origin); } catch { continue; }
      if (parsed.origin !== origin || !/^\/file\/\d+\//.test(parsed.pathname)) continue;
      title = decodeXml(anchor[1].match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '').trim()
        || htmlText(anchor[2]).replace(/\.{2,}$/, '').trim();
      if (title) break;
    }
    let magnetName = '';
    try { magnetName = decodeURIComponent(new URL(rawMagnet).searchParams.get('dn') || ''); } catch { /* manda el título del enlace */ }
    const name = title || magnetName;
    if (!name || ADULT_RELEASE_TITLE.test(name)) return;

    const plain = htmlText(segment).replace(/\s+/g, ' ');
    const tail = plain.match(TAIL_RE);
    const category = tail?.[2] || '';
    if (BLOCKED_CATEGORY.test(category)) return;
    seen.add(hash);

    const size = tail ? parseSize(tail[4]) : parseSize(plain.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B))\b/)?.[1] || '');
    const age = tail?.[1] || '';
    const ageText = /^\d+\s+(?:minutes?|hours?|days?|weeks?|months?|years?)$/i.test(age) ? `${age} ago` : '';
    const seeders = tail ? Number(tail[5]) : undefined;
    const leechers = tail ? Number(tail[6]) : undefined;

    rows.push({
      source: 'TorrentQuest',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(Number.isFinite(seeders) ? { seeders } : {}),
      ...(Number.isFinite(leechers) ? { leechers } : {}),
      ...(ageText ? { ageText } : {})
    });
  });

  requireSearchPage(raw, rows.length > 0, /has been found|no results|no torrents/i);
  return rows;
}

export async function queryTorrentquest(fetcher, type, query, detailContext = {}, env = process.env) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const [base] = torrentquestBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search/`, { q: clean });
  const listHtml = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  return parseTorrentquestSearchHtml(listHtml, base);
}
