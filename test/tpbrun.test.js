import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseTpbRunSearchHtml, queryTpbRun } from '../addon/index.js';

const H1 = '1111111111111111111111111111111111111111';
const H2 = '2222222222222222222222222222222222222222';
const H3 = '3333333333333333333333333333333333333333';

function tpbRow({ name = 'Example 2020 1080p', hash = H1, category = 'category:200', size = '1.5 GiB', seeders = '17', trackers = 'udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce' } = {}) {
  const encodedName = encodeURIComponent(name);
  const magnet = `magnet:?xt=urn:btih:${hash}&amp;dn=${encodedName}&amp;tr=${trackers}`;
  const categoryLink = category.startsWith('top100:')
    ? `<a href="https://tpb.run/search.html?q=${category}">Video</a>`
    : `<a href="https://tpb.run/search.html?q=${category}">Video</a>`;
  return `<tr><td>${categoryLink}</td><td>2020-01-01</td><td><a href="${magnet}">Magnet</a></td><td>${size}</td><td>${seeders}</td><td>1</td><td>uploader</td></tr>`;
}

test('TPB.run extrae la tabla HTML y conserva nombre, BTIH, tamaño y seeders', () => {
  const rows = parseTpbRunSearchHtml(`<table><tr><th>Name</th></tr>${tpbRow()}${tpbRow({
    name: 'Example S01E02 1080p', hash: H2, seeders: '1,234', size: '700 MiB'
  })}</table>`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Example 2020 1080p');
  assert.equal(rows[0].hash, H1);
  assert.equal(rows[0].seeders, 17);
  assert.ok(rows[0].size > 1.4 * 1024 ** 3);
  assert.equal(rows[1].seeders, 1234);
  assert.equal(new URL(rows[0].magnet).searchParams.get('dn'), 'Example 2020 1080p');
});

test('TPB.run sanea trackers y rechaza categorías ajenas, hashes inválidos o duplicados y contenido adulto', () => {
  const rows = parseTpbRunSearchHtml(`<table>
    ${tpbRow({ trackers: 'http%3A%2F%2Fuser%3Asecret%40127.0.0.1%3A6969%2Fannounce' })}
    ${tpbRow({ name: 'Example Music', hash: H2, category: 'category:101' })}
    ${tpbRow({ name: 'Example Adult', hash: H2, category: 'category:200' })}
    ${tpbRow({ name: 'Example Games', hash: H2, category: 'category:401' })}
    ${tpbRow({ name: 'Example duplicate', hash: H1 })}
    <tr><td><a href="https://example.invalid/example.torrent">Torrent</a></td><td>Example no hash</td><td>1 GB</td><td>4</td></tr>
  </table>`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].hash, H1);
  const trackers = new URL(rows[0].magnet).searchParams.getAll('tr');
  assert.ok(trackers.includes('udp://tracker.opentrackr.org:1337/announce'));
  assert.ok(trackers.every(tracker => !/127\.0\.0\.1|secret/.test(tracker)));
});

test('TPB.run distingue una página vacía válida de un interstitial o de mantenimiento', async () => {
  const calls = [];
  const items = await queryTpbRun(async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    return new Response(`<html><h1>Results for: Example</h1><table>${tpbRow()}</table></html>`);
  }, 'movie', 'Example 2020', { TPBRUN_BASE_URL: 'https://mirror.example/' });
  assert.equal(items.length, 1);
  assert.equal(calls[0].origin, 'https://mirror.example');
  assert.equal(calls[0].pathname, '/search');
  assert.equal(calls[0].searchParams.get('q'), 'Example 2020');
  assert.equal(calls[0].searchParams.get('cat'), '200');

  assert.deepEqual(await queryTpbRun(async () => new Response('<h1>No results found</h1>'), 'movie', 'Example'), []);
  for (const body of [
    '<html><title>Just a moment...</title><p>Checking your browser</p></html>',
    '<html><h1>Maintenance</h1><p>Try again later</p></html>'
  ]) {
    await assert.rejects(queryTpbRun(async () => new Response(body), 'movie', 'Example'), SyntaxError);
  }
});

