import { endpoints, json } from './support.js';

// xREL indexa releases de la escena y P2P con su IMDb asociado (`ext_info.uris`)
// y ofrece API JSON sin clave. Como srrDB, no publica magnets: sirve sólo como
// validador complementario — cubre P2P, que srrDB (sólo scene) no indexa. La
// búsqueda es por texto; cada resultado se filtra por el IMDb pedido antes de
// usar su `dirname` como release verificado. Nunca se descarta nada por no
// coincidir y la consulta va cacheada/moderada por `xrelGate`.
const MAX_XREL_RELEASES = 200;
const IMDB_ID_RE = /^tt\d{7,8}$/i;

function xrelRows(data) {
  const scene = Array.isArray(data?.results) ? data.results : [];
  const p2p = Array.isArray(data?.p2p_results) ? data.p2p_results : [];
  return [...scene, ...p2p];
}

/** `dirname` de los releases cuyo `ext_info` apunta al IMDb pedido, deduplicados y acotados. */
export function parseXrelSearch(data, imdb) {
  const target = String(imdb || '').trim().toLowerCase();
  if (!IMDB_ID_RE.test(target)) return [];
  const names = [];
  const seen = new Set();
  for (const row of xrelRows(data)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const uris = Array.isArray(row.ext_info?.uris) ? row.ext_info.uris : [];
    if (!uris.some(uri => String(uri).trim().toLowerCase() === `imdb:${target}`)) continue;
    const name = String(row.dirname || '').replace(/\s+/g, ' ').trim().slice(0, 512);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
    if (names.length >= MAX_XREL_RELEASES) break;
  }
  return names;
}

/** Releases de xREL (scene + P2P) para el título buscado, filtrados por IMDb. */
export async function queryXrelReleases(fetcher, { name, year, imdb } = {}) {
  const id = String(imdb || '').trim();
  if (!IMDB_ID_RE.test(id)) return [];
  const q = [name, year].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!q) return [];
  const params = new URLSearchParams({ q, scene: '1', p2p: '1', limit: '100' });
  const data = await json(fetcher, `${endpoints.xrel}/search/releases.json?${params}`);
  return parseXrelSearch(data, id);
}
