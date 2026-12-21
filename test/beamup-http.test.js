import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkInboundRateLimit, handleApiRequest, resolveRequestUrl } from '../addon/http.js';
import { setRuntimeFetch } from '../addon/compat.js';
import { handleRequest } from '../server.js';
import { FANPELIS_ORIGIN } from '../addon/fanpelis.js';
import { createAuditLogger } from '../addon/audit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

function createMockRes() {
  let statusCode = 200;
  let headers = {};
  let body;
  let ended = false;
  return {
    get headersSent() { return ended; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    end(chunk) {
      ended = true;
      if (chunk !== undefined) body = typeof chunk === 'string' ? chunk : String(chunk);
    },
    get status() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; },
    json() { return JSON.parse(body); }
  };
}

test('el configurador protege los enlaces de instalación y no carga scripts externos', async () => {
  const addon = await readFile(path.join(PUBLIC_DIR, 'addon.html'), 'utf8');
  assert.doesNotMatch(addon, /<script[^>]+src="(?:https?:)?\/\//i);
  assert.match(addon, /<meta name="referrer" content="no-referrer">/);
});

test('los estáticos no consumen el limitador de API y un fallo del almacén no produce 500', async () => {
  let limiterCalls = 0;
  const limiter = {
    mode: 'memory',
    consume: async () => {
      limiterCalls++;
      throw new Error('rate-limit store unavailable');
    }
  };
  const request = url => ({
    method: 'GET', url, headers: { host: 'app.example' },
    socket: { remoteAddress: '8.8.8.8' }
  });
  const staticRes = createMockRes();
  const staticHandled = await handleApiRequest(
    request('/images/magnetar-icon.png'), staticRes,
    async () => { throw new Error('no upstream should be called'); },
    { rateLimiter: limiter, audit: () => {} }
  );
  assert.equal(staticHandled, false);
  assert.equal(limiterCalls, 0);
  assert.equal(staticRes.body, undefined);
  const donationHandled = await handleApiRequest(
    request('/donation'), createMockRes(),
    async () => { throw new Error('no upstream should be called'); },
    { rateLimiter: limiter, audit: () => {} }
  );
  assert.equal(donationHandled, false);
  assert.equal(limiterCalls, 0);

  const staticDecision = await checkInboundRateLimit(
    request('/images/magnetar-icon.png'), ['static'],
    { limiter, audit: () => {}, requestId: 'static-test', method: 'GET', failOpen: true }
  );
  assert.equal(staticDecision, null);
  assert.equal(limiterCalls, 1);

  // La opción fail-open no cambia el contrato de las rutas dinámicas.
  await assert.rejects(checkInboundRateLimit(
    request('/api/status'), ['default'],
    { limiter, audit: () => {}, requestId: 'api-test', method: 'GET' }
  ), /rate-limit store unavailable/);
  assert.equal(limiterCalls, 2);
});

test('el fallo del limitador de estáticos audita sin filtrar IP, URL ni detalles internos', async () => {
  const lines = [];
  const audit = createAuditLogger({ sink: { log: line => lines.push(line) } });
  const limiter = {
    mode: 'memory',
    consume: async () => { throw new Error('https://internal-redis.local:6379'); }
  };
  const req = {
    method: 'GET', url: '/images/magnetar-icon.png', headers: { host: 'app.example' },
    socket: { remoteAddress: '203.0.113.10' }
  };
  const decision = await checkInboundRateLimit(req, ['static'], {
    limiter, audit, requestId: 'static-audit', method: 'GET', failOpen: true
  });
  assert.equal(decision, null);
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.event, 'rate_limit.store_error');
  assert.equal(record.requestId, 'static-audit');
  assert.equal(record.category, 'static');
  assert.equal(record.rateLimitMode, 'memory');
  assert.equal(record.method, 'GET');
  assert.equal(record.errorName, 'Error');
  assert.doesNotMatch(lines[0], /internal-redis|203\.0\.113\.10|https?:\/\//);

  await assert.rejects(checkInboundRateLimit(
    { ...req, url: '/api/status' }, ['default'],
    { limiter, audit, requestId: 'api-audit', method: 'GET' }
  ), /internal-redis/);
  assert.equal(lines.length, 1);
});

test('Beamup atiende health, manifest, catalog, stream y proxy Cinemeta sin red real', async t => {
  const token = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], limit: 5, region: 'NI' })).toString('base64url');
  const { clearNuvioCatalogCache } = await import('../addon/nuvio-catalogs.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  const upstreams = [];
  clearNuvioCatalogCache();
  clearCatalogCache();
  const restoreRuntimeFetch = setRuntimeFetch(async raw => {
    const url = new URL(String(raw)); upstreams.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      const skip = Number(url.pathname.match(/skip=(\d+)/)?.[1] ?? 0);
      return Response.json({ metas: Array.from({ length: 100 }, (_, i) => ({ id: `tt${1000000 + skip + i}`, type: 'movie', name: `Película ${skip + i}` })) });
    }
    // Nuvio u otro host no simulado: fallo determinista, nunca red real.
    return new Response('offline', { status: 503 });
  });
  t.after(() => { restoreRuntimeFetch(); clearNuvioCatalogCache(); clearCatalogCache(); });

  // Extras Stremio con `&` permanecen en la ruta.
  const splitExtra = resolveRequestUrl({
    url: '/catalog/movie/cm_top/genre=Drama&skip=20.json',
    headers: { host: 'app.baby-beamup.club' }
  });
  assert.equal(splitExtra.pathname, '/catalog/movie/cm_top/genre=Drama&skip=20.json');
  assert.equal(splitExtra.search, '');
  const splitRes = createMockRes();
  await handleRequest({ method: 'GET', url: '/catalog/movie/cm_top/genre=Drama&skip=20.json', headers: { host: 'app.baby-beamup.club' } }, splitRes);
  assert.equal(splitRes.status, 200);
  assert.equal(splitRes.json().metas[0].id, 'tt1000020');
  assert.ok(upstreams.some(u => u.hostname === 'v3-cinemeta.strem.io' && /\/catalog\/movie\/top\/genre=Drama&skip=20\.json$/.test(decodeURIComponent(u.pathname))), upstreams.map(u => u.pathname).join(', '));

  // GET y HEAD /health
  const healthRes = createMockRes();
  await handleRequest({ method: 'GET', url: '/health', headers: { host: 'app.baby-beamup.club' } }, healthRes);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json().ok, true);
  assert.equal(healthRes.json().service, 'magnetar');

  const healthHead = createMockRes();
  await handleRequest({ method: 'HEAD', url: '/health', headers: { host: 'app.baby-beamup.club' } }, healthHead);
  assert.equal(healthHead.status, 200);
  assert.equal(healthHead.body, undefined);

  // Manifest con x-forwarded-proto y x-forwarded-host.
  const manifestRes = createMockRes();
  await handleRequest({
    method: 'GET',
    url: `/${token}/manifest.json`,
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'mi-magnetar.baby-beamup.club', host: 'internal' }
  }, manifestRes);
  assert.equal(manifestRes.status, 200);
  assert.equal(manifestRes.headers['cache-control'], 'no-store'); // sin credenciales TMDb no se cachea el manifiesto incompleto
  assert.equal(manifestRes.headers['access-control-allow-origin'], '*');
  assert.equal(manifestRes.json().logo, 'https://mi-magnetar.baby-beamup.club/images/magnetar-icon.png');
  assert.equal(manifestRes.json().behaviorHints.configurationRequired, false);

  // Token inválido responde 400 sin caché.
  const invalidRes = createMockRes();
  await handleRequest({ method: 'GET', url: '/invalid/manifest.json', headers: { host: 'app.baby-beamup.club' } }, invalidRes);
  assert.equal(invalidRes.status, 400);
  assert.equal(invalidRes.headers['cache-control'], 'no-store');

  // Proxy Cinemeta con fetcher simulado y bloqueo de traversal (literal y codificado).
  const fetched = [];
  const mockFetcher = async (url) => {
    fetched.push(String(url));
    return { ok: true, status: 200, text: async () => JSON.stringify({ metas: [{ id: 'tt0111161' }] }) };
  };
  const proxyRes = createMockRes();
  const handled = await handleApiRequest({
    method: 'GET',
    url: '/api/cinemeta/catalog/search/movie/el%20padrino.json',
    headers: { host: 'app.baby-beamup.club' }
  }, proxyRes, mockFetcher);
  assert.equal(handled, true);
  assert.equal(proxyRes.status, 200);
  assert.equal(proxyRes.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
  assert.equal(fetched[0], 'https://v3-cinemeta.strem.io/catalog/search/movie/el%20padrino.json');

  for (const badPath of ['/api/cinemeta/secret/foo.json', '/api/cinemeta/catalog/..%2Fsecret.json', '/api/cinemeta/catalog/%2e%2e/secret.json']) {
    const badRes = createMockRes();
    await handleApiRequest({
      method: 'GET',
      url: badPath,
      headers: { host: 'app.baby-beamup.club' }
    }, badRes, mockFetcher);
    assert.equal(badRes.status, 400, `debió bloquear ${badPath}`);
  }

  // Las peticiones de /stream no deben consultar TMDb/platformCatalogs.
  const oldTmdb = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = 'fake-key-for-test';
  try {
    const streamCalls = [];
    const streamRes = createMockRes();
    await handleApiRequest({
      method: 'GET',
      url: `/${token}/stream/series/tt0903747%3A1%3A2.json`,
      headers: { host: 'app.baby-beamup.club' }
    }, streamRes, async (url) => {
      streamCalls.push(String(url));
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    });
    assert.equal(streamRes.status, 503);
    assert.equal(streamRes.headers['cache-control'], 'no-store');
    assert.deepEqual(streamRes.json().streams, []);
    assert.equal(streamRes.json().code, 'SOURCES_UNAVAILABLE');
    assert.equal(streamCalls.some(u => u.includes('themoviedb.org')), false);
  } finally {
    if (oldTmdb === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = oldTmdb;
  }
});

