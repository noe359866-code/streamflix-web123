import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  getStreams, parseTorrent, selectVideoFile, parseImdbSpanishTitles,
  parseMejorTorrentSearch, parseMejorTorrentDetail, parseDivxTotalSearch,
  parseDivxTotalDetail, querySpanishDirect, languagesOf
} from '../addon/index.js';
import { bencode, makeTorrent } from '../scripts/torrent-fixture.mjs';

const jsonResponse = data => ({ ok: true, json: async () => data });
const htmlResponse = html => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'text/html' }), text: async () => html });
const binaryResponse = buf => new Response(buf, { status: 200 });

function imdbPage({ original = 'Deadpool & Wolverine', edges = [] } = {}) {
  const payload = {
    props: {
      pageProps: {
        contentData: {
          data: {
            title: {
              originalTitleText: { text: original },
              akas: { edges }
            }
          }
        }
      }
    }
  };
  return `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></html>`;
}

test('parseTorrent calcula SHA-1 real de info, suma tamaños y añade trackers públicos primero', () => {
  const buf = makeTorrent({
    name: 'Pack Temporada 2',
    files: [
      { path: 'Temporada 2/Show.S02E08.1080p.mkv', length: 500 * 1024 ** 2 },
      { path: 'Temporada 2/Show.S02E09.1080p.mkv', length: 700 * 1024 ** 2 },
      { path: 'Sample/sample.mkv', length: 10 * 1024 ** 2 }
    ]
  });
  const infoStart = buf.indexOf('4:info') + 6;
  const expectedHash = createHash('sha1').update(buf.subarray(infoStart, -1)).digest('hex');
  const parsed = parseTorrent(buf);
  assert.equal(parsed.infoHash, expectedHash);
  assert.equal(parsed.size, 1210 * 1024 ** 2);
  assert.equal(parsed.isMultiFile, true);
  assert.ok(parsed.magnet.startsWith(`magnet:?xt=urn:btih:${expectedHash}`));
  assert.ok(parsed.magnet.includes(encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')));
  const selected = selectVideoFile(parsed, { type: 'series', season: 2, episode: 9 });
  assert.deepEqual(selected, { fileIdx: 1, size: 700 * 1024 ** 2, fileName: 'Show.S02E09.1080p.mkv' });
  assert.equal(selectVideoFile(parsed, { type: 'series', season: 2, episode: 7 }), null);
});

test('parseTorrent rechaza HTML anti-bot, bencode truncado, enteros inválidos y exceso de tamaño/profundidad', () => {
  assert.throws(() => parseTorrent(Buffer.from('<html><title>Just a moment...</title></html>')));
  assert.throws(() => parseTorrent(Buffer.from('d4:infod4:name4:test')));
  assert.throws(() => parseTorrent(bencode({ info: { name: 'x', length: 'i03e' } })));
  assert.throws(() => parseTorrent(Buffer.concat([Buffer.from('d4:infod4:name4:test6:lengthi10eeee'), Buffer.alloc(4 * 1024 * 1024)])));
  let deep = '4:name1:x6:lengthi10e';
  for (let i = 0; i < 20; i++) deep = `1:kld${deep}ee`;
  assert.throws(() => parseTorrent(Buffer.from(`d4:infod${deep}ee`)));
});

test('selectVideoFile descarta RAR, multi-episodio y confusión de temporada o resolución', () => {
  const rarOnly = parseTorrent(makeTorrent({ name: 'Show 1x02', files: [{ path: 'Show.1x02.rar', length: 800 * 1024 ** 2 }] }));
  assert.equal(selectVideoFile(rarOnly, { type: 'series', season: 1, episode: 2 }), null);
  const tricky = parseTorrent(makeTorrent({
    name: 'Pack',
    files: [
      { path: 'Season 1/E02.mkv', length: 400 * 1024 ** 2 },
      { path: 'Temporada 2/E02.mkv', length: 450 * 1024 ** 2 },
      { path: 'Show.S02E08-E09.1080p.mkv', length: 900 * 1024 ** 2 },
      { path: 'Show.2x10-2x11.mkv', length: 900 * 1024 ** 2 }
    ]
  }));
  assert.equal(selectVideoFile(tricky, { type: 'series', season: 2, episode: 2 }).fileIdx, 1);
  assert.equal(selectVideoFile(tricky, { type: 'series', season: 2, episode: 9 }), null);
  assert.equal(selectVideoFile(tricky, { type: 'series', season: 2, episode: 11 }), null);
});

test('parseImdbSpanishTitles conserva España/Latinoamérica y descarta otros idiomas, working titles y duplicados', () => {
  const html = imdbPage({
    original: 'Deadpool & Wolverine',
    edges: [
      { node: { country: { id: 'ES' }, displayableProperty: { value: { plainText: 'Deadpool y Lobezno' } } } },
      { node: { country: { id: 'MX' }, language: { id: 'es' }, text: 'Deadpool y Lobezno' } },
      { node: { country: { id: 'AR' }, text: 'Deadpool y Wolverine' } },
      { node: { country: { id: 'US' }, language: { id: 'en' }, text: 'Deadpool 3' } },
      { node: { country: { id: 'FR' }, text: 'Deadpool et Wolverine' } },
      { node: { country: { id: 'ES' }, text: 'Titulo provisional', attributes: [{ text: 'working title' }] } },
      { node: { country: { id: 'XWW' }, text: 'Deadpool & Wolverine' } }
    ]
  });
  assert.deepEqual(parseImdbSpanishTitles(html), {
    originalTitle: 'Deadpool & Wolverine',
    spanishTitles: ['Deadpool y Lobezno', 'Deadpool y Wolverine']
  });
  assert.deepEqual(parseImdbSpanishTitles('<html>sin next data</html>'), { originalTitle: '', spanishTitles: [] });
  assert.deepEqual(parseImdbSpanishTitles('<script id="__NEXT_DATA__">{roto</script>'), { originalTitle: '', spanishTitles: [] });
});

test('parsers de MejorTorrent separan películas/series, rangos de episodios y enlaces externos', () => {
  const search = `<div class="w-11/12">
    <div><a href="/pelicula/27965/deadpool-y-lobezno">Deadpool y Lobezno <span>(BluRay-1080p)</span></a><span>peliculas</span></div>
    <div><a href="https://www48.mejortorrent.eu/serie/116007/116007/the-last-of-us-2a-temporada-720p">The Last of Us - 2ª Temporada [720p] (HDTV-720p)</a><span>series</span></div>
    <div><a href="https://www48.mejortorrent.eu/busqueda/page/2/?q=x">Siguiente</a></div>
    <div><a href="https://evil.example/pelicula/1/falso">Falso</a></div>
  </div>`;
  assert.deepEqual(parseMejorTorrentSearch(search), [
    { title: 'Deadpool y Lobezno', quality: 'BluRay-1080p', category: 'movie', url: 'https://www48.mejortorrent.eu/pelicula/27965/deadpool-y-lobezno' },
    { title: 'The Last of Us - 2ª Temporada [720p]', quality: 'HDTV-720p', category: 'series', url: 'https://www48.mejortorrent.eu/serie/116007/116007/the-last-of-us-2a-temporada-720p' }
  ]);
  const seriesDetail = `<h1>The Last of Us - 2ª Temporada</h1><table>
    <tr class="border"><td>1</td><td>2x01</td><td>2025-04-13</td><td>Sin clave</td><td><a href="/torrents/series/tlou-2x01.torrent">Descargar</a></td></tr>
    <tr class="border"><td>2</td><td>2x02 al 2x04</td><td>2025-04-20</td><td>Sin clave</td><td><a href="/torrents/series/tlou-2x02-04.torrent">Descargar</a></td></tr>
    <tr class="border"><td>3</td><td>2x05 - 2x06</td><td>2025-04-27</td><td>Sin clave</td><td><a href="/torrents/series/tlou-2x05-06.torrent">Descargar</a></td></tr>
    <tr class="border"><td>4</td><td>2x07</td><td>2025-05-01</td><td>clave</td><td><a href="https://evil.example/x.torrent">Descargar</a></td></tr>
  </table>`;
  const parsed = parseMejorTorrentDetail(seriesDetail);
  assert.equal(parsed.downloads.length, 3);
  assert.deepEqual(parsed.downloads[0].pairs, [{ season: 2, episode: 1 }]);
  assert.equal(parsed.downloads[0].isRange, false);
  assert.equal(parsed.downloads[1].isRange, true);
  assert.deepEqual(parsed.downloads[2].pairs, [{ season: 2, episode: 5 }, { season: 2, episode: 6 }]);
  assert.equal(parsed.downloads[2].isRange, true);
});

test('parsers de DivxTotal leen tamaño con coma decimal, Título original y bloquean SSRF en download_tt.php', () => {
  const goodParam = Buffer.from('https://divxtotal.foo/wp-content/uploads/2025/04/tlou-2x04.torrent').toString('base64');
  const evilParam = Buffer.from('https://169.254.169.254/latest/meta-data.torrent').toString('base64');
  const search = `<table class="table"><tbody>
    <tr><td><a href="https://divxtotal.foo/series/the-last-of-us/">The Last of Us</a></td><td><a href="/category/terror/">Terror</a></td><td>08-06-2025</td><td>N/A</td></tr>
    <tr><td><a href="https://divxtotal.foo/peliculas-dvdr/x/">Pelicula X</a></td><td>Drama</td><td>01-01-2018</td><td>7,5 Gb</td></tr>
    <tr><td><a href="https://divxtotal.foo/programas/isobuster/">IsoBuster</a></td><td>N/A</td><td>01-01-2016</td><td>5 MB</td></tr>
  </tbody></table>`;
  const rows = parseDivxTotalSearch(search);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].category, 'series');
  assert.equal(rows[1].size, Math.round(7.5 * 1024 ** 3));
  const detail = `<h1>The Last of Us</h1><p>Título original</p><p>The Last of Us</p><p>Año</p><p>2023</p>
    <h3>Temporada 2</h3><table class="rwd-table"><tbody>
      <tr><td><img src="/images/ES.png"><a href="https://short-info.link/s.php?i=ad">The Last of Us2x4</a></td><td><a href="https://divxtotal.foo/download_tt.php?u=${goodParam}">DL</a></td></tr>
      <tr><td><a href="#">The Last of Us2x3</a></td><td><a href="https://divxtotal.foo/download_tt.php?u=${evilParam}">DL</a></td></tr>
    </tbody></table>
    <h3>Temporada 1</h3><table class="rwd-table"><tbody>
      <tr><td><a href="#">Capítulo 9</a></td><td><a href="https://divxtotal.foo/download_tt.php?u=${Buffer.from('https://divxtotal.foo/wp-content/uploads/2023/03/tlou-1x09.torrent').toString('base64')}">DL</a></td></tr>
    </tbody></table>`;
  const parsed = parseDivxTotalDetail(detail);
  assert.equal(parsed.originalTitle, 'The Last of Us');
  assert.equal(parsed.year, 2023);
  assert.equal(parsed.downloads.length, 2);
  assert.deepEqual(parsed.downloads[0].pairs, [{ season: 2, episode: 4 }]);
  assert.match(parsed.languageHint, /Castellano/);
});

