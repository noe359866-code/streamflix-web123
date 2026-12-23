#!/usr/bin/env node
/** Temporal: qué releases descarta el buscador por ser de otra serie. Solo busca. */
import { runtimeFetch } from '../addon/compat.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
const T = [['tt7366338', 1, 3], ['tt6468322', 2, 4], ['tt0903747', 5, 14], ['tt0096697', 10, 5], ['tt0108778', 9, 24], ['tt0413573', 16, 12], ['tt0388629', 1, 5], ['tt0988824', 1, 20], ['tt0944947', 8, 6], ['tt0088509', 1, 1], ['tt0214341', 1, 5],
  ['tt1520211', 3, 2], ['tt3322312', 1, 2], ['tt5753856', 2, 1], ['tt9140554', 1, 3], ['tt3581920', 1, 3], ['tt0386676', 3, 4], ['tt0411008', 2, 3], ['tt1586680', 4, 2], ['tt0436992', 5, 3], ['tt0247082', 5, 3], ['tt2442560', 3, 1], ['tt0407362', 1, 3], ['tt11280740', 1, 2]];
const lineas = [];
for (const [imdbId, season, episode] of T) {
  globalThis.AJENOS = new Set();
  let d = {};
  try { d = JSON.parse((await searchWebTorrents({ imdbId, type: 'series', season, episode }, runtimeFetch, { env: {} })).body); } catch (e) { d = { error: e.message }; }
  lineas.push(`${d.work?.name || imdbId} ${season}x${episode}: quedan ${d.torrents?.length ?? d.error}, fuera ${globalThis.AJENOS.size}: ${[...globalThis.AJENOS].map(n => n.slice(0, 60)).slice(0, 14).join(' ; ')}`);
}
for (let i = 0; i < lineas.length; i += 3) console.log(`::notice title=Titulos ${i}::${lineas.slice(i, i + 3).join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