test('coalesces 5,000 identical stream requests into one metadata and one FanPelis lookup', async () => {
  const upstreams = [];
  const restoreFetch = setRuntimeFetch(async raw => {
    const url = new URL(String(raw));
    upstreams.push({ origin: url.origin, pathname: url.pathname });
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  });

  try {
    const results = await Promise.all(Array.from({ length: 5_000 }, async () => {
      const res = createMockRes();
      await handleApiRequest({
        method: 'GET',
        url: '/stream/movie/tt7654321.json',
        headers: { host: 'scale-test.baby-beamup.club' }
      }, res);
      return res;
    }));

    assert.equal(upstreams.length, 2);
    assert.equal(upstreams.filter(({ origin, pathname }) => origin === FANPELIS_ORIGIN && pathname === '/stream/movie/tt7654321.json').length, 1);
    assert.equal(upstreams.filter(({ origin, pathname }) => origin === 'https://v3-cinemeta.strem.io' && pathname === '/meta/movie/tt7654321.json').length, 1);
    assert.equal(results.length, 5_000);
    assert.ok(results.every(res => res.status === 503));
    assert.ok(results.every(res => res.json().code === 'SOURCES_UNAVAILABLE'));
    assert.ok(results.every(res => res.headers['cache-control'] === 'no-store'));
  } finally {
    restoreFetch();
  }
});

