import test from 'node:test';
import assert from 'node:assert/strict';
import { getHomeCatalog } from '../addon/web-catalog.js';

const ENV = { TMDB_API_KEY: 'test-key' };

function tmdbMovie(id, extra = {}) {
  return {
    id,
    title: `Película ${id}`,
    vote_average: 7.4,
    release_date: '2026-12-25',
    poster_path: `/poster-${id}.jpg`,
    backdrop_path: `/backdrop-${id}.jpg`,
    overview: 'Sinopsis de prueba',
    ...extra
  };
}

function tmdbTv(id, extra = {}) {
  return {
    id,
    name: `Serie ${id}`,
    vote_average: 8.2,
    first_air_date: '2026-01-02',
    poster_path: `/poster-${id}.jpg`,
    backdrop_path: `/backdrop-${id}.jpg`,
    overview: 'Sinopsis de serie',
    ...extra
  };
}

function fakeFetcher() {
  return async rawUrl => {
    const url = new URL(String(rawUrl));
    let results;
    if (url.pathname.includes('/trending/')) {
      results = [
        tmdbMovie(101, { media_type: 'movie' }),
        tmdbTv(102, { media_type: 'tv' }),
        ...Array.from({ length: 18 }, (_, i) => tmdbMovie(200 + i, { media_type: 'movie' }))
      ];
    } else if (url.pathname.includes('/top_rated')) {
      results = Array.from({ length: 20 }, (_, i) => tmdbTv(300 + i));
    } else {
      results = Array.from({ length: 20 }, (_, i) => tmdbMovie(400 + i));
    }
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
}

test('getHomeCatalog normaliza TMDB: hero con las 5 primeras de tendencias y secciones de 20', async () => {
  const data = await getHomeCatalog({ fetcher: fakeFetcher(), env: ENV });

  assert.equal(data.hero.length, 5);
  assert.equal(data.hero[0].title, 'Película 101');
  assert.equal(data.hero[0].type, 'movie');
  assert.equal(data.hero[1].title, 'Serie 102');
  assert.equal(data.hero[1].type, 'tv');
  assert.equal(data.hero[1].date, '2026-01-02');

  assert.equal(data.sections.trending.length, 20);
  assert.equal(data.sections.popularMovies.length, 20);
  assert.equal(data.sections.topRatedTv.length, 20);
  assert.equal(data.sections.upcoming.length, 20);
  assert.equal(data.sections.topRatedTv[0].type, 'tv');
  assert.equal(data.sections.popularMovies[0].type, 'movie');
  assert.equal(data.sections.popularMovies[0].posterPath, '/poster-400.jpg');
  assert.match(data.sections.popularMovies[0].posterUrl, /openposterdb\.com\/[^/]+\/tmdb\/poster-default\/movie-400\.jpg/, 'póster principal desde OpenPosterDB');
  assert.match(data.sections.popularMovies[0].backdropUrl, /openposterdb\.com\/[^/]+\/tmdb\/backdrop-default\/movie-400\.jpg/, 'fondo principal desde OpenPosterDB');
  assert.match(data.sections.topRatedTv[0].posterUrl, /\/tmdb\/poster-default\/series-300\.jpg/, 'series: identidad TMDB en OpenPosterDB');
  assert.equal(data.sections.popularMovies[0].backdropPath, '/backdrop-400.jpg', 'ruta TMDB como respaldo');
  assert.equal(data.sections.popularMovies[0].rating, 7.4);
  assert.equal(data.sections.popularMovies[0].year, 2026);
});

test('sin credencial TMDB en el servidor rechaza con TMDB_NOT_CONFIGURED', async () => {
  await assert.rejects(
    () => getHomeCatalog({ fetcher: fakeFetcher(), env: {} }),
    error => error.code === 'TMDB_NOT_CONFIGURED' && error.status === 503
  );
});
