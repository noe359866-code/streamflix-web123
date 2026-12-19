import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStreams, parseX1337xSearchHtml, parseX1337xDetailHtml, queryX1337x,
  parseTpbResults, queryTpb, serverProviders, validTpbApiUrl,
  parseTpbRunSearchHtml, queryTpbRun
} from '../addon/index.js';

const H1 = '1111111111111111111111111111111111111111';
const H2 = '2222222222222222222222222222222222222222';

const searchHtml = `<html><body><table>
  <tr>
    <td class="coll-1"><a href="/torrent/123/example-2020-1080p/">Example 2020 1080p</a></td>
    <td class="coll-2">1,234</td><td class="coll-3">8</td><td class="coll-4">1.5 GB</td>
    <td class="coll-date">Jan. 1st '20</td><td class="coll-5">uploader</td>
  </tr>
  <tr>
    <td class="coll-1"><a href="https://1337x.to/torrent/124/example-s01e02-1080p/">Example S01E02 1080p</a></td>
    <td class="coll-2">42</td><td class="coll-3">2</td><td class="coll-4">700 MB</td>
    <td class="coll-date">Jan. 2nd '20</td><td class="coll-5">uploader</td>
  </tr>
</table></body></html>`;

test('1337x extrae filas, seeders y tamaño sin confiar en un magnet de la lista', () => {
  const rows = parseX1337xSearchHtml(searchHtml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].path, '/torrent/123/example-2020-1080p/');
  assert.equal(rows[0].name, 'Example 2020 1080p');
  assert.equal(rows[0].seeders, 1234);
  assert.ok(rows[0].size > 1.4 * 1024 ** 3);
  assert.equal(rows[1].seeders, 42);
});

test('1337x valida magnet/infohash, sanea trackers y prioriza el episodio pedido', async () => {
  const detail = `<html><body>
    <div class="box-info-heading clearfix">Example 2020 1080p</div>
    <div class="torrent-category clearfix"><span>Movies</span></div>
    <a href="magnet:?xt=urn:btih:${H1.toUpperCase()}&amp;dn=Example&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&amp;tr=http%3A%2F%2Fuser%3Asecret%40127.0.0.1%3A6969%2Fannounce">Magnet</a>
    <div class="infohash-box"><span>${H1.toUpperCase()}</span></div>
  </body></html>`;
  const parsed = parseX1337xDetailHtml(detail);
  assert.equal(parsed.hash, H1);
  assert.equal(parsed.category, 'Movies');
  assert.equal(parseX1337xDetailHtml(detail.replace(H1.toUpperCase(), H2.toUpperCase())), null);

  const calls = [];
  const items = await queryX1337x(async raw => {
    const url = new URL(String(raw));
    calls.push(url.href);
    if (url.pathname.startsWith('/search/')) return new Response(searchHtml);
    if (url.pathname === '/torrent/123/example-2020-1080p/') return new Response(detail);
    if (url.pathname === '/torrent/124/example-s01e02-1080p/') {
      return new Response(`<a href="magnet:?xt=urn:btih:${H2}">magnet</a>`);
    }
    throw new Error(`URL inesperada: ${url}`);
  }, 'movie', 'Example 2020', {}, { X1337X_BASE_URL: 'https://mirror.example' });

  assert.equal(items.length, 1);
  assert.equal(items[0].hash, H1);
  assert.equal(items[0].source, '1337x');
  assert.ok(calls.every(url => new URL(url).hostname === 'mirror.example'));
  const magnet = new URL(items[0].magnet);
  assert.ok(magnet.searchParams.getAll('tr').includes('udp://tracker.opentrackr.org:1337/announce'));
  assert.ok(magnet.searchParams.getAll('tr').every(tracker => !/127\.0\.0\.1|secret/.test(tracker)));

  const seriesCalls = [];
  const series = await queryX1337x(async raw => {
    const url = new URL(String(raw));
    seriesCalls.push(url.pathname);
    if (url.pathname.startsWith('/search/')) return new Response(searchHtml);
    return new Response(`<a href="magnet:?xt=urn:btih:${H2}">magnet</a>`);
  }, 'series', 'Example S01E02', { season: 1, episode: 2 });
  assert.equal(series.length, 1);
  assert.deepEqual(seriesCalls.filter(path => path.startsWith('/torrent/')), ['/torrent/124/example-s01e02-1080p/']);
});