test('HEAD requests for addon, catalog, and manifest avoid upstream lookups', async () => {
  const oldTmdb = process.env.TMDB_API_KEY;
  const oldTmdbRead = process.env.TMDB_READ_ACCESS_TOKEN;
  delete process.env.TMDB_API_KEY;
  delete process.env.TMDB_READ_ACCESS_TOKEN;
  let upstreamCalls = 0;
  const fetcher = async () => {
    upstreamCalls += 1;
    throw new Error('HEAD should not call upstream providers');
  };

  try {
    for (const path of [
      '/stream/movie/tt0111161.json',
      '/catalog/movie/cm_top.json',
      '/manifest.json'
    ]) {
      const res = createMockRes();
      await handleApiRequest({ method: 'HEAD', url: path, headers: { host: 'head-test.baby-beamup.club' } }, res, fetcher);
      assert.equal(res.status, 200, path);
      assert.equal(res.body, undefined, path);
      assert.equal(res.headers['cache-control'], 'no-store', path);
    }
    assert.equal(upstreamCalls, 0);
  } finally {
    if (oldTmdb === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = oldTmdb;
    if (oldTmdbRead === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN;
    else process.env.TMDB_READ_ACCESS_TOKEN = oldTmdbRead;
  }
});

test('shares Cinemeta metadata lookups across different addon configurations', async () => {
  const upstreams = [];
  const restoreFetch = setRuntimeFetch(async raw => {
    const url = new URL(String(raw));
    upstreams.push({ origin: url.origin, pathname: url.pathname });
    return { ok: true, status: 200, json: async () => ({ meta: {} }), text: async () => '' };
  });

  const makeToken = languages => Buffer.from(JSON.stringify({
    qualities: ['1080p'], languages, sort: 'seeders', limit: 10, region: 'NI'
  })).toString('base64url');
  try {
    const tokens = [makeToken(['latino']), makeToken(['ingles'])];
    const responses = await Promise.all(tokens.map(async token => {
      const res = createMockRes();
      await handleApiRequest({
        method: 'GET',
        url: `/${token}/stream/movie/tt9876543.json`,
        headers: { host: 'cache-test.baby-beamup.club' }
      }, res);
      return res;
    }));

    assert.equal(upstreams.filter(({ origin, pathname }) => origin === 'https://v3-cinemeta.strem.io' && pathname === '/meta/movie/tt9876543.json').length, 1);
    assert.equal(upstreams.filter(({ origin, pathname }) => origin === FANPELIS_ORIGIN && pathname === '/stream/movie/tt9876543.json').length, 2);
    assert.ok(responses.every(res => res.status === 503));
    assert.ok(responses.every(res => res.json().code === 'SOURCES_UNAVAILABLE'));
  } finally {
    restoreFetch();
  }
});


test('web platform API conserva compatibilidad y el manifest del addon usa catálogos de Nuvio', async () => {
  const { clearPlatformCache } = await import('../addon/platforms.js');
  const { clearNuvioCatalogCache } = await import('../addon/nuvio-catalogs.js');
  clearPlatformCache();
  clearNuvioCatalogCache();
  const old = process.env.TMDB_API_KEY;
  const oldToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const oldAlias = process.env.TMDB_ACCESS_TOKEN;
  delete process.env.TMDB_READ_ACCESS_TOKEN;
  delete process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_API_KEY = 'server-secret';
  let fail = true;
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.hostname === 'catalog.nuvio.tv') {
      if (fail) return { ok: false, status: 503 };
      if (url.pathname === '/manifest.json') return { ok: true, json: async () => ({ catalogs: [
        { type: 'movie', id: 'trending', name: 'Nuvio Trending' }
      ] }) };
      if (url.pathname === '/catalog/movie/trending/skip=20.json') return { ok: true, json: async () => ({ metas: [
        { id: 'tt1234567', type: 'movie', name: 'Nuvio result' },
        { id: 'nuvio:unmapped', type: 'movie', name: 'Unsupported ID' },
        { id: 'tt7654321', type: 'series', name: 'Wrong type' }
      ] }) };
      throw Error(`Ruta Nuvio inesperada: ${url.pathname}`);
    }
    if (fail) return { ok: false, status: 401 };
    if (url.pathname.includes('/watch/providers/')) return { ok: true, json: async () => ({ results: [{ provider_id: 8, provider_name: 'Netflix' }] }) };
    if (url.pathname.includes('/discover/')) return { ok: true, json: async () => ({ total_pages: 1, results: [{ id: 123, title: 'Ejemplo' }] }) };
    return { ok: true, json: async () => ({ imdb_id: 'tt1234567' }) };
  };
  const request = async url => { const res = createMockRes(); await handleApiRequest({ method: 'GET', url, headers: { host: 'example.test' } }, res, fetcher); return res; };
  try {
    let res = await request('/api/platforms?region=MX');
    assert.equal(res.status, 503);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(!res.body.includes('server-secret'));
    res = await request('/manifest.json');
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.json().catalogs.some(c => c.id.startsWith('watch_')), false);
    fail = false;
    res = await request('/api/platforms?region=MX');
    assert.equal(res.status, 200);
    assert.ok(res.json().catalogs.some(c => c.id === 'watch_movie_8'));
    res = await request('/api/platforms/movie/8?region=MX&skip=0');
    assert.equal(res.json().metas[0].id, 'tt1234567');
    assert.ok(calls.some(u => u.pathname.includes('/discover/movie') && u.searchParams.get('watch_region') === 'MX'));
    res = await request('/manifest.json');
    assert.equal(res.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
    const nuvio = res.json().catalogs.find(c => c.name === 'Nuvio Trending');
    assert.ok(nuvio?.id.startsWith('nuvio_'));
    assert.deepEqual(nuvio.extra, [{ name: 'skip', isRequired: false }]);
    assert.equal(res.json().catalogs.some(c => c.id.startsWith('watch_')), false);
    res = await request(`/catalog/movie/${nuvio.id}/skip=20.json`);
    assert.deepEqual(res.json().metas.map(meta => meta.name), ['Nuvio result']);
    assert.ok(calls.some(u => u.hostname === 'catalog.nuvio.tv' && u.pathname === '/catalog/movie/trending/skip=20.json'));
    res = await request('/api/platforms?region=../');
    assert.equal(res.status, 400);
  } finally {
    if (old === undefined) delete process.env.TMDB_API_KEY; else process.env.TMDB_API_KEY = old;
    if (oldToken === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN; else process.env.TMDB_READ_ACCESS_TOKEN = oldToken;
    if (oldAlias === undefined) delete process.env.TMDB_ACCESS_TOKEN; else process.env.TMDB_ACCESS_TOKEN = oldAlias;
    clearPlatformCache();
    clearNuvioCatalogCache();
  }
});

test('el manifiesto no deja que Nuvio lento retrase las listas base y conserva el refresh en segundo plano', async () => {
  const { clearNuvioCatalogCache, getNuvioCatalogs } = await import('../addon/nuvio-catalogs.js');
  clearNuvioCatalogCache();
  let release;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname !== 'catalog.nuvio.tv') throw new Error(`Origen inesperado: ${url.hostname}`);
    markStarted();
    await new Promise(resolve => { release = resolve; });
    return { ok: true, json: async () => ({ catalogs: [
      { type: 'movie', id: 'trending', name: 'Nuvio Dynamic' }
    ] }) };
  };
  const request = async () => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: '/manifest.json', headers: { host: 'example.test' } }, res, fetcher, { nuvioManifestWaitMs: 40 });
    return res;
  };
  try {
    const pendingResponse = request();
    await started;
    const first = await pendingResponse;
    assert.equal(first.status, 200);
    assert.equal(first.headers['cache-control'], 'no-store');
    assert.equal(first.json().catalogs.length, 6, 'las listas base salen aunque Nuvio siga lento');
    assert.equal(first.json().catalogs.some(catalog => catalog.id.startsWith('nuvio_')), false);

    release();
    const refreshed = await getNuvioCatalogs(fetcher);
    assert.equal(refreshed[0].name, 'Nuvio Dynamic');
    const second = await request();
    assert.ok(second.json().catalogs.some(catalog => catalog.name === 'Nuvio Dynamic'));
  } finally {
    release?.();
    clearNuvioCatalogCache();
  }
});

