import { createHash } from 'node:crypto';
import { collectResults, objectRows, requireArray } from './provider-support.js';
import { isLiveFetcher } from './compat.js';
import { assertCompleteResponse, fetchUpstream } from './request.js';
import { budgetMs } from './errors.js';
import { isPublicHttpUrl } from './destinations.js';
import { createRequestGate, normalize, urlWith } from './common.js';

const gate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 1000 });
const first = value => Array.isArray(value) ? value[0] : value;
const exactTitle = (value, title) => normalize(first(value)) === normalize(title);
const yearOf = value => String(first(value) || '').match(/(?:19|20)\d{2}/)?.[0];
const cleanInline = value => String(value || '').replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const escapeLucenePhrase = value => cleanInline(value).replace(/[\\"]/g, '\\$&').slice(0, 120);

// Además de HTTPS sin credenciales (y allowlist cuando aplica), exige destino público:
// un registro externo nunca puede apuntar a loopback, RFC1918, link-local o `.local`.
const safeHttps = (raw, hosts) => {
  try {
    const url = new URL(String(first(raw) || '').trim());
    if (url.protocol !== 'https:' || !isPublicHttpUrl(url)) return null;
    if (hosts && !hosts.includes(url.hostname.replace(/^\[|\]$/g, '').toLowerCase())) return null;
    return url;
  } catch { return null; }
};
async function getJson(fetcher, url) {
  const response = await fetchUpstream(fetcher, url, { signal: AbortSignal.timeout(Math.max(1, budgetMs(8000))), headers: { Accept: 'application/json' } });
  assertCompleteResponse(response, 'Media API');
  return response.json();
}

const NASA_ASSET_HOSTS = ['images-assets.nasa.gov'];
function nasaHasThirdPartyRights(description = '') {
  return /third[- ]party|copyright(?:ed)?\s+(?:by|courtesy of)|used with permission|not for (?:commercial|public)|permission (?:is )?required|usage restrictions/i.test(String(description));
}
function preferNasaVideo(a, b) {
  const score = file => (/~orig\.mp4$/i.test(file.pathname) ? 3 : !/~(?:mobile|preview|low)\.mp4$/i.test(file.pathname) ? 2 : 1);
  return score(b) - score(a);
}
async function nasaLookup(fetcher, meta) {
  if (!meta?.name || !meta?.year) return [];
  const search = await getJson(fetcher, urlWith('https://images-api.nasa.gov/search', {
    q: String(meta.name).slice(0, 120), media_type: 'video', year_start: meta.year, year_end: meta.year, page_size: '20'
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
      .filter(file => file && /\.mp4$/i.test(file.pathname))
      .sort(preferNasaVideo);
    if (!videos.length) return [];
    return [{ name: 'NASA Image and Video Library', title: `${cleanInline(meta.name)} (${meta.year})\nVideo NASA · derechos revisados en la ficha`, url: videos[0].toString() }];
  }));
}

// Alineado con `reusability=open` de Europeana: CC0, Marca de Dominio Público, CC BY y CC BY-SA.
// Las variantes NC/ND pertenecen a reusabilidad limitada, no abierta.
const EUROPEANA_OPEN_RIGHTS = /creativecommons\.org\/(?:publicdomain\/(?:zero|mark)\/|licenses\/by(?:-sa)?\/\d)/i;
async function europeanaLookup(fetcher, meta, apiKey) {
  if (!apiKey || !meta?.name || !meta?.year) return [];
  const phrase = escapeLucenePhrase(meta.name);
  if (!phrase) return [];
  const url = urlWith('https://api.europeana.eu/record/v2/search.json', {
    wskey: apiKey, query: `title:"${phrase}"`, qf: 'TYPE:VIDEO', reusability: 'open', media: 'true', rows: '20'
  });
  const data = await getJson(fetcher, url);
  if (data?.success === false) throw new SyntaxError('Europeana informó un error de búsqueda');
  const records = objectRows(data?.totalResults === 0 && data.items == null ? [] : data?.items);
  return records.filter(record => exactTitle(record.title, meta.name)
    && yearOf(record.year || record.edmTimespanLabel) === String(meta.year)
    && (Array.isArray(record.rights) ? record.rights : [record.rights]).some(right => EUROPEANA_OPEN_RIGHTS.test(String(right || ''))))
    .flatMap(record => {
      const direct = safeHttps(record.edmIsShownBy);
      if (!direct || !/\.(?:mp4|webm|ogv|ogg)$/i.test(direct.pathname)) return [];
      const license = cleanInline(first(record.rights)).slice(0, 160);
      return [{ name: 'Europeana', title: `${cleanInline(meta.name)} (${meta.year})\nVideo · licencia abierta: ${license}`, url: direct.toString() }];
    }).slice(0, 3);
}

export async function getDiscoveryMediaStreams(fetcher, type, meta, selected = [], env = process.env) {
  if (type !== 'movie') return [];
  const apiKey = String(env.EUROPEANA_API_KEY || '').trim();
  const jobs = [];
  if (selected.includes('nasa')) jobs.push(() => nasaLookup(fetcher, meta));
  if (selected.includes('europeana') && apiKey) jobs.push(() => europeanaLookup(fetcher, meta, apiKey));
  if (!jobs.length) return [];
  const task = () => collectResults(jobs.map(job => job()));
  const keyFingerprint = apiKey ? createHash('sha256').update(apiKey).digest('hex').slice(0, 12) : 'none';
  const key = `${normalize(meta.name)}:${meta.year}:${selected.filter(p => p === 'nasa' || p === 'europeana').sort().join(',')}:${keyFingerprint}`;
  return isLiveFetcher(fetcher) ? gate(key, task) : task();
}
