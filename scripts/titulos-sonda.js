#!/usr/bin/env node
/** Temporal: `main` contra la rama, solo resultados en español. Solo busca. */
import { runtimeFetch } from '../addon/compat.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
const { searchWebTorrents: viejo } = await import(`${process.env.VIEJO}/addon/web-torrents.js`);
const T = [['tt6468322', 2, 4], ['tt0944947', 8, 6], ['tt0944947', 1, 1], ['tt0096697', 10, 5], ['tt7134908', 1, 3], ['tt1520211', 3, 2], ['tt5753856', 2, 1], ['tt0413573', 16, 12], ['tt4574334', 1, 2], ['tt0386676', 3, 4], ['tt0903747', 5, 14], ['tt3322312', 1, 2],
  ['tt0068646'], ['tt0111161'], ['tt0317248'], ['tt0457430'], ['tt2084970'], ['tt0102926'], ['tt0120382'], ['tt0088247']];
const lineas = [];
for (const [imdbId, season, episode] of T) {
  const input = { imdbId, type: season ? 'series' : 'movie', season, episode };
  const buscar = async fn => { const t0 = Date.now(); try { const d = JSON.parse((await fn(input, runtimeFetch, { env: {}, languages: ['latino', 'castellano', 'espanol'] })).body); return { n: (d.torrents || []).map(t => t.name), w: d.work?.name, s: Math.round((Date.now() - t0) / 1000) }; } catch (e) { return { n: [], w: e.message, s: 0 }; } };
  globalThis.AJENOS = new Set();
  const a = await buscar(viejo); const b = await buscar(searchWebTorrents);
  const mas = b.n.filter(n => !a.n.includes(n)); const menos = a.n.filter(n => !b.n.includes(n));
  lineas.push(`${b.w} ${season ? `${season}x${episode}` : ''}: ${a.n.length} (${a.s}s) -> ${b.n.length} (${b.s}s) | MAS: ${mas.slice(0, 5).map(n => n.slice(0, 75)).join(' ; ')} | MENOS: ${menos.slice(0, 5).map(n => n.slice(0, 70)).join(' ; ')} | FUERA ${globalThis.AJENOS.size}`);
}
for (let i = 0; i < lineas.length; i += 2) console.log(`::notice title=Titulos ${i}::${lineas.slice(i, i + 2).join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
