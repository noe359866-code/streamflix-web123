import { checkCancellation, collectResults, requireSearchPage } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, decodeXml, hashOf, htmlHref, htmlText,
  magnetUri, matches, normalize, parseSize, sanitizeTrackers, text, urlWith
} from '../common.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList, withMirrorFailover } from './support.js';

const comandoCooldowns = new Map();
const SKIP_PATH_RE = /^\/(?:category|tag|page|author|wp-admin|wp-json|feed|contato|pedidos)(?:\/|$)/i;
const EMPTY_MARKER_RE = /comando|entry-title|nenhum resultado|nada encontrado|\?s=/i;
const MAX_DETAILS = 3;

export function comandoBases(env = process.env) {
  return httpsMirrorUrls(env.COMANDO_BASE_URL?.trim(), endpoints.comando);
}

function cleanPortugueseTitle(raw) {
  return String(raw || '')
    .replace(/\b(?:comando\s*torrents?|baixar|torrent|download|dublado|dual\s*[aá]udio|tri\s*[aá]udio|legendado|bluray|bdrip|web-?dl|webrip|full\s*hd|ultra\s*hd|uhd|4k|2160p|1080p|720p|hd)\b/gi, ' ')
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/\s*[-–|:]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArticle(norm) {
  return String(norm || '').replace(/^(?:the|a|an|o|os|as|um|uma|el|la|los|las)\s+/i, '').trim();
}

function ptLanguageTags(contextText) {
  const sample = String(contextText || '');
  if (/\b(?:dual|tri)\s*[aá]udio\b/i.test(sample)) return '[Português Brasileiro] [English]';
  if (/\bdublado\b|\bnacional\b/i.test(sample)) return '[Português Brasileiro]';
  if (/\blegendado\b/i.test(sample)) return '[English] [Sub Portuguese]';
  if (/portugu[eê]s/i.test(sample) && /ingl[eê]s/i.test(sample)) return '[Português Brasileiro] [English]';
  if (/portugu[eê]s/i.test(sample)) return '[Português Brasileiro]';
  return '';
}

function extractEpisodeTag(sample, fallbackSeason) {
  const textSample = String(sample || '');
  const sxe = textSample.match(/\bS0?(\d{1,2})[\s._-]*E0?(\d{1,3})\b/i);
  if (sxe) return `S${String(Number(sxe[1])).padStart(2, '0')}E${String(Number(sxe[2])).padStart(2, '0')}`;
  const ep = textSample.match(/\b(?:epis[oó]dio|ep\.?)\s*0?(\d{1,3})\b/i);
  if (ep && fallbackSeason > 0) {
    return `S${String(fallbackSeason).padStart(2, '0')}E${String(Number(ep[1])).padStart(2, '0')}`;
  }
  return '';
}

export function parseComandoSearchHtml(html, base = endpoints.comando[0]) {
  const source = String(html || '');
  if (isAntiBotChallenge(source)) throw new SyntaxError('Desafío anti-bot en Comando');
  const origin = new URL(base).origin;
  const rows = [];
  const seen = new Set();

  const articleBlocks = [...source.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/gi)].map(m => m[1]);
  const blocks = articleBlocks.length ? articleBlocks : [source];

  for (const block of blocks) {
    const headingLinks = [...block.matchAll(/<h[123]\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a\s*>[\s\S]*?<\/h[123]\s*>/gi)];
    const candidates = headingLinks.length ? headingLinks : [...block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)];
    for (const [, attrs, inner] of candidates) {
      const href = decodeXml(htmlHref(attrs));
      if (!href) continue;
      let url;
      try { url = new URL(href, origin); } catch { continue; }
      if (url.origin !== origin || url.pathname === '/' || SKIP_PATH_RE.test(url.pathname) || seen.has(url.href)) continue;
      const rawTitle = htmlText(inner).trim();
      if (!rawTitle || rawTitle.length < 2 || ADULT_RELEASE_TITLE.test(rawTitle)) continue;
      seen.add(url.href);

      const imdbId = articleBlocks.length ? (block.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '') : '';
      const isSeries = /\b\d{1,2}\s*[ªaº]?\s*temporada\b|\bs[eé]rie\b|\bcompleta\b/i.test(rawTitle) || /-temporada/i.test(url.pathname);
      const seasonMatch = rawTitle.match(/\b(\d{1,2})\s*[ªaº]?\s*temporada\b/i) || url.pathname.match(/-(\d{1,2})a?-temporada/i);
      const yearMatch = (articleBlocks.length ? `${rawTitle} ${htmlText(block)}` : rawTitle).match(/\b((?:19|20)\d{2})\b/);

      rows.push({
        url: url.href,
        rawTitle,
        title: cleanPortugueseTitle(rawTitle),
        imdbId,
        isSeries,
        season: seasonMatch ? Number(seasonMatch[1]) : undefined,
        year: yearMatch ? Number(yearMatch[1]) : undefined
      });
      if (articleBlocks.length) break;
    }
  }

  requireSearchPage(source, rows.length > 0, EMPTY_MARKER_RE);
  return rows;
}

