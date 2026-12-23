#!/usr/bin/env node
/** Sonda temporal: el buscador de esta rama con títulos reales. Sin cookie y sin UMBRA. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { getStreams } from '../addon/index.js';
import { defaults, serverConfig, serverProviders } from '../addon/config.js';
import { episodeMatches, seasonNumbers } from '../addon/episodes.js';
import { fetchTorrentFile } from '../addon/umbra-aportar.js';
import { json } from '../addon/providers/support.js';

const casos = `series tt0096697 10 5|series tt0096697 38 11|series tt0413573 16 12|series tt0903747 3 7|series tt0944947 8 6|series tt0108778 5 3|series tt6468322 1 4|series tt11280740 1 2|series tt0898266 7 10|series tt0460649 4 8|series tt0386676 3 5|series tt4574334 2 3|movie tt0317248|movie tt0111161|movie tt0109830|movie tt0118799|movie tt2380307`.split('|').map(x => x.split(' '));
const out = [];
for (const [type, imdb, s, e] of casos) {
  const id = type === 'series' ? `${imdb}:${s}:${e}` : imdb;
  for (const [modo, languages] of [['todo', defaults.languages], ['es', ['castellano', 'latino', 'espanol']]]) {
    const diagnostics = { errors: [], webItems: [] };
    try {
      await getStreams(type, id, runtimeFetch, { ...serverConfig(process.env), providers: serverProviders(process.env), languages, limit: 30, qualities: ['2160p', '1080p', '720p', 'other'], sort: 'seeders', debrid: [], hlsProviders: [] }, diagnostics);
    } catch (error) { out.push(`## ${id} ${modo}: ERROR ${error.message}`); continue; }
    const items = diagnostics.webItems;
    const mal = type === 'series' ? items.filter(i => !episodeMatches(i.name, s, e) && !Number.isInteger(i.fileIdx)) : [];
    out.push(`## ${id} ${modo}: ${items.length} · episodio dudoso ${mal.length} · srrdb ${JSON.stringify(diagnostics.srrdb)} ${JSON.stringify(diagnostics.xrel)} · fallos ${diagnostics.errors.length}`);
    for (const i of [...new Set([...mal.slice(0, 5), ...items.slice(0, modo === 'es' ? 12 : 8)])]) out.push(`${mal.includes(i) ? '?? ' : ''}${i.quality} ${Math.round((i.sizeBytes || 0) / 1e6)}MB ${i.seeders} [${(i.languages || []).map(l => l.id)}] ${i.source} | ${i.name.slice(0, 110)}`);
  }
}
const packs = `los simpson temporada 10|the simpsons s10 latino|the simpsons s10 spanish|anatomia de grey temporada 16|grey's anatomy s16 castellano|breaking bad temporada 3|breaking bad s03 castellano|breaking bad s03 latino|friends temporada 5|friends s05 castellano|friends s05 latino|juego de tronos temporada 8|la casa de papel temporada 1|the big bang theory temporada 7|the office s03 latino|stranger things s02 latino|stranger things s02 castellano`.split('|');
const vistos = new Map();
for (const query of packs) {
  try {
    const data = await json(runtimeFetch, 'https://api.knaben.org/v1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 50, hide_unsafe: true, hide_xxx: true }) });
    out.push(`# KNABEN «${query}»: ${data.hits?.length}`);
    for (const h of (data.hits || []).slice(0, 7)) {
      out.push(`  ${h.seeders} ${Math.round(h.bytes / 1e6)}MB T${seasonNumbers(h.title)} | ${h.title.slice(0, 120)}`);
      if (h.hash && vistos.size < 14) vistos.set(h.hash.toLowerCase(), h.title);
    }
  } catch (error) { out.push(`# KNABEN «${query}»: ${error.message}`); }
}
for (const [hash, titulo] of vistos) {
  try { const t = await fetchTorrentFile(runtimeFetch, hash, { timeoutMs: 8000 }); out.push(`TORRENT sí ${t.source} ${titulo.slice(0, 60)}`); } catch (error) { out.push(`TORRENT no ${titulo.slice(0, 40)} ${error.message.slice(-160)}`); }
}
writeFileSync('sonda.md', `Sonda temporal del buscador\n\n\`\`\`text\n${out.join('\n').slice(0, 64000)}\n\`\`\`\n`);
process.exit(0);
