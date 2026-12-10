import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_REMOTE_MARGIN,
  classifyInboundRoute,
  createMemoryStore,
  createRateLimiter,
  createRateLimiterFromEnv,
  createUpstashStore,
  rateLimitKeyForIp,
  rateLimitsFromEnv,
  remoteMarginFromEnv
} from '../addon/rate-limit.js';
import { createAuditLogger, hashIpForAudit } from '../addon/audit.js';
import { handleApiRequest, resetInboundRateLimiterForTests } from '../addon/http.js';

function mockRes() {
  const res = {
    status: 200,
    headers: {},
    setHeaders: {},
    body: undefined,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { res.setHeaders[name.toLowerCase()] = value; },
    writeHead(status, headers = {}) {
      res.status = status;
      res.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      res.headersSent = true;
    },
    end(body) { res.body = body === undefined ? undefined : String(body); res.writableEnded = true; res.headersSent = true; },
    json() { return JSON.parse(res.body); }
  };
  return res;
}

const reqWithIp = (url, ip = '203.0.113.10', headers = {}) => ({
  url,
  method: 'GET',
  socket: { remoteAddress: ip },
  headers: { host: 'example.test', ...headers }
});

const catalogFetcher = async () => ({ ok: true, json: async () => ({ metas: [] }) });

test('la ventana deslizante limita, calcula Retry-After y se recupera al decaer', async () => {
  let now = 0;
  const limiter = createRateLimiter({
    store: createMemoryStore({ now: () => now }),
    now: () => now,
    limits: { stream: { limit: 2, windowMs: 1_000 } }
  });
  assert.equal((await limiter.consume('198.51.100.1', 'stream')).allowed, true);
  const second = await limiter.consume('198.51.100.1', 'stream');
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  const denied = await limiter.consume('198.51.100.1', 'stream');
  assert.equal(denied.allowed, false);
  assert.equal(denied.category, 'stream');
  assert.ok(denied.retryAfterMs >= 1);
  // Otra IP no comparte el contador.
  assert.equal((await limiter.consume('198.51.100.2', 'stream')).allowed, true);
  // A mitad de la siguiente ventana, el contador anterior ya decayó.
  now = 1_900;
  assert.equal((await limiter.consume('198.51.100.1', 'stream')).allowed, true);
  assert.deepEqual(limiter.stats().byCategory.stream.denied, 1);
});

test('IPv6 se limita por /64 y la IPv4 queda intacta', () => {
  assert.equal(rateLimitKeyForIp('203.0.113.9'), '203.0.113.9');
  assert.equal(rateLimitKeyForIp('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(rateLimitKeyForIp('2001:db8:1:2::1'), rateLimitKeyForIp('2001:db8:1:2:ffff:abcd::9'));
  assert.notEqual(rateLimitKeyForIp('2001:db8:1:2::1'), rateLimitKeyForIp('2001:db8:1:3::1'));
  assert.equal(rateLimitKeyForIp('no-es-ip'), '');
  assert.equal(rateLimitKeyForIp(''), '');
});

test('un store compartido limita entre instancias (protección distribuida)', async () => {
  const shared = createMemoryStore({});
  const limits = { stream: { limit: 2, windowMs: 60_000 } };
  const instanceA = createRateLimiter({ store: shared, limits });
  const instanceB = createRateLimiter({ store: shared, limits });
  assert.equal((await instanceA.consume('203.0.113.20', 'stream')).allowed, true);
  assert.equal((await instanceB.consume('203.0.113.20', 'stream')).allowed, true);
  const denied = await instanceA.consume('203.0.113.20', 'stream');
  assert.equal(denied.allowed, false);
  assert.equal(denied.limit, 2);
});

test('el store Upstash usa pipeline INCR/GET/PEXPIRE y valida la respuesta', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => [{ result: 3 }, { result: '2' }, { result: 1 }] };
  };
  const store = createUpstashStore({ url: 'https://redis.example/', token: 'secreto', fetcher });
  assert.deepEqual(await store.incrementWindow('cur', 'prev', 90_000), { current: 3, previous: 2 });
  assert.equal(calls[0].url, 'https://redis.example/pipeline');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer secreto');
  assert.deepEqual(JSON.parse(calls[0].options.body), [
    ['INCR', 'sf:rl:cur'],
    ['GET', 'sf:rl:prev'],
    ['PEXPIRE', 'sf:rl:cur', 90_000]
  ]);

  const errorStore = createUpstashStore({
    url: 'https://redis.example',
    token: 'secreto',
    fetcher: async () => ({ ok: true, json: async () => [{ result: 1 }, { error: 'ERR' }] })
  });
  await assert.rejects(errorStore.incrementWindow('a', 'b', 1000));
  assert.throws(() => createUpstashStore({ url: 'http://redis.example', token: 'x' }), /HTTPS/);
});

