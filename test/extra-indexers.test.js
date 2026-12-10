import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parse1337xSearch, parse1337xDetail, query1337x,
  parseBtdigSearch, queryBtdig
} from '../addon/providers/extra-indexers.js';

const hash1337x = '1234567890abcdef1234567890abcdef12345678';
const hashBtdig = 'abcdef0123456789abcdef0123456789abcdef01';
const magnet = hash => `magnet:?xt=urn:btih:${hash}&dn=Example.2020.1080p&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`;
const search1337xHtml = `<html><table class="table-list"><tbody>
  <tr><td class="coll-1 name"><a href="/category-search/Movies/1/">Movies</a><a href="/torrent/123/example-2020-1080p/">Example 2020 1080p</a></td>
  <td class="coll-2 seeds">1,234</td><td class="coll-3 leeches">56</td><td class="coll-4 size">1.5 GB</td><td class="coll-5 uploader">Uploader</td></tr>
</tbody></table></html>`;
const detail1337xHtml = `<html><div class="box-info-heading"><h1>Example 2020 1080p</h1></div>
  <div class="torrent-detail"><div class="file-size">1.5 GB</div><span class="seeds">1,234</span><span class="leeches">56</span>
  <a href="${magnet(hash1337x).replaceAll('&', '&amp;')}">Magnet Download</a></div></html>`;
const btdigHtml = `<html><div class="one_result"><div class="torrent_name"><a href="/${hashBtdig}">Example 2020 1080p</a></div>
  <div class="torrent_size">1.25 GB</div><div class="torrent_stats">1.25 GB</div>
  <a href="${magnet(hashBtdig).replaceAll('&', '&amp;')}">Magnet</a></div></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('1337x lee títulos y estadísticas de la tabla y solo acepta fichas de su origen', () => {
  const items = parse1337xSearch(search1337xHtml);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'Example 2020 1080p');
  assert.equal(items[0].detailUrl, 'https://1337x.to/torrent/123/example-2020-1080p/');
  assert.equal(items[0].seeders, 1234);
  assert.equal(items[0].leechers, 56);
  assert.equal(items[0].size, 1.5 * 1024 ** 3);

  const untrustedLink = '<table class="table-list"><tr><td><a href="https://other.example/torrent/1/evil">Example 2020</a></td></tr></table>';
  assert.deepEqual(parse1337xSearch(untrustedLink), []);
});

test('1337x extrae el BTIH del magnet y consulta como máximo los detalles coincidentes', async () => {
  const calls = [];
  const results = await query1337x(async raw => {
    const url = new URL(raw);
    calls.push(url);
    return url.pathname.startsWith('/torrent/') ? response(detail1337xHtml) : response(search1337xHtml);
  }, 'movie', { name: 'Example', year: 2020 }, 0, 0, 'Example 2020');

  assert.equal(calls.length, 2);
  assert.equal(calls[0].hostname, '1337x.to');
  assert.equal(calls[0].pathname, '/search/Example%202020/1/');
  assert.equal(results.length, 1);
  assert.equal(results[0].source, '1337x');
  assert.equal(results[0].hash, hash1337x);
  assert.equal(results[0].seeders, 1234);
  assert.match(results[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${hash1337x}`));

  const rows = Array.from({ length: 8 }, (_, index) => `<tr><td class="coll-1 name"><a href="/category-search/Movies/1/">Movies</a><a href="/torrent/${index + 1}/example-${index + 1}/">Example 2020 1080p ${index + 1}</a></td><td class="coll-2 seeds">${8 - index}</td><td class="coll-3 leeches">1</td><td class="coll-4 size">1 GB</td></tr>`).join('');
  let detailRequests = 0;
  const bounded = await query1337x(async raw => {
    const url = new URL(raw);
    if (url.pathname.startsWith('/torrent/')) { detailRequests++; return response(detail1337xHtml); }
    return response(`<html><table class="table-list">${rows}</table></html>`);
  }, 'movie', { name: 'Example', year: 2020 }, 0, 0, 'Example 2020');
  assert.equal(detailRequests, 6);
  assert.equal(bounded.length, 6);
});

test('1337x rechaza páginas de desafío y fichas ajenas no producen magnets', () => {
  assert.throws(() => parse1337xSearch('<html><title>Just a moment</title></html>'), /bloqueada o inválida/);
  assert.throws(() => parse1337xDetail('<html><title>Checking your browser</title></html>'), /bloqueada o inválida/);
  assert.equal(parse1337xDetail('<html><div class="box-info-heading"><h1>Example</h1></div></html>'), null);
});

test('BTDig normaliza magnets y hashes de la ruta; no fabrica el número de seeders', () => {
  const items = parseBtdigSearch(btdigHtml);
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'BTDig');
  assert.equal(items[0].name, 'Example 2020 1080p');
  assert.equal(items[0].hash, hashBtdig);
  assert.equal(items[0].size, 1.25 * 1024 ** 3);
  assert.equal('seeders' in items[0], false);
  assert.match(items[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${hashBtdig}`));

  const noMagnet = `<div class="one_result"><div class="torrent_name"><a href="/${hashBtdig}">Example 2020 1080p</a></div><div class="torrent_size">700 MB</div></div>`;
  const fallback = parseBtdigSearch(noMagnet);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].hash, hashBtdig);
  assert.equal(fallback[0].size, 700 * 1024 ** 2);
});

test('BTDig filtra el episodio solicitado y marca los retos en vez de fingir una búsqueda vacía', async () => {
  const seriesResults = [2, 3].map(episode => `<div class="one_result"><div class="torrent_name"><a href="/${episode}${hashBtdig.slice(1)}">Example S01E0${episode} 1080p</a></div></div>`).join('');
  const result = await queryBtdig(async () => response(`<html>${seriesResults}</html>`), 'series', { name: 'Example' }, 1, 2, 'Example S01E02');
  assert.deepEqual(result.map(item => item.name), ['Example S01E02 1080p']);
  assert.throws(() => parseBtdigSearch('<html><title>Cloudflare checking your browser</title></html>'), /bloqueada o inválida/);
});
