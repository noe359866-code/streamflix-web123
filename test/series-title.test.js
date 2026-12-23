import test from 'node:test';
import assert from 'node:assert/strict';
import { aniosDe, otraSerie, otroAnio, pareceOtraSerie, otroPais } from '../addon/series-title.js';
import { selectStreams } from '../addon/stream-results.js';
import { loadTitleCandidates, parseWikidataSpanishTitles, queryBySpanishTitle } from '../addon/spanish.js';

// Nombres reales que el buscador enseñaba (o quitaba) por error.
const AJENOS = [
  ['Dragon Ball Super Beerus S01E01', 'Dragon Ball'], ['[Judas] Dragon Ball Super - Beerus - S01E01', 'Dragon Ball'],
  ['Fear the Walking Dead S03E02', 'The Walking Dead'], ['The Walking Dead Daryl Dixon S03E02', 'The Walking Dead'],
  ['Dark.Matter.2024.S02E01', 'Dark'], ['Doctor.Who.Confidential.S05E03', 'Doctor Who'], ['The Witcher S02E03 What Is Lost 2160p', 'Lost'],
  ['Marvel Studios Assembled S01E03 The Making of Loki', 'Loki'], ['Sleeper.Cell.S01E03.HDTV.XviD-LOKi.avi', 'Loki'], ['CSI: Miami S01E02', 'CSI']
];
const PROPIOS = [
  ['Dark.S02E01.1080p', 'Dark'], ['浴血黑帮.Peaky.Blinders.S03E01.中英字幕', 'Peaky Blinders'], ['办公室 美版 The Office US S03E04', 'The Office'],
  ['Shameless U.S. S04E02 My Oldest', 'Shameless'], ['Www UIndex org The Simpsons S10E05', 'The Simpsons'], ['www.UIndex.org    -    Loki S01E03', 'Loki'],
  ['The Office The Office Us S03e04', 'The Office'], ['La Casa de Papel (Money Heist) S02E04', 'La casa de papel'], ['Money Heist AKA La.Casa.de.Papel.S02E04', 'La casa de papel'],
  ['Тьма / Dark / S02E01', 'Dark'], ['Lost.FRENCH.S02E03', 'Lost'], ['Dark Saison 2 S02E01', 'Dark'], ['Juego de Tronos 8x06', 'Game of Thrones']
];

test('contener el título no basta para ser esa serie', () => {
  for (const [release, titulo] of AJENOS) assert.equal(pareceOtraSerie(release, titulo), true, release);
  for (const [release, titulo] of PROPIOS) assert.equal(pareceOtraSerie(release, titulo), false, release);
});

test('el año del release es el de la serie o el del episodio', () => {
  assert.equal(otroAnio('ONE PIECE 2023 S01E05 1080p', 'One Piece', 1999, 1999), true);
  assert.equal(otroAnio('Breaking.Bad.S05E14.2012', 'Breaking Bad', 2008, 2013), false);
  assert.equal(otroAnio('ONE PIECE 2023 S01E05', 'One Piece', 1999, 0), false, 'sin fecha del episodio no se sabe');
  assert.deepEqual(aniosDe('Show.S04e02.ITA-maurizio1992.1080p', 'Show'), []);
});

test('el buscador quita las otras series y respeta lo que comprobó el proveedor', () => {
  const item = (name, i, extra = {}) => ({ name, hash: String(i).repeat(40), source: 'Test', seeders: 5, ...extra });
  const meta = { name: 'One Piece', year: '1999-', videos: [{ season: 1, episode: 5, released: '1999-11-17T00:00:00Z' }] };
  const nombres = selectStreams([
    item('One Piece S01E05 1080p', 1), item('One Piece 2023 S01E05 1080p', 2), item('One Piece Fan Letter S01E05 1080p', 3),
    item('One Piece Edicion Rara S01E05 1080p', 4, { verified: true })
  ], { meta, type: 'series', season: 1, episode: 5, config: { qualities: ['1080p'], limit: 10 } }).map(stream => stream.infoHash[0]);
  assert.deepEqual(nombres.sort(), ['1', '4']);
});

const wikidata = { results: { bindings: [
  { original: { value: 'La casa de papel' }, titulo: { value: 'La casa de papel (serie de televisión)' } }, { titulo: { value: 'Q123' } }
] } };

