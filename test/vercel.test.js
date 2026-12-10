import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleApiRequest, resolveRequestUrl } from '../addon/http.js';
import { setRuntimeFetch } from '../addon/compat.js';
import vercelHandler from '../api/index.js';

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

function sourceToRegex(source) {
  let pattern = '';
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      pattern += ch + source[++i];
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    pattern += ch === '.' && depth === 0 ? '\\.' : ch;
  }
  return new RegExp(`^${pattern}$`);
}

async function simulateVercelRoute(rewrites, rawPath) {
  const [pathname, rawQuery = ''] = rawPath.split('?');
  const candidate = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${candidate}`);
  if (resolved.startsWith(PUBLIC_DIR + path.sep)) {
    try {
      const info = await stat(resolved);
      if (info.isFile()) return { kind: 'static', file: path.relative(PUBLIC_DIR, resolved) };
    } catch { /* Continúa a rewrites como hace handle: filesystem en Vercel. */ }
  }
  if (pathname === '/api/index' || pathname === '/api/index.js') {
    return { kind: 'function', url: rawPath };
  }
  for (const rule of rewrites) {
    const match = pathname.match(sourceToRegex(rule.source));
    if (!match) continue;
    const dest = rule.destination.replace(/\$(\d+)/g, (_, idx) => match[Number(idx)] ?? '');
    if (dest.startsWith('/api/index')) {
      const sep = dest.includes('?') ? '&' : '?';
      return { kind: 'function', url: rawQuery ? `${dest}${sep}${rawQuery}` : dest };
    }
    return { kind: 'static', file: dest.replace(/^\//, '') };
  }
  return { kind: 'not_found' };
}

test('vercel.json configura CDN estático en public/ y función única api/index.js compatible con Fluid compute', async () => {
  const config = JSON.parse(await readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(config.framework, null);
  assert.equal(config.buildCommand, '');
  assert.equal(config.outputDirectory, 'public');
  assert.equal(config.functions['api/index.js']?.maxDuration, 60);
  // Fluid compute rechaza `memory` dentro de `functions` en vercel.json.
  assert.equal('memory' in config.functions['api/index.js'], false);
  const globalHeaders = Object.fromEntries(config.headers[0].headers.map(h => [h.key, h.value]));
  assert.equal(globalHeaders['X-Frame-Options'], 'DENY');
  assert.match(globalHeaders['Content-Security-Policy'], /frame-ancestors 'none'/);

  const token = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], limit: 10 })).toString('base64url');
  const checks = [
    ['/', 'static', 'index.html'],
    ['/index.html', 'static', 'index.html'],
    ['/addon.html', 'static', 'addon.html'],
    ['/js/vercel-status.js', 'static', 'js/vercel-status.js'],
    ['/css/support.css', 'static', 'css/support.css'],
    ['/images/torrent-pro-icon.png', 'static', 'images/torrent-pro-icon.png'],
    ['/configure', 'static', 'addon.html'],
    ['/configure/', 'static', 'addon.html'],
    [`/${token}/configure`, 'static', 'addon.html'],
    [`/${token}/configure/`, 'static', 'addon.html'],
    ['/health', 'function', '/api/index?__path=/health'],
    ['/manifest.json', 'function', '/api/index?__path=/manifest.json'],
    [`/${token}/manifest.json`, 'function', `/api/index?__path=/${token}/manifest.json`],
    ['/catalog/movie/cm_top.json?skip=20&genre=Drama', 'function', '/api/index?__path=/catalog/movie/cm_top.json&skip=20&genre=Drama'],
    ['/catalog/movie/cm_top/skip=20.json', 'function', '/api/index?__path=/catalog/movie/cm_top/skip=20.json'],
    ['/catalog/movie/cm_top/genre=Drama&skip=20.json', 'function', '/api/index?__path=/catalog/movie/cm_top/genre=Drama&skip=20.json'],
    ['/catalog/movie/cm_top/search=Duna%20Parte&skip=0.json', 'function', '/api/index?__path=/catalog/movie/cm_top/search=Duna%20Parte&skip=0.json'],
    [`/${token}/catalog/series/watch_series_8/skip=40.json`, 'function', `/api/index?__path=/${token}/catalog/series/watch_series_8/skip=40.json`],
    [`/${token}/catalog/movie/cm_top/genre=Drama&skip=20.json`, 'function', `/api/index?__path=/${token}/catalog/movie/cm_top/genre=Drama&skip=20.json`],
    ['/stream/movie/tt0111161.json', 'function', '/api/index?__path=/stream/movie/tt0111161.json'],
    ['/stream/series/tt0903747%3A1%3A2.json', 'function', '/api/index?__path=/stream/series/tt0903747%3A1%3A2.json'],
    [`/${token}/stream/series/tt0903747:1:2.json`, 'function', `/api/index?__path=/${token}/stream/series/tt0903747:1:2.json`],
    ['/api/platforms?region=MX', 'function', '/api/index?__path=/api/platforms&region=MX'],
    ['/api/platforms/movie/8?region=NI&skip=20', 'function', '/api/index?__path=/api/platforms/movie/8&region=NI&skip=20'],
    ['/api/cinemeta/catalog/movie/top.json', 'function', '/api/index?__path=/api/cinemeta/catalog/movie/top.json'],
    ['/api/torrent-search?imdb=tt0133093&tmdb=603', 'function', '/api/index?__path=/api/torrent-search&imdb=tt0133093&tmdb=603'],
    ['/api/torrent-search/titles?q=Matrix&type=movie', 'function', '/api/index?__path=/api/torrent-search/titles&q=Matrix&type=movie'],
    ['/api/status', 'function', '/api/index?__path=/api/status'],
    ['/ruta/desconocida', 'static', 'index.html'],
    ['/api/no-existe', 'not_found', undefined]
  ];

  for (const [input, kind, expected] of checks) {
    const routed = await simulateVercelRoute(config.rewrites, input);
    assert.equal(routed.kind, kind, `ruta ${input}`);
    if (kind === 'static') assert.equal(routed.file, expected, `archivo ${input}`);
    if (kind === 'function') assert.equal(routed.url, expected, `destino ${input}`);
  }
});

test('la SPA usa Web Analytics estático; /configure no, porque su URL puede llevar claves debrid', async () => {
  const index = await readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  assert.match(index, /<script src="\/js\/analytics-init\.js"><\/script>/);
  assert.match(await readFile(path.join(PUBLIC_DIR, 'js/analytics-init.js'), 'utf8'), /window\.va = window\.va \|\| function/);
  assert.match(index, /<script defer src="\/_vercel\/insights\/script\.js"><\/script>/);
  assert.doesNotMatch(index, /@vercel\/analytics\/next|<unique-path>/);

  const addon = await readFile(path.join(PUBLIC_DIR, 'addon.html'), 'utf8');
  assert.doesNotMatch(addon, /analytics-init|_vercel\/insights/);
  assert.match(addon, /<meta name="referrer" content="no-referrer">/);
});

test('resolveRequestUrl reconstruye rutas reescritas por Vercel, preserva query/caracteres y bloquea spoofing', () => {
  const rewritten = resolveRequestUrl({
    url: '/api/index?__path=%2Fcatalog%2Fmovie%2Fcm_top%2Fskip%3D20.json&genre=Action',
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'streamflix.vercel.app', host: 'internal.local' }
  });
  assert.equal(rewritten.origin, 'https://streamflix.vercel.app');
  assert.equal(rewritten.pathname, '/catalog/movie/cm_top/skip=20.json');
  assert.equal(rewritten.searchParams.get('genre'), 'Action');
  assert.equal(rewritten.searchParams.get('__path'), null);

  // Preserva '+' literal, '#' y '?' en rutas de búsqueda proxyficadas.
  const special = resolveRequestUrl({
    url: '/api/index?__path=%2Fapi%2Fcinemeta%2Fcatalog%2Fsearch%2Fmovie%2Fc+plus%231%3F.json',
    headers: { host: 'streamflix.vercel.app' }
  });
  assert.equal(special.pathname, '/api/cinemeta/catalog/search/movie/c+plus%231%3F.json');

  // Si Vercel entrega la ruta original en req.url, no usa __path (evita spoofing).
  const direct = resolveRequestUrl({
    url: '/manifest.json?__path=/health',
    headers: { 'x-forwarded-proto': 'https', host: 'streamflix.vercel.app' }
  });
  assert.equal(direct.pathname, '/manifest.json');

  // Rechaza redirecciones relativas de esquema o backslashes en __path.
  for (const bad of ['//evil.example/health', '/health\\foo', 'https://evil.example/health']) {
    const result = resolveRequestUrl({
      url: `/api/index?__path=${encodeURIComponent(bad)}`,
      headers: { host: 'streamflix.vercel.app' }
    });
    assert.equal(result.pathname, '/api/index', `debió rechazar ${bad}`);
  }
});

test('api/index.js atiende health, manifest, catalog, stream y proxy Cinemeta vía rewrite de Vercel sin red real', async t => {
  const token = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], limit: 5, region: 'NI' })).toString('base64url');
  const { clearNuvioCatalogCache } = await import('../addon/nuvio-catalogs.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  const upstreams = [];
  clearNuvioCatalogCache();
  clearCatalogCache();
  const restoreRuntimeFetch = setRuntimeFetch(async raw => {
    const url = new URL(String(raw)); upstreams.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ metas: Array.from({ length: 100 }, (_, i) => ({ id: `tt${1000000 + i}`, type: 'movie', name: `Película ${i}` })) });
    // Nuvio u otro host no simulado: fallo determinista, nunca red real.
    return new Response('offline', { status: 503 });
  });
  t.after(() => { restoreRuntimeFetch(); clearNuvioCatalogCache(); clearCatalogCache(); });

  // Extras Stremio con `&` que Vercel interpola sin recodificar en la query de destino.
  const splitExtra = resolveRequestUrl({
    url: '/api/index?__path=/catalog/movie/cm_top/genre=Drama&skip=20.json',
    headers: { host: 'app.vercel.app' }
  });
  assert.equal(splitExtra.pathname, '/catalog/movie/cm_top/genre=Drama&skip=20.json');
  assert.equal(splitExtra.search, '');
  const splitRes = createMockRes();
  await vercelHandler({ method: 'GET', url: '/api/index?__path=/catalog/movie/cm_top/genre=Drama&skip=20.json', headers: { host: 'app.vercel.app' } }, splitRes);
  assert.equal(splitRes.status, 200);
  assert.equal(splitRes.json().metas[0].id, 'tt1000020');
  assert.ok(upstreams.some(u => u.hostname === 'v3-cinemeta.strem.io' && /\/catalog\/movie\/top\/genre=Drama\.json$/.test(decodeURIComponent(u.pathname))), upstreams.map(u => u.pathname).join(', '));

  // GET y HEAD /health
  const healthRes = createMockRes();
  await vercelHandler({ method: 'GET', url: '/api/index?__path=%2Fhealth', headers: { host: 'app.vercel.app' } }, healthRes);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json().ok, true);
  assert.equal(healthRes.json().service, 'streamflix-web');

  const healthHead = createMockRes();
  await vercelHandler({ method: 'HEAD', url: '/api/index?__path=%2Fhealth', headers: { host: 'app.vercel.app' } }, healthHead);
  assert.equal(healthHead.status, 200);
  assert.equal(healthHead.body, undefined);

  // Acceso directo a /api/index sin __path responde 404 JSON.
  const bareRes = createMockRes();
  await vercelHandler({ method: 'GET', url: '/api/index', headers: { host: 'app.vercel.app' } }, bareRes);
  assert.equal(bareRes.status, 404);
  assert.deepEqual(bareRes.json(), { error: 'Not found' });

  // Manifest con x-forwarded-proto y x-forwarded-host.
  const manifestRes = createMockRes();
  await vercelHandler({
    method: 'GET',
    url: `/api/index?__path=${encodeURIComponent(`/${token}/manifest.json`)}`,
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'mi-streamflix.vercel.app', host: 'internal' }
  }, manifestRes);
  assert.equal(manifestRes.status, 200);
  assert.equal(manifestRes.headers['cache-control'], 'no-store'); // sin credenciales TMDb no se cachea el manifiesto incompleto
  assert.equal(manifestRes.headers['access-control-allow-origin'], '*');
  assert.equal(manifestRes.json().logo, 'https://mi-streamflix.vercel.app/images/torrent-pro-icon.png');
  assert.equal(manifestRes.json().behaviorHints.configurationRequired, false);

  // Token inválido responde 400 sin caché.
  const invalidRes = createMockRes();
  await vercelHandler({ method: 'GET', url: '/api/index?__path=%2Finvalid%2Fmanifest.json', headers: { host: 'app.vercel.app' } }, invalidRes);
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
    url: '/api/index?__path=%2Fapi%2Fcinemeta%2Fcatalog%2Fsearch%2Fmovie%2Fel%2520padrino.json',
    headers: { host: 'app.vercel.app' }
  }, proxyRes, mockFetcher);
  assert.equal(handled, true);
  assert.equal(proxyRes.status, 200);
  assert.equal(proxyRes.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
  assert.equal(fetched[0], 'https://v3-cinemeta.strem.io/catalog/search/movie/el%20padrino.json');

  for (const badPath of ['/api/cinemeta/secret/foo.json', '/api/cinemeta/catalog/..%2Fsecret.json', '/api/cinemeta/catalog/%2e%2e/secret.json']) {
    const badRes = createMockRes();
    await handleApiRequest({
      method: 'GET',
      url: `/api/index?__path=${encodeURIComponent(badPath)}`,
      headers: { host: 'app.vercel.app' }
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
      url: `/api/index?__path=${encodeURIComponent(`/${token}/stream/series/tt0903747%3A1%3A2.json`)}`,
      headers: { host: 'app.vercel.app' }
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

test('coalesces 5,000 identical stream requests into one upstream lookup per warm instance', async () => {
  let upstreamCalls = 0;
  const restoreFetch = setRuntimeFetch(async () => {
    upstreamCalls += 1;
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  });

  try {
    const results = await Promise.all(Array.from({ length: 5_000 }, async () => {
      const res = createMockRes();
      await handleApiRequest({
        method: 'GET',
        url: '/stream/movie/tt7654321.json',
        headers: { host: 'scale-test.vercel.app' }
      }, res);
      return res;
    }));

    assert.equal(upstreamCalls, 1);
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
      await handleApiRequest({ method: 'HEAD', url: path, headers: { host: 'head-test.vercel.app' } }, res, fetcher);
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
  let upstreamCalls = 0;
  const restoreFetch = setRuntimeFetch(async () => {
    upstreamCalls += 1;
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
        headers: { host: 'cache-test.vercel.app' }
      }, res);
      return res;
    }));

    assert.equal(upstreamCalls, 1);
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
        { type: 'movie', id: 'trending', name: 'Nuvio Trending', extra: [{ name: 'skip' }] }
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
    let res = await request('/api/index?__path=/api/platforms&region=MX');
    assert.equal(res.status, 503);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(!res.body.includes('server-secret'));
    res = await request('/manifest.json');
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.json().catalogs.some(c => c.id.startsWith('watch_')), false);
    fail = false;
    res = await request('/api/index?__path=/api/platforms&region=MX');
    assert.equal(res.status, 200);
    assert.ok(res.json().catalogs.some(c => c.id === 'watch_movie_8'));
    res = await request('/api/index?__path=/api/platforms/movie/8&region=MX&skip=0');
    assert.equal(res.json().metas[0].id, 'tt1234567');
    assert.ok(calls.some(u => u.pathname.includes('/discover/movie') && u.searchParams.get('watch_region') === 'MX'));
    res = await request('/manifest.json');
    assert.equal(res.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
    const nuvio = res.json().catalogs.find(c => c.name === 'Nuvio Trending');
    assert.ok(nuvio?.id.startsWith('nuvio_'));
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
    clearPlatformCache(); // Vercel puede iniciar otra instancia al solicitar la siguiente página.
    const second = await req(`/api/index?__path=/${token}/catalog/movie/watch_movie_8/skip=100.json`);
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

test('extras de género y skip atraviesan rewrites de Vercel y llegan a CinemaMeta', async () => {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const config = JSON.parse(await readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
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
    const route = await simulateVercelRoute(config.rewrites, input);
    assert.equal(route.kind, 'function', input);
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: route.url, headers: { host: 'app.test' } }, res, fetcher);
    assert.equal(res.status, 200);
    assert.equal(res.json().metas.length, 100);
    assert.ok(calls.at(-1).endsWith(`/${upstreamExtras}.json`), calls.at(-1));
  }
  clearCatalogCache();
});

test('el manifiesto de Beamup usa un dominio público aunque el proxy entregue el contenedor', async () => {
  const internal = '7e2a912be9c9-torrent-pro';
  for (const headers of [
    { host: `${internal}.baby-beamup.club`, 'x-forwarded-host': internal },
    { host: internal, 'x-forwarded-host': internal }
  ]) {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: '/manifest.json', headers: { ...headers, 'x-forwarded-proto': 'https' } }, res,
      async () => Response.json({ catalogs: [] }));
    assert.equal(res.status, 200);
    assert.equal(res.json().logo, `https://${internal}.baby-beamup.club/images/torrent-pro-icon.png`);
  }
});
