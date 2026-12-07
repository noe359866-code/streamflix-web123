import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPlatformCache, getPlatformCatalog, platformCatalogs } from '../addon/platforms.js';

const env = { TMDB_API_KEY: 'test-key' };
const response = body => ({ ok: true, json: async () => body });

test('platform manifest uses each selected region and generates movie/series catalogs from TMDb', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async url => {
    requested.push(String(url));
    return response({ results: String(url).includes('/movie?')
      ? [{ provider_id: 8, provider_name: 'Netflix' }, { provider_id: 337, provider_name: 'Disney Plus' }]
      : [{ provider_id: 8, provider_name: 'Netflix' }] });
  };
  const catalogs = await platformCatalogs('NI', fetcher, env);
  assert.deepEqual(catalogs.map(catalog => [catalog.type, catalog.id, catalog.name]), [
    ['movie', 'watch_movie_337', 'Disney Plus · Películas'],
    ['movie', 'watch_movie_8', 'Netflix · Películas'],
    ['series', 'watch_series_8', 'Netflix · Series']
  ]);
  assert.ok(requested.every(url => url.includes('watch_region=NI')));
});

test('platform catalog uses TMDb discovery, maps to IMDb ids for Stremio streams, and pages results', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes('/discover/movie?')) {
      assert.match(value, /with_watch_providers=8/);
      assert.match(value, /watch_region=MX/);
      assert.match(value, /page=2/);
      return response({ results: [
        { id: 42, title: 'Película', poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', release_date: '2024-01-02', overview: 'Sinopsis' },
        { id: 43, title: 'Sin IMDb', release_date: '2023-01-01' }
      ] });
    }
    if (value.includes('/movie/42/external_ids')) return response({ imdb_id: 'tt1234567' });
    return response({ imdb_id: null });
  };
  const metas = await getPlatformCatalog('movie', '8', 'MX', 20, fetcher, env);
  assert.equal(metas.length, 1);
  assert.deepEqual(metas[0], {
    id: 'tt1234567', type: 'movie', name: 'Película',
    poster: 'https://image.tmdb.org/t/p/w500/poster.jpg',
    background: 'https://image.tmdb.org/t/p/w780/backdrop.jpg',
    releaseInfo: '2024', description: 'Sinopsis'
  });
  assert.equal(requested.length, 3);
});

test('invalid region and missing TMDb credentials return no platform catalog data', async () => {
  clearPlatformCache();
  assert.deepEqual(await platformCatalogs('../', async () => { throw new Error('should not fetch'); }, env), []);
  assert.deepEqual(await platformCatalogs('NI', async () => { throw new Error('should not fetch'); }, {}), []);
});
