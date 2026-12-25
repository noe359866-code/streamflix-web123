import { checkCancellation, collectResults, objectRows } from './provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, matches, normalize, parseSize, sanitizeTrackers, text, urlWith
} from './common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, json, magnetTrackerList } from './providers/support.js';

const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_POSTS = 2;
const MAX_PROTECT_LINKS = 4;

export function cineCalidadBases(env = process.env) {
  return httpsMirrorUrls(env.CINECALIDAD_BASE_URL?.trim(), [endpoints.cinecalidad]);
}

function cleanMovieTitle(raw) {
  return String(raw || '')
    .replace(/\s*\((?:19|20)\d{2}\).*$/i, '')
    .replace(/\s*[-–|]\s*online.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSpanishAudioTags(raw) {
  const sample = String(raw || '');
  const hasDualLatCast = /\bdual[-_\s]+(?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas)[-_\s]+(?:lat(?:ino|am)?|cast(?:ellano|ilian)?|cas)\b/i.test(sample);
  const hasLatino = !hasDualLatCast && /\b(?:latino|latina|latam|latino\s+neutro|espa[ñn]ol\s+(?:latino|neutro|de\s+m[eé]xico)|dual[-_\s]+lat(?:ino|am)?|es[-_](?:419|la|mx|lat)|spl|snl)\b/i.test(sample);
  const hasCastellano = !hasDualLatCast && /\b(?:castellano|castiliano|castizo|ib[eé]rico|peninsular|espa[ñn]ol\s+(?:de\s+)?(?:espa[ñn]a|ib[eé]rico|peninsular|europeo|castizo)|dual[-_\s]+cast(?:ellano|ilian|izo)?|dual[-_\s]+cas|es[-_](?:es|cas|cast)|sca)\b/i.test(sample);
  const hasEnglish = /\b(?:ingl[eé]s|english|eng)\b/i.test(sample) || (!hasDualLatCast && /\bdual\b/i.test(sample));
  const hasSub = /\bsubtitulad[oa]s?\b/i.test(sample);
  const tags = [];
  if (hasLatino || hasDualLatCast) tags.push('[Latino]');
  if (hasCastellano || hasDualLatCast) tags.push('[Castellano]');
  if (hasEnglish) tags.push('[English]');
  if (!tags.length) tags.push('[Latino]');
  if (hasSub) tags.push('[Sub Spanish]');
  return tags.join(' ');
}

function detectQualityTag(raw) {
  const sample = String(raw || '');
  if (/\b(?:2160p|4k|uhd)\b/i.test(sample)) {
    const hdr = /\bhdr10\+?\b/i.test(sample) ? ' HDR10' : (/\bhdr\b/i.test(sample) ? ' HDR' : '');
    return `2160p 4K UHD${hdr}`;
  }
  if (/\b720p\b/i.test(sample)) return '720p';
  return '1080p';
}

function extractSameOriginProtectUrl(rawHref, origin) {
  const decoded = decodeXml(String(rawHref || '')).trim();
  if (!decoded) return null;
  const candidates = [decoded];
  try {
    const outer = new URL(decoded, origin);
    for (const key of ['s', 'url', 'u']) {
      const inner = outer.searchParams.get(key);
      if (inner) candidates.push(inner);
    }
  } catch { /* ignorar URL malformada */ }
  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate, origin);
      if (parsed.origin === origin && /^\/protect\/ver\.php$/i.test(parsed.pathname) && parsed.searchParams.get('i')) {
        return `${origin}/protect/ver.php?i=${encodeURIComponent(parsed.searchParams.get('i'))}`;
      }
    } catch { /* ignorar */ }
  }
  return null;
}

export function parseCineCalidadPosts(data, base = endpoints.cinecalidad) {
  const origin = new URL(base).origin;
  const posts = objectRows(data, 15);
  const results = [];
  for (const post of posts) {
    let linkUrl;
    try { linkUrl = new URL(String(post.link || ''), origin); } catch { continue; }
    if (linkUrl.origin !== origin || !/^\/pelicula\//i.test(linkUrl.pathname)) continue;
    const rawTitle = htmlText(post.title?.rendered || '');
    if (!rawTitle || ADULT_RELEASE_TITLE.test(rawTitle)) continue;
    const contentHtml = String(post.content?.rendered || '');
    const contentText = htmlText(contentHtml);
    const imdbId = contentHtml.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
    const yearMatch = rawTitle.match(/\b((?:19|20)\d{2})\b/) || linkUrl.pathname.match(/-((?:19|20)\d{2})(?:-|$)/) || contentText.match(/\b((?:19|20)\d{2})\b/);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;
    const titlesLine = contentText.match(/T[ií]tulos?\s*:\s*([^\n.]+)/i)?.[1] || '';
    const altTitles = titlesLine.split(/[|/]/).map(cleanMovieTitle).filter(Boolean);
    const audioLine = contentText.match(/Audio\s*:\s*([^\n.]+)/i)?.[1] || contentText;
    results.push({
      url: linkUrl.href,
      title: cleanMovieTitle(rawTitle),
      rawTitle,
      year,
      imdbId,
      altTitles,
      audioTags: detectSpanishAudioTags(audioLine)
    });
  }
  return results;
}

export function parseCineCalidadMovieHtml(html, base = endpoints.cinecalidad) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en CineCalidad');
  const raw = String(html || '');
  if (!/<h1\b|\/protect\/ver\.php|magnet:\?xt=urn:btih:/i.test(raw)) {
    throw new SyntaxError('Ficha de CineCalidad inválida');
  }
  const origin = new URL(base).origin;
  const pageText = htmlText(raw);
  const audioLine = pageText.match(/Audio\s*:\s*([^\n.]+)/i)?.[1] || pageText.slice(0, 2000);
  const audioTags = detectSpanishAudioTags(audioLine);
  const imdbId = raw.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
  const directMagnets = [];
  const protectLinks = [];
  const seenProtect = new Set();

  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attrs = match[1];
    const href = decodeXml(htmlHref(attrs));
    const anchorContext = `${htmlText(match[2])} ${decodeXml(attrs)}`;
    const nearbyStart = Math.max(0, (match.index || 0) - 240);
    const nearby = htmlText(raw.slice(nearbyStart, (match.index || 0) + match[0].length));
    const quality = detectQualityTag(`${anchorContext} ${nearby}`);
    const size = parseSize(nearby.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '');

    if (/^magnet:\?xt=urn:btih:/i.test(href)) {
      directMagnets.push({ magnet: href, quality, size });
      continue;
    }
    const protectUrl = extractSameOriginProtectUrl(href, origin);
    if (protectUrl && !seenProtect.has(protectUrl)) {
      seenProtect.add(protectUrl);
      protectLinks.push({ url: protectUrl, quality, size });
    }
  }
  return { imdbId, audioTags, directMagnets, protectLinks };
}

