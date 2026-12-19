import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash } from 'node:crypto';
import {
  decryptAcortalink, getStreams, parseEliteTorrentDetail, parseEliteTorrentSearch,
  parseHackTorrentSerieHtml, parseTorrent, selectVideoFile,
  parseImdbSpanishTitles, parseMejorTorrentSearch, parseMejorTorrentDetail,
  parseDivxTotalSearch, parseDivxTotalDetail, parsePasateaTorrentDetail,
  resolvePasateaTorrentUrl, querySpanishDirect, languagesOf
} from '../addon/index.js';
import { bencode, makeTorrent } from '../scripts/torrent-fixture.mjs';

const jsonResponse = data => ({
  ok: true,
  status: 200,
  headers: new Headers({ 'Content-Type': 'application/json' }),
  json: async () => data,
  text: async () => JSON.stringify(data)
});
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
  // Una URL configurada sustituye los mirrors: su fallo debe notificarse, no cachearse como vacío.
  await assert.rejects(querySpanishDirect(fetcher, {
    type: 'movie', imdb: 'tt6263850', meta: { name: 'Deadpool & Wolverine', year: 2024 }, season: 0, episode: 0,
    providers: ['mejortorrent'], env: { MEJORTORRENT_BASE_URL: 'https://fail.mejortorrent.eu' }
  }), /Desafío de acceso/);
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

function encryptAcortalink(plainText) {
  const password = Buffer.from('fee631d2cffda38a78b96ee6d2dfb43a', 'utf8');
  const salt = Buffer.from('12345678', 'utf8');
  let derived = Buffer.alloc(0);
  let block = Buffer.alloc(0);
  while (derived.length < 48) {
    block = createHash('md5').update(Buffer.concat([block, password, salt])).digest();
    derived = Buffer.concat([derived, block]);
  }
  const cipher = createCipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32, 48));
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const inner = Buffer.concat([Buffer.from('Salted__', 'ascii'), salt, encrypted]).toString('base64');
  return Buffer.from(inner, 'ascii').toString('base64');
}

