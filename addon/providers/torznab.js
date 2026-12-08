import { feedItems } from '../feed.js';
import { requireRss } from '../provider-support.js';
import { fetchUpstream } from '../request.js';
import { hashOf, urlWith, xmlAttribute, xmlText } from '../common.js';
import { validTorznabUrl } from '../config.js';

export function parseTorznabItems(xml, sourceName = 'Torznab') {
  requireRss(xml);
  const items = [];
  for (const block of feedItems(xml)) {
    const attributes = [];
    for (const [, raw] of block.matchAll(/<(?:[\w.-]+:)?attr\b([^>]*)\/?>/gi)) {
      attributes.push({ name: xmlAttribute(raw, 'name').toLowerCase(), value: xmlAttribute(raw, 'value') });
    }
    const values = name => attributes.filter(attribute => attribute.name === name).map(attribute => attribute.value);
    const link = xmlText(block, 'link');
    const enclosure = block.match(/<enclosure\b([^>]*)\/?\s*>/i);
    const candidates = [link, enclosure && xmlAttribute(enclosure[1], 'url'), ...values('magneturl'), ...values('download')].filter(Boolean);
    const magnet = candidates.find(value => /^magnet:\?/i.test(value)) || '';
    const rawHash = values('infohash')[0] || values('hash')[0] || '';
    const hash = hashOf(rawHash.replace(/^urn:btih:/i, '')) || hashOf(magnet);
    const seeders = Number(values('seeders')[0] ?? xmlText(block, 'seeders'));
    const size = Number(xmlText(block, 'size') || values('size')[0]);
    const name = xmlText(block, 'title');
    if (!name || !hash) continue;
    items.push({ source: sourceName, name, hash, magnet: magnet || undefined, size, seeders, languages: values('language').map(language => `[${language}]`).join(' ') });
    if (items.length >= 100) break;
  }
  return items;
}

export async function fetchTorznab(fetcher, type, imdb, meta, season, episode, env = process.env) {
  const endpoint = validTorznabUrl(env.TORZNAB_URL);
  if (!endpoint) return [];
  const params = {
    t: type === 'series' ? 'tvsearch' : 'movie',
    q: meta.name,
    imdbid: imdb,
    limit: '100',
    offset: '0'
  };
  if (meta.year) params.year = String(meta.year);
  if (type === 'series') { params.season = String(season); params.ep = String(episode); }
  if (env.TORZNAB_API_KEY) params.apikey = env.TORZNAB_API_KEY;
  const response = await fetchUpstream(fetcher, urlWith(endpoint.toString(), params), {
    maxBytes: 2_000_000,
    allowPrivate: true, // Solo configuración del servidor; nunca un enlace dictado por una web.
    redirect: 'error', // No reenviar la clave a otro origen.
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8' }
  });
  if (!response.ok) throw new Error(`Torznab HTTP ${response.status}`);
  const xml = await response.text();
  if (typeof xml !== 'string' || xml.length > 2_000_000) throw new SyntaxError('Respuesta RSS inválida');
  return parseTorznabItems(xml);
}
