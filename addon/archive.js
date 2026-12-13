import { collectResults, objectRows, requireArray } from './provider-support.js';
import { isLiveFetcher } from './compat.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { budgetMs } from './errors.js';
import { createRequestGate, normalize, urlWith } from './common.js';

const gate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 1000 });
const safeId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(id) && id !== '.' && id !== '..';
const first = v => Array.isArray(v) ? v[0] : v;
const blocked = v => v === true || v === 1 || ['true', '1', 'yes'].includes(String(v ?? '').toLowerCase());
async function readJson(fetcher, url) {
  const r = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(Math.max(1, budgetMs(8000))), headers: { Accept: 'application/json' } });
  assertCompleteResponse(r, 'Archive');
  const data = await r.json();
  if (!data || typeof data !== 'object') throw new SyntaxError('Respuesta JSON de Archive inválida');
  return data;
}

// Only exact movie title + exact year; archive records can be trailers, uploads or unrelated works.
async function lookup(fetcher, meta) {
  if (!meta.year || !normalize(meta.name)) return [];
  const phrase = String(meta.name).replace(/[\\"\x00-\x1f]/g, ' ').trim();
  if (!phrase || phrase.length > 180) return [];
  const url = urlWith('https://archive.org/advancedsearch.php', {
    q: `title:"${phrase}" AND mediatype:movies`, 'fl[]': 'identifier,title,year,date', rows: '25', output: 'json'
  });
  const data = await readJson(fetcher, url);
  const docs = objectRows(data?.response?.docs);
  const candidates = docs.filter(d => safeId(d.identifier) && normalize(first(d.title)) === normalize(meta.name))
    .filter(d => String(first(d.year) || first(d.date) || '').match(/^(?:19|20)\d{2}/)?.[0] === String(meta.year)).slice(0, 4);
  return collectResults(candidates.map(async d => {
    const item = await readJson(fetcher, `https://archive.org/metadata/${encodeURIComponent(d.identifier)}`);
    if (!item?.metadata || typeof item.metadata !== 'object' || Array.isArray(item.metadata)) throw new SyntaxError('Metadatos Archive inválidos');
    const m = item.metadata;
    if (blocked(m['access-restricted-item']) || blocked(m.is_dark) || blocked(m.noindex) || m.mediatype !== 'movies') return [];
    if (normalize(first(m.title)) !== normalize(meta.name)) return [];
    const year = String(first(m.year) || first(m.date) || '').match(/^(?:19|20)\d{2}/)?.[0];
    if (year !== String(meta.year)) return [];
    const files = requireArray(item.files);
    const valid = files.filter(f => {
      const name = f?.name;
      if (typeof name !== 'string' || name.length > 500 || !/\.mp4$/i.test(name) || blocked(f.private) || blocked(f.restricted)) return false;
      if (name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..') || /[\\\x00-\x1f]/.test(name)) return false;
      if (/\b(?:trailer|teaser|sample|preview|clip|promo)\b/i.test(name.replace(/[_.-]/g, ' '))) return false;
      return true;
    });
    if (!valid.length) return [];
    // Prefer the largest available copy, but return at most one stream per item.
    valid.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
    const file = valid[0].name.split('/').map(encodeURIComponent).join('/');
    return [{ name: 'Internet Archive', title: `${meta.name} (${meta.year})\nVídeo directo MP4 · idioma y disponibilidad no verificados`, url: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${file}` }];
  }));
}

export async function getArchiveStreams(fetcher, type, meta) {
  if (type !== 'movie') return [];
  const task = () => lookup(fetcher, meta);
  return isLiveFetcher(fetcher) ? gate(`${meta.name}:${meta.year}`, task) : task();
}