test('HackTorrent desencripta acortalink.net sin red, valida tmdb_id y resuelve películas, series y anime', async () => {
  const epMagnet = 'magnet:?xt=urn:btih:eaa8f4e0cb57417d767372790e881646b321f4cc&dn=Materia.Oscura.S01E02.1080p-Dual-Lat&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce';
  const encoded = encryptAcortalink(epMagnet);
  assert.equal(decryptAcortalink(encoded), epMagnet);
  assert.equal(decryptAcortalink(encryptAcortalink('https://evil.example/payload')), '');
  assert.equal(decryptAcortalink('no-es-base64!'), '');

  const serieHtml = `<h2>Temporada 19 Episodios</h2><table><tbody>
    <tr><td>1</td><td>WEB-DL 1080p</td><td>3.63 GB</td><td>Sí</td><td>Latino/Inglés</td><td>08/05/2024</td><td><a href="https://acortalink.net/s.php?i=${encryptAcortalink('magnet:?xt=urn:btih:1111111111111111111111111111111111111111')}">Descargar</a><a href="https://hacktorrent.cc/serie/materia-oscura/player/1/1">Ver</a></td></tr>
    <tr><td>2</td><td>WEB-DL 1080p</td><td>4.23 GB</td><td>Sí</td><td>Latino/Inglés</td><td>08/05/2024</td><td><a href="https://acortalink.net/s.php?i=${encoded}">Descargar</a><a href="https://hacktorrent.cc/serie/materia-oscura/player/1/2">Ver</a></td></tr>
  </tbody></table>`;
  const parsedRows = parseHackTorrentSerieHtml(serieHtml);
  assert.equal(parsedRows.length, 2);
  assert.deepEqual({ s: parsedRows[1].season, e: parsedRows[1].episode }, { s: 1, e: 2 });

  const fetcher = async url => {
    const value = String(url);
    if (value.startsWith('https://www.imdb.com/')) {
      return htmlResponse(imdbPage({
        original: 'Dark Matter',
        edges: [{ node: { country: { id: 'MX' }, language: { id: 'es' }, text: 'Materia oscura' } }]
      }));
    }
    if (value.startsWith('https://hacktorrent.cc/wp-json/wpreact/v1/search')) {
      const q = new URL(value).searchParams.get('query');
      if (q === 'Dark Matter') return jsonResponse({ results: [] });
      assert.equal(q, 'Materia oscura');
      return jsonResponse({
        results: [
          { slug: 'otra-materia-oscura', title: 'Materia oscura', original_title: 'Dark Matter', year: '2015', tmdb_id: '62425', type: 'serie', language: 'Latino' },
          { slug: 'materia-oscura', title: 'Materia oscura', original_title: 'Dark Matter', year: '2024', tmdb_id: '196322', type: 'serie', language: 'Latino' }
        ]
      });
    }
    if (value === 'https://hacktorrent.cc/serie/materia-oscura/') return htmlResponse(serieHtml);
    throw new Error(`URL inesperada: ${value}`);
  };
  const items = await querySpanishDirect(fetcher, {
    type: 'series',
    imdb: 'tt19231492',
    meta: { name: 'Dark Matter', year: 2024, moviedb_id: 196322 },
    season: 1,
    episode: 2,
    providers: ['hacktorrent']
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, 'eaa8f4e0cb57417d767372790e881646b321f4cc');
  assert.deepEqual(languagesOf(items[0].name, 'Dark Matter'), ['latino', 'ingles']);

  const movieHash = 'bcdebcdebcdebcdebcdebcdebcdebcdebcdebcde';
  const animeHash = 'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd';
  const movieAnimeFetcher = async url => {
    const value = String(url);
    if (value.startsWith('https://www.imdb.com/')) return htmlResponse(imdbPage({ original: 'Deadpool & Wolverine' }));
    if (value.startsWith('https://hacktorrent.cc/wp-json/wpreact/v1/search')) {
      const q = new URL(value).searchParams.get('query');
      if (q.includes('Deadpool')) {
        return jsonResponse({
          results: [{ slug: 'deadpool-y-wolverine', title: 'Deadpool y Wolverine', original_title: 'Deadpool & Wolverine', year: '2024', tmdb_id: '533535', type: 'pelicula', language: 'Latino' }]
        });
      }
      return jsonResponse({
        results: [{ slug: 'solo-leveling', title: 'Solo Leveling', original_title: 'Ore dake Level Up na Ken', year: '2024', tmdb_id: '127532', type: 'anime', language: 'Latino' }]
      });
    }
    if (value === 'https://hacktorrent.cc/wp-json/wpreact/v1/movie/deadpool-y-wolverine') {
      return jsonResponse({
        downloads: [{
          quality: '4K WEB-DL',
          size: '16,5 GB',
          language: 'Latino',
          download_link: `magnet:?xt=urn:btih:${movieHash}&dn=Deadpool.2160p&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Ftrunc`
        }]
      });
    }
    if (value === 'https://hacktorrent.cc/wp-json/wpreact/v1/anime/solo-leveling') {
      return jsonResponse({
        downloads: [
          { season: 1, episode: 1, quality: '1080p', size: '1.2 GB', language: 'Latino/Japonés', download_link: `magnet:?xt=urn:btih:${'0'.repeat(40)}&dn=Solo.Leveling.S01E01` },
          { season: 1, episode: 2, quality: '1080p', size: '1.4 GB', language: 'Latino/Japonés', download_link: `magnet:?xt=urn:btih:${animeHash}&dn=Solo.Leveling.S01E03.typo` }
        ]
      });
    }
    throw new Error(`URL inesperada: ${value}`);
  };
  const movieItems = await querySpanishDirect(movieAnimeFetcher, {
    type: 'movie',
    imdb: 'tt6263850',
    meta: { name: 'Deadpool & Wolverine', year: 2024, moviedb_id: 533535 },
    providers: ['hacktorrent']
  });
  assert.equal(movieItems.length, 1);
  assert.equal(movieItems[0].hash, movieHash);
  assert.ok(!movieItems[0].magnet.includes('trunc'), 'descarta el tracker truncado y conserva trackers válidos');

  const animeItems = await querySpanishDirect(movieAnimeFetcher, {
    type: 'series',
    imdb: 'tt21209876',
    meta: { name: 'Solo Leveling', year: 2024, moviedb_id: 127532 },
    season: 1,
    episode: 2,
    providers: ['hacktorrent']
  });
  assert.equal(animeItems.length, 1);
  assert.equal(animeItems[0].hash, animeHash);
  assert.deepEqual(languagesOf(animeItems[0].name, 'Solo Leveling'), ['latino', 'japones']);
});

test('PasateaTorrent reescribe subdominios muertos a /files/torrents/, cae al HTML de ficha en series y bloquea SSRF', async () => {
  assert.equal(
    resolvePasateaTorrentUrl('https://dl.grantorrent.wf/torrents/peliculas/Deadpool-y-Wolverine.torrent'),
    'https://pasateatorrent.org/files/torrents/peliculas/Deadpool-y-Wolverine.torrent'
  );
  assert.equal(
    resolvePasateaTorrentUrl('https://files.pasateatorrent.org/torrents/series/Preacher_4x01.torrent'),
    'https://pasateatorrent.org/files/torrents/series/Preacher_4x01.torrent'
  );
  assert.equal(
    resolvePasateaTorrentUrl('https://dl.grantorrent.wf/wp-content/uploads/torrents/series/Dark-1x01.torrent'),
    'https://pasateatorrent.org/files/wp-content/uploads/torrents/series/Dark-1x01.torrent'
  );
  assert.equal(
    resolvePasateaTorrentUrl('https://pasateatorrent.org/wp-content/uploads/2026/10/Ted-Lasso111.torrent'),
    'https://pasateatorrent.org/wp-content/uploads/2026/10/Ted-Lasso111.torrent'
  );
  assert.equal(resolvePasateaTorrentUrl('https://evil.example/torrents/x.torrent'), null);

  const epTorrent = makeTorrent({ name: 'La Plataforma - Temporada 1 [HDTV][Cap.102][Castellano].mkv', length: 900 * 1024 ** 2 });
  const parsedDetail = parsePasateaTorrentDetail(`<h1>La Plataforma Temporada 1</h1><table><tbody>
    <tr><td><img title="Español (Castellano)"></td><td>1&#215;02</td><td>900 mb</td><td><a href="https://dl.grantorrent.wf/torrents/series/La-Plataforma-1x02.torrent">Descargar</a></td></tr>
  </tbody></table>`);
  assert.equal(parsedDetail.downloads.length, 1);
  assert.equal(parsedDetail.downloads[0].torrentUrl, 'https://pasateatorrent.org/files/torrents/series/La-Plataforma-1x02.torrent');
  assert.deepEqual(parsedDetail.downloads[0].pairs, [{ season: 1, episode: 2 }]);

  const fetcher = async url => {
    const value = String(url);
    if (value.startsWith('https://www.imdb.com/')) {
      return htmlResponse(imdbPage({
        original: 'The Rig',
        edges: [{ node: { country: { id: 'ES' }, text: 'La Plataforma' } }]
      }));
    }
    if (value.startsWith('https://pasateatorrent.org/wp-json/wp/v2/series')) {
      return jsonResponse([{
        id: 288687,
        slug: 'la-plataforma-temporada-1',
        link: 'https://pasateatorrent.org/series/la-plataforma-temporada-1/',
        title: { rendered: 'La Plataforma Temporada 1' },
        content: { rendered: '<p>6 episodios.</p>' }
      }]);
    }
    if (value === 'https://pasateatorrent.org/series/la-plataforma-temporada-1/') {
      return htmlResponse(`<table><tbody>
        <tr><td><img alt="Español (Castellano)"></td><td>1x2</td><td>900 mb</td><td>Sin clave</td><td><a href="https://pasateatorrent.org/wp-content/uploads/2023/06/La-Plataforma-1x02.torrent">Descargar</a></td></tr>
      </tbody></table>`);
    }
    if (value === 'https://pasateatorrent.org/wp-content/uploads/2023/06/La-Plataforma-1x02.torrent') {
      return binaryResponse(epTorrent);
    }
    throw new Error(`URL inesperada: ${value}`);
  };

  const items = await querySpanishDirect(fetcher, {
    type: 'series',
    imdb: 'tt14273790',
    meta: { name: 'The Rig', year: 2023 },
    season: 1,
    episode: 2,
    providers: ['pasateatorrent']
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, parseTorrent(epTorrent).infoHash);
  assert.deepEqual(languagesOf(items[0].name, 'The Rig'), ['castellano']);
});

test('EliteTorrent y Pelispanda resuelven películas y episodios con etiqueta de audio español/latino', async () => {
  const eliteMovieHash = 'abababababababababababababababababababab';
  const eliteSeriesHash = 'bcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbc';
  const pandaMovieHash = 'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd';

  const searchCards = parseEliteTorrentSearch(`
    <ul class="miniboxs-ficha">
      <li>
        <div class="imagen">
          <a href="https://www.elitetorrent.wf/series/materia-oscura-1x02/" title="Materia oscura - 1x02"></a>
          <span id="idiomacio"><i><img src="/images/espanol.png" title="Serie en Español Castellano"></i></span>
          <span class="marca"><i>1080p</i></span>
          <div class="voto1"><span class="dig1">1.80 GBs</span></div>
        </div>
        <div class="meta"><a class="nombre" href="https://www.elitetorrent.wf/series/materia-oscura-1x02/" title="Materia oscura - 1x02">Materia oscura - 1x02</a></div>
      </li>
      <li>
        <div class="imagen">
          <a href="https://www.elitetorrent.wf/series/materia-oscura-1x03/" title="Materia oscura - 1x03"></a>
        </div>
        <div class="meta"><a class="nombre" href="https://www.elitetorrent.wf/series/materia-oscura-1x03/" title="Materia oscura - 1x03">Materia oscura - 1x03</a></div>
      </li>
    </ul>`, 'https://www.elitetorrent.wf');
  assert.equal(searchCards.length, 2);
  assert.deepEqual(searchCards[0].pairs, [{ season: 1, episode: 2 }]);
  assert.equal(searchCards[0].languageHint, 'Castellano');

  const parsedDetail = parseEliteTorrentDetail(`
    <h1>Descargar Materia oscura - 1x02 por torrent</h1>
    <p><b>Fecha:</b> 2024-05-15</p>
    <p><b>Tamaño:</b> 1.85 GB</p>
    <p><b>Idioma:</b> Español</p>
    <p><b>Calidad:</b> 1080p</p>
    <a href="magnet:?xt=urn:btih:${eliteSeriesHash}&amp;dn=Materia.Oscura.1x02">Magnet</a>
  `, 'https://www.elitetorrent.wf');
  assert.equal(parsedDetail.year, 2024);
  assert.equal(parsedDetail.languageHint, 'Español');
  assert.match(parsedDetail.magnet, new RegExp(eliteSeriesHash));

  const fetcher = async url => {
    const value = String(url);
    if (value.startsWith('https://www.imdb.com/')) {
      return htmlResponse(imdbPage({
        original: 'Dark Matter',
        edges: [{ node: { country: { id: 'ES' }, text: 'Materia oscura' } }]
      }));
    }
    if (value.startsWith('https://www.elitetorrent.wf/?s=')) {
      return htmlResponse(`<ul class="miniboxs-ficha">
        <li>
          <div class="imagen"><a href="https://www.elitetorrent.wf/peliculas/deadpool-y-lobezno/" title="Deadpool y Lobezno"></a><img src="/images/latino.png" title="Español Latino"><span class="marca"><i>1080p</i></span><span class="dig1">3.10 GBs</span></div>
          <div class="meta"><a class="nombre" href="https://www.elitetorrent.wf/peliculas/deadpool-y-lobezno/">Deadpool y Lobezno</a></div>
        </li>
        <li>
          <div class="imagen"><a href="https://www.elitetorrent.wf/series/materia-oscura-1x02/" title="Materia oscura - 1x02"></a><img src="/images/espanol.png" title="Español Castellano"><span class="marca"><i>1080p</i></span><span class="dig1">1.85 GBs</span></div>
          <div class="meta"><a class="nombre" href="https://www.elitetorrent.wf/series/materia-oscura-1x02/">Materia oscura - 1x02</a></div>
        </li>
      </ul>`);
    }
    if (value === 'https://www.elitetorrent.wf/peliculas/deadpool-y-lobezno/') {
      return htmlResponse(`<p><b>Fecha:</b> 2024-08-01</p><p><b>Tamaño:</b> 3.10 GB</p><p><b>Idioma:</b> Español Latino</p><p><b>Calidad:</b> 1080p</p><a href="magnet:?xt=urn:btih:${eliteMovieHash}&amp;dn=Deadpool">Magnet</a>`);
    }
    if (value === 'https://www.elitetorrent.wf/series/materia-oscura-1x02/') {
      return htmlResponse(`<p><b>Fecha:</b> 2024-05-15</p><p><b>Tamaño:</b> 1.85 GB</p><p><b>Idioma:</b> Español</p><p><b>Calidad:</b> 1080p</p><a href="magnet:?xt=urn:btih:${eliteSeriesHash}&amp;dn=Materia.Oscura.1x02">Magnet</a>`);
    }
    if (value.startsWith('https://pelispanda.org/wp-json/wpreact/v1/search')) {
      return jsonResponse({ results: [{ id: 1, slug: 'deadpool-y-wolverine', title: 'Deadpool y Wolverine', original_title: 'Deadpool & Wolverine', year: '2024', tmdb_id: '533535', type: 'pelicula', language: 'Latino' }] });
    }
    if (value === 'https://pelispanda.org/wp-json/wpreact/v1/movie/deadpool-y-wolverine') {
      return jsonResponse({
        downloads: [{ quality: 'WEB-DL 1080p', size: '3.40 GB', language: 'Latino/Inglés', download_link: `magnet:?xt=urn:btih:${pandaMovieHash}&dn=Deadpool.2024.1080p` }]
      });
    }
    throw new Error(`URL inesperada: ${value}`);
  };

  const seriesItems = await querySpanishDirect(fetcher, {
    type: 'series',
    imdb: 'tt19231492',
    meta: { name: 'Dark Matter', year: 2024 },
    season: 1,
    episode: 2,
    providers: ['elitetorrent']
  });
  assert.equal(seriesItems.length, 1);
  assert.equal(seriesItems[0].hash, eliteSeriesHash);
  assert.deepEqual(languagesOf(seriesItems[0].name, 'Dark Matter'), ['castellano']);

  const movieItems = await querySpanishDirect(fetcher, {
    type: 'movie',
    imdb: 'tt6263850',
    meta: { name: 'Deadpool & Wolverine', year: 2024, moviedb_id: 533535 },
    providers: ['pelispanda']
  });
  assert.equal(movieItems.length, 1);
  assert.equal(movieItems[0].hash, pandaMovieHash);
  assert.deepEqual(languagesOf(movieItems[0].name, 'Deadpool & Wolverine'), ['latino', 'ingles']);
});

test('el emparejamiento español no confunde una secuela ni inventa audio castellano', async () => {
  const good = makeTorrent({ name: 'Example (2024) 1080p', length: 2 * 1024 ** 3 });
  const sequel = makeTorrent({ name: 'Example 2 (2024) 1080p [Latino]', length: 3 * 1024 ** 3 });
  const vose = makeTorrent({ name: 'Example (2024) VOSE Latino English 1080p', length: 2.5 * 1024 ** 3 });
  const requested = [];
  const fetcher = async raw => {
    const value = String(raw);
    requested.push(value);
    if (value.includes('/busqueda/')) return htmlResponse(`<div>
      <a href="/pelicula/1/example">Example <span>(BluRay-1080p)</span></a>
      <a href="/pelicula/2/example-2">Example 2 <span>(BluRay-1080p)</span></a>
      <a href="/pelicula/3/example-vose">Example VOSE Latino English <span>(BluRay-1080p)</span></a>
      <a href="/pelicula/4/example-1999">Example (1999) <span>(BluRay-1080p)</span></a>
      <a href="/pelicula/5/example-season">Example Temporada 2 <span>(BluRay-1080p)</span></a>
      <a href="/pelicula/6/example-s02">Example S02 <span>(BluRay-1080p)</span></a>
    </div>`);
    if (value.endsWith('/pelicula/1/example')) {
      return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/example.torrent">Descargar</a>');
    }
    if (value.endsWith('/pelicula/2/example-2')) {
      return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/example-2.torrent">Descargar</a>');
    }
    if (value.endsWith('/pelicula/3/example-vose')) {
      return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/example-vose.torrent">Descargar</a>');
    }
    if (/\/pelicula\/[456]\//.test(value)) {
      return htmlResponse('<a href="/peliculas/year/2024">2024</a><a href="/torrents/peliculas/example.torrent">Descargar</a>');
    }
    if (value.endsWith('example.torrent')) return binaryResponse(good);
    if (value.endsWith('example-2.torrent')) return binaryResponse(sequel);
    if (value.endsWith('example-vose.torrent')) return binaryResponse(vose);
    throw new Error(`URL inesperada: ${value}`);
  };
  const items = await querySpanishDirect(fetcher, {
    type: 'movie', meta: { name: 'Example', year: 2024 }, providers: ['mejortorrent']
  });
  assert.deepEqual(new Set(items.map(item => item.hash)), new Set([
    parseTorrent(good).infoHash, parseTorrent(vose).infoHash
  ]));
  const unlabeled = items.find(item => item.hash === parseTorrent(good).infoHash);
  const subtitled = items.find(item => item.hash === parseTorrent(vose).infoHash);
  assert.deepEqual(languagesOf(unlabeled.name, 'Example'), ['unknown'], 'sin declaración de audio no se inventa Castellano');
  assert.deepEqual(languagesOf(subtitled.name, 'Example'), ['unknown'], 'VOSE Latino English describe subtítulos, no audio');
  assert.equal(requested.some(value => value.includes('/pelicula/2/')), false, 'la secuela no se abre como ficha de la obra');
  assert.equal(requested.some(value => /\/pelicula\/[456]\//.test(value)), false, 'año, temporada y episodio ajenos no se abren como la película');
});

test('las Torrent fallidas no bloquean las alternativas válidas de la misma ficha', async () => {
  const goodA = makeTorrent({ name: 'Example (2024) 1080p [Latino] A', length: 2 * 1024 ** 3 });
  const goodB = makeTorrent({ name: 'Example (2024) 1080p [Latino] B', length: 3 * 1024 ** 3 });
  const torrentRequests = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    if (url.pathname.startsWith('/busqueda/')) {
      return htmlResponse(`<div>${[1, 2, 3].map(id =>
        `<a href="/pelicula/${id}/example-${id}">Example <span>(BluRay-1080p)</span></a>`
      ).join('')}</div>`);
    }
    const detailId = url.pathname.match(/^\/pelicula\/(\d+)\//)?.[1];
    if (detailId) {
      return htmlResponse(`<a href="/peliculas/year/2024">2024</a>
        <a href="/torrents/peliculas/example-${detailId}-a.torrent">A</a>
        <a href="/torrents/peliculas/example-${detailId}-b.torrent">B</a>`);
    }
    if (url.pathname.endsWith('.torrent')) {
      torrentRequests.push(url.pathname);
      if (!url.pathname.includes('example-3-')) return new Response('down', { status: 503 });
      return binaryResponse(url.pathname.includes('example-3-a') ? goodA : goodB);
    }
    throw new Error(`URL inesperada: ${url}`);
  };
  const items = await querySpanishDirect(fetcher, {
    type: 'movie', meta: { name: 'Example', year: 2024 }, providers: ['mejortorrent']
  });
  assert.deepEqual(new Set(items.map(item => item.hash)), new Set([
    parseTorrent(goodA).infoHash, parseTorrent(goodB).infoHash
  ]));
  assert.equal(torrentRequests.length, 6, 'se prueba la segunda tanda sólo cuando la primera no produce resultados');
  assert.equal(new Set(torrentRequests).size, 6, 'ninguna Torrent se solicita dos veces');
});
