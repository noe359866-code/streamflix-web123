#!/usr/bin/env node
/** Prueba real, sin UMBRA: qué torrent elige el buscador con y sin RemuxDB. */
import { runtimeFetch } from '../addon/compat.js';
import { crearConsultorAudio } from '../addon/umbra-audio.js';
import { findTorrent } from './umbra-aportar-api.js';

const TITULOS = [['The Holdovers', 'tt14849194'], ['Verity', '', '2026'], ['Backrooms', '', '2026'], ['Krampus', 'tt3850590'], ['Hershey', 'tt17055444'], ['Fjord', 'tt35410859'],
  ['Narnia', 'tt0363771'], ['Deadpool & Wolverine', 'tt6263850'], ['Harry Potter 1', 'tt0241527'], ['Disclosure Day', '', '2026'], ['Breaking Bad', 'tt0903747', '', 'series']];
const audio = crearConsultorAudio({ fetcher: runtimeFetch, env: { UMBRA_REMUXDB: '1' } });
const lineas = [];
for (const [titulo, imdb, anio = '', tipo = 'movie'] of TITULOS) {
  const env = { UMBRA_TITULO: titulo, UMBRA_IMDB: imdb, UMBRA_ANIO: anio, UMBRA_TIPO: tipo, UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '2160p,1080p,720p', UMBRA_MIN_SEEDERS: '5', UMBRA_PERMITIR_SIN_IDIOMA: '0' };
  for (const [modo, consultor] of [['sin', null], ['con', audio]]) {
    const inicio = Date.now();
    let texto;
    try {
      const { torrent } = await findTorrent(runtimeFetch, env, undefined, consultor);
      texto = `${torrent.name.slice(0, 110)} [${torrent.languages.map(item => item.id || item.label).join(',')}] seeds=${torrent.seeders} segun=${torrent.audioSegun || 'nombre'}`;
    } catch (error) { texto = `${error.motivo || 'ERROR'}: ${error.message.slice(0, 160)}`; }
    lineas.push(`${titulo} ${modo} ${Math.round((Date.now() - inicio) / 1000)}s: ${texto}`);
  }
}
lineas.push(JSON.stringify(audio.resumen()));
console.log(`::notice title=Buscador::${lineas.join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
