import test from 'node:test';
import assert from 'node:assert/strict';
import { consistentHash } from '../addon/common.js';
import { parseNyaaRss } from '../addon/providers/nyaa.js';
import { parseTorrentGalaxyRss } from '../addon/providers/torrentgalaxy.js';
import { parseAnibtRss } from '../addon/providers/anibt.js';
import { parseAnimeToshoJson } from '../addon/providers/anime.js';
import { parseBt4gRss } from '../addon/providers/rss.js';
import { parseSeedJson, parseYouplexTorrents, queryEztv } from '../addon/providers/general.js';
import { parseBangumiMoeResults } from '../addon/providers/bangumimoe.js';
import { parseZamundaLifeResults } from '../addon/providers/zamundalife.js';
import { parseBigFanGroupDetailHtml } from '../addon/providers/bigfangroup.js';
import { parseTorrentelaDetail } from '../addon/providers/web-search.js';
import { parseTorrenttipDetailHtml } from '../addon/torrenttip.js';
import { parseTorznabItems } from '../addon/providers/torznab.js';
import { candidateInfoByHash } from '../addon/debrid.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const magnet = hash => `magnet:?xt=urn:btih:${hash}`;
const rss = body => `<rss><channel>${body}</channel></rss>`;

test('consistentHash normaliza BTIH y rechaza sólo contradicciones válidas', () => {
  assert.equal(consistentHash(A, A.toUpperCase(), magnet(A)), A);
  assert.equal(consistentHash('', 'malformed', A), A);
  assert.equal(consistentHash(A, B), null);
  assert.equal(consistentHash('malformed', 'also malformed'), null);
});

test('los feeds y JSON rechazan un hash distinct del magnet de la misma fila', () => {
  const nyaa = (rowHash, magnetHash) => rss(`<item><title>Example S01E01</title><nyaa:infoHash>${rowHash}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - Raw</nyaa:category><link>${magnet(magnetHash)}</link></item>`);
  assert.deepEqual(parseNyaaRss(nyaa(A, B)), []);
  assert.equal(parseNyaaRss(nyaa(A, A)).length, 1);

  const galaxy = (rowHash, magnetHash) => rss(`<item><title>Example 2020</title><guid>${rowHash}</guid><link>${magnet(magnetHash)}</link><description>1 GB</description></item>`);
  assert.deepEqual(parseTorrentGalaxyRss(galaxy(A, B)), []);
  assert.equal(parseTorrentGalaxyRss(galaxy(A, A)).length, 1);

  const anibt = (rowHash, magnetHash) => rss(`<item><title>Example - 01</title><type>anime</type><infoHash>${rowHash}</infoHash><enclosure url="${magnet(magnetHash)}"/></item>`);
  assert.deepEqual(parseAnibtRss(anibt(A, B)), []);
  assert.equal(parseAnibtRss(anibt(A, A)).length, 1);

  const bt4g = (rowHash, magnetHash) => rss(`<item><title>Example 2020</title><link>${magnet(magnetHash)}</link><description>Hash: ${rowHash}</description></item>`);
  assert.deepEqual(parseBt4gRss(bt4g(A, B)), []);
  assert.equal(parseBt4gRss(bt4g(A, A)).length, 1);

  const jsonRow = (rowHash, magnetHash) => ({ name: 'Example 2020', infohash: rowHash, magnet: magnet(magnetHash), category_id: 1 });
  assert.deepEqual(parseSeedJson({ results: [jsonRow(A, B)] }, 'Seed'), []);
  assert.equal(parseSeedJson({ results: [jsonRow(A, A)] }, 'Seed').length, 1);
  assert.deepEqual(parseYouplexTorrents({ torrents: [{ title: 'Example 2020', infoHash: A, magnetUrl: magnet(B) }] }), []);
  assert.equal(parseYouplexTorrents({ torrents: [{ title: 'Example 2020', infoHash: A, magnetUrl: magnet(A) }] }).length, 1);

  const tosho = (rowHash, magnetHash) => [{ title: 'Example - 01', info_hash: rowHash, magnet_uri: magnet(magnetHash), num_files: 1 }];
  assert.deepEqual(parseAnimeToshoJson(tosho(A, B)), []);
  assert.equal(parseAnimeToshoJson(tosho(A, A)).length, 1);

  const bangumi = (rowHash, magnetHash) => ({ torrents: [{ title: 'Example 2020', infoHash: rowHash, magnet: magnet(magnetHash) }] });
  assert.deepEqual(parseBangumiMoeResults(bangumi(A, B), { type: 'movie' }), []);
  assert.equal(parseBangumiMoeResults(bangumi(A, A), { type: 'movie' }).length, 1);

  const zamunda = (rowHash, magnetHash) => [{ category: 'Филми', title: 'Example 2020', infohash: rowHash, link: magnet(magnetHash) }];
  assert.deepEqual(parseZamundaLifeResults(zamunda(A, B)), []);
  assert.equal(parseZamundaLifeResults(zamunda(A, A)).length, 1);
});

test('Torznab, EZTV y el índice de debrid descartan filas con hash y magnet contradictorios', async () => {
  const torznab = (declaredHash, magnetHash) => `<rss><channel><item><title>Example 2020</title><torznab:attr name="infohash" value="${declaredHash}"/><torznab:attr name="magneturl" value="${magnet(magnetHash)}"/></item></channel></rss>`;
  assert.deepEqual(parseTorznabItems(torznab(A, B)), []);
  assert.equal(parseTorznabItems(torznab(A, A)).length, 1);

  const eztvFetcher = async () => ({ ok: true, json: async () => ({ torrents: [{ title: 'Example S01E01', hash: A, magnet_url: magnet(B) }] }) });
  assert.deepEqual(await queryEztv(eztvFetcher, 'series', 'tt1234567'), []);
  const eztvCoherent = async () => ({ ok: true, json: async () => ({ torrents: [{ title: 'Example S01E01', hash: A, magnet_url: magnet(A) }] }) });
  assert.equal((await queryEztv(eztvCoherent, 'series', 'tt1234567')).length, 1);

  const byHash = candidateInfoByHash([
    { name: 'contradictorio', hash: A, magnet: magnet(B) },
    { name: 'coherente', hash: A, magnet: magnet(A) }
  ]);
  assert.deepEqual([...byHash.keys()], [A]);
  assert.equal(byHash.get(A).name, 'coherente');
});

test('las fichas HTML no mezclan el hash del enlace con otro hash declarado', () => {
  const bigFan = (magnetHash, declaredHash) => `<a href="${magnet(magnetHash)}">magnet</a><div>Info hash: ${declaredHash}</div>`;
  assert.equal(parseBigFanGroupDetailHtml(bigFan(A, B)), null);
  assert.equal(parseBigFanGroupDetailHtml(bigFan(A, A)).hash, A);

  const torrentela = (magnetHash, declaredHash) => `<a href="${magnet(magnetHash)}">magnet</a><div>${declaredHash}</div>`;
  assert.equal(parseTorrentelaDetail(torrentela(A, B)), null);
  assert.equal(parseTorrentelaDetail(torrentela(A, A)).hash, A);

  const torrenttip = (magnetHash, declaredHash) => `<a href="${magnet(magnetHash)}">magnet</a><h1>Example.torrent</h1><div>Hash: ${declaredHash}</div>`;
  assert.throws(() => parseTorrenttipDetailHtml(torrenttip(A, B)), SyntaxError);
  assert.equal(parseTorrenttipDetailHtml(torrenttip(A, A)).hash, A);
});
