import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copiasFalsas, minutosDe, noEsLaPelicula } from '../addon/release-sanity.js';
import { selectStreams } from '../addon/stream-results.js';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test('minutosDe lee la duración de Cinemeta', () => {
  assert.deepEqual(['142 min', '2h 22min', '2h', '95', '', undefined, 'N/A'].map(minutosDe), [142, 142, 120, 95, 0, 0, 0]);
});

test('los libros y documentales que contienen el título no son la película', () => {
  // Nombres reales de la búsqueda de «Ciudad de Dios» (tt0317248).
  for (const [nombre, bytes] of [
    ['City of God (Penguin Classics) by St Augustine', 1_699_743],
    ['St. Augustine - The City of God (Penguin Classics)', 4 * MB],
    ['Saint Augustine - The City of God', 1.36 * GB],
    ['TTC - Books That Matter - The City of God', 3_083_426_575],
    ['S.J.A. Turney - Knights Templar 03 - City of God', 757 * MB],
    ['PBS Colonial House 3of8 City of God DVDRip', 700 * MB],
    ['City of God Audiobook Unabridged', 900 * MB],
    ['City of God (2002) Soundtrack MP3', 180 * MB]
  ]) assert.equal(noEsLaPelicula(nombre, bytes, 'City of God', '130 min'), true, nombre);
});

test('una copia de verdad se queda aunque lleve algo delante o no diga la calidad', () => {
  for (const [nombre, bytes, titulo = 'City of God'] of [
    ['City of God hard subbed avi', 860_793_062],
    ['City of God (DVO) EkArt.avi', 2_346_498_196],
    ['City of God', 1.4 * GB],
    ['The City of God', 1.4 * GB],
    ['[YTS] City of God', 1.4 * GB],
    ['www.descargas2020.com - City of God', 1.4 * GB],
    ['Ciudad de Dios - City of God 2002', 1.4 * GB],
    ['Cidade de Deus aka City of God 1080p BluRay FLAC', 9 * GB],
    ['Ciudad de Dios (City of God) Latino', 1.4 * GB],
    ['City of God 1080p', 0],
    ['City of God 1080p', 2000],
    ["Marvel's The Avengers", 2 * GB, 'The Avengers'],
    ['La vida es bella - Life Is Beautiful', 2 * GB, 'Life Is Beautiful'],
    ['The Lord of the Rings The Two Towers EXTENDED 1080p', 9 * GB, 'The Two Towers'],
    ['The Soundtrack 2020', 1.4 * GB, 'The Soundtrack']
  ]) assert.equal(noEsLaPelicula(nombre, bytes, titulo, '130 min'), false, nombre);
});

test('el tamaño se compara con la duración, y un corto puede pesar poco', () => {
  assert.equal(noEsLaPelicula('The Shawshank Redemption 1994 BDRip.720p DiAMOND', 58_227_425, 'The Shawshank Redemption', '142 min'), true);
  assert.equal(noEsLaPelicula('Piper 2016 1080p', 58_227_425, 'Piper', '6 min'), false);
  assert.equal(noEsLaPelicula('Amor eterno - City of God', GB, 'City of God', '130 min', 'latino'), false, 'la fuente dice su audio');
  assert.equal(noEsLaPelicula('Piper 2016 1080p', 58_227_425, 'Piper'), false, 'sin duración no se supone');
});

test('el mismo tamaño exacto en tres idiomas es una serie de falsos', () => {
  const con = (bytes, ...idiomas) => idiomas.map((idioma, i) => ({ infoHash: `${bytes}-${i}`, bytes, idiomas: [idioma] }));
  assert.equal(copiasFalsas(con(792_230_625, 'ingles', 'aleman', 'japones', 'unknown')).size, 4);
  assert.equal(copiasFalsas(con(792_230_625, 'ingles', 'ingles', 'aleman')).size, 0);
  assert.equal(copiasFalsas(con(1_503_238_554, 'ingles', 'aleman', 'japones')).size, 0, 'desde 1 GB los sitios redondean');
});

test('selectStreams quita libros y falsos, y respeta lo comprobado', () => {
  const item = (n, name, size, extra = {}) => ({ name, size, seeders: 100 - n, source: 'X', hash: String(n).padStart(40, 'a'), ...extra });
  const config = { qualities: ['2160p', '1080p', '720p', 'other'], languages: ['unknown', 'ingles', 'aleman', 'japones'], limit: 20, sort: 'seeders' };
  const nombres = (candidatos, meta) => {
    const collect = [];
    selectStreams(candidatos, { meta, type: 'movie', config, collect });
    return collect.map(({ name }) => name);
  };
  assert.deepEqual(nombres([
    item(1, 'The Shawshank Redemption 1994 (English) DVDRip', 792_230_625),
    item(2, 'The Shawshank Redemption 1994 German DVD x264', 792_230_625),
    item(3, 'The Shawshank Redemption 1994 [Japanese] DVDRip', 792_230_625),
    item(4, 'The Shawshank Redemption 1994 BDRip.720p', 58_227_425),
    item(5, 'The Shawshank Redemption 1994 1080p BluRay', 2 * GB)
  ], { name: 'The Shawshank Redemption', year: '1994', runtime: '142 min' }), ['The Shawshank Redemption 1994 1080p BluRay']);
  assert.deepEqual(nombres([
    item(1, 'Saint Augustine - The City of God', 1.36 * GB),
    item(2, 'City of God 1080p', 2 * GB),
    item(3, 'Fernando Meirelles - City of God', GB, { verified: true })
  ], { name: 'City of God', year: '2002', runtime: '130 min' }), ['City of God 1080p', 'Fernando Meirelles - City of God']);
});
