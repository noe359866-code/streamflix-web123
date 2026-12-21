import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXrelSearch, queryXrelReleases } from '../addon/providers/xrel.js';
import { xrelGate, resetProviderGates } from '../addon/provider-gates.js';
import { getStreams } from '../addon/index.js';

const jsonResponse = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const LOTR_RELEASE = 'The.Lord.Of.The.Rings.The.Fellowship.Of.The.Ring.2001.1080p.BluRay.x264-GRP';
const P2P_RELEASE = 'Harry.Potter.and.the.Chamber.of.Secrets.2002.2160p.MA.WEB-DL.DTS-X.7.1.H.265-XEBEC';
const SCENE_HASH = '0123456789abcdef0123456789abcdef01234567';

test('xREL: filtra por IMDb y une scene + P2P deduplicando', () => {
  const data = {
    total: 2,
    results: [
      { dirname: LOTR_RELEASE, ext_info: { uris: ['imdb:tt0120737'] } },
      { dirname: LOTR_RELEASE, ext_info: { uris: ['imdb:tt0120737'] } },
      { dirname: 'The.Lord.Of.The.Rings.Two.Towers.2002.1080p.BluRay.x264-GRP', ext_info: { uris: ['imdb:tt0167261'] } },
      { dirname: 'Sin.Ext.Info.2001.720p-GRP' }
    ],
    p2p_results: [
      { dirname: P2P_RELEASE, ext_info: { uris: ['IMDB:TT0295297'] } }
    ]
  };
  assert.deepEqual(parseXrelSearch(data, 'tt0120737'), [LOTR_RELEASE]);
  assert.deepEqual(parseXrelSearch(data, 'tt0295297'), [P2P_RELEASE]);
  assert.deepEqual(parseXrelSearch(data, 'tt9999999'), []);
  assert.deepEqual(parseXrelSearch(null, 'tt0120737'), []);
  assert.deepEqual(parseXrelSearch(data, 'tmdb:603'), []);
});

test('xREL: la consulta busca scene y P2P por título con año y no llama con ID inválido', async () => {
  const requested = [];
  const fetcher = async url => {
    requested.push(String(url));
    return jsonResponse({ results: [{ dirname: LOTR_RELEASE, ext_info: { uris: ['imdb:tt0120737'] } }] });
  };
  assert.deepEqual(
    await queryXrelReleases(fetcher, { name: 'The Lord of the Rings', year: 2001, imdb: 'tt0120737' }),
    [LOTR_RELEASE]
  );
  const url = new URL(requested[0]);
  assert.equal(`${url.origin}${url.pathname}`, 'https://api.xrel.to/v2/search/releases.json');
  assert.equal(url.searchParams.get('q'), 'The Lord of the Rings 2001');
  assert.equal(url.searchParams.get('scene'), '1');
  assert.equal(url.searchParams.get('p2p'), '1');
  assert.equal(url.searchParams.get('limit'), '100');
  assert.deepEqual(await queryXrelReleases(fetcher, { name: 'X', imdb: 'tmdb:603' }), []);
  assert.deepEqual(await queryXrelReleases(fetcher, { name: '', imdb: 'tt0120737' }), []);
  assert.equal(requested.length, 1);
});

test('xREL: el gate comparte la consulta por clave dentro de su TTL', async () => {
  resetProviderGates();
  let calls = 0;
  const task = async () => { calls++; return [LOTR_RELEASE]; };
  assert.deepEqual(await xrelGate('0120737:la comunidad del anillo', task), [LOTR_RELEASE]);
  assert.deepEqual(await xrelGate('0120737:la comunidad del anillo', task), [LOTR_RELEASE]);
  assert.equal(calls, 1);
});

test('xREL: rescata el release P2P cuando srrDB no lo cubre y respeta srrdb:false', async () => {
  const requested = [];
  const fetcher = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes('cinemeta')) return jsonResponse({ meta: { name: 'La comunidad del anillo', releaseInfo: '2001' } });
    if (value.startsWith('https://api.srrdb.com/')) return jsonResponse({ results: [] });
    if (value.startsWith('https://api.xrel.to/')) {
      return jsonResponse({
        results: [],
        p2p_results: [{ dirname: LOTR_RELEASE, ext_info: { uris: ['imdb:tt0120737'] } }]
      });
    }
    if (value.startsWith('https://torrents-csv.com/')) {
      return jsonResponse({ torrents: [{ name: LOTR_RELEASE, infohash: SCENE_HASH, size_bytes: 24562883543, seeders: 42 }] });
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
  assert.deepEqual(diagnostics.srrdb, { releases: 0, matched: 0 });
  assert.deepEqual(diagnostics.xrel, { releases: 1, matched: 1 });
  assert.ok(requested.some(url => url.startsWith('https://api.xrel.to/v2/search/releases.json?')));

  requested.length = 0;
  const disabled = await getStreams('movie', 'tt0120737', fetcher, { ...config, srrdb: false });
  assert.deepEqual(disabled, []);
  assert.equal(requested.some(url => url.includes('api.xrel.to') || url.includes('api.srrdb.com')), false);
});
