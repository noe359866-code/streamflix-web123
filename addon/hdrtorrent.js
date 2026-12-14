import { checkCancellation, collectResults, requireSearchPage } from './provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, matches, normalize, parseSize, sanitizeTrackers, text, urlWith
} from './common.js';
import {
  endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList, withMirrorFailover
} from './providers/support.js';

const EMPTY_SEARCH_MARKER = /media-card|nenhum resultado|nada (?:foi )?encontrado|index\.php\?busca=/i;
const DETAIL_PATH_RE = /^\/(?!(?:category|tag|page|wp-content|wp-json|wp-admin|feed|author|sobre|contato|dmca|genero|series|filmes|lancamentos|dublados|legendados)(?:\/|$))[a-z0-9][a-z0-9-]*(?:-(?:torrent(?:-[a-z0-9-]+)?-download|baixar-torrent|dublad[oa]?|dual|legendad[oa]?|1080p|720p|2160p|4k|bluray|web-dl|hdrip)|-(?:19|20)\d{2}-)[a-z0-9-]*\/?$/i;
const MAX_DETAILS = 4;
const hdrTorrentCooldowns = new Map();

export function hdrTorrentBases(env = process.env) {
  const defaults = Array.isArray(endpoints.hdrtorrent) ? endpoints.hdrtorrent : [endpoints.hdrtorrent];
  return httpsMirrorUrls(env.HDRTORRENT_BASE_URL?.trim(), defaults);
}

function cleanPortugueseCardTitle(raw) {
  return String(raw || '')
    .replace(/\b(?:torrent|download|dublado|dual\s*[aá]udio|tri\s*[aá]udio|legendado|bluray|bdrip|web-?dl|webrip|full\s*hd|ultra\s*hd|uhd|4k|2160p|1080p|720p|hd)\b/gi, ' ')
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingArticle(normTitle) {
  return String(normTitle || '').replace(/^(?:the|a|an|o|os|as|um|uma|el|la|los|las)\s+/i, '').trim();
}

export function parseHdrTorrentSearchHtml(html, base = Array.isArray(endpoints.hdrtorrent) ? endpoints.hdrtorrent[0] : endpoints.hdrtorrent) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en HDRTorrent');
  const raw = String(html || '');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attrs = match[1];
    const href = decodeXml(htmlHref(attrs));
    if (!href) continue;
    let url;
    try { url = new URL(href, origin); } catch { continue; }
    if (url.origin !== origin || !DETAIL_PATH_RE.test(url.pathname) || seen.has(url.href)) continue;
    const rawTitle = htmlText(match[2]) || decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '');
    if (!rawTitle || ADULT_RELEASE_TITLE.test(rawTitle)) continue;
    seen.add(url.href);
    const isSeries = /\b\d{1,2}\s*[ªaº]?\s*temporada\b|\bs[eé]rie\b/i.test(rawTitle) || /-temporada-/i.test(url.pathname);
    const seasonMatch = rawTitle.match(/\b(\d{1,2})\s*[ªaº]?\s*temporada\b/i) || url.pathname.match(/-(\d{1,2})a-temporada-/i);
    const yearMatch = rawTitle.match(/\b((?:19|20)\d{2})\b/);
    rows.push({
      url: url.href,
      rawTitle,
      title: cleanPortugueseCardTitle(rawTitle),
      isSeries,
      season: seasonMatch ? Number(seasonMatch[1]) : undefined,
      year: yearMatch ? Number(yearMatch[1]) : undefined,
      isArchival: /\/arquivo-/i.test(url.pathname)
    });
  }

  requireSearchPage(raw, rows.length > 0, EMPTY_SEARCH_MARKER);
  rows.sort((a, b) => Number(a.isArchival) - Number(b.isArchival));
  return rows;
}

