import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDhtsoSearchHtml, parseDhtsoDetailHtml, queryDhtso } from '../addon/providers/dhtso.js';

const H_SINGLE = '01926f02b6382babe10681f699037afb75a1d6bf';
const H_PACK = 'e8e389b2a9576f113b3f800e0cbe9f642cc03a77';
const H_ADULT = 'a'.repeat(40);

const searchHtml = `<html><body>
<h1>Search magnet resources</h1>
<h2>Results for “example story”</h2>
<p>1,607 matches · Search: 90.5 ms</p>
<div>
  <h3><a href="https://dht.so/torrent/${H_SINGLE}?_v=ssr13">Example.Story.2020</a></h3>
  <p>1.5 GiB 1 files Indexed 09/24/2026, 02:52 PM GMT-4 <code>01926f02b638…</code></p>
  <p>Last seen on the network：12/28/2026, 11:32 AM GMT-5 · Observation count：42</p>
  <h3><a href="https://dht.so/torrent/${H_PACK}?_v=ssr13">Example Story</a></h3>
  <p>214.9 GiB 4 files Indexed 10/04/2026, 01:11 AM GMT-4 <code>e8e389b2a957…</code></p>
  <p>Last seen on the network：12/28/2026, 09:01 AM GMT-5 · Observation count：578</p>
  <h3><a href="https://dht.so/torrent/${H_ADULT}?_v=ssr13">Example.Story.XXX.1080p</a></h3>
  <p>1.0 GiB 1 files Indexed 09/24/2026, 02:52 PM GMT-4</p>
  <p>Observation count：7</p>
</div>
</body></html>`;

const detailSingleHtml = `<html><body>
<h1>Example.Story.2020</h1>
<p>Total size <strong>1.5 GiB</strong></p>
<p>Indexed 09/24/2026, 02:52 PM GMT-4</p>
<p>Last seen on the network：12/28/2026, 11:32 AM GMT-5 · Observation count：42</p>
<a href="magnet:?xt=urn:btih:${H_SINGLE}&dn=Example.Story.2020">Open magnet link ↗</a>
<h2>File list</h2>
<table>
  <tr><th>File path</th><th>Size</th></tr>
  <tr><td>Example.Story.2020.1080p.BluRay.x265-GROUP.mkv</td><td>1.5 GiB</td></tr>
</table>
</body></html>`;

const detailPackHtml = `<html><body>
<h1>Example Story</h1>
<p>Total size <strong>214.9 GiB</strong></p>
<p>Indexed 10/04/2026, 01:11 AM GMT-4</p>
<a href="magnet:?xt=urn:btih:${H_PACK}&dn=Example%20Story">Open magnet link ↗</a>
<h2>File list</h2>
<table>
  <tr><th>File path</th><th>Size</th></tr>
  <tr><td>Example Story 1 2160p.mkv</td><td>60 GiB</td></tr>
  <tr><td>Example Story 2 2160p.mkv</td><td>55 GiB</td></tr>
  <tr><td>poster.jpg</td><td>1 MiB</td></tr>
</table>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('DHT.so lee la búsqueda: hash de la URL, tamaño, observaciones y fecha GMT convertida a UTC; salta el adulto', () => {
  const rows = parseDhtsoSearchHtml(searchHtml);
  assert.equal(rows.length, 2, 'la fila adulta se descarta');
  const single = rows.find(row => row.hash === H_SINGLE);
  assert.equal(single.name, 'Example.Story.2020');
  assert.equal(single.detailUrl, `https://dht.so/torrent/${H_SINGLE}`);
  assert.equal(single.size, 1610612736);
  assert.equal(single.observations, 42);
  // 02:52 PM en GMT-4 son las 18:52 UTC.
  assert.equal(single.publishedAt, '2026-09-24T18:52:00.000Z');
  const pack = rows.find(row => row.hash === H_PACK);
  assert.equal(pack.observations, 578);
  assert.ok(pack.size > 0);
});

test('DHT.so: con un solo vídeo manda el nombre del fichero; con varios, la carpeta raíz', () => {
  const single = parseDhtsoDetailHtml(detailSingleHtml, { name: 'Example.Story.2020', hash: H_SINGLE });
  assert.ok(single);
  assert.equal(single.source, 'DHT.so');
  assert.equal(single.name, 'Example.Story.2020.1080p.BluRay.x265-GROUP');
  assert.equal(single.hash, H_SINGLE);
  assert.equal(single.size, 1610612736);
  assert.equal(single.publishedAt, '2026-09-24T18:52:00.000Z');
  assert.match(single.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H_SINGLE}`));
  assert.equal('seeders' in single, false, 'las observaciones nunca se presentan como seeders');

  const pack = parseDhtsoDetailHtml(detailPackHtml, { name: 'Example Story', hash: H_PACK });
  assert.equal(pack.name, 'Example Story', 'un pack conserva el nombre de la carpeta');
  assert.ok(pack.size > 0);
});

test('DHT.so busca en /search y abre primero la ficha más observada', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.pathname === '/search') return response(searchHtml);
    if (url.pathname === `/torrent/${H_SINGLE}`) return response(detailSingleHtml);
    if (url.pathname === `/torrent/${H_PACK}`) return response(detailPackHtml);
    throw new Error(`unexpected ${url}`);
  };
  const result = await queryDhtso(
    fetcher, 'movie', 'Example Story 2020',
    { meta: { name: 'Example Story', year: 2020 }, season: 0, episode: 0 }
  );
  assert.equal(calls.length, 3, 'una búsqueda y dos fichas');
  assert.equal(calls[0].hostname, 'dht.so');
  assert.equal(calls[0].searchParams.get('q'), 'Example Story 2020');
  assert.equal(calls[1].pathname, `/torrent/${H_PACK}`, 'el recurso con más observaciones se abre primero');
  assert.deepEqual(result.map(item => item.hash).sort(), [H_SINGLE, H_PACK].sort());
  assert.ok(result.every(item => item.source === 'DHT.so'));
  assert.ok(result.every(item => !('seeders' in item)));
});
