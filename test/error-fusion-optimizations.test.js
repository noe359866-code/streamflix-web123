import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';

import {
  AddonError,
  classifyError,
  parseRetryAfterMs,
  runWithRequestContext
} from '../addon/errors.js';
import { assertCompleteResponse, createRequestScheduler } from '../addon/request.js';
import { createRequestGate } from '../addon/request-gate.js';
import { providerGateStats, resetProviderGates } from '../addon/provider-gates.js';
import { isAntiBotChallenge, magnetTrackerList, withMirrorFailover } from '../addon/providers/support.js';
import { loadTitleCandidates } from '../addon/spanish.js';
import { selectStreams } from '../addon/stream-results.js';
import { dedupeFinalStreams, formatFusedSource, getStreams } from '../addon/index.js';
import { acceptsGzip, handleApiRequest } from '../addon/http.js';
import { handleWebTorrentSearch } from '../addon/web-torrents.js';

function createMockRes() {
  const headers = {};
  const chunks = [];
  return {
    status: 0,
    headers,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = String(value);
    },
    writeHead(status, extra = {}) {
      this.status = status;
      this.headersSent = true;
      for (const [k, v] of Object.entries(extra)) {
        headers[String(k).toLowerCase()] = String(v);
      }
    },
    end(payload) {
      if (payload !== undefined) {
        chunks.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload)));
      }
      this.headersSent = true;
      this.writableEnded = true;
    },
    rawBuffer() {
      return Buffer.concat(chunks);
    },
    text() {
      const buf = this.rawBuffer();
      if (headers['content-encoding'] === 'gzip') return gunzipSync(buf).toString('utf8');
      return buf.toString('utf8');
    }
  };
}

test('parseRetryAfterMs y classifyError amplían cobertura de timeouts, códigos HTTP y Retry-After sin filtrar secretos', () => {
  assert.equal(parseRetryAfterMs('30'), 30_000);
  assert.equal(parseRetryAfterMs('0.2'), 1_000);
  assert.equal(parseRetryAfterMs('9999'), 900_000);
  assert.equal(parseRetryAfterMs('invalid'), null);
  const futureDate = new Date(Date.now() + 45_000).toUTCString();
  const parsedDateMs = parseRetryAfterMs(futureDate);
  assert.ok(parsedDateMs >= 40_000 && parsedDateMs <= 46_000);

  for (const code of ['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) {
    const direct = Object.assign(new Error(`connect ${code} 198.51.100.7:443`), { code });
    const classified = classifyError(direct);
    assert.equal(classified.code, 'UPSTREAM_TIMEOUT');
    assert.equal(classified.status, 504);
    assert.ok(!classified.message.includes('198.51.100.7'));

    const nested = new TypeError('fetch failed', { cause: { code } });
    assert.equal(classifyError(nested).code, 'UPSTREAM_TIMEOUT');
  }

  const legalBlock = Object.assign(new Error('HTTP 451 https://secret.example/api?key=tok123'), { status: 451 });
  const legalSafe = classifyError(legalBlock);
  assert.equal(legalSafe.code, 'SOURCE_ACCESS_DENIED');
  assert.equal(legalSafe.status, 503);
  assert.ok(!legalSafe.message.includes('secret.example'));
  assert.ok(!legalSafe.message.includes('tok123'));

  assert.equal(classifyError(new URIError('URI malformed')).code, 'INVALID_RESPONSE');
  assert.equal(classifyError(new RangeError('offset is out of bounds')).code, 'INVALID_RESPONSE');

  const rateResp = new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '37' } });
  assert.throws(
    () => assertCompleteResponse(rateResp),
    err => err.status === 429 && err.retryAfterMs === 37_000
  );
  try {
    assertCompleteResponse(rateResp);
  } catch (err) {
    const safe = classifyError(err);
    assert.equal(safe.code, 'RATE_LIMITED');
    assert.equal(safe.retryAfterMs, 37_000);
  }
});

test('createRequestScheduler prioriza carril high sobre low y limpia cancelaciones en cola al instante', async () => {
  const scheduler = createRequestScheduler({ maxConcurrent: 1, maxPerOrigin: 1, maxQueued: 16 });
  const order = [];
  let releaseFirst;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });

  const first = scheduler.run('https://idx.example', async () => {
    order.push('first');
    await firstGate;
    return 'ok-1';
  });

  const lowCtrl = new AbortController();
  const cancelledLow = scheduler.run('https://idx.example', async () => {
    order.push('cancelled');
  }, lowCtrl.signal, 'low');

  const lowTask = scheduler.run('https://idx.example', async () => {
    order.push('low');
    return 'ok-low';
  }, undefined, 'low');

  const highTask = scheduler.run('https://idx.example', async () => {
    order.push('high');
    return 'ok-high';
  }, undefined, 'high');

  assert.equal(scheduler.queued, 3);
  lowCtrl.abort();
  await assert.rejects(cancelledLow, { name: 'AbortError' });
  assert.equal(scheduler.queued, 2);

  releaseFirst();
  await Promise.all([first, lowTask, highTask]);
  assert.deepEqual(order, ['first', 'high', 'low']);
});

