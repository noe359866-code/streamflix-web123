import { isLiveFetcher } from '../compat.js';
import { checkCancellation, collectResults, isKnownNonAnimationMeta, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, htmlHref, htmlText,
  magnetUri, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import { animeReleaseMatches } from './anime.js';
import { NYAA_TRACKERS } from './nyaa.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge } from './support.js';

const EMPTY_PAGE_MARKER = /release_head|follows_empty|no releases|action=["']\/search\/["']/i;
const MAX_TORRENTS = 2;

export function shanaProjectBases(env = process.env) {
  return httpsMirrorUrls(env.SHANAPROJECT_BASE_URL?.trim(), [endpoints.shanaproject]);
}

export function parseShanaProjectHtml(html, base = endpoints.shanaproject) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ShanaProject');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  // Cada bloque `div.release_block` contiene varios `div` anidados (`release_original_text`, `release_size`).
  const starts = [...raw.matchAll(/<div\b([^>]*\bclass=["'][^"']*\brelease_block\b[^"']*["'][^>]*)>/gi)];
  for (let i = 0; i < starts.length; i++) {
    const attrs = starts[i][1];
    if (/\brelease_head\b/i.test(attrs)) continue;
    const sliceStart = (starts[i].index || 0) + starts[i][0].length;
    const sliceEnd = i + 1 < starts.length ? starts[i + 1].index : Math.min(raw.length, sliceStart + 8000);
    const block = raw.slice(sliceStart, sliceEnd);

    const nameRaw = htmlText(block.match(/<div\b[^>]*\bclass=["'][^"']*\brelease_original_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div\s*>/i)?.[1] || '')
      .replace(/\.mkv$/i, '')
      .trim();
    if (!nameRaw || ADULT_RELEASE_TITLE.test(nameRaw)) continue;

    let torrentUrl = '';
    for (const anchor of block.matchAll(/<a\b([^>]*)>/gi)) {
      const href = decodeXml(htmlHref(anchor[1]));
      if (!href || !/(?:^|\/)download\/\d+\/?$/i.test(href)) continue;
      let resolved;
      try { resolved = new URL(href, origin); } catch { continue; }
      if (resolved.origin === origin) {
        torrentUrl = resolved.href;
        break;
      }
    }
    if (!torrentUrl || seen.has(torrentUrl)) continue;
    seen.add(torrentUrl);

    const sizeText = htmlText(block.match(/<div\b[^>]*\bclass=["'][^"']*\brelease_size\b[^"']*["'][^>]*>([\s\S]*?)<\/div\s*>/i)?.[1] || '');
    const size = parseSize(sizeText);
    rows.push({ source: 'ShanaProject', name: nameRaw, size, torrentUrl });
    if (rows.length >= 40) break;
  }

  requireSearchPage(raw, rows.length > 0, EMPTY_PAGE_MARKER);
  return rows;
}

export async function queryShanaProject(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = shanaProjectBases(env);
  if (!base) return [];
  const searchUrl = urlWith(`${base}/search/`, { title: search, subber: '' });
  const html = await text(fetcher, searchUrl, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
  checkCancellation();
  const candidates = parseShanaProjectHtml(html, base)
    .filter(item => !meta?.name || animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year))
    .slice(0, MAX_TORRENTS);
  if (!candidates.length) return [];

  const live = isLiveFetcher(fetcher);
  const loaded = await collectResults(candidates.map(async candidate => {
    const torrent = await readTorrent(fetcher, candidate.torrentUrl, live ? 6000 : 8000);
    const selection = selectVideoFile(torrent, { type, season, episode });
    if (!selection) return null;
    const trackers = sanitizeTrackers([...torrent.trackers, ...NYAA_TRACKERS, ...PUBLIC_TRACKERS]);
    return {
      source: 'ShanaProject',
      verified: true,
      name: candidate.name,
      hash: torrent.infoHash,
      magnet: magnetUri(torrent.infoHash, torrent.name || candidate.name, trackers),
      size: selection.size || candidate.size,
      totalSize: torrent.size,
      ...(selection.fileIdx !== undefined ? { fileIdx: selection.fileIdx } : {}),
      fileName: selection.fileName
    };
  }));

  const seen = new Set();
  return loaded.filter(item => {
    if (!item || seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}
