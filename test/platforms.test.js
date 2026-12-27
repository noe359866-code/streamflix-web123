import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPlatformCache, getPlatformCatalog, platformCatalogs, requestTmdb } from '../addon/platforms.js';

const env = { TMDB_API_KEY: 'test-key' };
const response = body => ({ ok: true, json: async () => body });

test('platform manifest uses each selected region and generates movie/series catalogs from TMDb', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async url => {
    requested.push(String(url));
    return response({ results: String(url).includes('/movie?')
      ? [
          { provider_id: 8, provider_name: 'Netflix', display_priority: 0, display_priorities: { NI: 1, MX: 4 } },
          { provider_id: 337, provider_name: 'Disney Plus', display_priorities: { NI: 3, MX: 1 } },
          { provider_id: 555, provider_name: 'Servicio regional', display_priorities: { NI: 0, MX: 3 } },
          { provider_id: 9, provider_name: 'Prime Video', display_priorities: { NI: 2, MX: 0 } }
        ]
      : [{ provider_id: 8, provider_name: 'Netflix' }] });
  };
  const catalogs = await platformCatalogs('NI', fetcher, env);
  assert.deepEqual(catalogs.map(catalog => [catalog.type, catalog.id, catalog.name]), [
    ['movie', 'watch_movie_555', 'Servicio regional · Películas'],
    ['movie', 'watch_movie_8', 'Netflix · Películas'],
    ['movie', 'watch_movie_9', 'Prime Video · Películas'],
    ['movie', 'watch_movie_337', 'Disney Plus · Películas'],
    ['series', 'watch_series_8', 'Netflix · Series']
  ]);
  assert.ok(requested.every(url => url.includes('watch_region=NI')));
  const mx = await platformCatalogs('MX', fetcher, env);
  assert.deepEqual(mx.filter(item => item.type === 'movie').map(item => item.id), ['watch_movie_9', 'watch_movie_337', 'watch_movie_555', 'watch_movie_8']);
});

