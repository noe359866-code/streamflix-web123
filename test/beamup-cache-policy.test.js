import test from 'node:test';
import assert from 'node:assert/strict';
import { beamupEdgeCachePolicy } from '../scripts/beamup-cache-policy.js';

test('el fallback de 2 h sólo se usa cuando la respuesta no fija otro TTL', () => {
  assert.deepEqual(beamupEdgeCachePolicy({}, 200), {
    cacheable: true,
    reason: 'proxy_cache_valid 200/302: 7200 segundos como fallback de la plantilla',
    ttlSeconds: 7200
  });
  assert.deepEqual(beamupEdgeCachePolicy({}, 503), {
    cacheable: false,
    reason: 'proxy_cache_valid sólo declara 200/302; recibido HTTP 503',
    ttlSeconds: 0
  });
});

test('s-maxage prevalece sobre max-age, incluso cuando max-age es cero', () => {
  const shared = beamupEdgeCachePolicy({ 'cache-control': 'public, max-age=0, s-maxage=900' }, 200);
  assert.equal(shared.cacheable, true);
  assert.equal(shared.ttlSeconds, 900);
  assert.match(shared.reason, /s-maxage=900/);
  assert.doesNotMatch(shared.reason, /7200/);

  const browserOnly = beamupEdgeCachePolicy({ 'cache-control': 'public, max-age=60' }, 200);
  assert.equal(browserOnly.ttlSeconds, 60);
  assert.match(browserOnly.reason, /max-age=60/);
  assert.equal(beamupEdgeCachePolicy({ 'cache-control': 'public, max-age=60, s-maxage=0' }, 200).cacheable, false);
});

test('Cache-Control y X-Accel-Expires impiden cachear respuestas no-store', () => {
  const noStore = beamupEdgeCachePolicy({ 'cache-control': 'no-store', 'x-accel-expires': '0' }, 200);
  assert.equal(noStore.cacheable, false);
  assert.match(noStore.reason, /X-Accel-Expires: 0/);
  assert.equal(beamupEdgeCachePolicy({ 'cache-control': 'private, max-age=60' }, 200).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ 'cache-control': 'public, max-age=0' }, 200).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ 'cache-control': 'no-cache' }, 200).cacheable, false);
});

test('X-Accel-Expires positiva tiene prioridad sobre las demás cabeceras', () => {
  const policy = beamupEdgeCachePolicy({
    'cache-control': 'no-store, max-age=60, s-maxage=300',
    'x-accel-expires': '120'
  }, 200);
  assert.equal(policy.cacheable, true);
  assert.equal(policy.ttlSeconds, 120);
  assert.match(policy.reason, /120 segundos/);
});

test('los valores absolutos y Expires vencidos no se cachean', () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const future = Math.floor(now / 1000) + 3600;
  assert.equal(beamupEdgeCachePolicy({ 'x-accel-expires': `@${future}` }, 200, now).cacheable, true);
  assert.equal(beamupEdgeCachePolicy({ 'x-accel-expires': '@1' }, 200, now).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ expires: 'Wed, 17 Dec 2026 00:00:00 GMT' }, 200, now).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ expires: 'Thu, 18 Dec 2026 00:00:00 GMT' }, 200, now).cacheable, false);
  const futureExpires = new Date(now + 60_000).toUTCString();
  const policy = beamupEdgeCachePolicy({ expires: futureExpires }, 200, now);
  assert.equal(policy.cacheable, true);
  assert.equal(policy.ttlSeconds, 60);
});

test('Set-Cookie, Vary:* y cabeceras inválidas no se tratan como caché segura', () => {
  assert.equal(beamupEdgeCachePolicy({ 'Set-Cookie': 'session=secret', 'x-accel-expires': '300' }, 200).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ vary: 'Accept-Encoding, *', 'x-accel-expires': '300' }, 200).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ 'x-accel-expires': 'invalid' }, 200).cacheable, false);
  assert.equal(beamupEdgeCachePolicy({ 'cache-control': 'public, max-age=no' }, 200).cacheable, false);
});
