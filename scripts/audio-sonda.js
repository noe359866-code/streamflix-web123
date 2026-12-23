#!/usr/bin/env node
/** Prueba real, sin UMBRA: qué torrent elige el buscador con y sin RemuxDB. */
import { runtimeFetch } from '../addon/compat.js';
import { crearConsultorAudio } from '../addon/umbra-audio.js';
import { deducirOrigen } from '../addon/umbra-release.js';
import { findTorrent } from './umbra-aportar-api.js';

const TITULOS = [['Breaking Bad', 'tt0903747', 'series'], ['The Holdovers', 'tt14849194'], ['Interstellar', 'tt0816692'], ['Shawshank', 'tt0111161'], ['The Godfather', 'tt0068646'],
  ['The Dark Knight', 'tt0468569'], ['Inception', 'tt1375666'], ['Oppenheimer', 'tt15398776'], ['Dune 2', 'tt15239678'], ['Barbie', 'tt1517268'], ['Joker', 'tt7286456'], ['Parasite', 'tt6751668'],
  ['Coco', 'tt2380307'], ['Toy Story', 'tt0114709'], ['Gladiator', 'tt0172495'], ['Avatar', 'tt0499549'], ['Titanic', 'tt0120338'], ['The Matrix', 'tt0133093'], ['Rocky', 'tt0075148'], ['The Batman', 'tt1877830'],
  ['Stranger Things', 'tt4574334', 'series'], ['The Last of Us', 'tt3581920', 'series'], ['Chernobyl', 'tt7366338', 'series'], ['Game of Thrones', 'tt0944947', 'series'], ['Dark', 'tt5753856', 'series']];
const audio = crearConsultorAudio({ fetcher: runtimeFetch, env: { UMBRA_REMUXDB: '1' } });
const lineas = [];
for (const [titulo, imdb, tipo = 'movie'] of TITULOS) {
  const env = { UMBRA_TITULO: titulo, UMBRA_IMDB: imdb, UMBRA_TIPO: tipo, UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '2160p,1080p,720p', UMBRA_MIN_SEEDERS: '5', UMBRA_PERMITIR_SIN_IDIOMA: '0' };
  for (const [modo, consultor] of [['sin', null], ['con', audio]]) {
    const inicio = Date.now();
    let texto;
    try {
      const { torrent } = await findTorrent(runtimeFetch, env, undefined, consultor);
      texto = `${torrent.name.slice(0, 75)} [${torrent.languages.map(item => item.id || item.label).join(',')}] origen=${deducirOrigen([], torrent.name) || '-'} segun=${torrent.audioSegun || 'nombre'}`;
    } catch (error) { texto = `${error.motivo || 'ERROR'}: ${error.message.slice(0, 90)}`; }
    lineas.push(`${titulo} ${modo} ${Math.round((Date.now() - inicio) / 1000)}s: ${texto}`);
  }
}
lineas.push(JSON.stringify(audio.resumen()));
console.log(`::notice title=Buscador::${lineas.join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