test('platform catalogs map IMDb IDs and keep skip pages continuous for See all', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes('/watch/providers/')) return response({ results: [{ provider_id: 8, provider_name: 'Netflix' }] });
    if (value.includes('/discover/movie?')) {
      assert.match(value, /with_watch_providers=8/);
      assert.match(value, /watch_region=MX/);
      assert.equal(new URL(value).searchParams.get('sort_by'), 'popularity.desc');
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
  assert.equal(requested.filter(url => url.includes('/discover/movie?')).length, 1);
  const cachedFirstPage = await getPlatformCatalog('movie', '8', 'MX', 0, fetcher, env);
  assert.equal(cachedFirstPage[0].id, 'tt0000001');
  assert.equal(cachedFirstPage[0].tmdbId, 1);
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
    if (value.includes('/watch/providers/')) return response({ results: [{ provider_id: 8, provider_name: 'Netflix' }] });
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

test('una respuesta TMDb que no es JSON no se trata como catálogo vacío', async () => {
  clearPlatformCache();
  await assert.rejects(platformCatalogs('NI', async () => ({
    ok: true,
    json: async () => { throw new SyntaxError('Unexpected token <'); }
  }), env), SyntaxError);
});

test('invalid region is rejected and missing TMDb credentials report an error', async () => {
  clearPlatformCache();
  assert.deepEqual(await platformCatalogs('../', async () => { throw new Error('should not fetch'); }, env), []);
  await assert.rejects(platformCatalogs('NI', async () => { throw new Error('should not fetch'); }, {}), /credencial/);
});


test('TMDb failures are not cached and a partially mapped page is retried', async () => {
  clearPlatformCache();
  let fail = true;
  let discoverCalls = 0;
  const fetcher = async url => {
    const path = new URL(url).pathname;
    if (path.includes('/watch/providers/')) {
      if (fail) return { ok: false, status: 401 };
      return response({ results: [{ provider_id: 8, provider_name: 'Netflix' }] });
    }
    if (path.includes('/discover/')) {
      discoverCalls++;
      return response({ total_pages: 1, results: [{ id: 1, title: 'Uno' }, { id: 2, title: 'Dos' }] });
    }
    if (fail) return { ok: false, status: 429 };
    return response({ imdb_id: path.includes('/1/') ? 'tt0000001' : 'tt0000002' });
  };
  await assert.rejects(platformCatalogs('NI', fetcher, env), /401/);
  fail = false;
  assert.equal((await platformCatalogs('NI', fetcher, env)).length, 2);
  fail = true;
  await assert.rejects(getPlatformCatalog('movie', 8, 'NI', 0, fetcher, env), /429/);
  fail = false;
  const items = await getPlatformCatalog('movie', 8, 'NI', 0, fetcher, env);
  assert.deepEqual(items.map(item => item.id), ['tt0000001', 'tt0000002']);
  assert.equal(discoverCalls, 2);
});

test('read access token is sent as a bearer token without adding the API key to the URL', async () => {
  clearPlatformCache();
  const calls = [];
  await platformCatalogs('MX', async (url, options) => {
    calls.push([url, options]);
    return response({ results: [] });
  }, { TMDB_API_KEY: 'other-key', TMDB_READ_ACCESS_TOKEN: 'my-token' });
  assert.equal(calls.length, 2);
  for (const [url, options] of calls) {
    assert.equal(url.searchParams.has('api_key'), false);
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer my-token');
  }
});

const V3_KEY = '0123456789abcdef0123456789abcdef';
const V4_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.payloadpart.signaturepart';

test('credenciales intercambiadas se clasifican por su forma: la v3 va como api_key y el JWT como Bearer', async () => {
  clearPlatformCache();
  const onlyV3InTokenSlot = [];
  await requestTmdb('/movie/popular', async (url, options) => {
    onlyV3InTokenSlot.push([url, options]);
    return response({ results: [] });
  }, { TMDB_READ_ACCESS_TOKEN: V3_KEY });
  assert.equal(onlyV3InTokenSlot.length, 1);
  assert.equal(onlyV3InTokenSlot[0][0].searchParams.get('api_key'), V3_KEY);
  assert.equal(new Headers(onlyV3InTokenSlot[0][1].headers).get('authorization'), null);

  const swappedBoth = [];
  await requestTmdb('/movie/popular', async (url, options) => {
    swappedBoth.push([url, options]);
    return response({ results: [] });
  }, { TMDB_API_KEY: V4_TOKEN, TMDB_READ_ACCESS_TOKEN: V3_KEY });
  assert.equal(swappedBoth.length, 1);
  assert.equal(swappedBoth[0][0].searchParams.has('api_key'), false);
  assert.equal(new Headers(swappedBoth[0][1].headers).get('authorization'), `Bearer ${V4_TOKEN}`);

  const jwtOnlyInApiSlot = [];
  await requestTmdb('/movie/popular', async (url, options) => {
    jwtOnlyInApiSlot.push([url, options]);
    return response({ results: [] });
  }, { TMDB_API_KEY: V4_TOKEN });
  assert.equal(jwtOnlyInApiSlot.length, 1);
  assert.equal(jwtOnlyInApiSlot[0][0].searchParams.has('api_key'), false);
  assert.equal(new Headers(jwtOnlyInApiSlot[0][1].headers).get('authorization'), `Bearer ${V4_TOKEN}`);
});

test('un token pegado con comillas y prefijo Bearer se limpia antes de enviarlo', async () => {
  clearPlatformCache();
  const calls = [];
  await requestTmdb('/movie/popular', async (url, options) => {
    calls.push([url, options]);
    return response({ results: [] });
  }, { TMDB_READ_ACCESS_TOKEN: `"Bearer ${V4_TOKEN}"` });
  assert.equal(calls.length, 1);
  assert.equal(new Headers(calls[0][1].headers).get('authorization'), `Bearer ${V4_TOKEN}`);
});

test('si TMDB rechaza la primera credencial (401) se reintenta con la otra configurada', async () => {
  clearPlatformCache();
  const calls = [];
  const data = await requestTmdb('/movie/popular', async (url, options) => {
    calls.push([url, options]);
    if (calls.length === 1) return { ok: false, status: 401 };
    return response({ results: [{ id: 1 }] });
  }, { TMDB_READ_ACCESS_TOKEN: 'token-rechazado', TMDB_API_KEY: V3_KEY });
  assert.deepEqual(data, { results: [{ id: 1 }] });
  assert.equal(calls.length, 2);
  assert.equal(new Headers(calls[0][1].headers).get('authorization'), 'Bearer token-rechazado');
  assert.equal(calls[1][0].searchParams.get('api_key'), V3_KEY);
  assert.equal(new Headers(calls[1][1].headers).get('authorization'), null);
});


test('regional providers are available in their own catalogs and unknown providers do not trigger discovery', async () => {
  clearPlatformCache();
  const requested = [];
  const fetcher = async input => {
    const url = new URL(input);
    requested.push(url);
    if (url.pathname.includes('/watch/providers/')) return response({ results: [
      { provider_id: 555, provider_name: 'Regional', display_priorities: { NI: 0 } }
    ] });
    if (url.pathname.includes('/discover/')) return response({ total_pages: 1, results: [{ id: 5, name: 'Popular' }] });
    return response({ imdb_id: 'tt0000005' });
  };
  const result = await getPlatformCatalog('series', 555, 'NI', 0, fetcher, env);
  assert.equal(result[0].name, 'Popular');
  const discover = requested.find(url => url.pathname.includes('/discover/tv'));
  assert.equal(discover.searchParams.get('watch_region'), 'NI');
  assert.equal(discover.searchParams.get('with_watch_providers'), '555');
  assert.equal(discover.searchParams.get('sort_by'), 'popularity.desc');
  const count = requested.length;
  assert.deepEqual(await getPlatformCatalog('series', 999999, 'NI', 0, fetcher, env), []);
  assert.equal(requested.length, count);
});
