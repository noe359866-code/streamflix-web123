#!/usr/bin/env node
/** Sonda temporal: cuánto tardan las cachés de torrents y cómo se llaman los archivos de los packs. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { json, endpoints } from '../addon/providers/support.js';
import { packTraeTemporada } from '../addon/packs.js';
import { languagesOf, SPANISH_AUDIO } from '../addon/languages.js';
import { parseTorrent, selectVideoFile } from '../addon/torrent-file.js';
const out = [];
const casos = [['Los Simpson', 10, 5], ['Los Simpsons', 16, 3], ['Friends', 5, 3], ['How I Met Your Mother', 4, 8], ['La casa de papel', 1, 4], ['Aquí no hay quien viva', 2, 3], ['Narcos', 2, 3], ['Dexter', 4, 5], ['Prison Break', 1, 6]];
const CACHES = { it: h => `https://itorrents.net/torrent/${h}.torrent`, torrage: h => `https://torrage.info/download?h=${h}`, btcache: h => `https://btcache.me/torrent/${h}` };
for (const [titulo, season, episode] of casos) {
  const data = await json(runtimeFetch, endpoints.knaben, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `${titulo} temporada`, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 100, hide_unsafe: true, hide_xxx: true }) }).catch(() => ({}));
  const packs = (data.hits || []).filter(h => h.hash && packTraeTemporada(h.title, season) && languagesOf(h.title, titulo).some(l => SPANISH_AUDIO.has(l)));
  out.push(`## ${titulo} ${season}x${episode}: ${packs.length} packs de ${(data.hits || []).length}`);
  await Promise.all(packs.slice(0, 5).map(async p => {
    const l = [];
    await Promise.all(Object.entries(CACHES).map(async ([k, url]) => {
      const t = Date.now();
      try {
        const r = await fetch(url(p.hash.toUpperCase()), { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } });
        const b = Buffer.from(await r.arrayBuffer());
        let extra = '';
        if (b[0] === 100) try { const x = parseTorrent(b); const v = selectVideoFile(x, { type: 'series', season, episode }); const f = x.files || []; extra = ` hash${x.infoHash === p.hash.toLowerCase()} archivos ${f.length} elegido ${v ? v.fileIdx : 'NO'}\n      claves ${Object.keys(x)}\n` + f.slice(0, 5).concat(f.slice(Math.floor(f.length / 2), Math.floor(f.length / 2) + 5)).map(q => `      ${JSON.stringify(q).slice(0, 170)}`).join('\n'); } catch (e) { extra = ` parse: ${e.message}`; }
        l.push(`    ${k} ${r.status} ${b.length}B ${Date.now() - t}ms${extra}`);
      } catch (e) { l.push(`    ${k} ${e.name} ${String(e.cause?.code || '')} ${Date.now() - t}ms`); }
    }));
    out.push(`  ${p.seeders} ${p.hash.slice(0, 8)} ${p.title.slice(0, 100)}`, ...l);
  }));
}
writeFileSync('sonda.md', `Sonda temporal del buscador\n\n\`\`\`text\n${out.join('\n').slice(0, 60000)}\n\`\`\`\n`);
process.exit(0);
