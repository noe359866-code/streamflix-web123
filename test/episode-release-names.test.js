import test from 'node:test';
import assert from 'node:assert/strict';
import { absoluteEpisodeOf, bareEpisodesOf, episodesOf } from '../addon/umbra-release.js';
import { episodeMatches, seasonNumbers } from '../addon/episodes.js';
import { matches } from '../addon/common.js';

// Archivo → episodios que contiene. Vacío: no lo dice, y no se inventa.
const ARCHIVOS = [
  ['Serie.S01E100.mkv', '1x100'],
  ['One.Piece.S01E1085.1080p.mkv', '1x1085'],
  ['One Piece 1x1085.mkv', '1x1085'],
  ['Serie.S20E1001.mkv', '20x1001'],
  ['Serie S2024E05.mkv', '2024x5'],
  ['Serie [HDTV][Cap.1001].mkv', '10x1'],
  ['Serie [Cap.101_103].mkv', '1x1,1x2,1x3'],
  ['Serie [Cap.1010-1012].mkv', '10x10,10x11,10x12'],
  ['Serie Temporada 1 Capitulo 5.mkv', '1x5'],
  ['Serie - Temporada 3 - Episodio 12.mkv', '3x12'],
  ['Serie 2ª Temporada Capitulo 7.mkv', '2x7'],
  ['Serie 2da temporada cap 7.mkv', '2x7'],
  ['Serie Primera Temporada Cap 3.mkv', '1x3'],
  ['Serie Season 2 Episode 10.mkv', '2x10'],
  ['Serie 2nd Season - 05.mkv', '2x5'],
  ['Serie.S01.E02.mkv', '1x2'],
  ['Serie S01 E02.mkv', '1x2'],
  ['Serie S1 E2.mkv', '1x2'],
  ['Serie s01_e02.mkv', '1x2'],
  ['Serie.T1.C05.mkv', '1x5'],
  ['Serie T01C05.mkv', '1x5'],
  ['Serie T1 Cap 5.mkv', '1x5'],
  ['Serie T2E05.mkv', '2x5'],
  ['Serie [1x05].mkv', '1x5'],
  ['Serie 01x05.mkv', '1x5'],
  ['Serie/Season 01/Serie - 05.mkv', '1x5'],
  ['Serie/Temporada 1/Capitulo 105.mkv', '1x5'],
  ['Serie/Temporada 1/Capítulo 05.mkv', '1x5'],
  ['Serie/T2/E05.mkv', '2x5'],
  ['Serie/Temp. 3/3x05 Titulo.mkv', '3x5'],
  ['Serie/S02/05 - Titulo.mkv', '2x5'],
  ['Serie/Temporada 1/01 Piloto.mkv', '1x1'],
  ['Serie/Temporada 1/Serie 105.mkv', '1x5'],
  ['Serie/Temporada 12/1205.mkv', '12x5'],
  ['Serie.S01E01-02.mkv', '1x1,1x2'],
  ['Serie.S01E01.E02.mkv', '1x1,1x2'],
  ['Serie 1x01-02.mkv', '1x1,1x2'],
  ['Serie 1x01 y 1x02.mkv', '1x1,1x2'],
  ['Serie 1x01-1x03.mkv', '1x1,1x2,1x3'],
  ['Serie.S01E01.S01E02.mkv', '1x1,1x2'],
  ['Serie S01E01 & E02.mkv', '1x1,1x2'],
  ['Serie 1x01x02.mkv', '1x1,1x2'],
  ['Serie S01E01+E02.mkv', '1x1,1x2'],
  ['Serie S01E01 a E03.mkv', '1x1,1x2,1x3'],
  ['Serie S01E05v2.mkv', '1x5'],
  ['Serie S00E01 Especial.mkv', '0x1'],
  ['Serie.S01E05.10bit.mkv', '1x5'],
  ['Serie.S01E05-720p.mkv', '1x5'],
  ['Serie.S01E01-2160p.mkv', '1x1'],
  ['Serie 1x05 10 dias.mkv', '1x5'],
  ['Serie Miniserie 1de4.mkv', ''],
  ['Peli.2023.1080p.mkv', ''],
  ['Serie.1280x720.mkv', ''],
  ['Serie S01E05 (2x05 USA).mkv', '1x5'],
  ['Serie [S01.E05].mkv', '1x5'],
  ['Serie S01EP05.mkv', '1x5'],
  ['Serie S01 Ep.05.mkv', '1x5'],
  ['Serie S01 - 05.mkv', '1x5'],
  ['Serie S1 - E05.mkv', '1x5'],
  ['Serie Season 1 Ep 5.mkv', '1x5'],
  ['Serie.2019.S03E07.mkv', '3x7'],
  ['24 S01E05.mkv', '1x5'],
  ['Serie S01/Serie.E05.mkv', '1x5'],
  ['Serie S01/E05-E06.mkv', '1x5,1x6'],
  ['Serie S01/05-06.mkv', '1x5,1x6'],
  ['Serie/Temporada 2/2x01 - Capitulo 1.mkv', '2x1'],
  ['Serie Libro 2 Capitulo 5.mkv', '']
];
// Archivo → número corrido, sin temporada.
const ABSOLUTOS = [
  ['Anime - 05.mkv', 5],
  ['[Subs] One Piece - 1085 [1080p].mkv', 1085],
  ['Capitulo 85.mkv', 85],
  ['Novela Cap 120.mkv', 120],
  ['Novela - Capítulo 120.mkv', 120],
  ['Novela Capitulo 1200.mkv', 1200],
  ['Anime EP05.mkv', 5],
  ['Anime Ep. 05.mkv', 5],
  ['Anime #05.mkv', 5],
  ['Peli (2001).mkv', null],
  ['Anime 1080p.mkv', null],
  ['Mob Psycho 100.mkv', null],
  ['Anime - 05v2 [1080p].mkv', 5],
  ['Anime [05].mkv', 5],
  ['Anime - 1080p.mkv', null],
  ['Anime - 2020.mkv', null],
  ['Anime.E05.mkv', 5],
  ['Capitulo.05.mkv', 5]
];
// ¿El release es ese episodio (temporada, episodio)?
const RELEASES = [
  ['One Piece S01E1085 1080p', 1, 1085, true],
  ['One.Piece.1x1085', 1, 1085, true],
  ['One Piece S21E1085', 21, 1085, true],
  ['One Piece Capitulo 1085', 1, 1085, true],
  ['Serie T2 Cap 5', 1, 5, false],
  ['Serie [Cap.120]', 1, 120, false],
  ['Novela Capitulo 120', 1, 120, true],
  ['Serie S01E05-06', 1, 5, false],
  ['One Piece 1x1085-1090', 1, 1085, false],
  ['Serie S01E100 1080p', 1, 100, true],
  ['Serie [Cap.1001]', 10, 1, true],
  ['Serie T01E05', 1, 5, true],
  ['Serie T1 Cap 5', 1, 5, true],
  ['Serie T01C05', 1, 5, true],
  ['Serie Temporada 1 Capitulo 5', 1, 5, true],
  ['Serie 1ª Temporada Cap 05', 1, 5, true],
  ['Serie 2da temporada cap 7', 2, 7, true],
  ['Serie Primera Temporada Cap 3', 1, 3, true],
  ['Serie Segunda Temporada Capitulo 3', 2, 3, true],
  ['Serie Segunda Temporada Capitulo 3', 1, 3, false],
  ['Serie S01 E02', 1, 2, true],
  ['Serie S01EP05', 1, 5, true],
  ['Serie S01 Ep05', 1, 5, true],
  ['Serie S01E05v2', 1, 5, true],
  ['Serie S01E05 720p', 1, 5, true],
  ['Serie S01E05-720p', 1, 5, true],
  ['Serie S01E05-2160p', 1, 5, true],
  ['Serie S01E05.10bit', 1, 5, true],
  // El código de producción no es un rango de episodios.
  ['The Simpsons - s10e05 - 5F19 Cuando se anhela una estrella.avi', 10, 5, true],
  ['The Simpsons - s01e05 - 7G05 El General Bart.avi', 1, 5, true],
  ['Serie S01E05 - 08', 1, 5, false],
  ['Serie S01E05-08v2', 1, 5, false],
  ['Serie S01E05 [2x05]', 1, 5, false],
  ['Serie S02E05', 1, 5, false],
  ['Serie S01E15', 1, 5, false],
  ['Serie S01E05 Parte 2', 1, 5, true],
  ['Serie Miniserie 2 de 4', 1, 2, true],
  ['Serie 1x05 al 1x08', 1, 5, false]
];

