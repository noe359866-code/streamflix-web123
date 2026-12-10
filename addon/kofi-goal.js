import { runtimeFetch } from './compat.js';
import { budgetMs, getRequestSignal } from './errors.js';
import { createHash, timingSafeEqual } from 'node:crypto';

// El total y la deduplicación se actualizan en la misma operación atómica.
// Nunca se almacenan nombres, mensajes, correos ni el token de Ko-fi.
export const APPLY_EVENT_LUA = `
redis.call('HSETNX', KEYS[1], 'cents', '0')
redis.call('HSETNX', KEYS[1], 'review', '0')
if redis.call('HEXISTS', KEYS[2], ARGV[1]) == 1 then return 'duplicate' end
redis.call('HSET', KEYS[2], ARGV[1], '1')
if ARGV[2] == 'review' then
  redis.call('HSET', KEYS[1], 'review', '1')
elseif ARGV[2] == 'count' then
  redis.call('HINCRBY', KEYS[1], 'cents', ARGV[3])
end
return 'ok'`;
// Lectura de solo lectura: HMGET es 1 comando facturable. La versión anterior
// ejecutaba un EVAL con HSETNX x2 + HMGET (4 comandos) en cada lectura, y la
// web la pide periódicamente en cada visita.
const MAX_BODY = 16 * 1024;
const TARGET_CENTS = 5000;
const GOAL_KEY = 'streamflix:kofi:vps:goal';
const READ_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 8;

function config(env) {
  if (env.KOFI_GOAL_ENABLED !== '1' || !env.KOFI_VERIFICATION_TOKEN) return null;
  const base = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !token) return null;
    return { url: url.href.replace(/\/$/, ''), token, verification: env.KOFI_VERIFICATION_TOKEN };
  } catch { return null; }
}
function matchesToken(actual, expected) {
  if (typeof actual !== 'string' || !actual || actual.length > 512) return false;
  return timingSafeEqual(createHash('sha256').update(actual).digest(), createHash('sha256').update(expected).digest());
}
async function redis(cfg, command, fetcher) {
  const response = await fetcher(cfg.url, {
    method: 'POST', headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.any([getRequestSignal(), AbortSignal.timeout(Math.max(1, budgetMs(3000)))].filter(Boolean))
  });
  if (!response.ok) throw new Error('Store unavailable');
  const result = await response.json();
  if (result.error || !Object.hasOwn(result, 'result')) throw new Error('Store unavailable');
  return result.result;
}

// Caché por instancia (los contenedores serverless son de un solo proceso):
// varias peticiones seguidas comparten una sola lectura de Redis. No se
// conserva el valor del CDN ni de otros procesos; el webhook sigue siendo la
// fuente de verdad y no se cachean datos personales.
const readCache = new Map(); // clave -> { value, expiresAt }

function cacheKey(env) {
  // La clave no contiene el token: solo se usa para aislar configuraciones.
  return `${env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || ''}|${env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN ? 'token' : ''}`;
}

function remember(key, value, at = Date.now()) {
  for (const [entryKey, entry] of readCache) {
    if (entry.expiresAt <= at) readCache.delete(entryKey);
  }
  readCache.delete(key);
  readCache.set(key, { value, expiresAt: at + READ_CACHE_TTL_MS });
  while (readCache.size > MAX_CACHE_ENTRIES) readCache.delete(readCache.keys().next().value);
}

export function clearKofiGoalCache() {
  readCache.clear();
}

// Comparte la misma validación entre la API pública y el aviso del addon.
export async function readKofiGoal({ env = process.env, fetcher = runtimeFetch, now = Date.now } = {}) {
  const cfg = config(env);
  if (!cfg) throw new Error('Not configured');
  const key = cacheKey(env);
  const cached = readCache.get(key);
  if (cached && cached.expiresAt > now()) return { ...cached.value };
  // HMGET (1 comando). Los campos pueden faltar en una base nueva; el webhook
  // los crea con HSETNX antes de contar, así que un nulo equivale a cero.
  const data = await redis(cfg, ['HMGET', GOAL_KEY, 'cents', 'review'], fetcher);
  if (!Array.isArray(data) || data.length < 2) throw new Error('Invalid data');
  const centsText = data[0] === null || data[0] === undefined ? '0' : String(data[0]);
  const reviewText = data[1] === null || data[1] === undefined ? '0' : String(data[1]);
  if (!/^\d+$/.test(centsText) || !['0', '1'].includes(reviewText)) throw new Error('Invalid data');
  const value = { amountCents: Number(centsText), targetCents: TARGET_CENTS, currency: 'USD', estimated: true };
  if (!Number.isSafeInteger(value.amountCents)) throw new Error('Invalid data');
  if (reviewText === '1') throw new Error('Needs review');
  remember(key, value, now());
  return { ...value };
}

