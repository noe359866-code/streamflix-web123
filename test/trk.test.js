import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTrkSearchHtml, parseTrkDetailHtml, queryTrk } from '../addon/providers/trk.js';

const H1 = '0123456789ABCDEF0123456789ABCDEF01234567';
const H1_LOWER = H1.toLowerCase();
const H2 = 'a'.repeat(40);

const searchHtml = `<html><body>
<h2>Search found 3 matches</h2>
<div class="search-results">
  <a class="topictitle" href="https://trk.st/topic/1225">Example.Story.2020.1080p.BluRay.x265-GROUP</a>
  <span>by admin » in <a href="https://trk.st/forum/13">Movies</a></span>
  <a href="https://trk.st/topic/1225">Example.Story.2020.1080p.BluRay.x265-GROUP</a>
  <a class="topictitle" href="https://trk.st/topic/22241">Other.Thing.2019.720p.WEBRip.x264-GROUP</a>
  <span>by admin » in <a href="https://trk.st/forum/13">Movies</a></span>
  <a class="topictitle" href="https://trk.st/topic/9999">Example.Story.XXX.1080p</a>
  <span>by admin » in <a href="https://trk.st/forum/13">Movies</a></span>
</div>
</body></html>`;

const detailHtml = `<html><body>
<h1>Example.Story.2020.1080p.BluRay.x265-GROUP</h1>
<p><strong>Category:</strong> Movies / HEVC/x265</p>
<p><strong>Size:</strong> 1.5 GiB in 1 file</p>
<p><strong>IMDb:</strong> <a href="https://www.imdb.com/title/tt1234567/">tt1234567</a></p>
<table>
  <tr><td>Torrent</td><td><a href="https://trk.st/dl/1225/files">Example.Story.2020.1080p.BluRay.x265-GROUP.mkv</a></td></tr>
  <tr><td>Size</td><td>1.5 GiB (1 file)</td></tr>
  <tr><td>Info hash</td><td><code>${H1}</code></td></tr>
  <tr><td>Registered</td><td>Mon Dec 28, 2026 3:45 AM</td></tr>
  <tr><td>Peers</td><td>Seeders: 8739 · Leechers: 2868</td></tr>
</table>
<a href="magnet:?xt=urn:btih:${H1_LOWER}&amp;xl=1610612736&amp;tr=https%3A%2F%2Ftrk.st%2Fbt%2Fannounce%3Fuk%3Dpasskey123&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&amp;dn=Example.Story.2020.1080p.BluRay.x265-GROUP.mkv">Magnet</a>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('TRK lee los temas de la búsqueda, deduplica y salta el adulto', () => {
  const rows = parseTrkSearchHtml(searchHtml);
  assert.equal(rows.length, 2, 'el enlace repetido al mismo tema no duplica y el adulto se descarta');
  assert.equal(rows[0].name, 'Example.Story.2020.1080p.BluRay.x265-GROUP');
  assert.equal(rows[0].detailUrl, 'https://trk.st/topic/1225');
  assert.equal(rows[1].name, 'Other.Thing.2019.720p.WEBRip.x264-GROUP');
});

test('TRK lee la ficha: hash, nombre del magnet sin extensión, tamaño, peers, fecha UTC y sin el tracker propio', () => {
  const item = parseTrkDetailHtml(detailHtml, { name: 'Example.Story.2020' });
  assert.ok(item, 'la ficha válida se convierte en resultado');
  assert.equal(item.source, 'TRK');
  assert.equal(item.hash, H1_LOWER);
  assert.equal(item.name, 'Example.Story.2020.1080p.BluRay.x265-GROUP');
  assert.equal(item.size, 1610612736);
  assert.equal(item.seeders, 8739);
  assert.equal(item.leechers, 2868);
  assert.equal(item.publishedAt, '2026-12-28T03:45:00.000Z');
  assert.match(item.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1_LOWER}`));
  assert.ok(!item.magnet.includes('trk.st'), 'el tracker propio con uk= no se propaga');
  assert.ok(!item.magnet.includes('uk='), 'ningún tracker con clave viaja en el magnet');
  assert.match(item.magnet, /tracker\.opentrackr\.org/);
});

test('TRK: ficha sin hash verificable o de categoría bloqueada no produce resultado', () => {
  assert.equal(parseTrkDetailHtml('<html><body><h1>Example 2020</h1><p>sin enlace</p></body></html>', { name: 'Example' }), null);
  const music = detailHtml.replace('Movies / HEVC/x265', 'Music / FLAC');
  assert.equal(parseTrkDetailHtml(music, { name: 'Example' }), null, 'un tema de música con el mismo nombre no es una fuente de vídeo');
});

test('TRK busca en /search por título y abre solo la ficha que coincide con la obra', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    if (url.pathname === '/search') return response(searchHtml);
    if (url.pathname === '/topic/1225') return response(detailHtml);
    throw new Error(`unexpected ${url}`);
  };
  const result = await queryTrk(
    fetcher, 'movie', 'Example Story 2020',
    { meta: { name: 'Example Story', year: 2020 }, season: 0, episode: 0 }
  );
  assert.equal(calls.length, 2, 'una búsqueda y una ficha');
  assert.equal(calls[0].hostname, 'trk.st');
  assert.equal(calls[0].searchParams.get('keywords'), 'Example Story 2020');
  assert.equal(calls[0].searchParams.get('sf'), 'titleonly');
  assert.equal(calls[0].searchParams.get('sr'), 'topics');
  assert.equal(result.length, 1);
  assert.equal(result[0].hash, H1_LOWER);
  assert.equal(result[0].source, 'TRK');
});