test('lee temporada y episodio como los escribe cada web', () => {
  for (const [ruta, esperado] of ARCHIVOS) assert.equal(episodesOf(ruta).map(({ season, episode }) => `${season}x${episode}`).join(','), esperado, ruta);
  for (const [ruta, esperado] of ABSOLUTOS) assert.equal(absoluteEpisodeOf(ruta), esperado, ruta);
});

test('un release solo sirve para el episodio que dice', () => {
  for (const [nombre, temporada, episodio, esperado] of RELEASES) assert.equal(episodeMatches(nombre, temporada, episodio), esperado, `${nombre} ¿${temporada}x${episodio}?`);
  assert.deepEqual(['Serie 2da temporada', 'Serie Séptima Temporada', 'Serie 3rd Season', 'Serie T4'].map(nombre => seasonNumbers(nombre)[0]), [2, 7, 3, 4]);
});

test('el buscador acepta los episodios escritos a la española', () => {
  assert.equal(matches('Serie', 'Serie Temporada 2 Capitulo 5 1080p', 'series', 2, 5), true);
  assert.equal(matches('Serie', 'Serie [HDTV][Cap.205]', 'series', 2, 5), true);
  assert.equal(matches('Serie', 'Serie T02C05 Latino', 'series', 2, 5), true);
  assert.equal(matches('Serie', 'Serie S01E1085', 'series', 1, 1085), true);
  assert.equal(matches('Serie', 'Serie 1080p', 'series', 1, 1), false);
});

test('un número suelto solo cuenta si cada archivo del pack tiene el suyo', () => {
  const leer = (...rutas) => [...bareEpisodesOf(rutas).values()];
  assert.deepEqual(leer('One Piece 1085 [1080p].mkv', 'One Piece 1086 [1080p].mkv'), [1085, 1086]);
  assert.deepEqual(leer('A/01.mkv', 'A/02 Titulo.mkv'), [1, 2]);
  assert.deepEqual(leer('Mini 1de4.mkv', 'Mini 2de4.mkv'), [1, 2]);
  assert.deepEqual(leer('Station 19.mkv'), [], 'un solo archivo: puede ser el título');
  assert.deepEqual(leer('Station 19.720p.mkv', 'Station 19.1080p.mkv'), []);
  assert.deepEqual(leer('01.mkv', 'extra.mkv'), []);
});
