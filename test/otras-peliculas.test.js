import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languagesOf } from '../addon/languages.js';
import { esOtraPelicula, otrasPeliculasDe, puedeSerOtra, titulosAjenos } from '../addon/otras-peliculas.js';
import { esPackDePeliculas, noEsLaPelicula } from '../addon/release-sanity.js';
import { sources } from '../addon/sources.js';
import { selectStreams } from '../addon/stream-results.js';
import { selectVideoFile } from '../addon/torrent-file.js';

const GB = 1024 ** 3;
const MATRIX = [
  { id: 'tt0133093', name: 'The Matrix', releaseInfo: '1999' },
  { id: 'tt0234215', name: 'The Matrix Reloaded', releaseInfo: '2003' },
  { id: 'tt0242653', name: 'The Matrix Revolutions', releaseInfo: '2003' },
  { id: 'tt9000001', name: 'The Matrix: The Movie Special', releaseInfo: '1999' },
  { id: 'tt9000002', name: 'The Matrix Extended', releaseInfo: '2005' },
  { id: 'tt9000003', name: 'Matrix', releaseInfo: '1993' }
];
const PEDIDA = { imdb: 'tt0133093', titulo: 'The Matrix', anio: 1999 };
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

test('las secuelas son otra película; una edición o un extra del mismo año, no', () => {
  const ajenos = titulosAjenos(MATRIX, PEDIDA);
  assert.deepEqual(ajenos, ['the matrix reloaded', 'the matrix revolutions']);
  assert.equal(esOtraPelicula('The.Matrix.Reloaded.1080p.BluRay.x264', ajenos), true);
  for (const nombre of ['The Matrix 1999 1080p', 'The Matrix Extended Cut 1080p', 'The Matrix Remastered']) assert.equal(esOtraPelicula(nombre, ajenos), false, nombre);
  // «Matrix Reloaded» pedida por su título no se descarta a sí misma.
  assert.deepEqual(titulosAjenos(MATRIX, { imdb: 'tt0234215', titulo: 'The Matrix Reloaded', anio: 2003 }), []);
});

