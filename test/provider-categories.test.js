import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import { queryBitsearch, querySolidTorrents } from '../addon/providers/general.js';

const hash = value => value.repeat(40);
const row = (value, category, subCategory) => ({
  infohash: hash(value),
  title: 'Example 2020 1080p',
  size: 2_000_000_000,
  seeders: 10,
  ...(category === undefined ? {} : { category }),
  ...(subCategory === undefined ? {} : { subCategory })
});
const jsonFetcher = payload => async () => Response.json(payload);
const rows = [
  row('a', 1, 2), // Other / Video
  row('b', 1, 1), // Other / Audio
  row('c', 1, 5), // Other / Program
  row('d', 2), // Movies
  row('e', 3, 1), // TV / Episode
  row('f', 4, 4), // Anime / Movie
  row('0', 4, 5), // Anime / Series or Season
  row('2', 5), // Software
  row('3', 6), // Games
  row('4', 7), // Music
  row('5', 10), // XXX
  row('6') // Sin categoría: se conserva el fallback de identidad.
];
const expectedMovie = [hash('a'), hash('d'), hash('f'), hash('6')];
const expectedSeries = [hash('a'), hash('e'), hash('0'), hash('6')];

test('SolidTorrents distingue películas, series, anime y categorías no audiovisuales', async () => {
  const payload = { success: true, results: rows };
  const movie = await querySolidTorrents(jsonFetcher(payload), 'Example 2020', 'movie');
  assert.deepEqual(movie.map(item => item.hash), expectedMovie);

  const series = await querySolidTorrents(jsonFetcher(payload), 'Example S01E02', 'series');
  assert.deepEqual(series.map(item => item.hash), expectedSeries);
});

test('Bitsearch aplica la taxonomía aunque el upstream devuelva otras categorías', async () => {
  const payload = { success: true, results: rows };
  const movie = await queryBitsearch(jsonFetcher(payload), 'movie', 'Example 2020');
  assert.deepEqual(movie.map(item => item.hash), expectedMovie);

  const series = await queryBitsearch(jsonFetcher(payload), 'series', 'Example S01E02');
  assert.deepEqual(series.map(item => item.hash), expectedSeries);
});

test('SolidTorrents no pierde el episodio de categoría TV ni deja entrar un programa', async () => {
  const validHash = hash('a');
  const programHash = hash('b');
  const fetcher = async raw => {
    const url = new URL(String(raw));
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return Response.json({ meta: { name: 'Breaking Bad', year: 2008, genres: ['Drama'] } });
    }
    if (url.hostname === 'solidtorrents.eu') {
      return Response.json({ success: true, results: [
        {
          infohash: validHash,
          title: 'www.UIndex.org - Breaking Bad S01E02 Bit by a Dead Bee 1080p NF WEB-DL DDP5 1 H 264-playWEB',
          size: 2_447_480_789,
          category: 3,
          subCategory: 1,
          seeders: 444
        },
        {
          infohash: programHash,
          title: 'Breaking Bad S01E02 1080p Program',
          size: 2_000_000_000,
          category: 1,
          subCategory: 5,
          seeders: 999
        }
      ] });
    }
    throw new Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt0903747:1:2', fetcher, {
    providers: ['solid'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.deepEqual(streams.map(stream => stream.infoHash), [validHash]);
});