test('si el store distribuido falla se cae al límite local y se audita una vez por minuto', async () => {
  let now = 0;
  const notices = [];
  // Margen 0: se consulta Redis en cada petición (en el umbral), así se
  // comprueba la degradación auditada al contador local.
  const limiter = createRateLimiter({
    store: { async incrementWindow() { throw new Error('sin conexión'); } },
    fallbackStore: createMemoryStore({ now: () => now }),
    now: () => now,
    limits: { catalog: { limit: 2, windowMs: 60_000 } },
    onStoreError: error => notices.push(error.name),
    remoteMargin: 0
  });
  assert.equal(limiter.mode, 'distributed');
  for (let i = 0; i < 2; i++) assert.equal((await limiter.consume('203.0.113.30', 'catalog')).allowed, true);
  assert.equal((await limiter.consume('203.0.113.30', 'catalog')).allowed, false);
  assert.equal(notices.length, 1);
  // Con margen 0 solo la petición que llega al umbral consulta Redis; por eso
  // hubo un único intento fallido y el resto se resolvió en local.
  const stats = limiter.stats();
  assert.equal(stats.storeErrors, 1);
  assert.equal(stats.fallbackUses, 1);
  assert.equal(stats.denied, 1);
});

test('la clasificación de rutas separa stream, catálogo, metrics y salud exenta', () => {
  assert.equal(classifyInboundRoute('/health'), null);
  assert.equal(classifyInboundRoute('/stream/movie/tt123.json'), 'stream');
  assert.equal(classifyInboundRoute('/abc123/stream/series/tt123%3A1%3A1.json'), 'stream');
  assert.equal(classifyInboundRoute('/catalog/movie/cm_top.json'), 'catalog');
  assert.equal(classifyInboundRoute('/abc123/manifest.json'), 'catalog');
  assert.equal(classifyInboundRoute('/api/platforms/movie/8'), 'catalog');
  assert.equal(classifyInboundRoute('/api/cinemeta/catalog/movie/top.json'), 'catalog');
  assert.equal(classifyInboundRoute('/api/torrent-search'), 'stream');
  assert.equal(classifyInboundRoute('/api/torrent-search/titles'), 'catalog');
  assert.equal(classifyInboundRoute('/api/metrics'), 'metrics');
  assert.equal(classifyInboundRoute('/api/no-existe'), 'default');
});

test('tráfico normal no gasta comandos de Redis; el límite distribuido se sigue respetando', async () => {
  // Simula el Redis compartido de Upstash: INCR actual, GET anterior.
  const shared = new Map();
  let commands = 0;
  const remote = {
    async incrementWindow(currentKey) {
      commands += 3; // INCR + GET + PEXPIRE
      const value = (shared.get(currentKey) || 0) + 1;
      shared.set(currentKey, value);
      return { current: value, previous: 0 };
    }
  };
  let now = 1_000;
  const local = createMemoryStore({ now: () => now });
  const limiter = createRateLimiter({
    store: remote,
    fallbackStore: local,
    now: () => now,
    limits: { stream: { limit: 10, windowMs: 60_000 } },
    remoteMargin: 3
  });
  for (let i = 0; i < 6; i++) assert.equal((await limiter.consume('203.0.113.40', 'stream')).allowed, true);
  assert.equal(commands, 0, 'por debajo del umbral no debe haber comandos');
  assert.equal(limiter.stats().remoteChecks, 0);
  // Al acercarse al límite se consulta Redis y se cuentan las peticiones
  // enviadas (no se duplica el consumo de esta instancia).
  for (let i = 0; i < 4; i++) assert.equal((await limiter.consume('203.0.113.40', 'stream')).allowed, true);
  assert.ok(commands > 0);
  assert.equal((await limiter.consume('203.0.113.40', 'stream')).allowed, false);
  // El rechazo local no necesita más red.
  assert.equal((await limiter.consume('203.0.113.40', 'stream')).allowed, false);
});