test('solo se pregunta por las secuelas si algún nombre es dudoso', async () => {
  assert.equal(puedeSerOtra('The Matrix Reloaded 1080p', 'The Matrix'), true);
  for (const nombre of ['The Matrix 1999 1080p', 'The.Matrix.1080p.BluRay', 'The Matrix', 'Otra cosa']) assert.equal(puedeSerOtra(nombre, 'The Matrix'), false, nombre);
  assert.deepEqual(await otrasPeliculasDe(async () => { throw new Error('caída'); }, { name: 'The Matrix', year: '1999' }, 'tt0133093'), []);
  const pedir = async nombre => {
    let busquedas = 0;
    const fetcher = async url => {
      if (String(url).includes('/search=')) { busquedas += 1; return json({ metas: MATRIX }); }
      if (String(url).startsWith('https://torrents-csv.com/')) return json({ torrents: [{ name: nombre, infohash: 'a'.repeat(40), size_bytes: 8 * GB, seeders: 9 }] });
      throw new Error(`no esperada: ${url}`);
    };
    const config = { providers: ['torrentscsv'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10, srrdb: false };
    const streams = await sources(fetcher, 'movie', 'tt0133093', { name: 'The Matrix', year: '1999' }, null, null, config);
    return [streams.length, busquedas];
  };
  assert.deepEqual(await pedir('The Matrix 1999 1080p'), [1, 0]);
  assert.deepEqual(await pedir('The Matrix Reloaded 1080p'), [0, 1]);
});

test('un pack de películas no se ofrece como una de ellas', () => {
  for (const nombre of ['The Matrix Trilogy 1080p', 'The Matrix 1-4 Pack 1999-2021 1080p', 'The Matrix Collection 2160p', 'The Matrix 1 2 3 1080p']) assert.equal(esPackDePeliculas(nombre, 'The Matrix'), true, nombre);
  for (const nombre of ['The Matrix 1999 1080p', 'The Matrix 1999 Criterion Collection 1080p', 'The Matrix 1080p']) assert.equal(esPackDePeliculas(nombre, 'The Matrix'), false, nombre);
  const nombres = extra => {
    const collect = [];
    selectStreams([{ name: 'The Matrix Trilogy 1080p', hash: 'b'.repeat(40), size: 30 * GB, seeders: 9, source: 'X', ...extra }],
      { meta: { name: 'The Matrix', year: '1999' }, type: 'movie', config: { qualities: ['1080p'], languages: ['unknown'], limit: 5, sort: 'seeders' }, collect });
    return collect.length;
  };
  assert.equal(nombres({}), 0);
  assert.equal(nombres({ fileIdx: 2 }), 1, 'si se sabe cuál es su archivo, vale');
});

test('dentro de una saga se elige la película del año pedido o ninguna', () => {
  const saga = (...archivos) => ({ name: 'Matrix', isMultiFile: true, files: archivos.map(([path, length], index) => ({ index, path, length })) });
  const trilogia = saga(['Matrix (1999).mkv', 8 * GB], ['Matrix Reloaded (2003).mkv', 12 * GB]);
  assert.equal(selectVideoFile(trilogia, { type: 'movie', year: '1999' }).fileIdx, 0);
  assert.equal(selectVideoFile(trilogia, { type: 'movie', year: '2021' }), null);
  assert.equal(selectVideoFile(trilogia, { type: 'movie' }), null);
  // Un extra pequeño de otro año o una resolución no la convierten en saga.
  assert.equal(selectVideoFile(saga(['Matrix (1999).mkv', 8 * GB], ['Entrevista 2009.mkv', GB / 4]), { type: 'movie' }).fileIdx, 0);
  assert.equal(selectVideoFile(saga(['Matrix 1999.mkv', 8 * GB], ['Matrix 1920x1080.mkv', 9 * GB]), { type: 'movie' }).fileIdx, 1);
  assert.equal(selectVideoFile(saga(['BDMV/STREAM/00800.m2ts', 30 * GB], ['BDMV/STREAM/00001.m2ts', GB / 9]), { type: 'movie' }).fileIdx, 0);
});

test('«Full-Cast» es el reparto de un audiolibro, no el castellano', () => {
  const audiolibro = 'Harry Potter and the Sorcerer’s Stone (Full-Cast Edition) EAC3+Atmos 6ch';
  for (const nombre of [audiolibro, 'X (Full Cast Commentary)', 'X (Original Cast Recording)']) assert.equal(languagesOf(nombre).includes('castellano'), false, nombre);
  for (const nombre of ['X [Cast] 1080p', 'X 1080p Dual-Cast']) assert.equal(languagesOf(nombre).includes('castellano'), true, nombre);
  assert.equal(noEsLaPelicula(audiolibro, 2.8 * GB, 'Harry Potter and the Sorcerer’s Stone', '152 min'), true);
});

test('sources acepta el release localizado si el título en español viene resuelto en la ficha', async () => {
  const fetcher = async url => {
    if (String(url).startsWith('https://torrents-csv.com/')) return json({ torrents: [
      { name: 'Duna.2021.2160p.WEB-DL.Latino.mkv', infohash: 'f'.repeat(40), size_bytes: 20 * GB, seeders: 5 },
      { name: 'Duna.Parte.Dos.2024.1080p.WEB-DL.Castellano.mkv', infohash: '9'.repeat(40), size_bytes: 20 * GB, seeders: 99 }
    ] });
    throw new Error(`no esperada: ${url}`);
  };
  const config = { providers: ['torrentscsv'], qualities: ['2160p', '1080p'], languages: ['latino', 'castellano'], sort: 'seeders', limit: 10, srrdb: false };
  const streams = await sources(fetcher, 'movie', 'tt1160419', { name: 'Dune', year: 2021, titleAliases: ['Duna'] }, null, null, config);
  assert.deepEqual(streams.map(s => s.infoHash), ['f'.repeat(40)]);
});
