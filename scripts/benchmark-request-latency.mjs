#!/usr/bin/env node
// Benchmark hermético para comparar esta rama con un archive de la base:
//   node scripts/benchmark-request-latency.mjs /ruta/a/la/base
// No contacta con servicios reales: sustituye runtimeFetch por respuestas locales.
import assert from 'node:assert/strict';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] || process.cwd());
const load = relative => import(pathToFileURL(path.join(root, relative)).href);
const [
  { handleApiRequest },
  { setRuntimeFetch },
  { clearNuvioCatalogCache },
  { clearPlatformCache },
  { clearRatingsCache },
  { resetProviderGates }
] = await Promise.all([
  load('addon/http.js'),
  load('addon/compat.js'),
  load('addon/nuvio-catalogs.js'),
  load('addon/platforms.js'),
  load('addon/ratings.js'),
  load('addon/provider-gates.js')
]);

const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' }
});
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const baseToken = {
  region: 'NI', qualities: ['1080p'], languages: ['latino'], languageVersion: 2,
  sort: 'seeders', limit: 5
};

let handler;
const liveFetcher = (...args) => handler(...args);
const restoreFetch = setRuntimeFetch(liveFetcher);

async function request(url) {
  const headers = {};
  let status = 200;
  let body = '';
  let headersSent = false;
  let writableEnded = false;
  const req = { method: 'GET', url, headers: { host: 'example.test' }, aborted: false };
  const res = {
    destroyed: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    get headersSent() { return headersSent; },
    get writableEnded() { return writableEnded; },
    writeHead(code, extra = {}) {
      status = code;
      headersSent = true;
      for (const [name, value] of Object.entries(extra)) headers[String(name).toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) body += String(chunk);
      writableEnded = true;
    }
  };
  const handled = await handleApiRequest(req, res);
  assert.equal(handled, true);
  assert.equal(writableEnded, true, `${url} terminó sin respuesta HTTP`);
  return { status, headers, body, json: () => JSON.parse(body) };
}

function clearCaches() {
  clearNuvioCatalogCache();
  clearPlatformCache();
  clearRatingsCache();
  resetProviderGates();
}

async function measureManifest() {
  const token = encodeToken({
    ...baseToken,
    catalogs: { imdb: false, nuvio: true, tmdb: true },
    tmdbKey: '0123456789abcdef0123456789abcdef',
    tmdbProviders: [8]
  });
  handler = async input => {
    const url = new URL(input);
    if (url.hostname === 'catalog.nuvio.tv') {
      await delay(60);
      return jsonResponse({ catalogs: [{ type: 'movie', id: 'trending', name: 'Nuvio benchmark' }] });
    }
    if (url.hostname === 'api.themoviedb.org') {
      await delay(60);
      return jsonResponse({ results: [{ provider_id: 8, provider_name: 'Netflix', display_priorities: { NI: 0 } }] });
    }
    throw new Error(`Origen inesperado en benchmark de manifiesto: ${url.hostname}`);
  };
  const samples = [];
  for (let index = 0; index < 5; index++) {
    clearCaches();
    const started = performance.now();
    const response = await request(`/${token}/manifest.json`);
    samples.push(performance.now() - started);
    assert.equal(response.status, 200);
    assert.ok(response.json().catalogs.some(catalog => catalog.id === 'watch_movie_8'));
    assert.ok(response.json().catalogs.some(catalog => catalog.id.startsWith('nuvio_')));
  }
  return { samplesMs: samples.map(value => Number(value.toFixed(1))), medianMs: Number(median(samples).toFixed(1)) };
}

async function measureStreamMetadata() {
  const token = encodeToken({
    ...baseToken,
    catalogs: { imdb: false, nuvio: false, tmdb: false },
    displayMode: 'info'
  });
  const calls = [];
  const samples = [];
  // Una sola medida: los gates de proveedores conservan su ritmo aunque se limpie
  // su caché, y repetir en el mismo proceso mediría esperas anti-abuso ajenas al cambio.
  for (let index = 0; index < 1; index++) {
    clearCaches();
    const id = `tt900000${index + 1}`;
    let metadataCalls = 0;
    handler = async input => {
      const url = new URL(input);
      if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === `/meta/movie/${id}.json`) {
        metadataCalls++;
        await delay(40);
        return jsonResponse({ meta: { id, type: 'movie', name: 'Benchmark', year: '2026', imdbRating: '8.7', genres: [] } });
      }
      if (url.hostname.includes('fanpelis')) return jsonResponse({ streams: [] });
      // El resto de fuentes responde inmediato; sólo medimos metadatos compartidos.
      return jsonResponse({ error: 'benchmark' }, 503);
    };
    const started = performance.now();
    const response = await request(`/${token}/stream/movie/${id}.json`);
    samples.push(performance.now() - started);
    assert.equal(response.status, 200);
    calls.push(metadataCalls);
  }
  return {
    cinemetaCallsPerStream: calls,
    samplesMs: samples.map(value => Number(value.toFixed(1))),
    medianMs: Number(median(samples).toFixed(1))
  };
}

try {
  const manifest = await measureManifest();
  const stream = await measureStreamMetadata();
  console.log(JSON.stringify({ root, manifest, stream }, null, 2));
} finally {
  restoreFetch();
  clearCaches();
}
