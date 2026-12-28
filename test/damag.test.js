import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDamagSearchHtml, parseDamagDetailHtml, queryDamag } from '../addon/providers/damag.js';

const H1 = '30D69CCAFBA3D2583478410E7F41FC2F6421F45B';
const H1_LOWER = H1.toLowerCase();
const H2 = 'c'.repeat(40);

const searchHtml = `<html><body>
<h2><strong><a href="https://damag.net/">DaMagNet</a></strong></h2>
<table>
  <tr><th>Name</th><th>Files</th><th>Size</th></tr>
  <tr><td><a href="https://damag.net/91MgtL7" title="Click to view details">Example.Story.2020.1080p.GROUP</a></td><td>30</td><td>12 GB</td></tr>
  <tr><td><a href="https://damag.net/a0MHiq4" title="Click to view details">Other.Thing.2019.720p.GROUP</a></td><td>28</td><td>13.81 GB</td></tr>
  <tr><td><a href="https://damag.net/63M55VM" title="Click to view details">Example.Story.XXX.1080p</a></td><td>11</td><td>52.95 GB</td></tr>
</table>
</body></html>`;

const detailHtml = `<html><body>
<p><strong>Resource:</strong> · Example.Story.2020.1080p.GROUP</p>
<p><strong>Infohash:</strong> · ${H1}</p>
<p><strong>Magnet Link:</strong> · <a href="magnet:?xt=urn:btih:${H1_LOWER}">magnet:?xt=urn:btih:${H1_LOWER}</a></p>
<p><strong>Files:</strong> · Example.Story.2020.1080p.GROUP.mkv 12884901888</p>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('DaMagNet lee la búsqueda de portada con nombre y tamaño, y salta el adulto', () => {
  const rows = parseDamagSearchHtml(searchHtml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Example.Story.2020.1080p.GROUP');
  assert.equal(rows[0].detailUrl, 'https://damag.net/91MgtL7');
  assert.equal(rows[0].size, 12884901888);
});

test('DaMagNet lee la ficha: Resource, infohash y magnet, con el tamaño de la búsqueda', () => {
  const item = parseDamagDetailHtml(detailHtml, { name: 'Example.Story.2020.1080p.GROUP', size: 12884901888 });
  assert.ok(item);
  assert.equal(item.source, 'DaMagNet');
  assert.equal(item.name, 'Example.Story.2020.1080p.GROUP');
  assert.equal(item.hash, H1_LOWER);
  assert.equal(item.size, 12884901888);
  assert.match(item.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1_LOWER}`));
  assert.match(item.magnet, /tracker\.opentrackr\.org/);
  assert.equal('seeders' in item, false, 'DaMagNet no publica seeders');
});

test('DaMagNet busca en /?q= y abre solo la ficha que coincide con la obra', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.searchParams.get('q')) return response(searchHtml);
    if (url.pathname === '/91MgtL7') return response(detailHtml);
    throw new Error(`unexpected ${url}`);
  };
  const result = await queryDamag(
    fetcher, 'movie', 'Example Story 2020',
    { meta: { name: 'Example Story', year: 2020 }, season: 0, episode: 0 }
  );
  assert.equal(calls.length, 2, 'una búsqueda y una ficha');
  assert.equal(calls[0].hostname, 'damag.net');
  assert.equal(calls[0].pathname, '/');
  assert.equal(calls[0].searchParams.get('q'), 'Example Story 2020');
  assert.equal(result.length, 1);
  assert.equal(result[0].hash, H1_LOWER);
});
