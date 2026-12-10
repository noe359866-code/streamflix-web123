import { isLiveFetcher } from './compat.js';
import { checkCancellation, collectResults, requireSearchPage } from './provider-support.js';
import { fetchUpstream } from './request.js';
import { budgetMs } from './errors.js';
import { createRequestGate, decodeXml, hashOf, htmlText, magnetUri, matches, PUBLIC_TRACKERS, sanitizeTrackers } from './common.js';
import { isAntiBotChallenge } from './providers/support.js';

// Índice público inspirado en Ygg (no es el tracker privado original). `.rest` es el dominio
// actual; `.my` queda como respaldo ante caídas de red/5xx, nunca ante un 200 vacío o anti-bot.
export const YGG_MIRRORS = ['https://www.yggtorrent.rest', 'https://www.yggtorrent.my'];
const gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });

function yggBase(env = process.env) {
  const raw = String(env.YGG_BASE_URL || '').trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
        return [url.origin];
      }
    } catch { /* configuración inválida: usar espejos conocidos */ }
  }
  return YGG_MIRRORS;
}

function sourceLabel(base) {
  const host = new URL(base).hostname.replace(/^www\./, '');
  return `Yggtorrent.${host.split('.').pop()}`;
}

function retryableMirrorError(error) {
  const status = Number(String(error?.message || '').match(/^HTTP (\d{3})$/)?.[1]);
  if (status) return status >= 500;
  // Red/caída del espejo; un reto anti-bot no mejora saltando de dominio y sí gastaría otra petición.
  return !/anti-?bot|timeout|deadline|abort/i.test(String(error?.message || '')) || error?.name === 'TypeError';
}

async function html(fetcher, url) {
  const response = await fetchUpstream(fetcher, url, { redirect: 'error', signal: AbortSignal.timeout(Math.max(1, budgetMs(8000))), headers: { Accept: 'text/html', 'User-Agent': 'StreamFlix/1.0 (torrent indexer)' } });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 2_000_000) throw new SyntaxError('Respuesta demasiado grande');
  if (isAntiBotChallenge(body)) throw new Error('Anti-bot');
  return body;
}

async function lookupMirror(fetcher, base, type, meta, season, episode, search) {
  const page = await html(fetcher, `${base}/recherche/${encodeURIComponent(search)}`);
  requireSearchPage(page, /<tr\b/i.test(page));
  checkCancellation();
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const detailLink = new RegExp(`<a\\b[^>]*href=["'](?:${escapedBase})?(/detail/\\d+)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'i');
  const details = [];
  const seen = new Set();
  for (const [, row] of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (!new RegExp(`/category/${type === 'movie' ? 'films' : 'series'}(?:["'/?#]|$)`, 'i').test(row)) continue;
    const match = row.match(detailLink);
    if (!match) continue;
    const name = htmlText(match[2]);
    if (!name || seen.has(match[1]) || !matches(meta.name, name, type, season, episode, meta.year)) continue;
    // For movies, require the release year in the title, not merely a partial title match.
    if (type === 'movie' && (!meta.year || !new RegExp(`\\b${meta.year}\\b`).test(name))) continue;
    seen.add(match[1]); details.push({ path: match[1], name });
    if (details.length >= 4) break;
  }
  if (!details.length) return [];
  const source = sourceLabel(base);
  return collectResults(details.map(async ({ path, name }) => {
    const detail = await html(fetcher, base + path);
    const raw = decodeXml(detail.match(/magnet:\?xt=urn:btih:[^\s"'<>]+/i)?.[0] || '');
    const hash = hashOf(raw);
    if (!hash) return [];
    let trs = [];
    try { trs = new URL(raw).searchParams.getAll('tr'); } catch { /* ignore */ }
    return [{ source, name, hash, magnet: magnetUri(hash, name, sanitizeTrackers([...PUBLIC_TRACKERS, ...trs])) }];
  }));
}

export async function queryYgg(fetcher, type, meta, season, episode, env = process.env) {
  const search = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  if (!search || search.length > 180) return [];
  const bases = yggBase(env);
  const lookup = async () => {
    let lastError;
    for (const base of bases) {
      try { return await lookupMirror(fetcher, base, type, meta, season, episode, search); }
      catch (error) {
        lastError = error;
        if (!retryableMirrorError(error)) break;
      }
    }
    throw lastError;
  };
  return isLiveFetcher(fetcher) ? gate(`${bases[0]}:${type}:${search}:${meta.year || ''}`, lookup) : lookup();
}
