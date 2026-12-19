import { objectRows } from '../provider-support.js';
import {
  ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, consistentHash, magnetUri,
  parseSize, safeBytes, safeSeeders, sanitizeTrackers, urlWith
} from '../common.js';
import { validTpbApiUrl } from '../config.js';
import { json, magnetTrackerList } from './support.js';

const NON_VIDEO_CATEGORY = /(?:^|\s)(?:games?|music|audio|software|applications?|adult|xxx|porn|hentai|e-?books?|comics?|manga)(?:$|\s|\/)/i;

/**
 * Contrato de tpb-api/api: GET /torrents?keywords=…&page=…&sort=seeds.
 * El servidor puede devolver una lista JSON o un objeto con `results`/`torrents`.
 * Sólo se emiten filas con BTIH; un enlace `.torrent` sin hash no se descarga a ciegas.
 */
export function parseTpbResults(data) {
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : Array.isArray(data?.torrents)
        ? data.torrents
        : null;
  if (!rows) throw new SyntaxError('Formato de respuesta TPB inválido');
  const items = [];
  const seen = new Set();
  for (const entry of objectRows(rows)) {
    const name = String(entry?.title || entry?.name || '').replace(/\s+/g, ' ').trim().slice(0, 250);
    const rawMagnet = String(entry?.magnet_link || entry?.magnet || entry?.magnet_url || '');
    const declaredHash = entry?.info_hash || entry?.infohash || entry?.hash || '';
    const hash = consistentHash(rawMagnet, declaredHash);
    const category = `${entry?.category || ''} ${entry?.sub_category || ''}`;
    if (!name || !hash || seen.has(hash) || ADULT_RELEASE_TITLE.test(name) || NON_VIDEO_CATEGORY.test(category)) continue;
    seen.add(hash);
    const size = safeBytes(entry?.size_bytes ?? entry?.bytes) || parseSize(entry?.size);
    const seeders = safeSeeders(entry?.seeders ?? entry?.seeds);
    items.push({
      source: 'The Pirate Bay',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {})
    });
    if (items.length >= 100) break;
  }
  return items;
}

export async function queryTpb(fetcher, type, query, env = process.env) {
  const endpoint = validTpbApiUrl(env.TPB_API_URL);
  if (!endpoint) return [];
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const data = await json(fetcher, urlWith(endpoint, {
    keywords: search,
    page: '1',
    sort: 'seeds',
    // Los valores son los nombres que `TorrentViewSet` resolve en CATEGORIES.VIDEO.
    category: type === 'series' ? 'TV_SHOWS' : 'MOVIES'
  }), { headers: { Accept: 'application/json' } });
  return parseTpbResults(data);
}
