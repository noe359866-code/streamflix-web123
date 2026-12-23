#!/usr/bin/env node
/** Sonda temporal: cuánto tardan las cachés de torrents y cómo se llaman los archivos de los packs. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { json, endpoints } from '../addon/providers/support.js';
import { packTraeTemporada } from '../addon/packs.js';
import { languagesOf, SPANISH_AUDIO } from '../addon/languages.js';
import { parseTorrent, selectVideoFile } from '../addon/torrent-file.js';
const out = [];
const r = await fetch('https://itorrents.net/torrent/BD758FD7256C3847F97952B90D61129D2E28AAAA.torrent', { signal: AbortSignal.timeout(40000), headers: { 'User-Agent': 'Mozilla/5.0' } });
const x = parseTorrent(Buffer.from(await r.arrayBuffer()));
out.push(x.name, ...x.files.filter(f => /(?:s10|10x|season 1|season 09|e05|e23)/i.test(f.path)).map(f => JSON.stringify(f)));
writeFileSync('sonda.md', `Sonda temporal del buscador\n\n\`\`\`text\n${out.join('\n').slice(0, 60000)}\n\`\`\`\n`);
process.exit(0);
