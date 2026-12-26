import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import {
  applyRpdbPosters,
  effectiveCatalogSources,
  effectiveTmdbEnv,
  isValidRpdbKey,
  isValidTmdbKey,
  normalizeCatalogSources,
  selectPlatformCatalogs
} from '../addon/catalog-options.js';
import { parseConfig } from '../addon/config.js';
import { clearCatalogCache } from '../addon/catalog.js';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';
import { clearPlatformCache, getPlatformCatalog, platformCatalogs } from '../addon/platforms.js';
import { handleApiRequest } from '../addon/http.js';

function createMockRes() {
  const headers = {};
  return {
    status: 200,
    headers,
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status;
      this.headersSent = true;
      for (const [k, v] of Object.entries(extra)) headers[String(k).toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
      this.writableEnded = true;
    },
    json() { return JSON.parse(this.body); }
  };
}

const encodeToken = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');

test('catalog-options valida claves TMDb/RPDB, elige v3 vs v4 y aplica pósters RPDB solo a IMDb', () => {
  const v3Key = '0123456789abcdef0123456789abcdef';
  const v4Token = 'eyJhbGciOiJIUzI1NiJ9.payload_segment_value.signature_segment';
  assert.equal(isValidTmdbKey(v3Key), true);
  assert.equal(isValidTmdbKey(v4Token), true);
  assert.equal(isValidTmdbKey('short'), false);
  assert.equal(isValidTmdbKey('bad key with spaces 12345'), false);

  assert.equal(isValidRpdbKey('t0-free-rpdb'), true);
  assert.equal(isValidRpdbKey('my_key_2026'), true);
  assert.equal(isValidRpdbKey('ab'), false);
  assert.equal(isValidRpdbKey('bad/key'), false);

  assert.deepEqual(effectiveTmdbEnv({ tmdbKey: v3Key }, {}), { TMDB_API_KEY: v3Key });
  assert.deepEqual(effectiveTmdbEnv({ tmdbKey: v4Token }, {}), { TMDB_READ_ACCESS_TOKEN: v4Token });
  const baseEnv = { TMDB_API_KEY: 'server-fallback' };
  assert.equal(effectiveTmdbEnv({}, baseEnv), baseEnv);

  const metas = [
    { id: 'tt0133093', type: 'movie', name: 'The Matrix', poster: 'https://orig/poster.jpg' },
    { id: 'tmdb:603', type: 'movie', name: 'No IMDb', poster: 'https://orig/other.jpg' }
  ];
  const rated = applyRpdbPosters(metas, 't0-free-rpdb');
  assert.equal(rated[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(rated[1].poster, 'https://orig/other.jpg');
  assert.equal(applyRpdbPosters(metas, 'bad/key'), metas);

  assert.deepEqual(normalizeCatalogSources({ tmdb: true }), { imdb: true, nuvio: true, tmdb: true });
  assert.equal(normalizeCatalogSources({ unknown: true }), null);
  assert.deepEqual(effectiveCatalogSources(undefined), { imdb: true, nuvio: true, tmdb: false });

  const many = Array.from({ length: 8 }, (_, i) => ({ type: 'movie', id: `watch_movie_${i + 1}`, name: `P${i + 1}` }));
  assert.equal(selectPlatformCatalogs(many).length, 5);
  assert.deepEqual(selectPlatformCatalogs(many, [7, 2]).map(c => c.id), ['watch_movie_2', 'watch_movie_7']);
});

test('parseConfig valida catalogs, tmdbKey, tmdbProviders y rpdbKey manteniendo compatibilidad', () => {
  const base = { qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 20 };
  const legacy = parseConfig(encodeToken(base), {});
  assert.equal('catalogSources' in legacy, false);
  assert.equal('tmdbKey' in legacy, false);
  assert.equal('rpdbKey' in legacy, false);
  assert.equal('tmdbProviders' in legacy, false);

  const configured = parseConfig(encodeToken({
    ...base,
    catalogs: { imdb: true, nuvio: false, tmdb: true },
    tmdbKey: '  0123456789abcdef0123456789abcdef  ',
    tmdbProviders: [8, 337],
    rpdbKey: '  t0-free-rpdb  '
  }), {});
  assert.deepEqual(configured.catalogSources, { imdb: true, nuvio: false, tmdb: true });
  assert.equal(configured.tmdbKey, '0123456789abcdef0123456789abcdef');
  assert.deepEqual(configured.tmdbProviders, [8, 337]);
  assert.equal(configured.rpdbKey, 't0-free-rpdb');

  assert.equal(parseConfig(encodeToken({ ...base, catalogs: { imdb: 'yes' } }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, tmdbKey: 'short' }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, rpdbKey: 'a b' }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, tmdbProviders: [8, 8] }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, tmdbProviders: Array.from({ length: 13 }, (_, i) => i + 1) }), {}), null);
});

