import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markSrrdbVerified, parseSrrdbSearch, querySrrdbReleases, srrdbImdbDigits } from '../addon/providers/srrdb.js';
import { srrdbGate, resetProviderGates } from '../addon/provider-gates.js';
import { parseConfig } from '../addon/config.js';
import { getStreams } from '../addon/index.js';

const jsonResponse = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const SCENE_RELEASE = 'Harry.Potter.And.The.Chamber.Of.Secrets.2002.1080p.BluRay.x264-VALUE';
const SCENE_HASH = '0123456789abcdef0123456789abcdef01234567';

test('srrDB: sólo acepta IMDb con 7 u 8 dígitos y quita el prefijo tt', () => {
  assert.equal(srrdbImdbDigits('tt0295297'), '0295297');
  assert.equal(srrdbImdbDigits('tt12345678'), '12345678');
  assert.equal(srrdbImdbDigits('TT0295297'), '0295297');
  assert.equal(srrdbImdbDigits('tt123'), null);
  assert.equal(srrdbImdbDigits('tt123456789'), null);
  assert.equal(srrdbImdbDigits('tmdb:603'), null);
  assert.equal(srrdbImdbDigits(''), null);
  assert.equal(srrdbImdbDigits(undefined), null);
});

test('srrDB: la búsqueda devuelve nombres de release deduplicados y acotados', () => {
  assert.deepEqual(parseSrrdbSearch({
    results: [
      { release: SCENE_RELEASE },
      { release: `  ${SCENE_RELEASE}  ` },
      { release: 'Harry.Potter.And.The.Chamber.Of.Secrets.2002.720p.BluRay.x264-SiNNERS' },
      { release: '' },
      { notRelease: true },
      null
    ]
  }), [
    SCENE_RELEASE,
    'Harry.Potter.And.The.Chamber.Of.Secrets.2002.720p.BluRay.x264-SiNNERS'
  ]);
  assert.throws(() => parseSrrdbSearch({}), SyntaxError);
  assert.throws(() => parseSrrdbSearch(null), SyntaxError);
});

test('srrDB: la consulta pide el IMDb sin tt, los recientes primero, y no llama con ID inválido', async () => {
  const requested = [];
  const fetcher = async url => {
    requested.push(String(url));
    return jsonResponse({ results: [{ release: SCENE_RELEASE }] });
  };
  assert.deepEqual(await querySrrdbReleases(fetcher, 'tt0295297'), [SCENE_RELEASE]);
  assert.deepEqual(requested, ['https://api.srrdb.com/v1/search/imdb:0295297/order:date-desc']);
  assert.deepEqual(await querySrrdbReleases(fetcher, 'tmdb:603'), []);
  assert.equal(requested.length, 1);
});

