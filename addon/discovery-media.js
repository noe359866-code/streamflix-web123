import { collectResults, objectRows, requireArray } from './provider-support.js';
import { isLiveFetcher } from './compat.js';
import { fetchUpstream } from './request.js';
import { createRequestGate, normalize, urlWith } from './common.js';

const gate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 1000 });
const first = value => Array.isArray(value) ? value[0] : value;
const exactTitle = (value, title) => normalize(first(value)) === normalize(title);
const yearOf = value => String(first(value) || '').match(/(?:19|20)\d{2}/)?.[0];
const safeHttps = (raw, hosts) => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && (!hosts || hosts.includes(url.hostname)) ? url : null;
  } catch { return null; }
};
async function getJson(fetcher, url) {
  const response = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Media API HTTP ${response.status}`);
  return response.json();
}

const NASA_ASSET_HOSTS = ['images-assets.nasa.gov'];
function nasaHasThirdPartyRights(description = '') {
  return /third[- ]party|copyright(?:ed)?\s+(?:by|courtesy of)|used with permission|not for (?:commercial|public)|permission (?:is )?required|usage restrictions/i.test(String(description));
}
async function nasaLookup(fetcher, meta) {
  if (!meta?.name || !meta?.year) return [];
  const search = await getJson(fetcher, urlWith('https://images-api.nasa.gov/search', {
    q: meta.name, media_type: 'video', year_start: meta.year, year_end: meta.year, page_size: '20'
  }));
  const items = objectRows(search?.collection?.items);
  const found = items.filter(item => {
    const data = item?.data?.[0];
    return exactTitle(data?.title, meta.name) && yearOf(data?.date_created) === String(meta.year)
      && data?.media_type === 'video' && !nasaHasThirdPartyRights(data?.description);
  }).slice(0, 3);
  return collectResults(found.map(async item => {
    const manifestUrl = safeHttps(item.href, NASA_ASSET_HOSTS);
    if (!manifestUrl) return [];
    const assets = await getJson(fetcher, manifestUrl.toString());
    const videos = requireArray(assets).map(file => safeHttps(file, NASA_ASSET_HOSTS))
      .filter(file => file && /\.mp4$/i.test(file.pathname));
    if (!videos.length) return [];
    return [{ name: 'NASA Image and Video Library', title: `${meta.name} (${meta.year})\nVideo NASA · derechos revisados en la ficha`, url: videos.at(-1).toString() }];
  }));
}

const EUROPEANA_OPEN_RIGHTS = /creativecommons\.org\/(?:publicdomain\/zero|publicdomain\/mark|licenses\/by(?:-sa)?\/\d|licenses\/by-nc(?:-sa)?\/\d)/i;
async function europeanaLookup(fetcher, meta, apiKey) {
  if (!apiKey || !meta?.name || !meta?.year) return [];
  const url = urlWith('https://api.europeana.eu/record/v2/search.json', {
    wskey: apiKey, query: `title:"${meta.name}"`, qf: 'TYPE:VIDEO', reusability: 'open', media: 'true', rows: '20'
  });
  const data = await getJson(fetcher, url);
  if (data?.success === false) throw new SyntaxError('Europeana informó un error de búsqueda');
  const records = objectRows(data?.totalResults === 0 && data.items == null ? [] : data?.items);
  return records.filter(record => exactTitle(record.title, meta.name)
    && yearOf(record.year || record.edmTimespanLabel) === String(meta.year)
    && (Array.isArray(record.rights) ? record.rights : [record.rights]).some(right => EUROPEANA_OPEN_RIGHTS.test(String(right || ''))))
    .flatMap(record => {
      const direct = safeHttps(first(record.edmIsShownBy));
      if (!direct || !/\.(?:mp4|webm|ogv|ogg)$/i.test(direct.pathname)) return [];
      return [{ name: 'Europeana', title: `${meta.name} (${meta.year})\nVideo · licencia abierta: ${first(record.rights)}`, url: direct.toString() }];
    }).slice(0, 3);
}

export async function getDiscoveryMediaStreams(fetcher, type, meta, selected = [], env = process.env) {
  if (type !== 'movie') return [];
  const jobs = [];
  if (selected.includes('nasa')) jobs.push(() => nasaLookup(fetcher, meta));
  if (selected.includes('europeana') && env.EUROPEANA_API_KEY) jobs.push(() => europeanaLookup(fetcher, meta, env.EUROPEANA_API_KEY));
  if (!jobs.length) return [];
  const task = () => collectResults(jobs.map(job => job()));
  const key = `${meta.name}:${meta.year}:${selected.filter(p => p === 'nasa' || p === 'europeana').sort().join(',')}:${Boolean(env.EUROPEANA_API_KEY)}`;
  return isLiveFetcher(fetcher) ? gate(key, task) : task();
}
