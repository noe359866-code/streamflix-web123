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
      ? [
          { provider_id: 8, provider_name: 'Netflix' },
          { provider_id: 337, provider_name: 'Disney Plus' },
          { provider_id: 555, provider_name: 'No principal' },
          { provider_id: 9, provider_name: 'Prime Video' }
        ]
      : [{ provider_id: 8, provider_name: 'Netflix' }] });
  };
  const catalogs = await platformCatalogs('NI', fetcher, env);
  assert.deepEqual(catalogs.map(catalog => [catalog.type, catalog.id, catalog.name]), [
    ['movie', 'watch_movie_8', 'Netflix · Películas'],
    ['movie', 'watch_movie_9', 'Prime Video · Películas'],
    ['movie', 'watch_movie_337', 'Disney Plus · Películas'],
    ['series', 'watch_series_8', 'Netflix · Series']
  ]);
  assert.ok(requested.every(url => url.includes('watch_region=NI')));
});

test('platform catalogs map IMDb IDs and keep skip pages continuous for See all', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes('/discover/movie?')) {
      assert.match(value, /with_watch_providers=8/);
      assert.match(value, /watch_region=MX/);
      const page = Number(new URL(value).searchParams.get('page'));
      const start = (page - 1) * 20 + 1;
      return response({ total_pages: 2, results: Array.from({ length: 20 }, (_, index) => ({
        id: start + index,
        title: `Película ${start + index}`,
        ...(start + index === 1 ? { poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', release_date: '2024-01-02', overview: 'Sinopsis' } : {})
      })) });
    }
    const tmdbId = Number(new URL(value).pathname.split('/')[3]);
    return response({ imdb_id: `tt${String(tmdbId).padStart(7, '0')}` });
  };
  const metas = await getPlatformCatalog('movie', '8', 'MX', 20, fetcher, env);
  assert.equal(metas.length, 20);
  assert.equal(metas[0].id, 'tt0000021');
  assert.equal(metas.at(-1).id, 'tt0000040');
  assert.equal(metas[0].type, 'movie');
  assert.equal(requested.filter(url => url.includes('/discover/movie?')).length, 2);
  const cachedFirstPage = await getPlatformCatalog('movie', '8', 'MX', 0, fetcher, env);
  assert.equal(cachedFirstPage[0].id, 'tt0000001');
  assert.equal(cachedFirstPage[0].poster, 'https://image.tmdb.org/t/p/w500/poster.jpg');
  assert.equal(cachedFirstPage[0].background, 'https://image.tmdb.org/t/p/w780/backdrop.jpg');
  assert.equal(cachedFirstPage[0].releaseInfo, '2024');
  assert.equal(cachedFirstPage[0].description, 'Sinopsis');
  // Las fichas de TMDb sin póster propio deben traer el de MetaHub: nunca una tarjeta vacía.
  assert.equal(cachedFirstPage[1].poster, 'https://images.metahub.space/poster/medium/tt0000002/img');
  assert.equal(cachedFirstPage[1].background, 'https://images.metahub.space/background/medium/tt0000002/img');
});

test('platform catalog scans ahead to fill a 20-result page when TMDb entries lack IMDb IDs', async () => {
  clearPlatformCache();
  const discoverPages = [];
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('/discover/movie?')) {
      const page = Number(new URL(value).searchParams.get('page'));
      discoverPages.push(page);
      if (page === 1) return response({ total_pages: 2, results: [
        { id: 1, title: 'Con IMDb' },
        { id: 2, title: 'Sin IMDb' }
      ] });
      return response({ total_pages: 2, results: Array.from({ length: 20 }, (_, i) => ({ id: i + 3, title: `Resultado ${i + 1}` })) });
    }
    const tmdbId = Number(new URL(value).pathname.split('/')[3]);
    return response({ imdb_id: tmdbId === 1 ? 'tt0000001' : tmdbId === 2 ? null : `tt${String(tmdbId).padStart(7, '0')}` });
  };
  const metas = await getPlatformCatalog('movie', 8, 'NI', 0, fetcher, env);
  assert.equal(metas.length, 20);
  assert.deepEqual(discoverPages, [1, 2]);
  assert.equal(metas[0].id, 'tt0000001');
  assert.equal(metas[1].id, 'tt0000003');
});

test('invalid region and missing TMDb credentials return no platform catalog data', async () => {
  clearPlatformCache();
  assert.deepEqual(await platformCatalogs('../', async () => { throw new Error('should not fetch'); }, env), []);
  assert.deepEqual(await platformCatalogs('NI', async () => { throw new Error('should not fetch'); }, {}), []);
});