async function readBody(req) {
  // Vercel puede entregar el cuerpo ya interpretado; Node local lo entrega como stream.
  if (req.body !== undefined) {
    if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
      const encoded = JSON.stringify(req.body);
      if (Buffer.byteLength(encoded) > MAX_BODY) throw new Error('large');
      return req.body;
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    if (Buffer.byteLength(raw) > MAX_BODY) throw new Error('large');
    return Object.fromEntries(new URLSearchParams(raw));
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('large');
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}
function paymentCents(amount) {
  if (typeof amount !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(amount)) return null;
  const [whole, fraction = ''] = amount.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
function reply(res, status, data, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(data));
}

export async function handleKofiGoal(req, res, pathname, { env = process.env, fetcher = runtimeFetch, now = Date.now } = {}) {
  if (pathname !== '/api/kofi/webhook' && pathname !== '/api/kofi/goal') return false;
  const isWebhook = pathname.endsWith('/webhook');
  const expectedMethod = isWebhook ? 'POST' : 'GET';
  if (req.method !== expectedMethod) { reply(res, 405, { error: 'Method not allowed' }, { Allow: expectedMethod }); return true; }
  const cfg = config(env);
  if (!cfg) { reply(res, 503, { error: 'Not configured' }); return true; }
  if (!isWebhook) {
    try {
      const data = await readKofiGoal({ env, fetcher, now });
      // La caché por instancia ya limita las lecturas; el CDN solo sirve una
      // copia como máximo 2 minutos (antes 1) para no multiplicar comandos.
      reply(res, 200, data, { 'Cache-Control': 'public, max-age=0, s-maxage=120, stale-while-revalidate=60' });
    } catch (error) { reply(res, 503, { error: error?.message === 'Needs review' ? 'Needs review' : 'Goal unavailable' }); }
    return true;
  }
  if (!/^application\/x-www-form-urlencoded(?:\s*;|\s*$)/i.test(String(req.headers?.['content-type'] || ''))) {
    reply(res, 415, { error: 'Unsupported content type' }); return true;
  }
  let payload;
  try {
    const body = await readBody(req);
    if (typeof body.data !== 'string') throw new Error('invalid');
    payload = JSON.parse(body.data);
  } catch { reply(res, 400, { error: 'Invalid request' }); return true; }
  if (!matchesToken(payload?.verification_token, cfg.verification)) { reply(res, 401, { error: 'Unauthorized' }); return true; }
  if (typeof payload.message_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.message_id)) {
    reply(res, 400, { error: 'Invalid event' }); return true;
  }
  const id = createHash('sha256').update(payload.message_id).digest('hex');
  let action = 'review';
  let cents = 0;
  if (payload.type === 'Shop Order') action = 'ignore';
  else if (['Donation', 'Subscription', 'Commission'].includes(payload.type) && payload.currency === 'USD') {
    cents = paymentCents(payload.amount);
    if (cents !== null) action = 'count';
    else cents = 0;
  }
  try {
    const result = await redis(cfg, ['EVAL', APPLY_EVENT_LUA, '2', GOAL_KEY, 'streamflix:kofi:vps:events', id, action, String(cents)], fetcher);
    if (result !== 'ok' && result !== 'duplicate') throw new Error('Invalid store response');
    // Tras un pago nuevo, la siguiente lectura debe reflejarlo. Un duplicado
    // no cambia el total, así que conserva la caché y no provoca otra lectura.
    if (result === 'ok') clearKofiGoalCache();
    reply(res, 200, { ok: true });
  } catch { reply(res, 503, { error: 'Store unavailable' }); }
  return true;
}
