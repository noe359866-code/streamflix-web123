import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { setRuntimeFetch } from '../addon/compat.js';
import { handleApiRequest } from '../addon/http.js';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';
import { clearPlatformCache } from '../addon/platforms.js';
import { resetProviderGates } from '../addon/provider-gates.js';
import { clearRatingsCache } from '../addon/ratings.js';

const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const baseToken = {
  region: 'NI', qualities: ['1080p'], languages: ['latino'], languageVersion: 2,
  sort: 'seeders', limit: 5
};
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' }
});
const deferred = () => {
  let resolve;
  const promise = new Promise(resolvePromise => { resolve = resolvePromise; });
  return { promise, resolve };
};

function mockExchange(url) {
  const req = new EventEmitter();
  Object.assign(req, { method: 'GET', url, headers: { host: 'example.test' }, aborted: false });
  const headers = {};
  let status = 200;
  let body = '';
  let headersSent = false;
  let writableEnded = false;
  const res = new EventEmitter();
  Object.assign(res, {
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
  });
  return {
    req,
    res,
    get status() { return status; },
    get headers() { return headers; },
    get body() { return body; },
    json() { return JSON.parse(body); }
  };
}

async function within(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), ms); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function clearCaches() {
  clearNuvioCatalogCache();
  clearPlatformCache();
  clearRatingsCache();
  resetProviderGates();
}

test('el presupuesto agotado responde 504 JSON en HTTP real en vez de dejar la conexión colgada', async t => {
  const errors = [];
  const audits = [];
  const pendingFetcher = (url, options = {}) => {
    if (options.signal?.aborted) return Promise.reject(options.signal.reason);
    return new Promise((_, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    });
  };
  const server = http.createServer((req, res) => {
    handleApiRequest(req, res, pendingFetcher, {
      requestBudgetMs: 40,
      audit: (event, fields) => audits.push({ event, fields })
    }).catch(error => errors.push(error));
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  for (let index = 0; index < 4; index++) {
    const response = await fetch(`http://127.0.0.1:${port}/stream/movie/tt0133093.json?intento=${index}`, {
      signal: AbortSignal.timeout(500)
    });
    assert.equal(response.status, 504);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('retry-after'), '15');
    const body = await response.json();
    assert.equal(body.code, 'UPSTREAM_TIMEOUT');
    assert.deepEqual(body.streams, []);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []);
  const timeoutAudits = audits.filter(entry => entry.event === 'api.request_timeout');
  assert.ok(timeoutAudits.length > 0, 'el timeout debe quedar visible en los logs del origen');
  assert.ok(timeoutAudits.every(entry => entry.fields.routeType === 'stream' && entry.fields.status === 504));
});

test('Nuvio y TMDb empiezan en paralelo y conservan los catálogos del manifiesto', async t => {
  clearCaches();
  t.after(clearCaches);
  const nuvioGate = deferred();
  const tmdbGate = deferred();
  const nuvioStarted = deferred();
  const tmdbStarted = deferred();
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'catalog.nuvio.tv') {
      nuvioStarted.resolve();
      await nuvioGate.promise;
      return jsonResponse({ catalogs: [{ type: 'movie', id: 'trending', name: 'Nuvio paralelo' }] });
    }
    if (url.hostname === 'api.themoviedb.org') {
      tmdbStarted.resolve();
      await tmdbGate.promise;
      return jsonResponse({ results: [{ provider_id: 8, provider_name: 'Netflix', display_priorities: { NI: 0 } }] });
    }
    throw new Error(`Origen inesperado: ${url.hostname}`);
  };
  const token = encodeToken({
    ...baseToken,
    catalogs: { imdb: false, nuvio: true, tmdb: true },
    tmdbKey: '0123456789abcdef0123456789abcdef',
    tmdbProviders: [8]
  });
  const exchange = mockExchange(`/${token}/manifest.json`);
  const pending = handleApiRequest(exchange.req, exchange.res, fetcher, {
    nuvioManifestWaitMs: 1000,
    requestBudgetMs: 2000,
    audit: () => {}
  });
  try {
    await within(nuvioStarted.promise, 200, 'Nuvio no empezó');
    await within(tmdbStarted.promise, 300, 'TMDb esperaba a que terminara Nuvio');
    nuvioGate.resolve();
    tmdbGate.resolve();
    assert.equal(await pending, true);
    assert.equal(exchange.status, 200);
    assert.ok(exchange.json().catalogs.some(catalog => catalog.id === 'watch_movie_8'));
    assert.ok(exchange.json().catalogs.some(catalog => catalog.name === 'Nuvio paralelo'));
  } finally {
    nuvioGate.resolve();
    tmdbGate.resolve();
    await pending.catch(() => {});
  }
});

test('streams y puntuaciones comparten una sola descarga de Cinemeta sin perder la tarjeta', async t => {
  clearCaches();
  let metadataCalls = 0;
  const id = 'tt9000001';
  const liveFetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === `/meta/movie/${id}.json`) {
      metadataCalls++;
      await new Promise(resolve => setTimeout(resolve, 20));
      return jsonResponse({ meta: { id, type: 'movie', name: 'Benchmark', year: '2026', imdbRating: '8.7', genres: ['Action'] } });
    }
    if (url.hostname.includes('fanpelis')) {
      return jsonResponse({ streams: [{ name: 'FanPelis · HLS', url: 'https://cdn.example/master.m3u8' }] });
    }
    return jsonResponse({ error: 'test' }, 503);
  };
  const restore = setRuntimeFetch(liveFetcher);
  t.after(() => {
    restore();
    clearCaches();
  });
  const token = encodeToken({
    ...baseToken,
    catalogs: { imdb: false, nuvio: false, tmdb: false },
    displayMode: 'info'
  });
  const exchange = mockExchange(`/${token}/stream/movie/${id}.json`);
  assert.equal(await handleApiRequest(exchange.req, exchange.res, undefined, { audit: () => {} }), true);
  assert.equal(exchange.status, 200);
  assert.equal(metadataCalls, 1);
  const rating = exchange.json().streams.find(stream => stream.name === 'Puntuaciones');
  assert.match(rating?.title || '', /IMDb 8\.7/);
  assert.ok(exchange.json().streams.some(stream => stream.name === 'FanPelis · HLS'));
});

test('el close normal de IncomingMessage no cancela una respuesta todavía pendiente', async t => {
  clearCaches();
  t.after(clearCaches);
  const gate = deferred();
  const started = deferred();
  const fetcher = async () => {
    started.resolve();
    await gate.promise;
    return jsonResponse({ catalogs: [{ type: 'movie', id: 'trending', name: 'Nuvio close' }] });
  };
  const exchange = mockExchange('/manifest.json');
  let settled = false;
  const pending = handleApiRequest(exchange.req, exchange.res, fetcher, {
    nuvioManifestWaitMs: 500,
    requestBudgetMs: 1000,
    audit: () => {}
  }).then(value => { settled = true; return value; });
  try {
    await within(started.promise, 200, 'Nuvio no empezó');
    exchange.req.emit('close');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false, 'leer la petición no equivale a que el cliente se desconecte');
    gate.resolve();
    assert.equal(await pending, true);
    assert.equal(exchange.status, 200);
    assert.ok(exchange.json().catalogs.some(catalog => catalog.name === 'Nuvio close'));
  } finally {
    gate.resolve();
    await pending.catch(() => {});
  }
});