test('un cliente en bucle se rechaza en local sin seguir gastando comandos de Redis', async () => {
  const shared = new Map();
  let commands = 0;
  const remote = {
    async incrementWindow(currentKey) {
      commands += 3;
      const value = (shared.get(currentKey) || 0) + 1;
      shared.set(currentKey, value);
      return { current: value, previous: 0 };
    }
  };
  const limiter = createRateLimiter({
    store: remote,
    fallbackStore: createMemoryStore({}),
    limits: { stream: { limit: 30, windowMs: 60_000 } },
    remoteMargin: 10
  });
  let allowed = 0;
  for (let i = 0; i < 200; i++) if ((await limiter.consume('203.0.113.50', 'stream')).allowed) allowed += 1;
  assert.equal(allowed, 30);
  // Solo se consultó Redis en la franja cerca del umbral (30 ± 10).
  assert.equal(limiter.stats().remoteChecks, 11);
  assert.equal(commands, 33);
});

test('los comandos remotos dejan de gastarse mientras el cliente está claro por debajo', async () => {
  const shared = new Map();
  let commands = 0;
  const remote = {
    async incrementWindow(currentKey) {
      commands += 3;
      const value = (shared.get(currentKey) || 0) + 1;
      shared.set(currentKey, value);
      return { current: value, previous: 0 };
    }
  };
  let now = 0;
  const limiter = createRateLimiter({
    store: remote,
    fallbackStore: createMemoryStore({ now: () => now }),
    now: () => now,
    limits: { global: { limit: 240, windowMs: 60_000 }, catalog: { limit: 120, windowMs: 60_000 } },
    remoteMargin: 10
  });
  // Un cliente que carga 50 catálogos por minuto nunca se acerca al umbral.
  for (let i = 0; i < 50; i++) assert.equal((await limiter.consume('203.0.113.41', ['global', 'catalog'])).allowed, true);
  assert.equal(commands, 0);
  // Se mantiene el modo distribuido y las cabeceras informan del límite.
  assert.equal(limiter.mode, 'distributed');
  assert.equal(limiter.distributed, true);
  assert.ok(limiter.remoteMargin >= 0);
});

test('RATE_LIMIT_REMOTE_MARGIN se valida y define cuándo se consulta Redis', async () => {
  assert.equal(remoteMarginFromEnv({}), DEFAULT_REMOTE_MARGIN);
  assert.equal(remoteMarginFromEnv({ RATE_LIMIT_REMOTE_MARGIN: '0' }), 0);
  assert.equal(remoteMarginFromEnv({ RATE_LIMIT_REMOTE_MARGIN: '25' }), 25);
  assert.equal(remoteMarginFromEnv({ RATE_LIMIT_REMOTE_MARGIN: '-1' }), DEFAULT_REMOTE_MARGIN);
  assert.equal(remoteMarginFromEnv({ RATE_LIMIT_REMOTE_MARGIN: 'abc' }), DEFAULT_REMOTE_MARGIN);
  // Con límite 120 y margen 40 se consulta Redis al llegar a 80 peticiones.
  let checks = 0;
  const limiter = createRateLimiter({
    store: { async incrementWindow() { checks += 1; return { current: 0, previous: 0 }; } },
    fallbackStore: createMemoryStore({}),
    limits: { default: { limit: 120, windowMs: 60_000 } },
    remoteMargin: 40
  });
  for (let i = 0; i < 79; i++) await limiter.consume('203.0.113.42', 'default');
  assert.equal(checks, 0);
  await limiter.consume('203.0.113.42', 'default');
  assert.equal(checks, 1);
  // Con margen 0 solo se consulta al alcanzar el límite local (120).
  let checksZero = 0;
  const exact = createRateLimiter({
    store: { async incrementWindow() { checksZero += 1; return { current: 0, previous: 0 }; } },
    fallbackStore: createMemoryStore({}),
    limits: { default: { limit: 2, windowMs: 60_000 } },
    remoteMargin: 0
  });
  await exact.consume('203.0.113.43', 'default');
  assert.equal(checksZero, 0);
  await exact.consume('203.0.113.43', 'default');
  assert.equal(checksZero, 1);
});

