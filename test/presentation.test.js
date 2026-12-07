import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_STREAM_DESIGNS,
  STREAM_STYLES,
  formatStreamPresentation,
  isValidStreamStyle,
  signaturePresentation
} from '../addon/presentation.js';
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

test('incluye exactamente 15 diseños de proyectos de GitHub además de Clásico y Signature', () => {
  const githubOnes = GITHUB_STREAM_DESIGNS.filter(d => d.group === 'github');
  assert.equal(githubOnes.length, 15);
  assert.equal(STREAM_STYLES.length, 17);
  for (const design of githubOnes) {
    assert.ok(isValidStreamStyle(design.id), `estilo válido: ${design.id}`);
    assert.match(design.repo, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    const sample = formatStreamPresentation(
      { name: 'Sintel 2010 2160p BluRay REMUX HEVC', size: 3 * 1073741824, totalSize: 6 * 1073741824, seeders: 42, source: 'Demo' },
      { style: design.id, resolution: '2160p', audio: ['🇲🇽 Latino', '🇬🇧 Inglés'] }
    );
    assert.ok(sample.name.length > 0, `name no vacío en ${design.id}`);
    assert.ok(sample.title.includes('Sintel 2010 2160p BluRay REMUX HEVC'), `conserva release en ${design.id}`);
    assert.doesNotMatch(sample.title, /Atmos|Dolby|cached|RD\+/i, `no inventa etiquetas en ${design.id}`);
  }
});

test('estilo validado en token llega a los resultados sin cambiar hashes ni filtros en los 17 diseños', async () => {
  const base = { qualities: ['1080p'], languages: ['unknown'], languageVersion: 2, limit: 10, sort: 'seeders' };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  assert.equal(parseConfig(encode({ ...base, streamStyle: 'invalid' }), {}), null);

  const hash = '1234567890abcdef1234567890abcdef12345678';
  const fetcher = async url => {
    if (url.includes('cinemeta')) return { ok: true, json: async () => ({ meta: { name: 'Example', releaseInfo: '2020' } }) };
    if (url.includes('knaben')) return { ok: true, json: async () => ({ hits: [{ title: 'Example 2020 1080p BluRay x264', hash, seeders: 5, bytes: 2147483648 }] }) };
    throw new Error('Unexpected upstream');
  };

  const classic = await getStreams('movie', 'tt123', fetcher, { ...base, providers: ['knaben'] });
  assert.equal(classic[0].name, 'Torrent Pro');

  for (const style of STREAM_STYLES) {
    const parsed = parseConfig(encode({ ...base, streamStyle: style }), {});
    assert.equal(parsed.streamStyle, style);
    const styled = await getStreams('movie', 'tt123', fetcher, { ...parsed, providers: ['knaben'] });
    assert.equal(styled.length, 1);
    assert.equal(styled[0].infoHash, hash);
    assert.deepEqual(styled[0].sources, classic[0].sources);
  }
});
