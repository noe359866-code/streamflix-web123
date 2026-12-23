#!/usr/bin/env node
/** Temporal: episodios que encuentran `main` y la rama. Solo busca; no toca UMBRA. */
import { runtimeFetch } from '../addon/compat.js';
import { searchWebTorrents } from '../addon/web-torrents.js';
import { episodesOf } from '../addon/umbra-release.js';
import { episodiosEstrenados, findTorrent } from './umbra-aportar-api.js';
const { searchWebTorrents: viejo } = await import(`${process.env.VIEJO}/addon/web-torrents.js`);
const T = [['Chernobyl', 'tt7366338', 1, 3], ['La casa de papel', 'tt6468322', 2, 4], ['Breaking Bad', 'tt0903747', 5, 14], ['The Simpsons', 'tt0096697', 10, 5], ['Friends', 'tt0108778', 9, 24], ['Grey', 'tt0413573', 16, 12], ['One Piece', 'tt0388629', 1, 5],
  ['Naruto Shippuden', 'tt0988824', 1, 20], ['Pasion de gavilanes', 'tt0381798', 1, 120], ['El senor de los cielos', 'tt2963338', 1, 30], ['Rebelde', 'tt0428168', 1, 101], ['La que se avecina', 'tt0997145', 12, 3], ['Game of Thrones', 'tt0944947', 8, 6], ['Dragon Ball', 'tt0088509', 1, 60]];
const lineas = [];
for (const [nombre, imdbId, season, episode] of T) {
  const buscar = async fn => { try { const d = JSON.parse((await fn({ imdbId, type: 'series', season, episode }, runtimeFetch, { env: {}, languages: ['latino', 'castellano', 'espanol'] })).body); return (d.torrents || []).map(t => t.name); } catch (e) { return [`ERROR ${e.message.slice(0, 60)}`]; } };
  let total = '?';
  try { total = (await episodiosEstrenados(runtimeFetch, imdbId)).length; } catch (e) { total = e.message; }
  const a = await buscar(viejo); const b = await buscar(searchWebTorrents);
  const nuevos = b.filter(n => !a.includes(n)); const perdidos = a.filter(n => !b.includes(n));
  const mal = b.filter(n => { const l = episodesOf(n); return l.length && !l.some(e => e.season === season && e.episode === episode); });
  let elegido = '';
  try { elegido = (await findTorrent(runtimeFetch, { UMBRA_TITULO: nombre, UMBRA_IMDB: imdbId, UMBRA_TIPO: 'series', UMBRA_TEMPORADA: String(season), UMBRA_EPISODIO: String(episode), UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '2160p,1080p,720p' })).torrent.name; } catch (e) { elegido = `NO: ${e.message.slice(0, 80)}`; }
  lineas.push(`${nombre} ${season}x${episode} (${total} ep.): antes ${a.length}, ahora ${b.length} | elegido: ${elegido.slice(0, 90)}${nuevos.length ? ` | nuevos: ${nuevos.slice(0, 4).map(n => n.slice(0, 80)).join(' ; ')}` : ''}${perdidos.length ? ` | perdidos: ${perdidos.slice(0, 4).map(n => n.slice(0, 80)).join(' ; ')}` : ''}${mal.length ? ` | MAL: ${mal.slice(0, 3).join(' ; ')}` : ''}`);
}
for (let i = 0; i < lineas.length; i += 5) console.log(`::notice title=Episodios ${i}::${lineas.slice(i, i + 5).join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
