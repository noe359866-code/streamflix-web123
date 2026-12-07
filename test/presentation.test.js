import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signaturePresentation } from '../addon/presentation.js';
import { getStreams, parseConfig } from '../addon/index.js';

test('Signature organiza metadatos sin puntuaciones ni características inventadas', () => {
  const result = signaturePresentation({ name: 'Sintel 2010 1080p', size: 2 * 1073741824, totalSize: 4 * 1073741824, seeders: 0, source: 'Demo' }, { resolution: '1080p', audio: ['Latino', 'Latino'] });
  assert.equal(result.name, 'Torrent Pro · ✦ Signature · 1080p');
  assert.equal(result.title, 'Sintel 2010 1080p\n🔊 Latino\n💾 2.00 GiB  ·  📦 4.00 GiB  ·  🌱 0 seeders\n↳ Demo · P2P');
  assert.doesNotMatch(result.title, /HDR|Atmos|cached|★/);
});

test('Signature omite datos desconocidos y aplana saltos en etiquetas externas', () => {
  const result = signaturePresentation({ name: 'Example\nInjected', seeders: null, size: Infinity, source: 'Demo\r\nsource' });
  assert.equal(result.name, 'Torrent Pro · ✦ Signature');
  assert.equal(result.title, 'Example Injected\n↳ Demo source · P2P');
  assert.doesNotMatch(signaturePresentation({ seeders: -1, size: -5 }).title, /seeders|GiB/);
});

test('estilo validado en token llega a los resultados sin cambiar hashes ni filtros', async () => {
  const base = { qualities: ['1080p'], languages: ['unknown'], languageVersion: 2, limit: 10, sort: 'seeders' };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const parsed = parseConfig(encode({ ...base, streamStyle: 'signature' }), {});
  assert.equal(parsed.streamStyle, 'signature');
  assert.equal(parseConfig(encode({ ...base, streamStyle: 'invalid' }), {}), null);
  const hash = '1234567890abcdef1234567890abcdef12345678';
  const fetcher = async url => {
    if (url.includes('cinemeta')) return { ok: true, json: async () => ({ meta: { name: 'Example', releaseInfo: '2020' } }) };
    if (url.includes('knaben')) return { ok: true, json: async () => ({ hits: [{ title: 'Example 2020 1080p', hash, seeders: 5 }] }) };
    throw new Error('Unexpected upstream');
  };
  const config = { ...parsed, providers: ['knaben'] };
  const signature = await getStreams('movie', 'tt123', fetcher, config);
  const classic = await getStreams('movie', 'tt123', fetcher, { ...config, streamStyle: undefined });
  assert.equal(signature.length, 1);
  assert.equal(signature[0].infoHash, hash);
  assert.match(signature[0].name, /Signature/);
  assert.equal(classic[0].name, 'Torrent Pro');
  assert.equal(signature[0].infoHash, classic[0].infoHash);
  assert.deepEqual(signature[0].sources, classic[0].sources);
});
