import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStreams,
  parseTorrentGalaxyRss, queryTorrentGalaxy,
  parseExtraTorrentHtml, queryExtraTorrent,
  parseCineCalidadPosts, parseCineCalidadMovieHtml, parseCineCalidadProtectHtml, queryCineCalidad,
  parseHdrTorrentSearchHtml, parseHdrTorrentDetailHtml, queryHdrTorrent,
  parseTamilMvSearchJson, parseTamilMvTopicHtml, slugifyTamilMv, queryTamilMv,
  parseTorrenttipListHtml, parseTorrenttipDetailHtml, queryTorrenttip,
  parseBangumiMoeResults, queryBangumiMoe,
  parseAnilibriaSearch, parseAnilibriaTorrents, anilibriaEpisodeMatches, queryAnilibria,
  parseAnibtRss, queryAnibt,
  parseShanaProjectHtml, queryShanaProject,
  parseTorrent
} from '../addon/index.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

const H1 = '1111111111111111111111111111111111111111';
const H2 = '2222222222222222222222222222222222222222';
const H3 = '3333333333333333333333333333333333333333';

test('TorrentGalaxy RSS: extrae BTIH, tamaño y seeders reales, filtra categorías y hace failover', async () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item>
      <category>Movies</category>
      <title><![CDATA[The Matrix 1999 2160p UHD BluRay x265]]></title>
      <guid>${H1}</guid>
      <description><![CDATA[11.9 GB - 39 seeders - quality 72/100]]></description>
    </item>
    <item>
      <category>XXX</category>
      <title>Adult Sample 1080p</title>
      <guid>${H2}</guid>
      <description>2.0 GB - 99 seeders</description>
    </item>
    <item>
      <category>Games</category>
      <title>The Matrix Game ISO</title>
      <guid>${H3}</guid>
      <description>4.0 GB - 12 seeders</description>
    </item>
  </rss></channel>`.replace('</rss></channel>', '</channel></rss>');

  const parsed = parseTorrentGalaxyRss(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].source, 'TorrentGalaxy');
  assert.equal(parsed[0].hash, H1);
  assert.equal(parsed[0].seeders, 39);
  assert.ok(parsed[0].size > 11 * 1024 ** 3);

  const tried = [];
  const items = await queryTorrentGalaxy(async url => {
    const u = new URL(url);
    tried.push(u.hostname);
    if (u.hostname === 'torrentgalaxy.online') return new Response('down', { status: 503 });
    return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
  }, 'The Matrix 1999', false);
  assert.deepEqual(tried, ['torrentgalaxy.online', 'torrentgalaxy.info']);
  assert.equal(items.length, 1);
});

test('ExtraTorrent HTML: une búsqueda por puntos, filtra categorías no audiovisuales y conserva seeders', async () => {
  const html = `<html><body><form action="/search/"></form><table>
    <tr class="tlr">
      <td><span class="c_tor">in UltraHD</span><a href="/torrent/101/Matrix.html">The Matrix 1999 2160p UHD</a><a href="magnet:?xt=urn:btih:${H1}&amp;dn=Matrix">M</a></td>
      <td>8.5 GB</td><td class="sy">64</td><td class="ly">5</td>
    </tr>
    <tr class="tlz">
      <td><span class="c_tor">in Adult / Porn</span><a href="/torrent/102/Bad.html">The Matrix Adult</a><a href="magnet:?xt=urn:btih:${H2}">M</a></td>
      <td>1.5 GB</td><td class="sy">120</td>
    </tr>
    <tr class="tlr">
      <td><span class="c_tor">in PC Games</span><a href="/torrent/103/Game.html">The Matrix PC</a><a href="magnet:?xt=urn:btih:${H3}">M</a></td>
      <td>4.5 GB</td><td class="sn">0</td>
    </tr>
  </table></body></html>`;

  const parsed = parseExtraTorrentHtml(html);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].hash, H1);
  assert.equal(parsed[0].seeders, 64);
  assert.ok(parsed[0].size > 8 * 1024 ** 3);

  let seenSearch = '';
  const res = await queryExtraTorrent(async url => {
    seenSearch = new URL(url).searchParams.get('search');
    return new Response('<html><body><form action="/search/"></form>Total 0 torrents found</body></html>');
  }, 'Breaking Bad S01E01');
  assert.equal(seenSearch, 'Breaking.Bad.S01E01');
  assert.deepEqual(res, []);
});

test('CineCalidad: verifica IMDb exacto, decodifica /protect/ver.php directo o envuelto en ?s= y omite series', async () => {
  const posts = [
    {
      id: 1,
      link: 'https://www.cinecalidad.my/pelicula/otra-pelicula-2021/',
      title: { rendered: 'Matrix Resurrecciones (2021)' },
      content: { rendered: '<p>Audio: Latino</p><a href="https://www.imdb.com/title/tt9999999/">IMDb</a>' }
    },
    {
      id: 2,
      link: 'https://www.cinecalidad.my/pelicula/matrix-resurrecciones-2021-online-descarga/',
      title: { rendered: 'Matrix Resurrecciones (2021)' },
      content: { rendered: '<p>Títulos: Matrix Resurrecciones | The Matrix Resurrections (2021)</p><p>Audio: Latino e Inglés subtitulada</p><a href="https://www.imdb.com/title/tt10838180/">IMDb</a>' }
    }
  ];
  const parsedPosts = parseCineCalidadPosts(posts);
  assert.equal(parsedPosts.length, 2);

  const movieHtml = `<html><body><h1>Matrix Resurrecciones (2021)</h1>
    <p>Audio: Latino e Inglés subtitulada</p>
    <div>Descargar 1080p <a href="https://ouo.io/qs/abc?s=https%3A%2F%2Fwww.cinecalidad.my%2Fprotect%2Fver.php%3Fi%3Dtok1080">Bittorrent</a></div>
    <div>Descargar 4K UHD HDR <a href="https://www.cinecalidad.my/protect/ver.php?i=tok4k">Bittorrent 4K</a></div>
  </body></html>`;
  const detail = parseCineCalidadMovieHtml(movieHtml);
  assert.equal(detail.protectLinks.length, 2);
  assert.equal(detail.protectLinks[0].url, 'https://www.cinecalidad.my/protect/ver.php?i=tok1080');
  assert.equal(detail.protectLinks[1].url, 'https://www.cinecalidad.my/protect/ver.php?i=tok4k');

  const protectHtml = `<html><body><a href="magnet:?xt=urn:btih:${H1}&amp;dn=Matrix.1080p">Magnet</a></body></html>`;
  assert.match(parseCineCalidadProtectHtml(protectHtml), new RegExp(H1));

  const streams = await getStreams('movie', 'tt10838180', async raw => {
    const u = String(raw);
    if (u.includes('cinemeta')) return Response.json({ meta: { name: 'The Matrix Resurrections', year: 2021 } });
    if (u.includes('www.imdb.com')) return new Response('<html></html>');
    if (u.includes('/wp-json/wp/v2/posts')) return Response.json(posts);
    if (u.endsWith('/pelicula/matrix-resurrecciones-2021-online-descarga/')) return new Response(movieHtml);
    if (u.endsWith('ver.php?i=tok1080')) return new Response(`<html><a href="magnet:?xt=urn:btih:${H1}">M</a></html>`);
    if (u.endsWith('ver.php?i=tok4k')) return new Response(`<html><a href="magnet:?xt=urn:btih:${H2}">M</a></html>`);
    throw new Error(`URL inesperada: ${u}`);
  }, { providers: ['cinecalidad'], languages: ['latino'], qualities: ['2160p', '1080p'], limit: 10 });

  assert.equal(streams.length, 2);
  assert.deepEqual(new Set(streams.map(s => s.infoHash)), new Set([H1, H2]));
  assert.ok(streams.every(s => /🇲🇽 Latino/.test(s.title) && /🇬🇧 Inglés/.test(s.title)));

  const diagSeries = { errors: [] };
  const seriesStreams = await getStreams('series', 'tt0903747:1:1', async raw => {
    if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Breaking Bad', year: 2008 } });
    throw new Error('no debe consultar CineCalidad en series');
  }, { providers: ['cinecalidad'] }, diagSeries);
  assert.deepEqual(seriesStreams, []);
  assert.ok(diagSeries.skipped.includes('cinecalidad'));
});

test('HDRTorrent: detecta Português Brasileiro Dublado/Dual/Legendado, decodifica Base32 e ignora enlaces no magnet', async () => {
  const searchHtml = `<html><body>
    <div class="col"><a class="media-card-link" href="https://hdrtorrents.net/arquivo-matrix-torrent-download/">Matrix Tri Áudio</a></div>
    <div class="col"><a class="media-card-link" href="https://hdrtorrents.net/matrix-resurrections-torrent-download/">Matrix Resurrections (2021) Dual Áudio 4K</a></div>
  </body></html>`;
  const rows = parseHdrTorrentSearchHtml(searchHtml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].isArchival, false, 'prioriza fichas activas sobre entradas arquivo-*');

  const detailHtml = `<html><body>
    <h1>Matrix Resurrections (2021)</h1>
    <h2>Ficha Técnica</h2>
    <p>Título Original: The Matrix Resurrections</p>
    <p>Lançamento: 2021</p>
    <p>Idiomas: Português / Inglês</p>
    <p>IMDb <a href="https://www.imdb.com/title/tt10838180/">5.7/10</a></p>
    <p>DOWNLOAD TORRENT DUAL ÁUDIO 5.1 MKV 1080P <a href="magnet:?xt=urn:btih:${H1}&amp;dn=VACATORRENT.COM..MKV.Matrix.Resurrections.2021.1080p.WEB-DL.DUAL">Magnet Link</a></p>
    <p>DOWNLOAD TORRENT LEGENDADO 5.1 MKV 2160P <a href="magnet:?xt=urn:btih:MOBRHHCTHNIVGFGHXNNGSM6MYSEZ6CBF&amp;dn=The.Matrix.Resurrections.2021.2160p.WEB.H265">Magnet Link</a></p>
    <p>ARQUIVO EXTERNO <a href="https://archive.org/download/test/file.mkv">Magnet Link</a></p>
  </body></html>`;

  const parsed = parseHdrTorrentDetailHtml(detailHtml, { imdb: 'tt10838180' });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].hash, H1);
  assert.match(parsed[0].languages, /\[Português Brasileiro\]/);
  assert.equal(parsed[1].hash, '6383139c533b515314c7bb5a6933ccc4899f0825');
  assert.match(parsed[1].languages, /\[Sub Portuguese\]/);

  const ptStreams = await getStreams('movie', 'tt10838180', async raw => {
    const u = String(raw);
    if (u.includes('cinemeta')) return Response.json({ meta: { name: 'The Matrix Resurrections', year: 2021 } });
    if (u.includes('index.php?busca=')) return new Response(searchHtml);
    if (u.endsWith('/arquivo-matrix-torrent-download/')) {
      return new Response('<html><h1>Arquivo</h1><a href="https://archive.org/details/x">Magnet Link</a></html>');
    }
    if (u.endsWith('/matrix-resurrections-torrent-download/')) return new Response(detailHtml);
    throw new Error(`URL inesperada: ${u}`);
  }, { providers: ['hdrtorrent'], languages: ['portugues-br'], qualities: ['1080p', '2160p'], limit: 10 });

  assert.equal(ptStreams.length, 1, 'solo el stream con audio PT-BR pasa el filtro portugues-br (no el legendado solo sub)');
  assert.equal(ptStreams[0].infoHash, H1);
  assert.match(ptStreams[0].title, /🇧🇷 Portugués BR/);
});

test('1TamilMV: filtra starter_role y tráilers, limpia prefijos y etiqueta audio Tamil/Hindi/English con bytes xl', async () => {
  assert.equal(slugifyTamilMv('Deadpool & Wolverine (2024) DD+5.1'), 'deadpool-wolverine-2024-dd51');
  const searchJson = {
    results: [
      { tid: 183870, title: 'Deadpool & Wolverine (2024) [4K & 1080p - Tamil + Telugu + Hindi + Eng]', starter_role: 'Moderator' },
      { tid: 175619, title: 'Deadpool & Wolverine | Official Teaser [Tamil + Hindi]', starter_role: 'Elite' },
      { tid: 201507, title: 'Deadpool & Wolverine (2024) [GDrive]', starter_role: null }
    ]
  };
  const topics = parseTamilMvSearchJson(searchJson);
  assert.equal(topics.length, 1);
  assert.equal(topics[0].tid, 183870);

  const topicHtml = `<html><body id="ipsLayout_body">
    <h1>Deadpool &amp; Wolverine (2024) Multi Audio</h1>
    <div class="cPost">
      <a href="magnet:?xt=urn:btih:${H1}&amp;dn=www.1TamilMV.de%20-%20Deadpool%20%26%20Wolverine%20(2024)%201080p%20BluRay%20-%20%5BTam%20%2B%20Tel%20%2B%20Hin%20%2B%20Eng%5D%20-%20ESub.mkv&amp;xl=2576980377">MAGNET</a>
    </div>
  </body></html>`;
  const releases = parseTamilMvTopicHtml(topicHtml);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].hash, H1);
  assert.equal(releases[0].size, 2576980377);
  assert.equal(releases[0].seeders, undefined);
  assert.doesNotMatch(releases[0].name, /1TamilMV/i);

  const tamilStreams = await getStreams('movie', 'tt6263850', async raw => {
    const u = String(raw);
    if (u.includes('cinemeta')) return Response.json({ meta: { name: 'Deadpool & Wolverine', year: 2024 } });
    if (u.includes('1tamilmv.de/search/api/search.php')) return new Response('503', { status: 503 });
    if (u.includes('1tamilmv.fr/search/api/search.php')) return Response.json(searchJson);
    if (u.includes('/forums/topic/183870-')) return new Response(topicHtml);
    throw new Error(`URL inesperada: ${u}`);
  }, { providers: ['tamilmv'], languages: ['tamil'], qualities: ['1080p'], limit: 10 });

  assert.equal(tamilStreams.length, 1);
  assert.equal(tamilStreams[0].infoHash, H1);
  assert.match(tamilStreams[0].title, /🇮🇳 Tamil/);
});

test('Torrenttip: excluye entradas caducadas [  ] y no audiovisuales, extrae hash/size y etiqueta coreano', async () => {
  const listHtml = `<html><body><ul class="page-list">
    <li><div>[  ]</div><a href="/t/expired1.html" title="Squid Game S01E01 1080p">Expired</a></li>
    <li><div>[ 음악 ]</div><a href="/t/music1.html" title="Squid Game OST MP3">OST</a></li>
    <li><div>[ 한국드라마 ]</div><a href="/t/valid1.html" title="Squid Game S01E01 1080p WEB-DL">Squid Game S01E01</a></li>
  </ul></body></html>`;
  const rows = parseTorrenttipListHtml(listHtml);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].detailUrl, 'https://torrenttip256.top/t/valid1.html');

  const detailHtml = `<html><body>
    <h1>Squid Game S01E01 1080p WEB-DL KORSUB.torrent</h1>
    <div class="p-2"><i class="fa-magnet"></i> hash: ${H2} / size: 1.85 GB</div>
  </body></html>`;
  const detail = parseTorrenttipDetailHtml(detailHtml, rows[0]);
  assert.equal(detail.hash, H2);
  assert.equal(detail.seeders, undefined);
  assert.match(detail.languages, /\[Korean\]/);
  assert.match(detail.languages, /\[Sub Korean\]/);

  const items = await queryTorrenttip(async raw => {
    const u = String(raw);
    if (u.includes('/search?')) return new Response(listHtml);
    if (u.endsWith('/t/valid1.html')) return new Response(detailHtml);
    throw new Error(`URL inesperada: ${u}`);
  }, 'series', 'Squid Game S01E01', { meta: { name: 'Squid Game', year: 2021 }, season: 1, episode: 1 });
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, H2);
});

test('Bangumi.moe, AniLibria, AniBT y ShanaProject: cubren JSON, packs, rangos rusos, XML y .torrent en anime', async () => {
  // 1. Bangumi.moe con selección de fileIdx dentro de pack `content`
  const bangumiPayload = {
    torrents: [
      {
        category_tag_id: '54967e14ff43b99e284d0bf7',
        title: '[LoliHouse] Sousou no Frieren [01-28][WebRip 1080p HEVC-10bit AAC][简繁内封字幕]',
        infoHash: H1,
        size: '14.5 GB',
        seeders: 42,
        content: [
          ['[LoliHouse] Sousou no Frieren - 01 [WebRip 1080p].mkv', '520 MB'],
          ['[LoliHouse] Sousou no Frieren - 02 [WebRip 1080p].mkv', '540 MB']
        ]
      },
      {
        category_tag_id: '549eef6ffe682f7549f1ea8b', // Music bloqueado
        title: 'Sousou no Frieren Original Soundtrack FLAC',
        infoHash: H3,
        size: '900 MB',
        seeders: 99
      }
    ]
  };
  const bangumiItems = parseBangumiMoeResults(bangumiPayload, {
    type: 'series',
    meta: { name: 'Sousou no Frieren', genres: ['Animation'] },
    season: 1,
    episode: 2
  });
  assert.equal(bangumiItems.length, 1);
  assert.equal(bangumiItems[0].hash, H1);
  assert.equal(bangumiItems[0].fileIdx, 1);
  assert.equal(bangumiItems[0].seeders, 42);
  assert.match(bangumiItems[0].languages, /\[Sub Chinese\]/);

  const nonAnimeBangumi = await queryBangumiMoe(async () => {
    throw new Error('no debe consultar Bangumi.moe fuera de animación');
  }, 'series', { name: 'Breaking Bad', genres: ['Drama'] }, 1, 1, 'Breaking Bad');
  assert.deepEqual(nonAnimeBangumi, []);

  // 2. AniLibria: rangos de episodio y audio ruso
  assert.equal(anilibriaEpisodeMatches('1-28', 12), true);
  assert.equal(anilibriaEpisodeMatches('1-12', 15), false);
  assert.equal(anilibriaEpisodeMatches('5', 5), true);

  const anilibriaReleases = parseAnilibriaSearch([
    { id: 9542, year: 2023, type: { value: 'TV' }, age_rating: { is_adult: false }, name: { main: 'Провожающая в последний путь Фрирен', english: 'Sousou no Frieren' } },
    { id: 9999, year: 2023, type: { value: 'TV' }, age_rating: { is_adult: true }, name: { english: 'Sousou no Frieren Adult' } }
  ], { type: 'series', meta: { name: 'Sousou no Frieren', year: 2023, genres: ['Animation'] }, season: 1 });
  assert.equal(anilibriaReleases.length, 1);
  assert.equal(anilibriaReleases[0].id, 9542);

  const anilibriaTorrents = parseAnilibriaTorrents([
    { hash: H2, size: 15_000_000_000, seeders: 77, description: '1-28', label: 'Sousou no Frieren [AniLibria.TV]', quality: { value: '1080p' }, codec: { value: 'HEVC' } },
    { hash: H3, size: 8_000_000_000, seeders: 12, description: '1-5', label: 'Sousou no Frieren Part 1', quality: { value: '1080p' } }
  ], anilibriaReleases[0], { type: 'series', season: 1, episode: 10 });
  assert.equal(anilibriaTorrents.length, 1);
  assert.equal(anilibriaTorrents[0].hash, H2);
  assert.equal(anilibriaTorrents[0].seeders, 77);
  assert.equal(anilibriaTorrents[0].languages, '[Russian]');

  const ruStreams = await queryAnilibria(async raw => {
    const u = String(raw);
    if (u.includes('/app/search/releases')) return Response.json([{ id: 9542, year: 2023, type: { value: 'TV' }, name: { english: 'Sousou no Frieren' } }]);
    if (u.endsWith('/anime/torrents/release/9542')) return Response.json([{ hash: H2, size: 15_000_000_000, seeders: 77, description: '1-28', label: 'Sousou no Frieren', quality: { value: '1080p' } }]);
    throw new Error(`URL inesperada: ${u}`);
  }, 'series', { name: 'Sousou no Frieren', year: 2023, genres: ['Animation'] }, 1, 10, 'Sousou no Frieren');
  assert.equal(ruStreams.length, 1);

  // 3. AniBT XML
  const anibtXml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item>
      <type>anime</type>
      <title><![CDATA[[Nekomoe kissaten] Sousou no Frieren - 02 [1080p][JPTC]]]></title>
      <infoHash>${H3}</infoHash>
      <fileSize>629145600</fileSize>
      <enclosure url="magnet:?xt=urn:btih:${H3}&amp;tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce" type="application/x-bittorrent"/>
    </item>
    <item>
      <type>manga</type>
      <title>Sousou no Frieren Vol 01</title>
      <infoHash>${H1}</infoHash>
      <fileSize>104857600</fileSize>
    </item>
  </channel></rss>`;
  const anibtParsed = parseAnibtRss(anibtXml);
  assert.equal(anibtParsed.length, 1);
  assert.equal(anibtParsed[0].hash, H3);
  assert.equal(anibtParsed[0].size, 629145600);
  assert.equal(anibtParsed[0].seeders, undefined);

  const anibtQueried = await queryAnibt(
    async () => new Response(anibtXml, { headers: { 'Content-Type': 'application/xml' } }),
    'series',
    { name: 'Sousou no Frieren', genres: ['Animation'] },
    1,
    2,
    'Sousou no Frieren'
  );
  assert.equal(anibtQueried.length, 1);

  // 4. ShanaProject HTML + .torrent SHA-1
  const shanaTorrentBuf = makeTorrent({
    name: '[SubsPlease] Sousou no Frieren - 02 (1080p).mkv',
    length: 734_003_200
  });
  const expectedShanaHash = parseTorrent(shanaTorrentBuf).infoHash;
  const shanaHtml = `<html><body>
    <div class="release_block release_head"><div>Header</div></div>
    <div class="release_block">
      <div class="release_original_text">[SubsPlease] Sousou no Frieren - 02 (1080p).mkv</div>
      <div class="release_size">700.00 MiB</div>
      <a class="release_download" href="/download/555123/">Download</a>
    </div>
    <div class="release_block">
      <div class="release_original_text">[SubsPlease] Sousou no Frieren - 03 (1080p).mkv</div>
      <div class="release_size">710.00 MiB</div>
      <a class="release_download" href="/download/555124/">Download</a>
    </div>
  </body></html>`;
  const shanaRows = parseShanaProjectHtml(shanaHtml);
  assert.equal(shanaRows.length, 2);
  assert.equal(shanaRows[0].torrentUrl, 'https://www.shanaproject.com/download/555123/');

  const downloadedUrls = [];
  const shanaItems = await queryShanaProject(async raw => {
    const u = String(raw);
    if (u.includes('/search/?')) return new Response(shanaHtml);
    downloadedUrls.push(u);
    return new Response(shanaTorrentBuf);
  }, 'series', { name: 'Sousou no Frieren', genres: ['Animation'] }, 1, 2, 'Sousou no Frieren');

  assert.deepEqual(downloadedUrls, ['https://www.shanaproject.com/download/555123/']);
  assert.equal(shanaItems.length, 1);
  assert.equal(shanaItems[0].hash, expectedShanaHash);
  assert.equal(shanaItems[0].size, 734_003_200);
  assert.equal(shanaItems[0].seeders, undefined);
});
