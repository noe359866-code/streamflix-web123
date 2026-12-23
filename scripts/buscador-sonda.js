#!/usr/bin/env node
/** Sonda temporal: por qué los packs en español no salen. Sin cookie y sin UMBRA. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { json, endpoints } from '../addon/providers/support.js';
import { loadTitleCandidates } from '../addon/spanish.js';
import { packTraeTemporada, queryPacksEnEspanol } from '../addon/packs.js';
import { pareceOtraSerie } from '../addon/series-title.js';
import { languagesOf } from '../addon/languages.js';
const out = [];
const casos = [['tt0096697', 'The Simpsons', 10, 5], ['tt0096697', 'The Simpsons', 16, 3], ['tt0108778', 'Friends', 5, 3], ['tt0460649', 'How I Met Your Mother', 4, 8]];
for (const [imdb, name, season, episode] of casos) {
  const t0 = Date.now(); const ms = () => Date.now() - t0;
  const fetcher = async (url, o) => {
    const ini = Date.now(); const corto = String(url).slice(0, 90);
    try { const r = await runtimeFetch(url, o); out.push(`  ${ms()} ${corto} → ${r.status} (${Date.now() - ini})`); return r; } catch (e) { out.push(`  ${ms()} ${corto} → ${e.name} ${String(e.message).slice(0, 60)} (${Date.now() - ini})`); throw e; }
  };
  out.push(`## ${name} ${season}x${episode}`);
  const titulos = await loadTitleCandidates(fetcher, imdb, { name });
  out.push(`  títulos: ${JSON.stringify(titulos)} ${ms()}`);
  const buscar = async query => {
    const data = await json(fetcher, endpoints.knaben, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 100, hide_unsafe: true, hide_xxx: true }) });
    const hits = (data.hits || []).map(t => ({ name: t.title, hash: t.hash, seeders: t.seeders, size: t.bytes }));
    out.push(`  «${query}»: ${hits.length}`);
    for (const h of hits.slice(0, 14)) out.push(`    ${h.seeders} ${h.hash ? 'h' : 'SIN'} T${packTraeTemporada(h.name, season)} O${titulos.map(x => pareceOtraSerie(h.name, x) ? 1 : 0)} [${languagesOf(h.name, titulos[0])}] ${String(h.name).slice(0, 110)}`);
    return hits;
  };
  try { const r = await queryPacksEnEspanol(fetcher, { imdb, meta: { name }, season, episode }, buscar); out.push(`  RESULTADO ${r.length} ${ms()} ${JSON.stringify(r.map(x => [x.name, x.fileIdx, x.size]))}`); } catch (e) { out.push(`  ERROR ${e.message}`); }
}
writeFileSync('sonda.md', `Sonda temporal del buscador\n\n\`\`\`text\n${out.join('\n').slice(0, 60000)}\n\`\`\`\n`);
process.exit(0);