test('Stremio recibe páginas de 100 títulos y skip=100 y 200 sin saltos incluso con instancias frías', async () => {
  const { clearPlatformCache } = await import('../addon/platforms.js');
  const previous = process.env.TMDB_API_KEY;
  const previousToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const previousAlias = process.env.TMDB_ACCESS_TOKEN;
  delete process.env.TMDB_READ_ACCESS_TOKEN;
  delete process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_API_KEY = 'test-secret';
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.pathname.includes('/watch/providers/')) return { ok: true, json: async () => ({ results: [{ provider_id: 8, provider_name: 'Netflix' }] }) };
    if (url.pathname.includes('/discover/')) {
      const page = Number(url.searchParams.get('page'));
      const items = Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1, title: `Película ${(page - 1) * 20 + i + 1}` }));
      return { ok: true, json: async () => ({ total_pages: 13, results: page <= 13 ? items : [] }) };
    }
    const id = Number(url.pathname.split('/')[3]);
    // Una ficha de cada diez no tiene IMDb y debe omitirse sin perder continuidad.
    return { ok: true, json: async () => ({ imdb_id: id % 10 === 0 ? null : `tt${String(id).padStart(7, '0')}` }) };
  };
  const token = Buffer.from(JSON.stringify({ limit: 5, region: 'MX' })).toString('base64url');
  const req = async path => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: path, headers: { host: 'app.test' } }, res, fetcher);
    assert.equal(res.status, 200);
    return res.json().metas;
  };
  try {
    clearPlatformCache();
    const first = await req(`/${token}/catalog/movie/watch_movie_8.json`);
    clearPlatformCache(); // Simula un reinicio entre páginas.
    const second = await req(`/${token}/catalog/movie/watch_movie_8/skip=100.json`);
    clearPlatformCache();
    const third = await req(`/${token}/catalog/movie/watch_movie_8/skip=200.json`);
    const expected = Array.from({ length: 260 }, (_, i) => i + 1).filter(i => i % 10 !== 0).map(i => `tt${String(i).padStart(7, '0')}`);
    assert.equal(first.length, 100);
    assert.equal(second.length, 100);
    assert.equal(third.length, 34);
    assert.deepEqual([...first, ...second, ...third].map(meta => meta.id), expected);
    assert.ok(calls.filter(url => url.pathname.includes('/discover/')).every(url => url.searchParams.get('watch_region') === 'MX'));
  } finally {
    if (previous === undefined) delete process.env.TMDB_API_KEY; else process.env.TMDB_API_KEY = previous;
    if (previousToken === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN; else process.env.TMDB_READ_ACCESS_TOKEN = previousToken;
    if (previousAlias === undefined) delete process.env.TMDB_ACCESS_TOKEN; else process.env.TMDB_ACCESS_TOKEN = previousAlias;
    clearPlatformCache();
  }
});

