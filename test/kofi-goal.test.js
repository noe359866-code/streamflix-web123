import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { handleKofiGoal, readKofiGoal, APPLY_EVENT_LUA, clearKofiGoalCache } from '../addon/kofi-goal.js';
import { resolveRequestUrl } from '../addon/http.js';

const env = { KOFI_GOAL_ENABLED: '1', KOFI_VERIFICATION_TOKEN: 'secret-test', UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'redis-secret' };
function store() {
  let cents = 0, review = false;
  const seen = new Set();
  const commands = [];
  return { commands, fetcher: async (_url, opts) => {
    const cmd = JSON.parse(opts.body); commands.push(cmd);
    let result;
    if (cmd[0] === 'HMGET') result = [String(cents), review ? '1' : '0'];
    else if (cmd[1] === APPLY_EVENT_LUA) {
      const id = cmd[5], action = cmd[6], value = Number(cmd[7]);
      if (seen.has(id)) result = 'duplicate';
      else { seen.add(id); if (action === 'review') review = true; if (action === 'count') cents += value; result = 'ok'; }
    } else throw new Error('unexpected');
    return { ok: true, json: async () => ({ result }) };
  } };
}
function request(method, payload, headers = {}) {
  const data = payload === undefined ? '' : new URLSearchParams({ data: JSON.stringify(payload) }).toString();
  const req = Readable.from([Buffer.from(data)]);
  req.method = method;
  req.headers = { 'content-type': 'application/x-www-form-urlencoded', ...headers };
  return req;
}
function response() {
  return { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.data = JSON.parse(body); } };
}
async function call(path, req, fetcher, settings = env) {
  const res = response();
  assert.equal(await handleKofiGoal(req, res, path, { env: settings, fetcher }), true);
  return res;
}
// Las lecturas se cachean por instancia 60 s; para probar cada caso aislado
// se limpia la caché antes de la primera lectura esperada.
function fresh() { clearKofiGoalCache(); }
const payment = (id, overrides = {}) => ({ verification_token: 'secret-test', message_id: id, type: 'Donation', amount: '3.50', currency: 'USD', from_name: 'PRIVATE', email: 'PRIVATE', message: 'PRIVATE', ...overrides });

test('pagos válidos actualizan centavos una sola vez y no almacenan datos personales', async () => {
  const s = store();
  clearKofiGoalCache();
  const get = () => call('/api/kofi/goal', request('GET'), s.fetcher);
  assert.equal((await get()).data.amountCents, 0);
  const results = await Promise.all([1, 2, 3].map(() => call('/api/kofi/webhook', request('POST', payment('id-1')), s.fetcher)));
  assert.ok(results.every(r => r.status === 200));
  await call('/api/kofi/webhook', request('POST', payment('id-2', { type: 'Subscription', amount: '1' })), s.fetcher);
  await call('/api/kofi/webhook', request('POST', payment('id-3', { type: 'Shop Order', amount: '20.00' })), s.fetcher);
  const goal = await get();
  assert.deepEqual(goal.data, { amountCents: 450, targetCents: 5000, currency: 'USD', estimated: true });
  assert.match(goal.headers['Cache-Control'], /s-maxage=120/);
  assert.doesNotMatch(JSON.stringify(s.commands), /PRIVATE|secret-test|id-1/);
});

test('token incorrecto y contenido inválido nunca escriben en Redis', async () => {
  const s = store();
  assert.equal((await call('/api/kofi/webhook', request('POST', payment('a', { verification_token: 'incorrect' })), s.fetcher)).status, 401);
  assert.equal((await call('/api/kofi/webhook', request('GET'), s.fetcher)).status, 405);
  assert.equal((await call('/api/kofi/webhook', request('POST', payment('a'), { 'content-type': 'application/json' }), s.fetcher)).status, 415);
  assert.equal((await call('/api/kofi/webhook', request('POST', payment('bad id')), s.fetcher)).status, 400);
  assert.equal(s.commands.length, 0);
});

test('eventos no compatibles ocultan el progreso, sin convertir monedas', async () => {
  for (const override of [{ currency: 'EUR' }, { type: 'Future Type' }, { amount: 'NaN' }]) {
    clearKofiGoalCache();
    const s = store();
    assert.equal((await call('/api/kofi/webhook', request('POST', payment('bad', override)), s.fetcher)).status, 200);
    assert.equal((await call('/api/kofi/goal', request('GET'), s.fetcher)).status, 503);
  }
});

test('fallo o configuración ausente no confirma eventos ni muestra progreso', async () => {
  clearKofiGoalCache();
  const fail = async () => { throw new Error('offline'); };
  assert.equal((await call('/api/kofi/webhook', request('POST', payment('a')), fail)).status, 503);
  assert.equal((await call('/api/kofi/goal', request('GET'), fail)).status, 503);
  assert.equal((await call('/api/kofi/goal', request('GET'), fail, {})).status, 503);
});

test('una lectura usa un solo comando (HMGET) y se reutiliza unos 60 s por instancia', async () => {
  clearKofiGoalCache();
  const s = store();
  let clock = 1_000_000;
  const get = () => readKofiGoal({ env, fetcher: s.fetcher, now: () => clock });
  const reads = () => s.commands.filter(command => command[0] === 'HMGET').length;
  assert.equal((await get()).amountCents, 0);
  assert.deepEqual(s.commands, [['HMGET', 'streamflix:kofi:vps:goal', 'cents', 'review']]);
  // Varias visitas en la misma instancia dentro del minuto no repiten la lectura.
  clock += 30_000;
  await get();
  await get();
  assert.equal(reads(), 1);
  // Pasado un minuto se vuelve a leer (1 comando, sin escrituras).
  clock += 31_000;
  await get();
  assert.equal(reads(), 2);
  assert.deepEqual(s.commands, [
    ['HMGET', 'streamflix:kofi:vps:goal', 'cents', 'review'],
    ['HMGET', 'streamflix:kofi:vps:goal', 'cents', 'review']
  ]);
  clearKofiGoalCache();
});

test('soporta el cuerpo ya interpretado por Vercel y las rutas reescritas', async () => {
  const s = store();
  const req = request('POST'); req.body = { data: JSON.stringify(payment('vercel')) };
  assert.equal((await call('/api/kofi/webhook', req, s.fetcher)).status, 200);
  assert.equal(resolveRequestUrl({ url: '/api/index?__path=/api/kofi/webhook', headers: {} }).pathname, '/api/kofi/webhook');
});

test('la interfaz muestra una cifra estimada y la oculta si el servidor falla', async () => {
  const script = await readFile(new URL('../public/js/kofi-goal.js', import.meta.url), 'utf8');
  const dom = new JSDOM('<div data-kofi-goal hidden><strong data-kofi-amount></strong><progress max="5000"></progress></div>', { url: 'https://example.com', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.fetch = async () => ({ ok: true, json: async () => ({ amountCents: 300, targetCents: 5000, currency: 'USD' }) });
  dom.window.eval(script);
  await new Promise(resolve => setTimeout(resolve, 10));
  const block = dom.window.document.querySelector('[data-kofi-goal]');
  assert.equal(block.hidden, false);
  assert.equal(block.querySelector('strong').textContent, '$3.00 / $50.00');
  assert.equal(block.querySelector('progress').value, 300);
  dom.window.fetch = async () => ({ ok: false });
  dom.window.document.dispatchEvent(new dom.window.Event('kofi-notice-rendered'));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(block.hidden, true);
  dom.window.close();
});
