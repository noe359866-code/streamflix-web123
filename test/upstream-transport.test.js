import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { withDeadline } from '../addon/errors.js';
import { createRequestGate } from '../addon/common.js';
import { fetchUpstream, boundResponse, createRequestScheduler } from '../addon/request.js';
import { createPublicLookup, isPublicHttpUrl } from '../addon/destinations.js';
import { getStreams } from '../addon/index.js';
import { getDiscoveryMediaStreams } from '../addon/discovery-media.js';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('el plazo aborta el transporte y no inicia otro mirror después de vencer', async () => {
  let calls = 0, networkSignal;
  const fetcher = (_url, { signal }) => {
    calls++; networkSignal = signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  await assert.rejects(withDeadline(async () => {
    try { await fetchUpstream(fetcher, 'https://public.example/search'); }
    catch { await fetchUpstream(fetcher, 'https://mirror.example/search'); }
  }, 20), { code: 'UPSTREAM_TIMEOUT' });
  await nextTurn();
  assert.equal(networkSignal.aborted, true);
  assert.equal(calls, 1);
});

test('el plazo incluye el cuerpo lento y cancela su lectura', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ cancel() { cancelled = true; } });
  await assert.rejects(withDeadline(() => fetchUpstream(async () => new Response(stream), 'https://public.example/torrent'), 20), { code: 'UPSTREAM_TIMEOUT' });
  await nextTurn();
  assert.equal(cancelled, true);
});

test('el plazo del salto devuelve UPSTREAM_TIMEOUT (504) y distingue la cancelación del cliente', async () => {
  let cancelledByTimeout = false;
  const slowBody = new ReadableStream({ cancel() { cancelledByTimeout = true; } });
  const hop = new AbortController();
  // Temporizador con ref (AbortSignal.timeout va unref y puede vaciar el event loop del runner).
  const hopTimer = setTimeout(() => hop.abort(new DOMException('Plazo del salto agotado', 'TimeoutError')), 10);
  try {
    await assert.rejects(
      fetchUpstream(async () => new Response(slowBody), 'https://public.example/torrent', { signal: hop.signal }),
      error => error instanceof Error && error.name === 'AddonError' && error.code === 'UPSTREAM_TIMEOUT' && error.status === 504
    );
  } finally { clearTimeout(hopTimer); }
  await nextTurn();
  assert.equal(cancelledByTimeout, true);

  const client = new AbortController();
  const pending = fetchUpstream((_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), 'https://public.example/search', { signal: client.signal });
  client.abort(new DOMException('El cliente cerró la conexión', 'AbortError'));
  await assert.rejects(pending, { name: 'AbortError' });
});

test('la cola limita concurrencia global/por origen, rechaza exceso y retira tareas canceladas', async () => {
  const scheduler = createRequestScheduler({ maxConcurrent: 2, perOrigin: 1, maxQueued: 2 });
  const first = deferred(), other = deferred();
  const started = [];
  const a = scheduler.run('a', () => { started.push('a'); return first.promise; });
  const b = scheduler.run('b', () => { started.push('b'); return other.promise; });
  await nextTurn();
  const cancel = new AbortController();
  const queued = scheduler.run('a', () => { started.push('cancelled'); }, cancel.signal);
  const rejection = assert.rejects(queued, { name: 'AbortError' });
  const c = scheduler.run('a', () => { started.push('c'); return 'c'; });
  await assert.rejects(scheduler.run('c', () => {}), { code: 'RATE_LIMITED' });
  assert.equal(scheduler.active, 2);
  assert.equal(scheduler.queued, 2);
  cancel.abort();
  await rejection;
  assert.equal(scheduler.queued, 1);
  first.resolve('a');
  assert.equal(await a, 'a');
  assert.equal(await c, 'c');
  other.resolve('b');
  await b;
  await nextTurn();
  assert.deepEqual(started, ['a', 'b', 'c']);
  assert.equal(scheduler.active, 0);
  assert.equal(scheduler.queued, 0);
});

test('un gate no arranca una consulta cuyo plazo expiró esperando su turno', async () => {
  const gate = createRequestGate({ ttlMs: 1000, minIntervalMs: 120, propagateErrors: true });
  let calls = 0;
  const task = () => { calls++; return ['ok']; };
  await gate('first', task);
  await assert.rejects(withDeadline(() => gate('expired', task), 10), { code: 'UPSTREAM_TIMEOUT' });
  await delay(140);
  assert.equal(calls, 1);
  assert.deepEqual(await gate('expired', task), ['ok'], 'el fallo no dejó un vacío cacheado');
  assert.equal(calls, 2);
});

test('gates acotan pendientes y tampoco cachean fallos en modo tolerante', async () => {
  const gate = createRequestGate({ ttlMs: 1000, propagateErrors: true, maxPending: 1 });
  const pending = deferred();
  const owner = gate('a', () => pending.promise);
  await assert.rejects(gate('b', () => []), { code: 'RATE_LIMITED' });
  const joined = gate('a', () => { throw Error('No debe ejecutarse'); });
  pending.resolve(['shared']);
  assert.deepEqual(await owner, ['shared']);
  assert.deepEqual(await joined, ['shared']);
  const tolerant = createRequestGate({ ttlMs: 1000 });
  assert.deepEqual(await tolerant('k', () => { throw Error('offline'); }), []);
  assert.deepEqual(await tolerant('k', () => ['recovered']), ['recovered']);
});