function buildPortugueseLanguageTags(label, pageLanguages) {
  const sample = `${label} ${pageLanguages}`;
  const isLegendado = /\blegendado\b/i.test(label);
  const isDual = /\bdual\b|\btri[\s-]*[aá]udio\b/i.test(label);
  const isDublado = /\bdublado\b|\bnacional\b/i.test(label);
  const hasPt = /portugu[eê]s|\bpt(?:-?br)?\b/i.test(pageLanguages);
  const hasEn = /ingl[eê]s|\beng(?:lish)?\b/i.test(pageLanguages);

  if (isDual) return '[Português Brasileiro] [English]';
  if (isDublado) return '[Português Brasileiro]';
  if (isLegendado) return `${hasEn ? '[English] ' : ''}[Sub Portuguese]`;
  if (hasPt && hasEn) return '[Português Brasileiro] [English]';
  if (hasPt) return '[Português Brasileiro]';
  return '';
}

function normalizeEpisodeLabel(text, fallbackSeason) {
  const clean = String(text || '');
  const sxe = clean.match(/\bS0?(\d{1,2})[\s._-]*E0?(\d{1,3})\b/i);
  if (sxe) return `S${String(Number(sxe[1])).padStart(2, '0')}E${String(Number(sxe[2])).padStart(2, '0')}`;
  const ep = clean.match(/\b(?:epis[oó]dio|ep\.?)\s*0?(\d{1,3})\b/i);
  if (ep && fallbackSeason > 0) {
    return `S${String(fallbackSeason).padStart(2, '0')}E${String(Number(ep[1])).padStart(2, '0')}`;
  }
  return '';
}

export function parseHdrTorrentDetailHtml(html, { imdb = '', fallbackSeason = 0 } = {}) {
  if (isAntiBotChallenge(html)) throw new SyntaxError('Desafío anti-bot en ficha HDRTorrent');
  const raw = String(html || '');
  if (!/<h1\b|ficha\s+t[eé]cnica|magnet:\?xt=urn:btih:/i.test(raw)) {
    throw new SyntaxError('Ficha HDRTorrent inválida');
  }
  const pageImdb = raw.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
  if (pageImdb && imdb && pageImdb !== String(imdb).toLowerCase()) return [];

  const plain = htmlText(raw);
  const originalTitle = plain.match(/T[ií]tulo\s+Original\s*:?\s*([^\n]+?)(?=\s+(?:Lan[çc]amento|G[eê]neros?|Idiomas?|Qualidade|Tamanho|Formato|Dura[çc][aã]o|IMDb)\b|$)/i)?.[1]?.trim() || '';
  const headingTitle = cleanPortugueseCardTitle(htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || ''));
  const year = Number(plain.match(/Lan[çc]amento\s*:?\s*((?:19|20)\d{2})\b/i)?.[1]) || undefined;
  const pageLanguages = plain.match(/Idiomas?\s*:?\s*([^\n]+?)(?=\s+(?:Qualidade|Tamanho|Formato|Dura[çc][aã]o|Classifica[çc][aã]o|IMDb)\b|$)/i)?.[1]?.trim() || '';
  const sizeTokens = [...(plain.match(/Tamanho\s*:?\s*([^\n]+?)(?=\s+(?:Formato|Dura[çc][aã]o|Classifica[çc][aã]o|IMDb)\b|$)/i)?.[1] || '').matchAll(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/gi)].map(m => parseSize(m[1])).filter(n => n > 0);
  const seasonInHeading = Number(headingTitle.match(/\b(\d{1,2})\s*[ªaº]?\s*temporada\b/i)?.[1]) || fallbackSeason;

  const magnetEntries = [];
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attrs = match[1];
    const href = decodeXml(htmlHref(attrs)).trim();
    if (!/^magnet:\?/i.test(href)) continue;
    const hash = hashOf(href);
    if (!hash) continue;
    const titleAttr = decodeXml(attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '');
    const beforeSlice = raw.slice(Math.max(0, (match.index || 0) - 260), match.index || 0);
    const labelBefore = htmlText(beforeSlice.split(/<\/a\s*>/i).pop() || beforeSlice);
    let dn = '';
    try { dn = new URL(href).searchParams.get('dn') || ''; } catch { /* ignorar */ }
    dn = dn.replace(/^(?:www\.)?[a-z0-9-]+\.(?:com|net|org|to|tv|site)\.+?/i, '').replace(/\.{2,}/g, ' ').trim();
    magnetEntries.push({ href, hash, label: `${titleAttr} ${labelBefore}`.trim(), dn });
  }

  const items = [];
  const seen = new Set();
  const singleUnambiguousSize = magnetEntries.length === 1 && sizeTokens.length === 1 ? sizeTokens[0] : 0;

  for (const entry of magnetEntries) {
    if (seen.has(entry.hash)) continue;
    const langTags = buildPortugueseLanguageTags(`${entry.label} ${entry.dn}`, pageLanguages);
    const epTag = normalizeEpisodeLabel(`${entry.label} ${entry.dn}`, seasonInHeading);
    const cleanLabel = entry.label
      .replace(/abrir\s+link\s+magnet\s+para\s+download\s*[—–-]?\s*/gi, '')
      .replace(/\bdownload\s+torrent\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const baseName = originalTitle || headingTitle;
    const name = [
      baseName,
      year && !epTag ? String(year) : '',
      epTag,
      cleanLabel,
      entry.dn,
      langTags
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(entry.hash);
    const labelSize = parseSize(entry.label.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '') || singleUnambiguousSize;
    const magnet = magnetUri(entry.hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(entry.href)]));
    items.push({
      source: 'HDRTorrent',
      name,
      hash: entry.hash,
      magnet,
      ...(pageImdb ? { imdbId: pageImdb } : {}),
      ...(labelSize > 0 ? { size: labelSize } : {}),
      ...(langTags ? { languages: langTags } : {})
    });
  }
  return items;
}