test('flujo español valida título traducido + año, etiqueta Trial/VOSE y hace failover de dominio', async () => {
  const good = makeTorrent({ name: 'Deadpool y Lobezno (2024) [1080p][Trial]', length: 3 * 1024 ** 3 });
  const wrongYear = makeTorrent({ name: 'Deadpool y Lobezno (1999) [1080p][Castellano]', length: 2 * 1024 ** 3 });
  const vose = makeTorrent({ name: 'Deadpool y Lobezno (2024) VOSE 1080p.mkv', length: 2 * 1024 ** 3 });
  const requested = [];
  const fetcher = async url => {
    const value = String(url); requested.push(value);
    if (value.startsWith('https://www.imdb.com/')) return htmlResponse(imdbPage({
      edges: [{ node: { country: { id: 'ES' }, text: 'Deadpool y Lobezno' } }]
    }));
    if (value.startsWith('https://fail.mejortorrent.eu/')) return htmlResponse('<html><title>Just a moment...</title></html>');
    if (value.includes('/busqueda/')) return htmlResponse(`<div>
      <a href="https://ok.mejortorrent.eu/pelicula/1/vieja">Deadpool y Lobezno <span>(BluRay-1080p)</span></a>
      <a href="https://ok.mejortorrent.eu/pelicula/2/buena">Deadpool y Lobezno <span>(BluRay-1080p)</span></a>
      <a href="https://ok.mejortorrent.eu/pelicula/3/vose">Deadpool y Lobezno VOSE <span>(BluRay-1080p)</span></a>
    </div>`);
    if (value.endsWith('/pelicula/1/vieja')) return htmlResponse('<a href="/peliculas/year/1999">1999</a><a href="/torrents/peliculas/vieja.torrent">Descargar</a>');
    if (value.endsWith('/pelicula/2/buena')) return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/buena.torrent">Descargar</a>');
    if (value.endsWith('/pelicula/3/vose')) return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/vose.torrent">Descargar</a>');
    if (value.endsWith('vieja.torrent')) return binaryResponse(wrongYear);
    if (value.endsWith('buena.torrent')) return binaryResponse(good);
    if (value.endsWith('vose.torrent')) return binaryResponse(vose);
    if (value.startsWith('https://divxtotal.foo/')) return htmlResponse('<table class="table"></table>');
    throw new Error(`URL inesperada: ${value}`);
  };
  const items = await querySpanishDirect(fetcher, {
    type: 'movie', imdb: 'tt6263850', meta: { name: 'Deadpool & Wolverine', year: 2024 }, season: 0, episode: 0,
    providers: ['mejortorrent', 'divxtotal'],
    env: { MEJORTORRENT_BASE_URL: 'https://ok.mejortorrent.eu' }
  });
  const hashes = items.map(i => i.hash);
  assert.ok(hashes.includes(parseTorrent(good).infoHash), 'acepta el doblaje Trial del año correcto');
  assert.equal(hashes.includes(parseTorrent(wrongYear).infoHash), false, 'rechaza película homónima de otro año');
  assert.ok(hashes.includes(parseTorrent(vose).infoHash), 'VOSE se devuelve sin etiquetarlo como doblaje');
  const trial = items.find(i => i.hash === parseTorrent(good).infoHash);
  assert.deepEqual(languagesOf(trial.name, 'Deadpool & Wolverine'), ['latino', 'castellano', 'ingles']);
  const voseItem = items.find(i => i.hash === parseTorrent(vose).infoHash);
  assert.deepEqual(languagesOf(voseItem.name, 'Deadpool & Wolverine'), ['unknown']);
  // Failover real cuando el dominio principal responde anti-bot.
  const failover = await querySpanishDirect(fetcher, {
    type: 'movie', imdb: 'tt6263850', meta: { name: 'Deadpool & Wolverine', year: 2024 }, season: 0, episode: 0,
    providers: ['mejortorrent'], env: { MEJORTORRENT_BASE_URL: 'https://fail.mejortorrent.eu' }
  });
  assert.deepEqual(failover, []);
});