test('si IMDb no da títulos, se piden a Wikidata', async () => {
  assert.deepEqual(parseWikidataSpanishTitles(wikidata), { originalTitle: 'La casa de papel', spanishTitles: [] });
  assert.deepEqual(parseWikidataSpanishTitles({}), { originalTitle: '', spanishTitles: [] });
  const pedidos = [];
  const fetcher = async url => {
    pedidos.push(new URL(url).hostname);
    return pedidos.length === 1 ? new Response('', { status: 202 }) : Response.json(wikidata);
  };
  assert.deepEqual(await loadTitleCandidates(fetcher, 'tt6468322', { name: 'Money Heist' }), ['Money Heist', 'La casa de papel']);
  assert.deepEqual(pedidos, ['www.imdb.com', 'query.wikidata.org']);
  // Sin ninguno de los dos se sigue con el título de la ficha.
  assert.deepEqual(await loadTitleCandidates(async () => { throw new Error('corte'); }, 'tt6468322', { name: 'Money Heist' }), ['Money Heist']);
});

test('busca con el título en español y solo acepta ese episodio', async () => {
  const fetcher = async url => (String(url).includes('wikidata') ? Response.json(wikidata) : new Response('', { status: 202 }));
  const consultas = [];
  const items = await queryBySpanishTitle(fetcher, { type: 'series', imdb: 'tt6468322', meta: { name: 'Money Heist' }, season: 2, episode: 4 }, async consulta => {
    consultas.push(consulta);
    return ['La casa de papel S02E04 1080p', 'La casa de papel S02E05 1080p', 'La casa de papel Corea S02E04', 'Otra S02E04'].map(name => ({ name }));
  });
  assert.deepEqual(consultas, ['La casa de papel S02E04']);
  assert.deepEqual(items, [{ name: 'La casa de papel S02E04 1080p', titulo: 'La casa de papel', verified: true }]);
  const peliculas = await queryBySpanishTitle(async url => (String(url).includes('wikidata') ? Response.json({ results: { bindings: [{ titulo: { value: 'El padrino' } }] } }) : new Response('', { status: 202 })),
    { type: 'movie', imdb: 'tt0068646', meta: { name: 'The Godfather', year: 1972 } }, async () => ['El Padrino 1972 1080p', 'Saga completa El Padrino (1972-1990)', 'El Padrino II 1974'].map(name => ({ name })));
  assert.deepEqual(peliculas.map(item => item.name), ['El Padrino 1972 1080p']);
  // Si el título es el mismo no se repite la búsqueda.
  await queryBySpanishTitle(fetcher, { type: 'series', imdb: 'tt6468322', meta: { name: 'La casa de papel' }, season: 2, episode: 4 }, async () => assert.fail('búsqueda de más'));
});

test('detrás de «web» solo vale un dato técnico', () => {
  for (const nombre of ['Dark.WEB.S01.1080p', 'Dark WEB-DL 1080p S01E01', 'Dark Web S01E01']) assert.equal(otraSerie(nombre, 'Dark'), false, nombre);
  assert.equal(otraSerie('Dark Web Exposed S02E01 1080p', 'Dark'), true);
  assert.equal(pareceOtraSerie('Dark Web Exposed S02E01 1080p', 'Dark'), true);
});

test('House M.D. y Dr. House son House', () => {
  for (const nombre of ['House M.D. S02E03 1080p', 'House.MD.S02E03', 'Dr. House S02E03 Castellano']) assert.equal(pareceOtraSerie(nombre, 'House'), false, nombre);
  for (const nombre of ['House of cards S02E03', 'Alpha house S02E03', 'House of lies S02E03']) assert.equal(pareceOtraSerie(nombre, 'House'), true, nombre);
});

test('el país pegado al título distingue dos versiones de una serie', () => {
  const EEUU = 'United States';
  assert.equal(otroPais('The.Office.UK.S01E01.1080p', 'The Office', EEUU), true);
  assert.equal(otroPais('The Office (US) S01E01', 'The Office', 'United Kingdom'), true);
  for (const [nombre, pais] of [['The.Office.US.S01E01', EEUU], ['The.Office.U.S.S01E01', EEUU], ['The.Office.S01E01.UK.BluRay', EEUU], ['The.Office.UK.S01E01', ''], ['The.Office.UK.S01E01', 'United Kingdom, United States']]) {
    assert.equal(otroPais(nombre, 'The Office', pais), false, nombre);
  }
  assert.equal(otroPais('The.Last.of.Us.S01E01', 'The Last of Us', 'Canada, United States'), false);
});
