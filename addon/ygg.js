import { isLiveFetcher } from './compat.js';
import { collectResults, requireSearchPage } from './provider-support.js';
import { fetchUpstream } from './request.js';
import { createRequestGate, decodeXml, hashOf, htmlText, magnetUri, matches, PUBLIC_TRACKERS, sanitizeTrackers } from './common.js';

// yggtorrent.my is a third-party site, not the original private Ygg tracker.
const base = 'https://www.yggtorrent.my';
const gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
async function html(fetcher, url) {
  const response = await fetchUpstream(fetcher, url, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Accept: 'text/html', 'User-Agent': 'StreamFlix/1.0 (torrent indexer)' } });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 2_000_000) throw Error('Respuesta demasiado grande');
  return body;
}
export async function queryYgg(fetcher, type, meta, season, episode) {
  const search = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  if (!search || search.length > 180) return [];
  const lookup = async () => {
    const page = await html(fetcher, `${base}/recherche/${encodeURIComponent(search)}`);
    requireSearchPage(page, /<tr\b/i.test(page));
    const details = [];
    const seen = new Set();
    for (const [, row] of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      if (!new RegExp(`/category/${type === 'movie' ? 'films' : 'series'}(?:["'/?#]|$)`, 'i').test(row)) continue;
      const match = row.match(/<a\b[^>]*href=["'](?:https:\/\/www\.yggtorrent\.my)?(\/detail\/\d+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (!match) continue;
      const name = htmlText(match[2]);
      if (!name || seen.has(match[1]) || !matches(meta.name, name, type, season, episode, meta.year)) continue;
      // For movies, require the release year in the title, not merely a partial title match.
      if (type === 'movie' && (!meta.year || !new RegExp(`\\b${meta.year}\\b`).test(name))) continue;
      seen.add(match[1]); details.push({ path: match[1], name });
      if (details.length >= 4) break;
    }
    const result = await collectResults(details.map(async ({ path, name }) => {
      const page = await html(fetcher, base + path);
      const raw = decodeXml(page.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
      const hash = hashOf(raw);
      if (!hash) return [];
      let trs = [];
      try { trs = new URL(raw).searchParams.getAll('tr'); } catch { /* ignore */ }
      return [{ source: 'Yggtorrent.my', name, hash, magnet: magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...trs])) }];
    }));
    return result;
  };
  return isLiveFetcher(fetcher) ? gate(`${type}:${search}:${meta.year || ''}`, lookup) : lookup();
}