test('platforms no entrega caché de TMDb si faltan credenciales en env', async () => {
  clearPlatformCache();
  const fetcher = async () => ({ ok: true, json: async () => ({ results: [{ provider_id: 8, provider_name: 'Netflix' }] }) });
  assert.equal((await platformCatalogs('NI', fetcher, { TMDB_API_KEY: 'valid-key-1234567890' })).length, 2);
  await assert.rejects(platformCatalogs('NI', fetcher, {}), /credencial/);
  await assert.rejects(getPlatformCatalog('movie', 8, 'NI', 0, fetcher, {}), /credencial/);
  clearPlatformCache();
});

test('HTTP aplica fuentes de catálogo, TMDb del usuario, RPDB y cabeceras no-store', async () => {
  clearCatalogCache();
  clearNuvioCatalogCache();
  clearPlatformCache();
  const oldKey = process.env.TMDB_API_KEY;
  const oldToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const oldAccessToken = process.env.TMDB_ACCESS_TOKEN;
  delete process.env.TMDB_API_KEY;
  delete process.env.TMDB_READ_ACCESS_TOKEN;
  delete process.env.TMDB_ACCESS_TOKEN;

  const calls = [];
  const v4Token = 'eyJhbGciOiJIUzI1NiJ9.user_payload_value.user_signature_val';
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ url, auth: new Headers(options.headers).get('authorization') });
    if (url.hostname.includes('cinemeta')) {
      return { ok: true, json: async () => ({ metas: [{ id: 'tt0133093', name: 'The Matrix', type: 'movie' }] }) };
    }
    if (url.hostname === 'api.themoviedb.org') {
      if (url.pathname.includes('/watch/providers/')) {
        return { ok: true, json: async () => ({ results: [
          { provider_id: 8, provider_name: 'Netflix', display_priorities: { NI: 0 } },
          { provider_id: 337, provider_name: 'Disney Plus', display_priorities: { NI: 1 } }
        ] }) };
      }
      if (url.pathname.includes('/discover/')) {
        return { ok: true, json: async () => ({ total_pages: 1, results: [{ id: 603, title: 'The Matrix', poster_path: '/m.jpg' }] }) };
      }
      return { ok: true, json: async () => ({ imdb_id: 'tt0133093' }) };
    }
    throw new Error(`Unexpected host: ${url.hostname}`);
  };
  const request = async url => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url, headers: { host: 'example.test' } }, res, fetcher);
    return res;
  };
  try {
    // Conserva el contrato del endpoint de estado, limitado a indicadores booleanos.
    const statusRes = await request('/api/direct-sources');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers['cache-control'], 'no-store');
    assert.deepEqual(statusRes.json(), { telegram: { configured: false }, youplex: { configured: false, imdbLookupConfigured: false } });

    // Token con TMDb propio (v4), Nuvio desactivado y RPDB.
    const token = encodeToken({
      region: 'NI', qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 20,
      catalogs: { imdb: true, nuvio: false, tmdb: true },
      tmdbKey: v4Token,
      tmdbProviders: [8],
      rpdbKey: 't0-free-rpdb'
    });
    const manifestRes = await request(`/${token}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers['cache-control'], 'no-store');
    const catalogIds = manifestRes.json().catalogs.map(c => c.id);
    assert.ok(catalogIds.includes('cm_top'));
    assert.ok(catalogIds.includes('watch_movie_8'));
    assert.equal(catalogIds.includes('watch_movie_337'), false);
    assert.equal(calls.some(c => c.url.hostname === 'catalog.nuvio.tv'), false);
    assert.ok(calls.some(c => c.url.hostname === 'api.themoviedb.org' && c.auth === `Bearer ${v4Token}`));

    // Catálogo IMDb con póster reescrito a RPDB y sin caché pública.
    const cmRes = await request(`/${token}/catalog/movie/cm_top.json`);
    assert.equal(cmRes.status, 200);
    assert.equal(cmRes.headers['cache-control'], 'no-store');
    assert.equal(cmRes.json().metas[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');

    // Catálogo TMDb usando la clave del usuario y aplicando RPDB.
    const tmdbRes = await request(`/${token}/catalog/movie/watch_movie_8.json`);
    assert.equal(tmdbRes.status, 200);
    assert.equal(tmdbRes.headers['cache-control'], 'no-store');
    assert.equal(tmdbRes.json().metas[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');

    // Sin catálogos -> modo solo streams con resources: ['stream'].
    const streamOnlyToken = encodeToken({
      region: 'NI', qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 20,
      catalogs: { imdb: false, nuvio: false, tmdb: false }
    });
    const streamOnlyManifest = await request(`/${streamOnlyToken}/manifest.json`);
    assert.deepEqual(streamOnlyManifest.json().catalogs, []);
    assert.deepEqual(streamOnlyManifest.json().resources, ['stream']);
    const disabledCatalog = await request(`/${streamOnlyToken}/catalog/movie/cm_top.json`);
    assert.deepEqual(disabledCatalog.json().metas, []);
  } finally {
    if (oldKey !== undefined) process.env.TMDB_API_KEY = oldKey;
    if (oldToken !== undefined) process.env.TMDB_READ_ACCESS_TOKEN = oldToken;
    if (oldAccessToken !== undefined) process.env.TMDB_ACCESS_TOKEN = oldAccessToken;
    clearCatalogCache();
    clearNuvioCatalogCache();
    clearPlatformCache();
  }
});
