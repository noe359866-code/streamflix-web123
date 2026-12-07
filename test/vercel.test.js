import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleApiRequest, resolveRequestUrl } from '../addon/http.js';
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

  const token = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], limit: 10 })).toString('base64url');
  const checks = [
    ['/', 'static', 'index.html'],
    ['/index.html', 'static', 'index.html'],
    ['/addon.html', 'static', 'addon.html'],
    ['/css/styles.css', 'static', 'css/styles.css'],
    ['/js/app.js', 'static', 'js/app.js'],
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
    [`/${token}/catalog/series/watch_series_8/skip=40.json`, 'function', `/api/index?__path=/${token}/catalog/series/watch_series_8/skip=40.json`],
    ['/stream/movie/tt0111161.json', 'function', '/api/index?__path=/stream/movie/tt0111161.json'],
    ['/stream/series/tt0903747%3A1%3A2.json', 'function', '/api/index?__path=/stream/series/tt0903747%3A1%3A2.json'],
    [`/${token}/stream/series/tt0903747:1:2.json`, 'function', `/api/index?__path=/${token}/stream/series/tt0903747:1:2.json`],
    ['/api/cinemeta/catalog/movie/top.json', 'function', '/api/index?__path=/api/cinemeta/catalog/movie/top.json'],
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

test('las páginas HTML usan Web Analytics estático con el endpoint raíz de Vercel', async () => {
  for (const page of ['index.html', 'addon.html']) {
    const html = await readFile(path.join(PUBLIC_DIR, page), 'utf8');
    assert.match(html, /window\.va = window\.va \|\| function/);
    assert.match(html, /<script defer src="\/_vercel\/insights\/script\.js"><\/script>/);
    assert.doesNotMatch(html, /@vercel\/analytics\/next|<unique-path>/);
  }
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

test('api/index.js atiende health, manifest, catalog, stream y proxy Cinemeta vía rewrite de Vercel', async () => {
  const token = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], limit: 5, region: 'NI' })).toString('base64url');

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
  assert.equal(manifestRes.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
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
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers['cache-control'], 'public, max-age=0, s-maxage=60, stale-while-revalidate=120');
    assert.deepEqual(streamRes.json(), { streams: [] });
    assert.equal(streamCalls.some(u => u.includes('themoviedb.org')), false);
  } finally {
    if (oldTmdb === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = oldTmdb;
  }
});

test('coalesces 5,000 identical stream requests into one upstream lookup per warm instance', async () => {
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  };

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
    assert.ok(results.every(res => res.status === 200));
    assert.ok(results.every(res => JSON.stringify(res.json()) === '{"streams":[]}'));
    assert.ok(results.every(res => res.headers['cache-control'] === 'public, max-age=0, s-maxage=60, stale-while-revalidate=120'));
  } finally {
    globalThis.fetch = originalFetch;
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
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return { ok: true, status: 200, json: async () => ({ meta: {} }), text: async () => '' };
  };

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
    assert.ok(responses.every(res => res.status === 200));
    assert.ok(responses.every(res => JSON.stringify(res.json()) === '{"streams":[]}'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