test('TPB.run usa dn cuando Name está vacío y admite el marcado TPB clásico', () => {
  const modernName = 'Celtics City S01E08 Chapter VIII Ubuntu 1080p AMZN WEB-DL';
  const modernMagnet = `magnet:?xt=urn:btih:${H1.toUpperCase()}&amp;dn=${encodeURIComponent(modernName)}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337`;
  const modern = `<table><tr><th>Category</th><th>Name</th><th>Uploaded</th><th>Download</th><th>Size</th><th>SE</th><th>LE</th><th>ULed by</th></tr>
    <tr><td><a href="/search.html?q=category:200">Video</a> &gt; <a href="/search.html?q=category:208">HD TV-Shows</a></td><td></td><td>2025-04-22</td><td><a href="${modernMagnet}"><img src="/images/icon-magnet.gif"></a></td><td>3.99&nbsp;GiB</td><td>23</td><td>4</td><td>TvTeam</td></tr>
  </table>`;
  const classicName = 'Fringe S05E06 Season 5 Episode 6 HDTV x264 [GlowGaze]';
  const classic = `<table id="searchResult"><tr><td class="vertTh"><a href="/browse/200">Video</a><br>(<a href="/browse/205">TV shows</a>)</td>
    <td><div class="detName"><a class="detLink" href="/torrent/7810640/Fringe">${classicName}</a></div>
    <a href="magnet:?xt=urn:btih:${H2}&amp;dn=${encodeURIComponent(classicName)}">magnet</a>
    <font class="detDesc">Uploaded Today 04:11, Size 303.89&nbsp;MiB, ULed by <a href="/user/GlowGaze">GlowGaze</a></font></td>
    <td align="right">413</td><td align="right">117</td></tr></table>`;
  const rows = parseTpbRunSearchHtml(`${modern}${classic}`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, modernName);
  assert.equal(rows[0].hash, H1);
  assert.equal(rows[0].seeders, 23);
  assert.ok(rows[0].size > 3 * 1024 ** 3);
  assert.equal(rows[1].name, classicName);
  assert.equal(rows[1].hash, H2);
  assert.equal(rows[1].seeders, 413);
  assert.ok(rows[1].size > 300 * 1024 ** 2);
});

test('TPB.run rechaza nombres contradictorios y BTIH discrepantes', () => {
  const name = 'Example 2020 1080p';
  const conflicting = `<table><tr><td><a href="/search.html?q=category:200">Video</a></td>
    <td><a class="detLink" href="/torrent/1/other">Other 2020 1080p</a>
    <a href="magnet:?xt=urn:btih:${H1}&amp;dn=${encodeURIComponent(name)}">magnet</a></td>
    <td>1.5 GiB</td><td>17</td><td>1</td></tr></table>`;
  assert.deepEqual(parseTpbRunSearchHtml(conflicting), []);
  const mismatch = tpbRow().replace('</tr>', `<span>info-hash: ${H2}</span></tr>`);
  assert.deepEqual(parseTpbRunSearchHtml(`<table>${mismatch}</table>`), []);
});

test('TPB.run conserva la validación central de título, año, tipo y episodio', async () => {
  const html = `<table>
    ${tpbRow({ name: 'Example 2020 1080p', hash: H1 })}
    ${tpbRow({ name: 'Example 2021 1080p', hash: H2 })}
    ${tpbRow({ name: 'Other 2020 1080p', hash: H3 })}
  </table>`;
  const diagnostics = { errors: [] };
  const streams = await getStreams('movie', 'tt123', async raw => {
    if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Example', year: 2020 } });
    return new Response(html);
  }, { providers: ['tpbrun'], limit: 10 }, diagnostics);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, H1);
  assert.deepEqual(diagnostics.errors, []);

  const series = await getStreams('series', 'tt123:1:2', async raw => {
    if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Example' } });
    return new Response(`<table>${tpbRow({ name: 'Example S01E03 1080p', hash: H1 })}${tpbRow({ name: 'Example S01E02 1080p', hash: H2 })}</table>`);
  }, { providers: ['tpbrun'], limit: 10 });
  assert.equal(series.length, 1);
  assert.equal(series[0].infoHash, H2);
});
