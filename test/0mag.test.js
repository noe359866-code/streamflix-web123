import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseZeroMagSearchHtml, parseZeroMagDetailHtml, queryZeroMag } from '../addon/providers/0mag.js';

const H1 = '2ae3f5fdbe7459815463960bf22e74a0ed590eb5';
const H2 = 'b'.repeat(40);

const searchHtml = `<html><body>
<p>18 results — 11 ms</p>
<table>
  <tr><td><a href="https://0mag.net/!l6z9">Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP</a></td><td>61.18 GB<br>2026-04-15</td></tr>
  <tr><td><a href="https://0mag.net/!l6z8">Other.Movie.2019.1080p.WEBRip.x264-GROUP</a></td><td>2.5 GB<br>2025-01-02</td></tr>
  <tr><td><a href="https://0mag.net/!jaLD">Example.Story.XXX.1080p</a></td><td>1 GB<br>2024-12-29</td></tr>
</table>
</body></html>`;

const detailHtml = `<html><body>
<h2>Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP</h2>
<p><a href="magnet:?xt=urn:btih:${H1}&dn=Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP&xl=65695950443&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">download by torrent client</a></p>
<p>Hash :${H1} Size :61.18 GB Date :2026-04-15 14:45:34</p>
<table>
  <tr><td>Files ( 2 )</td><td>Size</td></tr>
  <tr><td>RARBG.txt</td><td>31 B</td></tr>
  <tr><td>Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP.mkv</td><td>61.18 GB</td></tr>
</table>
<h4>You may like:</h4>
<table><tr><td><a href="https://0mag.net/!mmdc">Adult.Something.XXX.1080p</a></td><td>736.64 MB</td></tr></table>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('ØMagnet lee la búsqueda con tamaño y fecha, y salta el adulto', () => {
  const rows = parseZeroMagSearchHtml(searchHtml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP');
  assert.equal(rows[0].detailUrl, 'https://0mag.net/!l6z9');
  assert.ok(rows[0].size > 0);
  assert.equal(rows[0].publishedAt, '2026-04-15T00:00:00.000Z');
  assert.equal(rows[1].publishedAt, '2025-01-02T00:00:00.000Z');
});

test('ØMagnet lee la ficha: magnet principal del hash publicado, nombre del fichero mayor y fecha con hora', () => {
  const item = parseZeroMagDetailHtml(detailHtml, { name: 'Example.Story.2020' });
  assert.ok(item);
  assert.equal(item.source, 'ØMagnet');
  assert.equal(item.hash, H1);
  assert.equal(item.name, 'Example.Story.2020.2160p.BluRay.REMUX.x265-GROUP');
  assert.ok(item.size > 60_000_000_000);
  assert.equal(item.publishedAt, '2026-04-15T14:45:34.000Z');
  assert.match(item.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1}`));
  assert.match(item.magnet, /tracker\.opentrackr\.org/);
});

test('ØMagnet: ficha sin magnet ni hash no produce resultado', () => {
  assert.equal(parseZeroMagDetailHtml('<html><body><h2>Example 2020</h2><p>sin enlace</p></body></html>', { name: 'Example' }), null);
});

test('ØMagnet busca en /search y abre solo la ficha que coincide con la obra', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.pathname === '/search') return response(searchHtml);
    if (url.pathname === '/!l6z9') return response(detailHtml);
    throw new Error(`unexpected ${url}`);
  };
  const result = await queryZeroMag(
    fetcher, 'movie', 'Example Story 2020',
    { meta: { name: 'Example Story', year: 2020 }, season: 0, episode: 0 }
  );
  assert.equal(calls.length, 2, 'una búsqueda y una ficha');
  assert.equal(calls[0].hostname, '0mag.net');
  assert.equal(calls[0].searchParams.get('q'), 'Example Story 2020');
  assert.equal(result.length, 1);
  assert.equal(result[0].hash, H1);
  assert.equal(result[0].source, 'ØMagnet');
});