export function parseCineCalidadProtectHtml(html) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en CineCalidad protect');
  const raw = String(html || '');
  const magnet = decodeXml(raw.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
  if (!magnet) throw new SyntaxError('Enlace magnet ausente en CineCalidad protect');
  return magnet;
}

function postMatchesMovie(post, imdb, meta, acceptedTitles) {
  const cleanImdb = String(imdb || '').toLowerCase();
  if (post.imdbId && cleanImdb) return post.imdbId === cleanImdb;
  if (meta?.year && post.year && Math.abs(post.year - meta.year) > 1) return false;
  const candidates = [post.title, ...post.altTitles].filter(Boolean);
  return acceptedTitles.some(wanted => candidates.some(candidate =>
    normalize(candidate) === normalize(wanted) || matches(wanted, `${candidate} ${post.year || meta?.year || ''}`, 'movie', 0, 0, meta?.year)
  ));
}

export async function queryCineCalidad(fetcher, { type, imdb, meta, acceptedTitles = [], env = process.env } = {}) {
  if (type !== 'movie') return [];
  const [base] = cineCalidadBases(env);
  if (!base) return [];
  const titles = [...new Set([
    ...(Array.isArray(acceptedTitles) ? acceptedTitles : []),
    meta?.name
  ].map(t => String(t || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter(Boolean))].slice(0, 2);
  if (!titles.length) return [];

  const matchedPosts = [];
  const seenPostUrls = new Set();
  for (const search of titles) {
    const url = urlWith(`${base}/wp-json/wp/v2/posts`, { search, per_page: '10', _fields: 'id,slug,link,title,content' });
    const data = await json(fetcher, url, { headers: { 'User-Agent': BROWSER_UA } });
    checkCancellation();
    for (const post of parseCineCalidadPosts(data, base)) {
      if (seenPostUrls.has(post.url)) continue;
      if (!postMatchesMovie(post, imdb, meta, titles)) continue;
      seenPostUrls.add(post.url);
      matchedPosts.push(post);
    }
    if (matchedPosts.some(post => post.imdbId && post.imdbId === String(imdb || '').toLowerCase()) || matchedPosts.length >= MAX_POSTS) break;
  }
  if (!matchedPosts.length) return [];

  const pages = await collectResults(matchedPosts.slice(0, MAX_POSTS).map(async post => {
    const html = await text(fetcher, post.url, 'text/html, */*;q=0.8', 6000, { 'User-Agent': BROWSER_UA, Referer: `${base}/` });
    checkCancellation();
    const detail = parseCineCalidadMovieHtml(html, base);
    if (detail.imdbId && imdb && detail.imdbId !== String(imdb).toLowerCase()) return [];
    const entries = [];
    for (const direct of detail.directMagnets) {
      entries.push({ post, audioTags: detail.audioTags || post.audioTags, ...direct });
    }
    for (const prot of detail.protectLinks.slice(0, MAX_PROTECT_LINKS)) {
      entries.push({ post, audioTags: detail.audioTags || post.audioTags, ...prot });
    }
    return entries;
  }));

  const resolved = await collectResults(pages.slice(0, MAX_PROTECT_LINKS).map(async entry => {
    const rawMagnet = entry.magnet || parseCineCalidadProtectHtml(
      await text(fetcher, entry.url, 'text/html, */*;q=0.8', 5000, { 'User-Agent': BROWSER_UA, Referer: entry.post.url })
    );
    const hash = hashOf(rawMagnet);
    if (!hash) return null;
    const year = entry.post.year || meta?.year || '';
    const displayTitle = meta?.name || entry.post.title;
    const name = [displayTitle, year ? `(${year})` : '', entry.quality, entry.audioTags].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const magnet = magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(rawMagnet)]));
    return {
      provider: 'cinecalidad',
      source: 'CineCalidad',
      verified: true,
      name,
      hash,
      magnet,
      ...(entry.size > 0 ? { size: entry.size } : {})
    };
  }));

  const seenHashes = new Set();
  return resolved.filter(item => {
    if (!item || seenHashes.has(item.hash)) return false;
    seenHashes.add(item.hash);
    return true;
  });
}