export async function queryHdrTorrent(fetcher, type, imdb, meta, season, episode, query, trackHealth = false, env = process.env) {
  const search = String(query || meta?.name || '').trim();
  if (!search) return [];
  const bases = hdrTorrentBases(env);
  if (!bases.length) return [];

  return withMirrorFailover(bases, hdrTorrentCooldowns, trackHealth, async base => {
    const html = await text(fetcher, urlWith(`${base}/index.php`, { busca: search }), 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
    checkCancellation();
    const rows = parseHdrTorrentSearchHtml(html, base).filter(row => {
      if (type === 'movie' && row.isSeries) return false;
      if (type === 'series' && row.season && season && row.season !== season) return false;
      if (type === 'movie' && meta?.year && row.year && Math.abs(row.year - meta.year) > 1) return false;
      if (meta?.name) {
        const wanted = stripLeadingArticle(normalize(meta.name));
        const got = stripLeadingArticle(normalize(row.title));
        if (wanted && got && !got.includes(wanted) && !wanted.includes(got)) return false;
      }
      return true;
    }).slice(0, MAX_DETAILS);
    if (!rows.length) return [];

    const cleanImdb = String(imdb || '').toLowerCase();
    const collected = await collectResults(rows.map(async row => {
      const detailHtml = await text(fetcher, row.url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8');
      checkCancellation();
      const parsed = parseHdrTorrentDetailHtml(detailHtml, { imdb, fallbackSeason: row.season || season });
      return parsed.flatMap(item => {
        if (item.imdbId && cleanImdb && item.imdbId === cleanImdb) {
          if (type === 'movie') return [{ ...item, verified: true }];
          return matches(meta?.name || row.title, item.name, type, season, episode, meta?.year) ? [{ ...item, verified: true }] : [];
        }
        return !meta?.name || matches(meta.name, item.name, type, season, episode, meta.year) ? [item] : [];
      });
    }));

    const seen = new Set();
    return collected.filter(item => {
      if (!item || seen.has(item.hash)) return false;
      seen.add(item.hash);
      return true;
    });
  });
}
