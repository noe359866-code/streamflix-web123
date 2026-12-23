#!/usr/bin/env node
/** Temporal: compara el detector de `main` con el de la rama sobre nombres reales. */
import { runtimeFetch } from '../addon/compat.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
import { languagesOf } from '../addon/languages.js';
import { languagesOf as viejo } from '../addon/languages-main.js';
const T = [['tt0111161', 'movie'], ['tt0068646', 'movie'], ['tt0468569', 'movie'], ['tt1375666', 'movie'], ['tt15398776', 'movie'], ['tt15239678', 'movie'], ['tt2380307', 'movie'], ['tt0317740', 'movie'], ['tt8847712', 'movie'], ['tt0162222', 'movie'], ['tt0088763', 'movie'],
  ['tt0810819', 'movie'], ['tt14849194', 'movie'], ['tt3850590', 'movie'], ['tt6263850', 'movie'], ['tt0903747', 'series'], ['tt4574334', 'series'], ['tt3581920', 'series'], ['tt6468322', 'series'], ['tt7366338', 'series']];
const vistos = new Map();
for (const [imdbId, type] of T) {
  try {
    const { body } = await searchWebTorrents({ imdbId, type, ...(type === 'series' ? { season: 1, episode: 1 } : {}) }, runtimeFetch, { env: {}, languages: [] });
    const datos = JSON.parse(body);
    for (const item of datos.torrents || []) vistos.set(item.name, datos.work?.name || '');
  } catch (error) { console.log(imdbId, error.message); }
}
const cambios = [];
for (const [nombre, titulo] of vistos) {
  const a = viejo(nombre, titulo).join('+'); const b = languagesOf(nombre, titulo).join('+');
  if (a !== b) cambios.push(`${nombre.slice(0, 130)} | ${a} > ${b}`);
}
// Sin idioma y con algo que huele a español: lo que aún se escapa.
const escapan = [...vistos].filter(([n, t]) => languagesOf(n, t)[0] === 'unknown' && /lat|cast|esp|spa|dual|cinecalidad|mx/i.test(n.replace(t, ''))).map(([n]) => n.slice(0, 120));
const avisar = (titulo, lineas) => { for (let i = 0; i < Math.min(lineas.length, 90); i += 30) console.log(`::notice title=${titulo} ${i}::${lineas.slice(i, i + 30).join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`); };
avisar(`Cambios ${cambios.length} de ${vistos.size}`, cambios);
avisar(`Escapan ${escapan.length}`, escapan);