test('extras de género y skip llegan a CinemaMeta', async () => {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const token = Buffer.from(JSON.stringify({ limit: 5, region: 'NI' })).toString('base64url');
  const calls = [];
  const fetcher = async input => {
    calls.push(String(input));
    return { ok: true, json: async () => ({ metas: Array.from({ length: 100 }, (_, i) => ({ id: `tt${1000 + i}`, name: `Título ${i}` })) }) };
  };
  const cases = [
    [`/${token}/catalog/movie/cm_top/genre=Action&skip=100.json`, 'genre=Action&skip=100'],
    [`/${token}/catalog/movie/cm_top/skip=200&genre=Drama.json`, 'genre=Drama&skip=200'],
    ['/catalog/series/cm_top/genre=Comedy.json', 'genre=Comedy']
  ];
  for (const [input, upstreamExtras] of cases) {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: input, headers: { host: 'app.test' } }, res, fetcher);
    assert.equal(res.status, 200);
    assert.equal(res.json().metas.length, 100);
    assert.ok(calls.at(-1).endsWith(`/${upstreamExtras}.json`), calls.at(-1));
  }
  clearCatalogCache();
});

test('el manifiesto de Beamup usa un dominio público aunque el proxy entregue el contenedor', async () => {
  const internal = '7e2a912be9c9-magnetar';
  for (const headers of [
    { host: `${internal}.baby-beamup.club`, 'x-forwarded-host': internal },
    { host: internal, 'x-forwarded-host': internal }
  ]) {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: '/manifest.json', headers: { ...headers, 'x-forwarded-proto': 'https' } }, res,
      async () => Response.json({ catalogs: [] }));
    assert.equal(res.status, 200);
    assert.equal(res.json().logo, `https://${internal}.baby-beamup.club/images/magnetar-icon.png`);
  }
});