test('reserva cupo para doblaje en español cuando hay más torrents en inglés que el límite', async () => {
  const esBuf = makeTorrent({ name: 'Example (2020) 1080p [Latino]', length: 2 * 1024 ** 3 });
  const esHash = parseTorrent(esBuf).infoHash;
  const englishHits = Array.from({ length: 6 }, (_, i) => ({
    title: `Example 2020 1080p English`,
    hash: `${i}`.repeat(40),
    seeders: 100 - i
  }));
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return jsonResponse({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (value.startsWith('https://www.imdb.com/')) return htmlResponse(imdbPage({ original: 'Example' }));
    if (value.includes('knaben')) return jsonResponse({ hits: englishHits });
    if (value.includes('/busqueda/')) return htmlResponse('<a href="https://www48.mejortorrent.eu/pelicula/1/example">Example <span>(BluRay-1080p)</span></a>');
    if (value.endsWith('/pelicula/1/example')) return htmlResponse('<a href="/peliculas/year/2020">2020</a><a href="/torrents/peliculas/example.torrent">Descargar</a>');
    if (value.endsWith('example.torrent')) return binaryResponse(esBuf);
    if (value.startsWith('https://divxtotal.foo/')) return htmlResponse('<table class="table"></table>');
    throw new Error(`URL inesperada: ${value}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['knaben', 'mejortorrent', 'divxtotal'],
    qualities: ['1080p'],
    languages: ['latino', 'ingles'],
    sort: 'seeders',
    limit: 3
  });
  assert.equal(streams.length, 3);
  assert.ok(streams.some(s => s.infoHash === esHash), 'el doblaje latino sin seeders no queda fuera del límite');
  assert.equal(streams[0].infoHash, '0'.repeat(40));
  assert.equal(streams.some(s => '_spanishAudio' in s), false);
});