test('los límites se pueden ajustar por entorno con validación', async () => {
  const limits = rateLimitsFromEnv({
    RATE_LIMIT_STREAM_PER_MIN: '7',
    RATE_LIMIT_CATALOG_PER_MIN: '0',
    RATE_LIMIT_GLOBAL_PER_MIN: '999999999',
    RATE_LIMIT_STATIC_PER_MIN: 'abc'
  });
  assert.equal(limits.stream.limit, 7);
  assert.equal(limits.catalog.limit, 120);
  assert.equal(limits.global.limit, 240);
  assert.equal(limits.static.limit, 600);
  const disabled = createRateLimiterFromEnv({ RATE_LIMIT_DISABLED: '1' });
  assert.equal((await disabled.consume('203.0.113.1', 'stream')).exempt, true);
});

test('la auditoría emite JSON sin IP ni campos no permitidos', () => {
  const lines = [];
  const audit = createAuditLogger({ sink: { log: line => lines.push(line) }, salt: 'sal-del-servidor' });
  audit('rate_limit.denied', {
    ip: '203.0.113.10',
    category: 'stream',
    status: 429,
    path: '/token-secreto/stream/movie/tt1.json',
    token: 'secreto'
  });
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.event, 'rate_limit.denied');
  assert.equal(record.category, 'stream');
  assert.equal(record.ipHash, hashIpForAudit('203.0.113.10', 'sal-del-servidor'));
  assert.doesNotMatch(lines[0], /203\.0\.113\.10|token-secreto|secreto/);
  const off = createAuditLogger({ sink: { log: line => lines.push(line) }, enabled: false });
  off('rate_limit.denied', {});
  assert.equal(lines.length, 1);
});

test('HTTP: al superar el límite de catálogo responde 429 con cabeceras y audita sin filtrar la ruta', async () => {
  const events = [];
  const limiter = createRateLimiter({
    store: createMemoryStore({}),
    limits: { global: { limit: 100, windowMs: 60_000 }, catalog: { limit: 1, windowMs: 60_000 } }
  });
  const audit = createAuditLogger({ sink: { log: line => events.push(JSON.parse(line)) }, salt: 'sal' });
  const path = '/token-que-no-debe-salir/catalog/movie/cm_top.json';
  const first = mockRes();
  await handleApiRequest(reqWithIp(path), first, catalogFetcher, { rateLimiter: limiter, audit });
  assert.equal(first.status, 400); // token inválido, pero la petición sí consumió cuota
  const second = mockRes();
  await handleApiRequest(reqWithIp(path), second, catalogFetcher, { rateLimiter: limiter, audit });
  assert.equal(second.status, 429);
  assert.equal(second.json().code, 'RATE_LIMITED');
  assert.equal(second.headers['ratelimit-limit'], '1');
  assert.equal(second.headers['ratelimit-remaining'], '0');
  assert.ok(Number(second.headers['retry-after']) >= 1);
  assert.ok(Number(second.headers['ratelimit-reset']) > 0);
  const denied = events.find(entry => entry.event === 'rate_limit.denied');
  assert.ok(denied);
  assert.equal(denied.category, 'catalog');
  assert.ok(denied.ipHash);
  assert.doesNotMatch(JSON.stringify(denied), /token-que-no-debe-salir|203\.0\.113\.10/);
});