test('el límite de bytes se aplica mientras se lee, sin Content-Length', async () => {
  let cancelled = false, pulls = 0;
  const body = new ReadableStream({
    pull(controller) { pulls++; controller.enqueue(new Uint8Array(16)); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(boundResponse(new Response(body), undefined, 32), { code: 'INVALID_RESPONSE' });
  assert.equal(cancelled, true);
  assert.ok(pulls <= 4, 'no leyó el resto de un flujo ilimitado');
  let cancelledByHeader = false;
  const declared = new ReadableStream({ cancel() { cancelledByHeader = true; } });
  await assert.rejects(boundResponse(new Response(declared, { headers: { 'content-length': '33' } }), undefined, 32), { code: 'INVALID_RESPONSE' });
  assert.equal(cancelledByHeader, true);
  assert.deepEqual(await (await boundResponse(Response.json({ ok: true }), undefined, 32)).json(), { ok: true });
});

test('destinos internos y formatos IP alternativos se bloquean antes de pedirlos', async () => {
  const bad = [
    'http://127.0.0.1/x', 'http://127.1/x', 'http://2130706433/x', 'http://0x7f000001/x',
    'http://localhost./x', 'http://machine.internal/x', 'http://service.local/x',
    'http://169.254.169.254/x', 'http://10.0.0.1/x', 'http://192.168.1.1/x', 'http://172.16.0.1/x',
    'http://100.64.0.1/x', 'http://0.0.0.0/x', 'http://224.0.0.1/x', 'http://[::]/x',
    'http://[::1]/x', 'http://[fc00::1]/x', 'http://[fe80::1]/x', 'http://[::ffff:127.0.0.1]/x',
    'http://[2002:7f00:1::]/x', 'file:///etc/passwd', 'https://user:secret@public.example/x'
  ];
  let calls = 0;
  for (const url of bad) {
    assert.equal(isPublicHttpUrl(url), false, url);
    await assert.rejects(fetchUpstream(async () => { calls++; }, url), { code: 'INVALID_RESPONSE' });
  }
  assert.equal(calls, 0);
  assert.equal(isPublicHttpUrl('https://cdn.example.com/file.torrent'), true);
  assert.equal(isPublicHttpUrl('https://[2606:4700:4700::1111]/file.torrent'), true);
});

test('DNS valida todas las respuestas y entrega al socket solo las IP públicas comprobadas', async () => {
  const resolve = addresses => new Promise((resolve, reject) => {
    let calls = 0;
    const lookup = createPublicLookup((_host, options, callback) => {
      calls++; assert.equal(options.all, true);
      callback(null, addresses);
    });
    lookup('public-looking.example', { all: true }, (error, result) => {
      assert.equal(calls, 1, 'no hace una segunda resolución sin validar');
      if (error) reject(error); else resolve(result);
    });
  });
  for (const addresses of [
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }],
    [{ address: 'fd00::1', family: 6 }], []
  ]) await assert.rejects(resolve(addresses), { code: 'INVALID_RESPONSE' });
  const safe = [{ address: '8.8.8.8', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }];
  assert.deepEqual(await resolve(safe), safe);
});

test('cada redirección se valida, los bucles están acotados y las credenciales no cambian de origen', async () => {
  for (const location of ['http://169.254.169.254/latest/meta-data', 'http://[fd00::1]/torrent']) {
    let calls = 0;
    await assert.rejects(fetchUpstream(async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location } });
    }, 'https://source.example/torrent'), { code: 'INVALID_RESPONSE' });
    assert.equal(calls, 1);
  }
  let loops = 0;
  await assert.rejects(fetchUpstream(async () => {
    loops++;
    return new Response(null, { status: 302, headers: { location: '/again' } });
  }, 'https://source.example/start'), { code: 'INVALID_RESPONSE' });
  assert.equal(loops, 5);
  for (const options of [{ headers: { Authorization: 'Bearer test-key' } }, {}]) {
    let calls = 0;
    const url = options.headers ? 'https://source.example/api' : 'https://source.example/api?apikey=test-key';
    await assert.rejects(fetchUpstream(async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: 'https://other.example/' } });
    }, url, options), { code: 'INVALID_RESPONSE' });
    assert.equal(calls, 1);
  }
  const calls = [];
  const final = await fetchUpstream(async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1
      ? new Response(null, { status: 302, headers: { location: '/final' } })
      : Response.json({ ok: true });
  }, 'https://source.example/start');
  assert.deepEqual(await final.json(), { ok: true });
  assert.deepEqual(calls.map(call => call.url), ['https://source.example/start', 'https://source.example/final']);
});

test('el camino de producción conserva caché/coalescing de fetch, incluidos los nuevos gates', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async raw => {
    const url = new URL(raw); calls.push(url.hostname);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Gate Check', year: 2020 } });
    return Response.json({ hits: [] });
  };
  const config = { providers: ['knaben'] };
  const first = { errors: [] }, second = { errors: [] };
  await Promise.all([
    getStreams('movie', 'tt9876501', globalThis.fetch, config, first),
    getStreams('movie', 'tt9876501', globalThis.fetch, config, second)
  ]);
  await getStreams('movie', 'tt9876501', globalThis.fetch, config);
  assert.deepEqual(calls, ['v3-cinemeta.strem.io', 'api.knaben.org']);
  assert.equal(first.successes, 1);
  assert.equal(second.successes, 1);
});

test('descubrimiento no crea peticiones antes del gate cuando hay caché o una consulta en curso', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ collection: { items: [] } }); };
  const args = [globalThis.fetch, 'movie', { name: 'Cache-only sample', year: 2020 }, ['nasa']];
  await Promise.all([getDiscoveryMediaStreams(...args), getDiscoveryMediaStreams(...args)]);
  await getDiscoveryMediaStreams(...args);
  assert.equal(calls, 1);
});