test('createRequestGate soporta disyuntor exponencial, respeta Retry-After e ignora abortos del cliente', async () => {
  let now = 1_000_000;
  const gate = createRequestGate({
    ttlMs: 60_000,
    propagateErrors: true,
    failureThreshold: 2,
    baseBackoffMs: 10_000,
    maxBackoffMs: 60_000,
    respectRetryAfter: true,
    now: () => now
  });

  // Un aborto del cliente dentro de runWithRequestContext NO abre el disyuntor.
  const clientCtrl = new AbortController();
  clientCtrl.abort();
  await runWithRequestContext({ signal: clientCtrl.signal }, async () => {
    await assert.rejects(
      gate('abort-key', async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }),
      { name: 'AbortError' }
    );
  });
  assert.equal(gate.stats().consecutiveFailures, 0);

  // Un fallo con Retry-After activa enfriamiento inmediato y dos fallos de red abren el disyuntor exponencial.
  let calls = 0;
  await assert.rejects(gate('k1', async () => {
    calls += 1;
    throw Object.assign(new Error('HTTP 503'), { status: 503 });
  }), { status: 503 });
  assert.equal(gate.stats().backoffUntil, 0);

  await assert.rejects(gate('k2', async () => {
    calls += 1;
    throw new AddonError('RATE_LIMITED', 'rate limit', 503, { retryAfterMs: 25_000 });
  }), { code: 'RATE_LIMITED' });
  assert.equal(calls, 2);
  assert.equal(gate.stats().backoffUntil, now + 25_000);

  // Mientras el circuito está abierto, rechaza rápido sin invocar al upstream.
  await assert.rejects(gate('k3', async () => {
    calls += 1;
    return ['unexpected'];
  }), err => err.code === 'RATE_LIMITED' && err.retryAfterMs === 25_000);
  assert.equal(calls, 2);

  // Tras expirar la ventana de enfriamiento, permite recuperar y cierra el circuito.
  now += 25_001;
  const recovered = await gate('k3', async () => {
    calls += 1;
    return ['ok'];
  });
  assert.deepEqual(recovered, ['ok']);
  assert.equal(calls, 3);
  assert.equal(gate.stats().backoffUntil, 0);
  assert.equal(gate.stats().consecutiveFailures, 0);
});

test('withMirrorFailover e isAntiBotChallenge rotan espejos, preservan prioridad de error y respetan cooldown activo', async () => {
  assert.equal(isAntiBotChallenge('<html><title>Attention Required! | Cloudflare</title></html>'), true);
  assert.equal(isAntiBotChallenge('<html><body><table><tr><td>Dune 2021</td></tr></table></body></html>'), false);

  const cooldownMap = new Map();
  const mirrors = ['https://m1.example', 'https://m2.example'];
  let calls = 0;
  await assert.rejects(
    withMirrorFailover(mirrors, cooldownMap, true, async base => {
      calls += 1;
      if (base === 'https://m1.example') throw Object.assign(new Error('HTTP 429'), { status: 429 });
      throw Object.assign(new Error('HTTP 503'), { status: 503 });
    }),
    err => classifyError(err).code === 'RATE_LIMITED'
  );
  assert.equal(calls, 2);

  // Con ambos espejos en cooldown activo y trackHealth=true, rechaza de inmediato sin tocar la red.
  await assert.rejects(
    withMirrorFailover(mirrors, cooldownMap, true, async () => {
      calls += 1;
      return [];
    }),
    { code: 'UPSTREAM_UNAVAILABLE' }
  );
  assert.equal(calls, 2);
});