test('1337x rechaza categorías ajenas y fichas con otro título', async () => {
  const oneRow = `<html><body><table>${searchHtml.match(/<tr>[\s\S]*?<\/tr>/)[0]}</table></body></html>`;
  const audioDetail = `<div class="box-info-heading clearfix">Example 2020 1080p</div>
    <div class="torrent-category clearfix"><span>Audio</span></div>
    <a href="magnet:?xt=urn:btih:${H1}">magnet</a>`;
  const audio = await queryX1337x(async raw => {
    const url = new URL(String(raw));
    return url.pathname.startsWith('/search/') ? new Response(oneRow) : new Response(audioDetail);
  }, 'movie', 'Example 2020', { meta: { name: 'Example', year: 2020 } });
  assert.deepEqual(audio, []);

  const wrongDetail = `<div class="box-info-heading clearfix">Other 2020 1080p</div>
    <div class="torrent-category clearfix"><span>Movies</span></div>
    <a href="magnet:?xt=urn:btih:${H1}">magnet</a>`;
  const wrong = await queryX1337x(async raw => {
    const url = new URL(String(raw));
    return url.pathname.startsWith('/search/') ? new Response(oneRow) : new Response(wrongDetail);
  }, 'movie', 'Example 2020', { meta: { name: 'Example', year: 2020 } });
  assert.deepEqual(wrong, []);
});

test('1337x distingue una búsqueda vacía válida de un bloqueo', async () => {
  const empty = await queryX1337x(async () => new Response('<html><body>No results were returned. Please refine your search.</body></html>'), 'movie', 'Example');
  assert.deepEqual(empty, []);
  await assert.rejects(
    queryX1337x(async () => new Response('<html><title>Just a moment...</title></html>'), 'movie', 'Example'),
    SyntaxError
  );
});

test('TPB normaliza el contrato JSON y rechaza categorías, hashes y filas incompletas', () => {
  const parsed = parseTpbResults({ results: [
    {
      title: 'Example 2020 1080p', category: 'Video', sub_category: 'HD - Movies',
      magnet_link: `magnet:?xt=urn:btih:${H1}&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`,
      size: '1.5 GB', seeders: '17'
    },
    { title: 'Example Music', category: 'Audio', sub_category: 'Music', magnet_link: `magnet:?xt=urn:btih:${H2}` },
    { title: 'Example Adult', category: 'Porn', magnet_link: `magnet:?xt=urn:btih:${H2}` },
    { title: 'Example Games', category: 'Video', sub_category: 'HD - Games', magnet_link: `magnet:?xt=urn:btih:${H2}` },
    { title: 'Example mismatch', magnet_link: `magnet:?xt=urn:btih:${H1}`, info_hash: H2 },
    { title: 'Example sin magnet', torrent_link: 'https://example.invalid/example.torrent' }
  ] });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].hash, H1);
  assert.equal(parsed[0].seeders, 17);
  assert.ok(parsed[0].size > 1.4 * 1024 ** 3);
  assert.throws(() => parseTpbResults({ unexpected: true }), SyntaxError);
});

test('TPB consulta sólo una URL HTTPS configurada y activa el provider en el servidor', async t => {
  const previous = process.env.TPB_API_URL;
  t.after(() => { if (previous === undefined) delete process.env.TPB_API_URL; else process.env.TPB_API_URL = previous; });
  delete process.env.TPB_API_URL;
  assert.equal(serverProviders({}).includes('tpb'), false);
  assert.equal(validTpbApiUrl('http://tpb.example/torrents/'), null);
  assert.equal(validTpbApiUrl('https://user:pass@tpb.example/torrents/'), null);

  let calls = 0;
  const diagnostics = { errors: [] };
  const skipped = await getStreams('movie', 'tt123', async raw => {
    calls++;
    if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Example', year: 2020 } });
    throw new Error('no debe llamar a TPB sin configuración');
  }, { providers: ['tpb'] }, diagnostics);
  assert.deepEqual(skipped, []);
  assert.equal(calls, 1);
  assert.ok(diagnostics.skipped.includes('tpb'));

  process.env.TPB_API_URL = 'https://tpb.example/torrents/';
  assert.ok(serverProviders({ TPB_API_URL: process.env.TPB_API_URL }).includes('tpb'));
  const requested = [];
  const streams = await getStreams('movie', 'tt123', async raw => {
    const url = new URL(String(raw));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', year: 2020 } });
    requested.push(url);
    return Response.json({ results: [{
      title: 'Example 2020 1080p', category: 'Video', sub_category: 'HD - Movies',
      magnet_link: `magnet:?xt=urn:btih:${H1}`, size: '1.5 GB', seeders: 17
    }] });
  }, { providers: ['tpb'], limit: 10 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, H1);
  assert.equal(requested.length, 1);
  assert.equal(requested[0].origin, 'https://tpb.example');
  assert.equal(requested[0].pathname, '/torrents/');
  assert.equal(requested[0].searchParams.get('keywords'), 'Example 2020');
  assert.equal(requested[0].searchParams.get('category'), 'MOVIES');
  assert.equal(requested[0].searchParams.get('sort'), 'seeds');
  assert.equal(requested[0].searchParams.get('page'), '1');
});

test('TPB usa la categoría TV para series', async () => {
  let requested;
  const items = await queryTpb(async raw => {
    requested = new URL(String(raw));
    return Response.json([]);
  }, 'series', 'Example', { TPB_API_URL: 'https://tpb.example/torrents/' });
  assert.deepEqual(items, []);
  assert.equal(requested.searchParams.get('category'), 'TV_SHOWS');
  assert.equal(requested.searchParams.get('keywords'), 'Example');
});
