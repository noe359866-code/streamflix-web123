import { objectRows } from './provider-support.js';
import { isLiveFetcher } from './compat.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { budgetMs } from './errors.js';
import { createRequestGate, normalize, urlWith } from './common.js';

const gate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 1000 });
const safeUrl = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['loc.gov', 'www.loc.gov', 'download.blender.org', 'studio.blender.org'].includes(url.hostname) ? url : null;
  } catch { return null; }
};
const first = value => Array.isArray(value) ? value[0] : value;
const matchingTitle = (value, name) => normalize(first(value)) === normalize(name);
const yearOf = value => String(first(value) || '').match(/(?:19|20)\d{2}/)?.[0];

async function json(fetcher, url) {
  const response = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(Math.max(1, budgetMs(8000))), headers: { Accept: 'application/json' } });
  assertCompleteResponse(response, 'LOC');
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new SyntaxError('Respuesta JSON de LOC inválida');
  return data;
}

function explicitPublicDomain(record) {
  const rights = [record?.rights, record?.rights_summary, record?.rightsStatement, record?.license].flat().filter(Boolean).join(' ').toLowerCase();
  return /public domain|no known restrictions/.test(rights);
}

// LOC metadata is discovery only unless its record explicitly states public-domain rights
// and includes a direct MP4 resource. A search result alone is never treated as playable.
async function locLookup(fetcher, meta) {
  if (!meta?.year || !normalize(meta.name)) return [];
  const url = urlWith('https://www.loc.gov/search/', {
    q: `${meta.name} date:${meta.year}`, fo: 'json', c: '20', sp: '1', at: 'item'
  });
  const data = await json(fetcher, url);
  const records = objectRows(data?.results);
  return records.filter(record => matchingTitle(record.title, meta.name) && yearOf(record.date || record.created_published) === String(meta.year))
    .filter(explicitPublicDomain)
    .flatMap(record => {
      const resources = Array.isArray(record.resources) ? record.resources : [];
      const candidates = resources.flatMap(resource => [resource.url, ...(Array.isArray(resource.files) ? resource.files.map(file => file.url) : [])]);
      const video = candidates.map(safeUrl).find(candidate => candidate && /\.mp4$/i.test(candidate.pathname));
      if (!video) return [];
      return [{ name: 'Library of Congress', title: `${meta.name} (${meta.year})\nVídeo MP4 · dominio público declarado por LOC`, url: video.toString() }];
    }).slice(0, 2);
}

// Blender's film landing page is a curated discovery source, not a uniform media API.
// Do not synthesize stream URLs: keep this provider documented until each film exposes a verified licensed file URL.
export async function getOpenCinemaStreams(fetcher, type, meta) {
  if (type !== 'movie') return [];
  const task = () => locLookup(fetcher, meta);
  return isLiveFetcher(fetcher) ? gate(`${meta.name}:${meta.year}`, task) : task();
}

export const OPEN_CINEMA_SOURCES = [
  { id: 'loc', label: 'Library of Congress', url: 'https://www.loc.gov/apis/' },
  { id: 'blender', label: 'Blender Open Movies', url: 'https://studio.blender.org/films/' }
];