test('no publica IPs privadas ni nombres internos como logo en producción', async t => {
  const previousNodeEnv = process.env.NODE_ENV;
  const { clearNuvioCatalogCache } = await import('../addon/nuvio-catalogs.js');
  process.env.NODE_ENV = 'production';
  clearNuvioCatalogCache();
  t.after(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    clearNuvioCatalogCache();
  });

  for (const host of ['127.0.0.1:8123', '10.0.0.2:5000', '[::1]:8123', 'internal-container']) {
    const res = createMockRes();
    await handleApiRequest(
      { method: 'GET', url: '/manifest.json', headers: { host, 'x-forwarded-proto': 'https' } },
      res,
      async () => Response.json({ catalogs: [] })
    );
    assert.equal(res.status, 200, host);
    const logo = new URL(res.json().logo);
    assert.equal(logo.hostname, 'localhost', host);
    assert.doesNotMatch(res.json().logo, /127\.0\.0\.1|10\.0\.0\.2|::1|internal-container/, host);
  }
});

test('PUBLIC_ORIGIN no puede publicar hosts privados en producción', () => {
  const req = { url: '/manifest.json', headers: { host: '10.0.0.2:5000' } };
  for (const origin of ['http://10.0.0.2:5000', 'http://127.0.0.1:8123', 'http://[::1]:8123', 'http://internal-container']) {
    const url = resolveRequestUrl(req, { NODE_ENV: 'production', PUBLIC_ORIGIN: origin });
    assert.equal(url.hostname, 'localhost', origin);
    assert.equal(url.protocol, 'https:', origin);
  }
  assert.equal(resolveRequestUrl(req, { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://addon.example' }).origin,
    'https://addon.example');
  // El origen local explícito sigue disponible para el desarrollo.
  assert.equal(resolveRequestUrl(req, { NODE_ENV: 'development', PUBLIC_ORIGIN: 'http://127.0.0.1:8123' }).origin,
    'http://127.0.0.1:8123');
});

test('Beamup sirve el tiempo en línea del proceso Node sin depender del proveedor', async () => {
  const res = createMockRes();
  await handleRequest({ method: 'GET', url: '/api/status', headers: { host: 'magnetar.baby-beamup.club' } }, res);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-accel-expires'], '0');
  const status = res.json();
  assert.equal(status.ok, true);
  assert.equal(status.version, '0.0.10');
  assert.ok(status.startedAtMs > 0 && status.startedAtMs <= status.nowMs);
  assert.equal(status.uptimeSeconds, Math.floor((status.nowMs - status.startedAtMs) / 1000));

  const healthRes = createMockRes();
  await handleRequest({ method: 'GET', url: '/health', headers: { host: 'magnetar.baby-beamup.club' } }, healthRes);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers['cache-control'], 'no-store');
  assert.equal(healthRes.headers['x-accel-expires'], '0');
  assert.equal(healthRes.json().version, '0.0.10');
});

test('Beamup extrae la IP real tras el proxy de Swarm sin configuración manual y bloquea suplantaciones externas', async () => {
  const { inboundClientAddress } = await import('../addon/http.js');
  const prevTrusted = process.env.TRUSTED_PROXY_CIDRS;
  const prevHeader = process.env.CLIENT_IP_HEADER;
  delete process.env.TRUSTED_PROXY_CIDRS;
  delete process.env.CLIENT_IP_HEADER;
  try {
    // Detrás del proxy interno de Dokku/Swarm en Beamup, lee el último salto público.
    const swarmReq = {
      socket: { remoteAddress: '172.18.0.5' },
      headers: {
        host: '7e2a912be9c9-magnetar.baby-beamup.club',
        'x-forwarded-for': '198.51.100.77, 10.0.2.4'
      }
    };
    assert.equal(inboundClientAddress(swarmReq), '198.51.100.77');

    // Si un cliente salta directamente desde Internet falsificando Host y X-Forwarded-For, no se confía.
    const spoofedDirect = {
      socket: { remoteAddress: '203.0.113.9' },
      headers: {
        host: '7e2a912be9c9-magnetar.baby-beamup.club',
        'x-forwarded-for': '198.51.100.1'
      }
    };
    assert.equal(inboundClientAddress(spoofedDirect), '203.0.113.9');

    // Fuera de Beamup, sin TRUSTED_PROXY_CIDRS sigue sin confiarse en X-Forwarded-For.
    const genericReq = {
      socket: { remoteAddress: '172.18.0.5' },
      headers: {
        host: 'addon.example.com',
        'x-forwarded-for': '198.51.100.77'
      }
    };
    assert.equal(inboundClientAddress(genericReq), '172.18.0.5');

    // Definir TRUSTED_PROXY_CIDRS="" explícitamente desactiva incluso la confianza automática en Beamup.
    process.env.TRUSTED_PROXY_CIDRS = '';
    assert.equal(inboundClientAddress(swarmReq), '172.18.0.5');
  } finally {
    if (prevTrusted === undefined) delete process.env.TRUSTED_PROXY_CIDRS; else process.env.TRUSTED_PROXY_CIDRS = prevTrusted;
    if (prevHeader === undefined) delete process.env.CLIENT_IP_HEADER; else process.env.CLIENT_IP_HEADER = prevHeader;
  }
});

test('Beamup limpia puertos internos en *.baby-beamup.club y emite X-Accel-Expires coherente con Cache-Control', async () => {
  const { clearNuvioCatalogCache } = await import('../addon/nuvio-catalogs.js');
  clearNuvioCatalogCache();
  const internal = '7e2a912be9c9-magnetar';
  const okRes = createMockRes();
  await handleApiRequest(
    { method: 'GET', url: '/manifest.json', headers: { host: `${internal}.baby-beamup.club:5000`, 'x-forwarded-proto': 'https' } },
    okRes,
    async () => Response.json({ catalogs: [{ type: 'movie', id: 'trending', name: 'Trending' }] })
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json().logo, `https://${internal}.baby-beamup.club/images/magnetar-icon.png`);
  assert.equal(okRes.headers['x-accel-expires'], '300');

  clearNuvioCatalogCache();
  const degradedRes = createMockRes();
  await handleApiRequest(
    { method: 'GET', url: '/manifest.json', headers: { host: `${internal}.baby-beamup.club:80`, 'x-forwarded-proto': 'https' } },
    degradedRes,
    async () => new Response('gateway timeout', { status: 504 })
  );
  assert.equal(degradedRes.status, 200);
  assert.equal(degradedRes.headers['cache-control'], 'no-store');
  assert.equal(degradedRes.headers['x-accel-expires'], '0');
  clearNuvioCatalogCache();
});

test('createResponseCache purga entradas caducadas antes de expulsar respuestas vivas', async () => {
  const { createResponseCache } = await import('../addon/http.js');
  const cache = createResponseCache({ maxEntries: 2 });
  await cache.get('short', async () => ({ body: 'a', ttlMs: 15 }));
  await cache.get('live', async () => ({ body: 'b', ttlMs: 5_000 }));
  await new Promise(resolve => setTimeout(resolve, 30));
  await cache.get('fresh', async () => ({ body: 'c', ttlMs: 5_000 }));
  let recomputedLive = false;
  const kept = await cache.get('live', async () => {
    recomputedLive = true;
    return { body: 'b2', ttlMs: 5_000 };
  });
  assert.equal(recomputedLive, false);
  assert.equal(kept.body, 'b');
});