test('loadTitleCandidates coalesces peticiones concurrentes de AKAs en IMDb para el mismo fetcher e ID', async () => {
  let imdbCalls = 0;
  const nextData = JSON.stringify({
    props: {
      pageProps: {
        contentData: {
          data: {
            title: {
              originalTitleText: { text: 'Dune: Part Two' },
              akas: {
                edges: [
                  { node: { text: 'Dune: Parte Dos', country: { id: 'ES' }, language: { id: 'es' } } }
                ]
              }
            }
          }
        }
      }
    }
  });
  const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${nextData}</script></body></html>`;
  const fetcher = async () => {
    imdbCalls += 1;
    await new Promise(resolve => setTimeout(resolve, 15));
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };

  const results = await Promise.all([
    loadTitleCandidates(fetcher, 'tt15239678', { name: 'Dune: Part Two' }),
    loadTitleCandidates(fetcher, 'tt15239678', { name: 'Dune: Part Two' }),
    loadTitleCandidates(fetcher, 'tt15239678', { name: 'Dune: Part Two' }),
    loadTitleCandidates(fetcher, 'tt15239678', { name: 'Dune: Part Two' })
  ]);
  assert.equal(imdbCalls, 1);
  for (const titles of results) {
    assert.ok(titles.includes('Dune: Part Two'));
    assert.ok(titles.includes('Dune: Parte Dos'));
  }
});

test('fusión conmutativa por infoHash une 3+ fuentes, especificaciones técnicas, idiomas, trackers y etiqueta Primary +N', () => {
  const hash = 'abcdef0123456789abcdef0123456789abcdef01';
  const candidates = [
    {
      source: 'SolidTorrents',
      name: 'Dune 2021 2160p',
      hash,
      magnet: `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}`,
      seeders: 42,
      size: 8_000_000_000
    },
    {
      source: 'Knaben',
      name: 'Dune.2021.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX',
      hash,
      magnet: `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent('udp://open.stealth.si:80/announce')}`,
      seeders: 210,
      size: 19_500_000_000,
      languages: ['english']
    },
    {
      source: 'MejorTorrent',
      name: 'Dune (2021) [2160p] [Dual Castellano Ingles] [Sub Español]',
      hash,
      magnet: `magnet:?xt=urn:btih:${hash}`,
      languages: ['spanish', 'english']
    }
  ];

  const forwardItems = [];
  const reverseItems = [];
  const streamCfg = { qualities: ['2160p', '1080p', '720p', 'other'], sort: 'seeders', limit: 10 };
  const forward = selectStreams(candidates, {
    meta: { name: 'Dune', year: '2021' },
    type: 'movie',
    config: streamCfg,
    collect: forwardItems
  });
  const reverse = selectStreams([...candidates].reverse(), {
    meta: { name: 'Dune', year: '2021' },
    type: 'movie',
    config: streamCfg,
    collect: reverseItems
  });

  assert.equal(forward.length, 1);
  assert.equal(reverse.length, 1);
  assert.equal(forwardItems[0].seeders, 210);
  assert.equal(reverseItems[0].seeders, 210);
  assert.equal(forwardItems[0].sizeBytes, 19_500_000_000);
  assert.equal(reverseItems[0].sizeBytes, 19_500_000_000);
  assert.equal(forwardItems[0].name, 'Dune.2021.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX');
  assert.equal(reverseItems[0].name, 'Dune.2021.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX');
  assert.deepEqual(
    forwardItems[0].languages.map(l => l.id).sort(),
    ['castellano', 'ingles']
  );
  assert.deepEqual(forwardItems[0].specs, reverseItems[0].specs);
  assert.ok(forwardItems[0].specs.includes('Dolby Vision'));
  assert.ok(forwardItems[0].specs.includes('HDR'));
  assert.ok(forwardItems[0].specs.includes('HEVC'));
  assert.ok(forwardItems[0].specs.includes('WEB-DL'));
  assert.ok(forwardItems[0].specs.includes('Atmos'));
  assert.equal(forwardItems[0].sources.length, 3);
  assert.match(forward[0].title, /⚡ [^\n]+\+2/);
  assert.equal(formatFusedSource(['Knaben', 'SolidTorrents', 'MejorTorrent']), 'Knaben +2');

  const trackers = magnetTrackerList(forwardItems[0].magnet);
  assert.ok(trackers.includes('udp://tracker.opentrackr.org:1337/announce'));
  assert.ok(trackers.includes('udp://open.stealth.si:80/announce'));
});

test('dedupeFinalStreams elimina duplicados exactos por infoHash+fileIdx y URL conservando episodios distintos', () => {
  const hash = '1111111111111111111111111111111111111111';
  const deduped = dedupeFinalStreams([
    { name: 'RD ⚡ 1080p', url: 'https://cdn.debrid.example/video/dune.mkv#part1' },
    { name: 'AD ⚡ 1080p', url: 'https://cdn.debrid.example/video/dune.mkv#part2' },
    { name: 'Magnetar\n1080p', infoHash: hash, fileIdx: 0 },
    { name: 'Magnetar\n1080p dup', infoHash: hash.toUpperCase(), fileIdx: 0 },
    { name: 'Magnetar\n1080p alt', infoHash: hash, fileIdx: 2 }
  ]);
  assert.equal(deduped.length, 3);
  assert.equal(deduped[0].url, 'https://cdn.debrid.example/video/dune.mkv#part1');
  assert.equal(deduped[1].fileIdx, 0);
  assert.equal(deduped[2].fileIdx, 2);
});

test('HTTP sendJsonPayload comprime en gzip asíncrono, propaga Retry-After dinámico, expone métricas de gates y aísla fallos inesperados', async () => {
  resetProviderGates();
  // 1) Gzip asíncrono + Retry-After dinámico desde cabecera aguas arriba en /api/torrent-search
  const searchUrl = new URL('https://magnetar.example/api/torrent-search?imdb=tt1160419&type=movie');
  const failRes = createMockRes();
  await handleWebTorrentSearch(
    { method: 'GET', url: searchUrl.pathname + searchUrl.search, headers: { host: 'magnetar.example' } },
    failRes,
    searchUrl,
    {
      fetcher: async raw => {
        const u = new URL(raw);
        if (u.hostname === 'v3-cinemeta.strem.io') {
          return Response.json({ meta: { id: 'tt1160419', type: 'movie', name: 'Dune', year: '2021' } });
        }
        return new Response('Rate limit', { status: 429, headers: { 'Retry-After': '42' } });
      }
    }
  );
  assert.equal(failRes.status, 503);
  assert.equal(failRes.headers['retry-after'], '42');
  const failJson = JSON.parse(failRes.text());
  assert.equal(failJson.code, 'SOURCES_UNAVAILABLE');
  assert.ok(failJson.stats.byCode.RATE_LIMITED >= 1);

  // 2) acceptsGzip respeta pesos RFC 9110 (q=0.9 / q=0.05 válidos; q=0 / q=0.000 rechazados) y comprime en gzip asíncrono
  assert.equal(acceptsGzip({ headers: { 'accept-encoding': 'br, gzip;q=0.9' } }), true);
  assert.equal(acceptsGzip({ headers: { 'accept-encoding': 'gzip;q=0.05' } }), true);
  assert.equal(acceptsGzip({ headers: { 'accept-encoding': 'gzip;q=0' } }), false);
  assert.equal(acceptsGzip({ headers: { 'accept-encoding': 'br, gzip;q=0.000' } }), false);
  const catalogRes = createMockRes();
  const sampleMetas = Array.from({ length: 12 }, (_, idx) => ({
    id: `tt10000${String(idx).padStart(2, '0')}`,
    type: 'movie',
    name: `Película Internacional de Prueba Número ${idx + 1}`,
    poster: `https://images.metahub.space/poster/medium/tt10000${String(idx).padStart(2, '0')}/img`,
    releaseInfo: '2024',
    description: 'Sinopsis verificada de prueba para validar compresión gzip asíncrona.'
  }));
  const handledCatalog = await handleApiRequest(
    {
      method: 'GET',
      url: '/catalog/movie/cm_top.json',
      headers: { host: 'magnetar.example', 'accept-encoding': 'br, gzip;q=0.9' }
    },
    catalogRes,
    async () => Response.json({ metas: sampleMetas })
  );
  assert.equal(handledCatalog, true);
  assert.equal(catalogRes.status, 200);
  assert.equal(catalogRes.headers['content-encoding'], 'gzip');
  const parsedCatalog = JSON.parse(catalogRes.text());
  assert.equal(parsedCatalog.metas.length, 12);

  // 3) /api/metrics expone providerGates y responseCache con token válido
  const metricsRes = createMockRes();
  await handleApiRequest(
    {
      method: 'GET',
      url: '/api/metrics',
      headers: { host: 'magnetar.example', authorization: 'Bearer test-secret-metrics-token' }
    },
    metricsRes,
    undefined,
    { metricsToken: 'test-secret-metrics-token' }
  );
  assert.equal(metricsRes.status, 200);
  const metricsBody = JSON.parse(metricsRes.text());
  assert.equal(metricsBody.ok, true);
  assert.ok(metricsBody.providerGates.total >= 60);
  assert.equal(typeof providerGateStats().knaben.cached, 'number');
  assert.equal(typeof metricsBody.responseCache.entries, 'number');

  // 4) Frontera de error estructurada en handleApiRequest captura fallos internos inesperados
  const auditEvents = [];
  const errRes = createMockRes();
  const brokenLimiter = {
    async consume() {
      throw new Error('redis clusterboom https://internal-redis.local:6379');
    }
  };
  const handledBroken = await handleApiRequest(
    {
      method: 'GET',
      url: '/stream/movie/tt1160419.json',
      headers: { host: 'magnetar.example' },
      socket: { remoteAddress: '203.0.113.10' }
    },
    errRes,
    undefined,
    {
      rateLimiter: brokenLimiter,
      audit: (event, payload) => auditEvents.push({ event, payload })
    }
  );
  assert.equal(handledBroken, true);
  assert.equal(errRes.status, 500);
  assert.equal(errRes.headers['cache-control'], 'no-store');
  assert.equal(errRes.headers['access-control-allow-origin'], '*');
  const errJson = JSON.parse(errRes.text());
  assert.equal(errJson.code, 'INTERNAL_ERROR');
  assert.ok(!JSON.stringify(errJson).includes('internal-redis'));
  assert.equal(auditEvents[0]?.event, 'api.unhandled_error');
});

