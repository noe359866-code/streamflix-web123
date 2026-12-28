import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExttoListHtml, parseExttoDetailHtml, queryExtto } from '../addon/providers/extto.js';

const H1 = '0123456789abcdef0123456789abcdef01234567';
const H2 = 'a'.repeat(40);
const H3 = 'b'.repeat(40);

const listHtml = `<html><body>
<table class="table-striped"><tbody>
  <tr>
    <td><div><a href="https://ext.to/the-matrix-1999-1080p-bluray-14525576/">The.Matrix.1999.1080p.BluRay.x265-GROUP</a></div>
      <a class="search-magnet-btn" data-hash="${H1}" href="#">Magnet</a></td>
    <td>3 GB</td><td>4</td><td>3 years ago</td><td>228</td><td>23</td><td>1337x</td>
  </tr>
  <tr>
    <td><div><a href="https://ext.to/the-matrix-1999-2160p-4k-bluray-9558338/">The.Matrix.1999.2160p.4K.BluRay.YTS</a></div></td>
    <td>6.49 GB</td><td>3</td><td>4 years ago</td><td>226</td><td>35</td><td>YTS</td>
  </tr>
  <tr>
    <td><div><a href="https://ext.to/adult-example-12345678/">Adult.Example.XXX.1080p</a></div>
      <a class="search-magnet-btn" data-hash="${H3}" href="#">Magnet</a></td>
    <td>1 GB</td><td>1</td><td>1 year ago</td><td>10</td><td>2</td><td>DHT</td>
  </tr>
</tbody></table>
</body></html>`;

const detailHtml = `<html><body>
<h1>The.Matrix.1999.2160p.4K.BluRay.YTS</h1>
<p>seeders: 226 leechers: 35 Size: 6.49 GB</p>
<button class="search-magnet-btn" data-hash="${H2}">Copy Magnet Link</button>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('EXT.to lee la lista con hash en la fila, tamaño y seeds/leechs reales, y salta el adulto', () => {
  const rows = parseExttoListHtml(listHtml);
  assert.equal(rows.length, 2, 'la fila adulta se descarta antes de devolver nada');
  assert.equal(rows[0].name, 'The.Matrix.1999.1080p.BluRay.x265-GROUP');
  assert.equal(rows[0].hash, H1);
  assert.equal(rows[0].size, 3221225472);
  assert.equal(rows[0].seeders, 228);
  assert.equal(rows[0].leechers, 23);
  assert.ok(!rows[1].hash, 'la segunda fila no trae hash en la lista (llega por la ficha)');
  assert.equal(rows[1].seeders, 226);
  assert.equal(rows[1].leechers, 35);
});

test('EXT.to abre solo la ficha de la fila sin hash cuando el título coincide', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.pathname === '/browse/') return response(listHtml);
    if (url.pathname === '/the-matrix-1999-2160p-4k-bluray-9558338/') return response(detailHtml);
    throw new Error(`unexpected ${url}`);
  };
  const result = await queryExtto(
    fetcher, 'movie', 'The Matrix 1999',
    { meta: { name: 'The Matrix', year: 1999 }, season: 0, episode: 0 }
  );
  assert.equal(calls.length, 2, 'una búsqueda y una ficha');
  assert.equal(calls[0].hostname, 'ext.to');
  assert.equal(calls[0].searchParams.get('q'), 'The Matrix 1999');
  assert.equal(calls[0].searchParams.get('cat'), '1');
  assert.deepEqual(result.map(item => item.hash).sort(), [H1, H2].sort());
  const byHash = Object.fromEntries(result.map(item => [item.hash, item]));
  assert.equal(byHash[H1].source, 'EXT.to');
  assert.match(byHash[H1].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1}`));
  assert.equal(byHash[H1].seeders, 228);
  assert.equal(byHash[H2].name, 'The.Matrix.1999.2160p.4K.BluRay.YTS');
  assert.equal(byHash[H2].seeders, 226);
  assert.equal(byHash[H2].size, 6968584438, 'tamaño parseado por parseSize (6.49 GB)');
});

test('EXT.to: una ficha sin hash verificable no inventa magnet', () => {
  assert.equal(parseExttoDetailHtml('<html><body><h1>Example 2020</h1><p>sin enlace</p></body></html>', { name: 'Example 2020' }), null);
  const detail = parseExttoDetailHtml(
    `<html><body><h1>Example 2020</h1><a href="magnet:?xt=urn:btih:${H3}&amp;dn=Example">Magnet</a></body></html>`,
    { name: 'Example 2020 1080p' }
  );
  assert.equal(detail.hash, H3);
  assert.match(detail.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H3}`));
});