export function parseComandoDetailHtml(html, { imdb = '', fallbackSeason = 0 } = {}) {
  const raw = String(html || '');
  if (isAntiBotChallenge(raw)) throw new SyntaxError('Desafío anti-bot en ficha Comando');
  if (!/<h1\b|<article\b|magnet:\?xt=urn:btih:/i.test(raw)) {
    throw new SyntaxError('Ficha Comando inválida');
  }

  const pageImdb = raw.match(/imdb\.com\/title\/(tt\d+)/i)?.[1]?.toLowerCase() || '';
  if (pageImdb && imdb && pageImdb !== String(imdb).toLowerCase()) return [];

  const plain = htmlText(raw);
  const originalTitle = plain.match(/T[ií]tulo\s+Original\s*:?\s*([^\n]+?)(?=\s+(?:T[ií]tulo\s+Traduzido|G[eê]neros?|Lan[çc]amento|Ano|Idiomas?|[ÁA]udio|Legenda|Qualidade|Tamanho|Formato|Dura[çc][aã]o|IMDb)\b|$)/i)?.[1]?.trim() || '';
  const headingTitle = cleanPortugueseTitle(htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || ''));
  const year = Number(plain.match(/(?:Lan[çc]amento|Ano)\s*:?\s*((?:19|20)\d{2})\b/i)?.[1]) || undefined;
  const pageAudio = plain.match(/(?:[ÁA]udio|Idiomas?)\s*:?\s*([^\n]+?)(?=\s+(?:Legenda|Qualidade|Tamanho|Formato|Dura[çc][aã]o|IMDb)\b|$)/i)?.[1]?.trim() || '';
  const seasonInHeading = Number(raw.match(/\b(\d{1,2})\s*[ªaº]?\s*temporada\b/i)?.[1]) || fallbackSeason;

  const items = [];
  const seen = new Set();

  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attrs = match[1];
    const href = decodeXml(htmlHref(attrs)).trim();
    if (!/^magnet:\?/i.test(href)) continue;
    const hash = hashOf(href);
    if (!hash || seen.has(hash)) continue;

    const before = raw.slice(Math.max(0, (match.index || 0) - 600), match.index || 0);
    const sectionHeader = [...before.matchAll(/(?:dual\s*[aá]udio|dublado|legendado)/gi)].at(-1)?.[0] || '';
    const nearBefore = htmlText(before.slice(-260).split(/<\/a\s*>/i).pop() || '');
    let dn = '';
    try { dn = new URL(href).searchParams.get('dn') || ''; } catch { /* ignorar */ }
    dn = dn.replace(/^(?:comando[a-z0-9.-]*|www\.[a-z0-9.-]+)\s*[-–._]+\s*/i, '').replace(/\.{2,}/g, ' ').trim();

    const contextSample = `${sectionHeader} ${nearBefore} ${dn}`;
    const langTags = ptLanguageTags(`${sectionHeader} ${nearBefore} ${dn} ${pageAudio}`);
    const epTag = extractEpisodeTag(contextSample, seasonInHeading);
    const qualityTag = contextSample.match(/\b(2160p|4k|1080p|720p)\b/i)?.[1] || '';
    const size = parseSize(nearBefore.match(/\b(\d[\d.,]*\s*(?:[KMGT]i?B|Bytes?))\b/i)?.[1] || '');

    const baseName = originalTitle || headingTitle;
    const name = [
      baseName,
      year && !epTag ? String(year) : '',
      epTag,
      qualityTag,
      dn,
      langTags
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;

    seen.add(hash);
    items.push({
      source: 'Comando',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...magnetTrackerList(href)])),
      ...(pageImdb ? { imdbId: pageImdb } : {}),
      ...(size > 0 ? { size } : {}),
      ...(langTags ? { languages: langTags } : {})
    });
  }
  return items;
}

export async function queryComando(fetcher, type, imdb, meta, season, episode, query, trackHealth = false, env = process.env) {
  const search = String(query || meta?.name || '').trim().slice(0, 120);
  if (!search) return [];
  const bases = comandoBases(env);
  if (!bases.length) return [];
  const cleanImdb = String(imdb || '').toLowerCase();

  return withMirrorFailover(bases, comandoCooldowns, trackHealth, async base => {
    const searchHtml = await text(fetcher, urlWith(`${base}/`, { s: search }), 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 8000);
    checkCancellation();
    const candidates = parseComandoSearchHtml(searchHtml, base).filter(row => {
      if (row.imdbId && cleanImdb) return row.imdbId === cleanImdb;
      if (type === 'movie' && row.isSeries) return false;
      if (type === 'series' && row.season && season && row.season !== season) return false;
      if (type === 'movie' && meta?.year && row.year && Math.abs(row.year - meta.year) > 1) return false;
      if (meta?.name) {
        const wanted = stripArticle(normalize(meta.name));
        const got = stripArticle(normalize(row.title));
        if (wanted && got && !got.includes(wanted) && !wanted.includes(got)) return false;
      }
      return true;
    });
    candidates.sort((a, b) => Number(b.imdbId === cleanImdb && Boolean(cleanImdb)) - Number(a.imdbId === cleanImdb && Boolean(cleanImdb)));
    const picked = candidates.slice(0, MAX_DETAILS);
    if (!picked.length) return [];

    const collected = await collectResults(picked.map(async row => {
      const detailHtml = await text(fetcher, row.url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 8000);
      checkCancellation();
      const parsed = parseComandoDetailHtml(detailHtml, { imdb, fallbackSeason: row.season || season });
      return parsed.flatMap(item => {
        const exactImdb = (item.imdbId || row.imdbId) && cleanImdb && (item.imdbId || row.imdbId) === cleanImdb;
        if (exactImdb) {
          if (type === 'movie') return [{ ...item, verified: true }];
          return matches(meta?.name || row.title, item.name, type, season, episode, meta?.year) ? [{ ...item, verified: true }] : [];
        }
        return !meta?.name || matches(meta.name, item.name, type, season, episode, meta.year) ? [item] : [];
      });
    }));

    const seen = new Set();
    return collected.filter(item => item && !seen.has(item.hash) && seen.add(item.hash));
  });
}
