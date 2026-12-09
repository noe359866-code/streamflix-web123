import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../addon/http.js';
import { clearKofiGoalCache } from '../addon/kofi-goal.js';
import { supportLanguage, supportTitle } from '../addon/support-message.js';

const ENV = { KOFI_GOAL_ENABLED: '1', KOFI_VERIFICATION_TOKEN: 'test-only', UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'test-redis' };

test('el primer resultado conserva los streams y muestra solo porcentajes verificados de la meta', async () => {
  const previous = Object.fromEntries(Object.keys(ENV).map(key => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  let goal = ['0', '0'], redisCalls = 0;
  const fetcher = async (input, opts = {}) => {
    const url = String(input);
    if (url.startsWith('https://redis.example')) {
      redisCalls++;
      // Lectura de solo lectura: HMGET (1 comando), nunca una escritura.
      const command = JSON.parse(opts.body);
      assert.equal(command[0], 'HMGET');
      assert.equal(command[1], 'streamflix:kofi:vps:goal');
      if (goal === null) throw new Error('offline');
      return Response.json({ result: goal });
    }
    if (url.includes('cinemeta')) return Response.json({ meta: { name: 'Example', year: 2020 } });
    if (url.includes('api.knaben.org')) return Response.json({ hits: [{ title: 'Example 2020 1080p Latino', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 7 }] });
    return Response.json({ hits: [], results: [], torrents: [], data: [], response: [] });
  };
  async function request(region = 'NI') {
    // La lectura de la meta se cachea 60 s por instancia; aquí cada caso
    // simula una donación nueva, así que se invalida como haría el webhook.
    clearKofiGoalCache();
    const encoded = Buffer.from(JSON.stringify({ region, qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 5 })).toString('base64url');
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    await handleApiRequest({ url: `/${encoded}/stream/movie/tt1234567.json`, method: 'GET', headers: { host: 'example.test' } }, res, fetcher);
    assert.equal(res.status, 200);
    return { ...res, json: JSON.parse(res.body) };
  }
  try {
    let res = await request();
    assert.match(res.json.streams[0].title, /Compra del VPS: 0% \(estimado\)/);
    assert.equal(res.json.streams[0].externalUrl, 'https://ko-fi.com/torrentpro');
    const torrents = res.json.streams.slice(1);
    assert.ok(torrents.some(item => item.infoHash === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    goal = ['1250', '0'];
    res = await request();
    assert.match(res.json.streams[0].title, /25% \(estimado\)/);
    assert.deepEqual(res.json.streams.slice(1), torrents);
    assert.ok(['no-store', 'public, max-age=0, s-maxage=60'].includes(res.headers['Cache-Control']));
    goal = ['6000', '0'];
    res = await request();
    assert.match(res.json.streams[0].title, /100% \(estimado\)/);
    for (const badGoal of [['1250', '1'], null, ['invalid', '0']]) {
      goal = badGoal;
      res = await request();
      assert.equal(res.json.streams[0].title, '☕ Apóyanos en Ko-fi');
      assert.deepEqual(res.json.streams.slice(1), torrents);
      assert.equal(res.headers['Cache-Control'], 'no-store');
    }
    goal = ['1250', '0'];
    res = await request('US');
    assert.equal(res.json.streams[0].title, '☕ Support us on Ko-fi\nVPS purchase: 25% (estimated)');
    assert.deepEqual(res.json.streams.slice(1), torrents);
    goal = ['1250', '1'];
    res = await request('BR');
    assert.equal(res.json.streams[0].title, '☕ Apoie-nos no Ko-fi');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    process.env.KOFI_GOAL_ENABLED = '0';
    res = await request('FR');
    assert.equal(res.json.streams[0].title, '☕ Soutenez-nous sur Ko-fi');
    assert.equal(redisCalls, 8);
  } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test('idioma del sello se aproxima por región, con respaldo inglés y formato regional', () => {
  for (const [region, lang] of [['NI', 'es'], ['MX', 'es'], ['US', 'en'], ['BR', 'pt'], ['FR', 'fr'], ['DE', 'de'], ['JP', 'ja'], ['CA', 'en'], ['ZZ', 'en'], ['NP', 'en']]) {
    assert.equal(supportLanguage(region), lang, region);
  }
  assert.equal(supportTitle('NI', 0), '☕ Apóyanos en Ko-fi\nCompra del VPS: 0% (estimado)');
  assert.equal(supportTitle('FR', 25.5), '☕ Soutenez-nous sur Ko-fi\nAchat du VPS: 25,5% (estimé)');
  assert.equal(supportTitle('US', 25.5), '☕ Support us on Ko-fi\nVPS purchase: 25.5% (estimated)');
  assert.equal(supportTitle('NI'), '☕ Apóyanos en Ko-fi');
  assert.equal(supportTitle('US', -1), '☕ Support us on Ko-fi');
  assert.match(supportTitle('US', 150), /100%/);
});