test('UI de búsqueda muestra botón Reintentar ante 503 + Retry-After, desglose por código y filtra por fuentes fusionadas', async () => {
  const [html, scriptCode] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8')
  ]);
  const hash = '2222222222222222222222222222222222222222';
  let attempt = 0;

  const dom = new JSDOM(html, {
    url: 'https://magnetar.example/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.fetch = async url => {
    attempt += 1;
    if (String(url).includes('/api/torrent-search/titles')) {
      return new Response(JSON.stringify({ ok: true, titles: [] }), { status: 200 });
    }
    if (attempt === 1) {
      return new Response(JSON.stringify({
        ok: false,
        code: 'SOURCES_UNAVAILABLE',
        error: 'Ninguna fuente de torrents pudo responder.',
        stats: { total: 0, succeeded: 0, failed: 3, degraded: true, byCode: { RATE_LIMITED: 2, UPSTREAM_TIMEOUT: 1 }, failures: [{ source: 'knaben', code: 'RATE_LIMITED' }] }
      }), { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '28' } });
    }
    return new Response(JSON.stringify({
      ok: true,
      status: 'results',
      work: { type: 'movie', imdbId: 'tt1160419', tmdbId: 438631, name: 'Dune', year: 2021 },
      torrents: [{
        infoHash: hash,
        name: 'Dune.2021.1080p.WEB-DL.DDP5.1.H.264',
        magnet: `magnet:?xt=urn:btih:${hash}&dn=Dune`,
        quality: '1080p',
        specs: ['WEB-DL'],
        sizeBytes: 4_294_967_296,
        seeders: 120,
        languages: [{ id: 'ingles', label: 'Inglés' }, { id: 'latino', label: 'Latino' }],
        subtitles: [],
        source: 'Knaben +1',
        sources: ['Knaben', 'SolidTorrents']
      }],
      stats: {
        total: 1,
        succeeded: 62,
        failed: 2,
        degraded: true,
        byCode: { UPSTREAM_TIMEOUT: 2 },
        failures: [{ source: 'yts', code: 'UPSTREAM_TIMEOUT' }, { source: 'nyaa', code: 'UPSTREAM_TIMEOUT' }]
      }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  window.eval(scriptCode);
  const doc = window.document;
  const imdbInput = doc.getElementById('ts-imdb');
  const form = doc.getElementById('ts-form');
  imdbInput.value = 'tt1160419';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(resolve => setTimeout(resolve, 40));

  const errorBox = doc.getElementById('ts-form-error');
  assert.equal(errorBox.hidden, false);
  assert.match(errorBox.textContent, /28 s/);
  const retryBtn = errorBox.querySelector('.ts-btn--retry');
  assert.ok(retryBtn, 'debe renderizar botón Reintentar en fallos 503');

  // Al pulsar Reintentar ejecuta la segunda consulta y muestra el torrent fusionado.
  retryBtn.click();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(errorBox.hidden, true);
  assert.equal(doc.getElementById('ts-diagnostics'), null, 'sin panel de diagnóstico por fuente');

  // Filtrar por el nombre de una fuente secundaria fusionada ("solidtorrents") mantiene la tarjeta visible.
  const textFilter = doc.getElementById('ts-filter-text');
  textFilter.value = 'solidtorrents';
  textFilter.dispatchEvent(new window.Event('input', { bubbles: true }));
  const renderedCards = doc.querySelectorAll('#ts-results .ts-torrent');
  assert.equal(renderedCards.length, 1);
});
