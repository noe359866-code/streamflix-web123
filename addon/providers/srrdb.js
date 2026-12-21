import { normalize } from '../common.js';
import { objectRows } from '../provider-support.js';
import { endpoints, json } from './support.js';

// srrDB indexa releases de la escena con su IMDb asociado, pero no publica
// magnets, hashes ni seeders: no puede ser una fuente de streams. Se usa sólo
// como validador: un candidato cuyo nombre coincide con un release srrDB del
// IMDb pedido queda marcado `verified` aunque el título localizado de Cinemeta
// no encaje con el nombre de escena en inglés. Nunca descarta lo que no
// coincide (la cobertura scene en inglés es parcial) y su API pide no hacer
// scraping, así que la consulta va cacheada y moderada por `srrdbGate`.
const MAX_SRRDB_RELEASES = 200;
// Un nombre scene corto («Up.2009» normalizado) dentro de otro título es fácil
// de colar por accidente: la coincidencia por contención exige longitud mínima.
const MIN_CONTAINMENT_LENGTH = 12;

/** Dígitos IMDb que acepta srrDB (`tt0295297` → `0295297`); `null` si no aplica. */
export function srrdbImdbDigits(imdb) {
  const match = /^tt(\d{7,8})$/i.exec(String(imdb || '').trim());
  return match ? match[1] : null;
}

/** Nombres de release de una respuesta de `/v1/search/…`, deduplicados y acotados. */
export function parseSrrdbSearch(data) {
  const names = [];
  const seen = new Set();
  for (const row of objectRows(data?.results, MAX_SRRDB_RELEASES)) {
    const name = String(row.release || '').replace(/\s+/g, ' ').trim().slice(0, 512);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
    if (names.length >= MAX_SRRDB_RELEASES) break;
  }
  return names;
}

/** Releases scene del IMDb pedido, los más recientes primero (página única). */
export async function querySrrdbReleases(fetcher, imdb) {
  const digits = srrdbImdbDigits(imdb);
  if (!digits) return [];
  const data = await json(fetcher, `${endpoints.srrdb}/search/imdb:${digits}/order:date-desc`);
  return parseSrrdbSearch(data);
}

/**
 * Marca `verified` (sin mutar el objeto, que puede venir de la caché de un
 * proveedor) a los candidatos cuyo nombre normalizado coincide con un release
 * srrDB o lo contiene como bloque completo, p. ej. tras un prefijo `[TGx]`.
 * Devuelve cuántos candidatos quedaron validados.
 */
export function markSrrdbVerified(candidates, releaseNames) {
  const exact = new Set();
  const contained = [];
  for (const name of Array.isArray(releaseNames) ? releaseNames : []) {
    const norm = normalize(name);
    if (!norm || exact.has(norm)) continue;
    exact.add(norm);
    if (norm.length >= MIN_CONTAINMENT_LENGTH) contained.push(norm);
  }
  if (!exact.size || !Array.isArray(candidates)) return 0;
  let matched = 0;
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || item.verified) continue;
    const norm = normalize(item.name);
    if (!norm) continue;
    let hit = exact.has(norm);
    if (!hit && contained.length) {
      const padded = ` ${norm} `;
      hit = contained.some(rel => padded.includes(` ${rel} `));
    }
    if (hit) {
      candidates[i] = { ...item, verified: true };
      matched++;
    }
  }
  return matched;
}