test('srrDB: marca verificados por coincidencia exacta o contenida, sin mutar al candidato', () => {
  const exact = { name: SCENE_RELEASE, hash: SCENE_HASH };
  const decorated = { name: `[TGx] ${SCENE_RELEASE} [1080p]`, hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' };
  const other = { name: 'Harry.Potter.And.The.Chamber.Of.Secrets.2002.720p.BluRay.x264-SiNNERS', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' };
  const already = { name: SCENE_RELEASE, hash: 'cccccccccccccccccccccccccccccccccccccccc', verified: true };
  const candidates = [exact, decorated, other, already];
  assert.equal(markSrrdbVerified(candidates, [SCENE_RELEASE]), 2);
  assert.equal(candidates[0].verified, true);
  assert.equal(candidates[1].verified, true);
  assert.equal(candidates[2], other);
  assert.equal(candidates[3], already);
  // El objeto original de un proveedor cacheado no se toca: se sustituye en el arreglo.
  assert.equal(exact.verified, undefined);
  assert.equal(decorated.verified, undefined);
  assert.equal(markSrrdbVerified(candidates, []), 0);
  assert.equal(markSrrdbVerified(null, [SCENE_RELEASE]), 0);
});

test('srrDB: la contención exige un nombre normalizado de al menos 12 caracteres', () => {
  const candidates = [{ name: 'Up.2009.1080p.BluRay.x264-GRP', hash: SCENE_HASH }];
  assert.equal(markSrrdbVerified(candidates, ['Up.2009']), 0);
  const exact = [{ name: 'Up.2009', hash: SCENE_HASH }];
  assert.equal(markSrrdbVerified(exact, ['Up.2009']), 1);
});

test('srrDB: el gate comparte la consulta por IMDb dentro de su TTL', async () => {
  resetProviderGates();
  let calls = 0;
  const task = async () => { calls++; return [SCENE_RELEASE]; };
  assert.deepEqual(await srrdbGate('0295297', task), [SCENE_RELEASE]);
  assert.deepEqual(await srrdbGate('0295297', task), [SCENE_RELEASE]);
  assert.equal(calls, 1);
});

test('srrDB: el token sólo guarda la desactivación y rechaza valores no booleanos', () => {
  const base = { qualities: ['720p'], languages: ['latino'], sort: 'seeders', limit: 10 };
  assert.equal(parseConfig(encode({ ...base, srrdb: false })).srrdb, false);
  assert.equal('srrdb' in parseConfig(encode({ ...base, srrdb: true })), false);
  assert.equal('srrdb' in parseConfig(encode(base)), false);
  assert.equal(parseConfig(encode({ ...base, srrdb: 'si' })), null);
  assert.equal(parseConfig(encode({ ...base, srrdb: 0 })), null);
});

test('srrDB: rescata el release en inglés cuando el título localizado no encaja y respeta srrdb:false', async () => {
  // «La comunidad del anillo» no comparte tokens con el nombre scene en inglés:
  // sin la marca de srrDB, el matcher por título descarta este candidato.
  const lotrRelease = 'The.Lord.Of.The.Rings.The.Fellowship.Of.The.Ring.2001.1080p.BluRay.x264-GRP';
  const requested = [];
  const fetcher = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes('cinemeta')) return jsonResponse({ meta: { name: 'La comunidad del anillo', releaseInfo: '2001' } });
    if (value.startsWith('https://api.srrdb.com/')) {
      return jsonResponse({ results: [{ release: lotrRelease, imdbId: '0120737' }] });
    }
    if (value.startsWith('https://torrents-csv.com/')) {
      return jsonResponse({ torrents: [{ name: lotrRelease, infohash: SCENE_HASH, size_bytes: 24562883543, seeders: 42 }] });
    }
    throw new Error(`unexpected URL: ${value}`);
  };
  const config = {
    providers: ['torrentscsv'],
    qualities: ['2160p', '1080p', '720p', 'other'],
    languages: ['unknown', 'ingles'],
    sort: 'seeders',
    limit: 10
  };
  const diagnostics = {};
  const streams = await getStreams('movie', 'tt0120737', fetcher, config, diagnostics);
  assert.deepEqual(streams.map(stream => stream.infoHash), [SCENE_HASH]);
  assert.deepEqual(diagnostics.srrdb, { releases: 1, matched: 1 });
  assert.ok(requested.some(url => url === 'https://api.srrdb.com/v1/search/imdb:0120737/order:date-desc'));

  requested.length = 0;
  const disabled = await getStreams('movie', 'tt0120737', fetcher, { ...config, srrdb: false });
  assert.deepEqual(disabled, []);
  assert.equal(requested.some(url => url.includes('api.srrdb.com')), false);
});

test('srrDB: que un release sea de la serie no lo hace del episodio pedido', async () => {
  const release = (season, episode, extra = '') => `The.Simpsons.S${season}E${episode}.1080p.WEB.H264-CAKES${extra}`;
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return jsonResponse({ meta: { name: 'Los Simpson', releaseInfo: '1989-' } });
    if (value.startsWith('https://api.srrdb.com/')) {
      return jsonResponse({ results: [release('38', '11'), release('38', '10'), release('10', '05')].map(name => ({ release: name, imdbId: '0096697' })) });
    }
    if (value.startsWith('https://torrents-csv.com/')) {
      return jsonResponse({ torrents: [release('38', '11'), release('38', '10', '[EZTVx.to]'), release('10', '05', '[TGx]')]
        .map((name, i) => ({ name, infohash: String(i).repeat(40), size_bytes: 700_000_000, seeders: 3000 - i })) });
    }
    throw new Error(`unexpected URL: ${value}`);
  };
  const config = { providers: ['torrentscsv'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 };
  const diagnostics = {};
  const streams = await getStreams('series', 'tt0096697:10:5', fetcher, config, diagnostics);
  assert.deepEqual(streams.map(stream => stream.infoHash), ['2'.repeat(40)]);
  assert.equal(diagnostics.srrdb.matched, 1);
});
