import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleApiRequest } from '../addon/http.js';
import { DISCORD_INVITE_URL, supportLanguage, supportTitle } from '../addon/support-message.js';

const STREAM_HASH = '1234567890abcdef1234567890abcdef12345678';

function upstreamFetcher({ empty = false } = {}) {
  return async (input) => {
    const url = String(input);
    if (url.includes('cinemeta')) {
      return Response.json({ meta: { id: 'tt0133093', name: 'The Matrix', year: '1999', type: 'movie' } });
    }
    return Response.json({
      hits: empty ? [] : [{ title: 'The Matrix 1999 1080p', hash: STREAM_HASH, bytes: 1024, seeders: 10 }]
    });
  };
}

function call(pathname, fetcher) {
  const req = Object.assign(Readable.from([]), {
    method: 'GET',
    url: pathname,
    headers: { host: 'example.com' },
    socket: { remoteAddress: '198.51.100.12' }
  });
  let status = 200;
  let headers = {};
  const chunks = [];
  const res = {
    writeHead(code, hdrs = {}) { status = code; headers = { ...headers, ...hdrs }; },
    setHeader(k, v) { headers[k] = v; },
    end(chunk = '') { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); }
  };
  return handleApiRequest(req, res, fetcher).then((handled) => {
    const body = Buffer.concat(chunks).toString('utf8');
    return { handled, status, headers, body, json: body ? JSON.parse(body) : null };
  });
}

test('el sello de Magnetar al solicitar streams enlaza a Discord y nunca incluye Ko-fi ni VPS', async () => {
  const res = await call('/stream/movie/tt0133093.json', upstreamFetcher());
  assert.equal(res.status, 200);
  assert.ok(res.json.streams.length >= 2);
  assert.deepEqual(res.json.streams[0], {
    name: 'Magnetar',
    title: `💬 Únete a nuestro Discord\n${DISCORD_INVITE_URL}`,
    externalUrl: 'https://discord.gg/t9CV2jXRVN'
  });
  assert.doesNotMatch(res.body, /ko-fi\.com|\bVPS\b/i);
});

test('el sello respeta el idioma aproximado por región y no aparece cuando no hay resultados', async () => {
  const makeToken = (region) => Buffer.from(JSON.stringify({
    qualities: ['1080p'],
    languages: ['ingles', 'unknown'],
    sort: 'seeders',
    limit: 10,
    languageVersion: 2,
    region
  })).toString('base64url');

  const usRes = await call(`/${makeToken('US')}/stream/movie/tt0133093.json`, upstreamFetcher());
  assert.equal(usRes.status, 200);
  assert.deepEqual(usRes.json.streams[0], {
    name: 'Magnetar',
    title: `💬 Join our Discord\n${DISCORD_INVITE_URL}`,
    externalUrl: 'https://discord.gg/t9CV2jXRVN'
  });

  const brRes = await call(`/${makeToken('BR')}/stream/movie/tt0133093.json`, upstreamFetcher());
  assert.equal(brRes.status, 200);
  assert.equal(brRes.json.streams[0].title, `💬 Entre no nosso Discord\n${DISCORD_INVITE_URL}`);

  const emptyRes = await call('/stream/movie/tt0133093.json', upstreamFetcher({ empty: true }));
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.json, { streams: [] });
});

test('las antiguas rutas de meta/webhook de VPS no están expuestas en el backend', async () => {
  for (const route of ['/api/kofi/goal', '/api/kofi/webhook']) {
    const res = await call(route, upstreamFetcher());
    assert.equal(res.handled, false, route);
  }
});

test('el texto del sello localiza el enlace de Discord según región sin referencias a VPS', () => {
  assert.equal(DISCORD_INVITE_URL, 'https://discord.gg/t9CV2jXRVN');
  assert.equal(supportLanguage('NI'), 'es');
  assert.equal(supportLanguage('FR'), 'fr');
  assert.equal(supportLanguage('US'), 'en');
  assert.equal(supportLanguage('ZZ'), 'en');
  assert.equal(supportTitle('NI'), '💬 Únete a nuestro Discord\nhttps://discord.gg/t9CV2jXRVN');
  assert.equal(supportTitle('FR'), '💬 Rejoignez notre Discord\nhttps://discord.gg/t9CV2jXRVN');
  assert.equal(supportTitle('US'), '💬 Join our Discord\nhttps://discord.gg/t9CV2jXRVN');
});
