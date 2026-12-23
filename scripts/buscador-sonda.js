#!/usr/bin/env node
/** Sonda temporal: el buscador de esta rama con títulos reales. Sin cookie y sin UMBRA. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { getStreams } from '../addon/index.js';
import { defaults, serverConfig, serverProviders } from '../addon/config.js';
import { episodeMatches, seasonNumbers } from '../addon/episodes.js';
import { fetchTorrentFile } from '../addon/umbra-aportar.js';
import { json } from '../addon/providers/support.js';

const casos = `series tt0096697 10 5|series tt0096697 16 3|series tt0108778 5 3|series tt0460649 4 8|series tt0411008 1 5|series tt0412142 2 3|series tt2707408 1 3|series tt0944947 8 6|series tt0903747 3 7|series tt0386676 3 5|series tt0898266 7 10|series tt0773262 4 5`.split('|').map(x => x.split(' '));
const out = [];
const fallan = [];
let pendiente = false;
for (const [type, imdb, s, e] of casos) {
  const id = type === 'series' ? `${imdb}:${s}:${e}` : imdb;
  for (const [modo, languages] of [['1ª', ['castellano', 'latino', 'espanol']], ['2ª', ['castellano', 'latino', 'espanol']]]) {
    let inicio = Date.now(); const ms = () => `${Date.now() - inicio} ms`;
    if (modo === '2ª' && !pendiente) continue;
    if (modo === '2ª') await new Promise(r => setTimeout(r, 30000));
    inicio = Date.now();
    const diagnostics = { errors: [], webItems: [] };
    try {
      await getStreams(type, id, runtimeFetch, { ...serverConfig(process.env), providers: serverProviders(process.env), languages, limit: 30, qualities: ['2160p', '1080p', '720p', 'other'], sort: 'seeders', debrid: [], hlsProviders: [] }, diagnostics);
    } catch (error) { out.push(`## ${id} ${modo}: ERROR ${error.message}`); continue; }
    fallan.push(...diagnostics.errors.map(x => `${x.source}:${x.code || x.error?.code || x.status || String(x.message || x.error?.message || '').slice(0, 40)}`));
    pendiente = diagnostics.pendiente === true;
    const items = diagnostics.webItems;
    const mal = type === 'series' ? items.filter(i => !episodeMatches(i.name, s, e) && !Number.isInteger(i.fileIdx)) : [];
    out.push(`## ${id} ${modo}: ${items.length} · episodio dudoso ${mal.length} · ${ms()} · pendiente ${pendiente} · packs ${items.filter(i => Number.isInteger(i.fileIdx)).length}`);
    for (const i of [...new Set([...mal.slice(0, 5), ...items.slice(0, 12)])]) out.push(`${mal.includes(i) ? '?? ' : ''}${i.quality} ${Math.round((i.sizeBytes || 0) / 1e6)}MB ${i.seeders} [${(i.languages || []).map(l => l.id)}] ${i.source} ${Number.isInteger(i.fileIdx) ? `#${i.fileIdx} ` : ''}| ${i.name.slice(0, 110)}`);
  }
}
out.push(`fallan: ${[...new Set(fallan)].join(' ')}`);
writeFileSync('sonda.md', `Sonda temporal del buscador\n\n\`\`\`text\n${out.join('\n').slice(0, 64000)}\n\`\`\`\n`);
process.exit(0);