test('HTTP: /health está exento y anuncia el modo del limitador', async () => {
  const limiter = createRateLimiter({
    store: createMemoryStore({}),
    limits: { global: { limit: 1, windowMs: 60_000 }, catalog: { limit: 1, windowMs: 60_000 } }
  });
  for (let i = 0; i < 3; i++) {
    const res = mockRes();
    await handleApiRequest(reqWithIp('/health'), res, catalogFetcher, { rateLimiter: limiter, audit: () => {} });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json().rateLimit, { mode: 'memory', distributed: false });
  }
});

test('HTTP: sin socket identificable no se limita (compatibilidad con llamadas internas)', async () => {
  const limiter = createRateLimiter({
    store: createMemoryStore({}),
    limits: { global: { limit: 100, windowMs: 60_000 }, catalog: { limit: 1, windowMs: 60_000 } }
  });
  for (let i = 0; i < 2; i++) {
    const res = mockRes();
    await handleApiRequest(
      { url: '/catalog/movie/cm_top.json', method: 'GET', headers: { host: 'example.test' } },
      res,
      catalogFetcher,
      { rateLimiter: limiter, audit: () => {} }
    );
    assert.equal(res.status, 200);
  }
});

test('HTTP: /api/metrics no existe sin token, exige Bearer y expone contadores con token', async () => {
  const limiter = createRateLimiter({ store: createMemoryStore({}) });
  const audit = () => {};
  const disabled = mockRes();
  await handleApiRequest(reqWithIp('/api/metrics'), disabled, catalogFetcher, { rateLimiter: limiter, audit, metricsToken: '' });
  assert.equal(disabled.status, 404);

  const unauthorized = mockRes();
  await handleApiRequest(reqWithIp('/api/metrics'), unauthorized, catalogFetcher, { rateLimiter: limiter, audit, metricsToken: 'token-monitor' });
  assert.equal(unauthorized.status, 401);

  const wrong = mockRes();
  await handleApiRequest(
    reqWithIp('/api/metrics', '203.0.113.10', { authorization: 'Bearer otro-token' }),
    wrong,
    catalogFetcher,
    { rateLimiter: limiter, audit, metricsToken: 'token-monitor' }
  );
  assert.equal(wrong.status, 401);

  const ok = mockRes();
  await handleApiRequest(
    reqWithIp('/api/metrics', '203.0.113.11', { authorization: 'Bearer token-monitor' }),
    ok,
    catalogFetcher,
    { rateLimiter: limiter, audit, metricsToken: 'token-monitor' }
  );
  assert.equal(ok.status, 200);
  const body = ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.rateLimit.mode, 'memory');
  assert.equal(body.rateLimit.limits.stream.limit, 30);
  assert.ok(body.rateLimit.stats.byCategory.metrics);
  assert.doesNotMatch(ok.body, /token-monitor/);
});

test('vercel.json enruta /api/metrics a la función', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(config.rewrites.some(rule => rule.source === '/api/metrics' && rule.destination === '/api/index?__path=/api/metrics'));
});

test('el servidor local también limita los estáticos con 429', async t => {
  const previous = {
    RATE_LIMIT_STATIC_PER_MIN: process.env.RATE_LIMIT_STATIC_PER_MIN,
    RATE_LIMIT_DEFAULT_PER_MIN: process.env.RATE_LIMIT_DEFAULT_PER_MIN,
    AUDIT_LOG: process.env.AUDIT_LOG
  };
  process.env.RATE_LIMIT_STATIC_PER_MIN = '1';
  process.env.RATE_LIMIT_DEFAULT_PER_MIN = '1000';
  process.env.AUDIT_LOG = 'off';
  resetInboundRateLimiterForTests();
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    resetInboundRateLimiterForTests();
  });
  const http = await import('node:http');
  const { handleRequest } = await import('../server.js');
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const first = await fetch(`${origin}/js/vercel-status.js`);
  assert.equal(first.status, 200);
  const second = await fetch(`${origin}/js/vercel-status.js`);
  assert.equal(second.status, 429);
  assert.ok(Number(second.headers.get('retry-after')) >= 1);
  assert.equal(second.headers.get('ratelimit-limit'), '1');
});
