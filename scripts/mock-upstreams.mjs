// Test fixtures only; never used by the production server.
import { makeTorrent } from './torrent-fixture.mjs';
import { setRuntimeFetch } from '../addon/compat.js';

const realFetch = globalThis.fetch;
const nyaaRss = `<?xml version="1.0"?><rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel>
  <item><title><![CDATA[Example 2020 1080p Latino]]></title><link>https://nyaa.si/download/1.torrent</link><nyaa:seeders>9</nyaa:seeders><nyaa:leechers>1</nyaa:leechers><nyaa:infoHash>bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - English-translated</nyaa:category><nyaa:size>1.0 GiB</nyaa:size></item>
</channel></rss>`;
const tokyoToshoRss = `<?xml version="1.0"?><rss><channel>
  <item><category>Anime</category><title><![CDATA[Example 2020 1080p Latino]]></title><link>https://www.tokyotosho.info/details.php?id=1</link><description><![CDATA[<a href="magnet:?xt=urn:btih:MOBRHHCTHNIVGFGHXNNGSM6MYSEZ6CBF&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet Link</a><br />
Size: 700MB<br />]]></description></item>
</channel></rss>`;
const imdbNextData = {
  props: {
    pageProps: {
      contentData: {
        data: {
          title: {
            originalTitleText: { text: 'Example' },
            akas: {
              edges: [
                { node: { country: { id: 'ES' }, text: 'Ejemplo' } },
                { node: { country: { id: 'MX' }, language: { id: 'es' }, text: 'Ejemplo' } }
              ]
            }
          }
        }
      }
    }
  }
};
const imdbAkas = `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(imdbNextData)}</script></head><body>Release info</body></html>`;
const mejorMovieTorrent = makeTorrent({ name: 'Ejemplo (2020) [BluRay 1080p][Latino]', length: 2 * 1024 ** 3 });
const divxMovieTorrent = makeTorrent({ name: 'Ejemplo (2020) [Castellano].mkv', length: 1500 * 1024 ** 2 });
const mejorSeriesTorrent = makeTorrent({
  name: 'Ejemplo - 1 Temporada [1080p][Castellano][Latino]',
  files: [
    { path: 'Ejemplo S01E01 1080p.mkv', length: 900 * 1024 ** 2 },
    { path: 'Ejemplo S01E02 1080p.mkv', length: 1100 * 1024 ** 2 }
  ]
});
const mejorSearch = `<html><body><div class="w-11/12">
  <div class="flex"><a href="https://www48.mejortorrent.eu/pelicula/100/ejemplo"><span>Ejemplo <span>(BluRay-1080p)</span></span></a><span>peliculas</span></div>
  <div class="flex"><a href="https://www48.mejortorrent.eu/serie/200/200/ejemplo-1a-temporada"><span>Ejemplo - 1ª Temporada [1080p] <span>(HDTV-1080p)</span></span></a><span>series</span></div>
</div></body></html>`;
const mejorMovieDetail = `<html><body>
  <h1>Ejemplo</h1><p>Año: <a href="https://www48.mejortorrent.eu/peliculas/year/2020">2020</a></p>
  <p>Formato: <a href="https://www48.mejortorrent.eu/peliculas/quality/bluray-1080p">BluRay-1080p</a></p>
  <a class="ml-2" href="https://www48.mejortorrent.eu/torrents/peliculas/ejemplo-2020.torrent">Descargar</a>
</body></html>`;
const mejorSeriesDetail = `<html><body><h1>Ejemplo - 1ª Temporada [1080p]</h1><table>
  <tr class="border"><td>201</td><td>1x01 al 1x02</td><td>2020-05-01</td><td>Sin clave</td><td><a href="https://www48.mejortorrent.eu/torrents/series/ejemplo-1x01-1x02.torrent">Descargar</a></td></tr>
</table></body></html>`;
const divxTorrentParam = Buffer.from('https://divxtotal.foo/wp-content/uploads/2020/05/ejemplo.torrent', 'utf8').toString('base64');
const divxSearch = `<html><body><table class="table"><tbody>
  <tr><td><a href="https://divxtotal.foo/peliculas-hd/ejemplo/">Ejemplo</a></td><td>Accion</td><td>10-05-2020</td><td>1,5 Gb</td></tr>
</tbody></table></body></html>`;
const divxMovieDetail = `<html><body><h1>Ejemplo</h1><p>Idioma: Español</p>
  <table class="rwd-table"><tbody><tr><td><img src="https://divxtotal.foo/wp-content/themes/DivxTotal/css/images/ES.png"></td><td><a href="https://divxtotal.foo/download_tt.php?u=${divxTorrentParam}">Descargar</a></td></tr></tbody></table>
</body></html>`;
const pasateaMovieTorrent = makeTorrent({ name: 'Ejemplo (2020) [1080p][Castellano].mp4', length: 1800 * 1024 ** 2 });
const pasateaPages = [{
  id: 1,
  slug: 'ejemplo',
  link: 'https://pasateatorrent.org/ejemplo/',
  title: { rendered: 'Ejemplo' },
  content: {
    rendered: `<p>Estreno: 2020.</p><table><tbody><tr><td><img title="Español (Castellano)"></td><td>1080p</td><td>1.76GB.</td><td><a href="https://dl.grantorrent.wf/torrents/peliculas/ejemplo-2020.torrent">Click Aquí</a></td></tr></tbody></table>`
  }
}];
const hackSearchMovie = {
  results: [{ id: 10, slug: 'ejemplo', title: 'Ejemplo', original_title: 'Example', year: '2020', tmdb_id: '999999', type: 'pelicula', language: 'Latino' }]
};
const hackMovieDetail = {
  id: 10,
  slug: 'ejemplo',
  title: 'Ejemplo',
  original_title: 'Example',
  year: '2020',
  type: 'pelicula',
  language: 'Latino',
  downloads: [{
    quality: 'WEB-DL 1080p',
    size: '2.10 GB',
    language: 'Latino/Inglés',
    download_link: 'magnet:?xt=urn:btih:cccccccccccccccccccccccccccccccccccccccc&dn=Ejemplo.2020.1080p.Dual.Lat&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce'
  }]
};
const therarbgMovieXml = `<rss><channel><item><title>Example 2020 1080p Latino</title><link>magnet:?xt=urn:btih:dddddddddddddddddddddddddddddddddddddddd</link><size>2147483648</size><torznab:attr name="seeders" value="11"/><torznab:attr name="infohash" value="dddddddddddddddddddddddddddddddddddddddd"/></item></channel></rss>`;
const nekobtXml = `<rss><channel><item><title><![CDATA[[Sub] Example 2020 (BD 1080p) {Tags:L0;V9;C1;A=ja,es419;S=en;}]]></title><link>https://nekobt.to/torrents/1</link><size>1500000000</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"/><torznab:attr name="seeders" value="8"/><torznab:attr name="infohash" value="eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"/></item></channel></rss>`;
const ytsMovieJson = {
  status: 'ok',
  data: {
    movies: [{
      imdb_code: 'tt123',
      title_english: 'Example',
      year: 2020,
      language: 'en',
      torrents: [{ hash: '1111111111111111111111111111111111111111', quality: '1080p', type: 'bluray', video_codec: 'x264', seeds: 55, size_bytes: 2147483648 }]
    }]
  }
};
const solidMovieJson = {
  success: true,
  results: [{ infohash: '2222222222222222222222222222222222222222', title: 'Example (2020) 1080p Latino', size: 2147483648, category: 2, seeders: 18 }]
};
const youplexMovieJson = {
  success: true,
  total: 1,
  torrents: [{
    title: 'Unrelated Movie (2020) 1080p WEB-DL Latino',
    infoHash: 'f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1',
    magnetUrl: 'magnet:?xt=urn:btih:f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1',
    seeders: 37,
    rawSize: 2147483648,
    indexer: 'Mock Indexer'
  }]
};
const youplexSeriesJson = {
  success: true,
  total: 1,
  torrents: [{
    title: 'Unrelated Show S01E02 1080p WEB-DL',
    infoHash: 'f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2',
    magnetUrl: 'magnet:?xt=urn:btih:f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2',
    seeders: 12,
    rawSize: 1500000000,
    indexer: 'Mock Indexer'
  }]
};
const tsukihimeSearchJson = { total: 0, start: 0, limit: 100, error: false, results: [] };
const tsukihimeTorrentJson = {
  id: 1001, state: 'completed', main_source: 1, btih: 'abababababababababababababababababababab',
  is_adult: 0, totalsize: 1500000000, filecount: 1, audiolangs: ['ja', 'en'],
  anime: { id: 501, title: 'Example Anime', english_title: 'Example Anime', is_movie: 0, release_year: 2024 },
  files: [{ state: 'completed', filename: '[Group] Example Anime S01E02 1080p WEB-DL.mkv', size: 1500000000 }]
};
const bt4gXml = `<rss><channel><item><title>Example 2020 1080p Latino</title><link>magnet:?xt=urn:btih:3333333333333333333333333333333333333333</link><description><![CDATA[Movie<br>1.85GB<br>2020-05-10<br>3333333333333333333333333333333333333333]]></description></item></channel></rss>`;
const torrentDownloadXml = `<rss><channel><item><title>Example 2020 1080p Latino</title><link>https://www.torrentdownload.info/Example/4444444444444444444444444444444444444444</link><description>Size: 1.9 GB Seeds: 14 , Peers: 2 Hash: 4444444444444444444444444444444444444444</description></item></channel></rss>`;
const torrentDownloadsXml = `<rss><channel><item><title>Example 2020 1080p Latino</title><size>2040109465</size><seeders>13</seeders><info_hash>5555555555555555555555555555555555555555</info_hash></item></channel></rss>`;
const limeTorrentsXml = `<rss><channel><item><title>Example 2020 1080p Latino</title><category>Movies</category><size>2100000000</size><description>Seeds: 10 , Leechers 2</description><enclosure url="http://itorrents.org/torrent/6666666666666666666666666666666666666666.torrent" length="2100000000" type="application/x-bittorrent"/></item></channel></rss>`;
const rutorHtml = `<html><body><table id="index"><tbody><tr><td>10 Май 20</td><td><a class="downgif" href="https://d.rutor.info/download/1">D</a><a href="magnet:?xt=urn:btih:7777777777777777777777777777777777777777&amp;dn=rutor.info">M</a><a href="/torrent/1/example">Пример / Example (2020) BDRip 1080p | D, A</a></td><td>2.00 GB</td><td><span class="green">16</span></td></tr></tbody></table></body></html>`;
const animeToshoJson = [{
  is_seadex: true,
  info_hash: '8888888888888888888888888888888888888888',
  magnet_uri: 'magnet:?xt=urn:btih:8888888888888888888888888888888888888888&dn=%5BSub%5D%20Example%202020%201080p%20%7BTags%3AL0%3BA%3Dja%2Ces419%3B%7D',
  title: '[Sub] Example 2020 1080p',
  num_files: 1,
  seeders: 19,
  total_size: 1600000000
}];
const subsPleaseSeriesJson = {
  'Example - 02': {
    show: 'Example',
    episode: '02',
    downloads: [{ res: '1080', magnet: 'magnet:?xt=urn:btih:9999999999999999999999999999999999999999&dn=%5BSubsPlease%5D%20Example%20-%2002%20%281080p%29.mkv&xl=1400000000&tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce' }]
  }
};
const eliteSearchHtml = `<html><body><ul class="miniboxs-ficha"><li>
  <div class="imagen"><a href="https://www.elitetorrent.wf/peliculas/ejemplo-2020/" title="Ejemplo"></a><span id="idiomacio"><i><img src="https://www.elitetorrent.wf/wp-content/themes/EliteTorrent/images/espanol.png" title="Pelicula en Español Castellano"></i></span><span class="marca"><i>1080p</i></span><div class="voto1"><span class="dig1">2.20 GBs</span></div></div>
  <div class="meta"><a class="nombre" href="https://www.elitetorrent.wf/peliculas/ejemplo-2020/" title="Ejemplo">Ejemplo</a></div>
</li></ul></body></html>`;
const eliteDetailHtml = `<html><body><h1>Descargar Ejemplo por torrent</h1><p><b>Fecha:</b> 2020-05-10</p><p><b>Tamaño:</b> 2.20GB</p><p><b>Idioma:</b> Español</p><p><b>Calidad:</b> 1080p</p><a href="magnet:?xt=urn:btih:abababababababababababababababababababab&amp;dn=ejemplo-2020&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Descargar por magnet link</a></body></html>`;
const pelispandaSearchMovie = {
  results: [{ id: 20, slug: 'ejemplo', title: 'Ejemplo', original_title: 'Example', year: '2020', tmdb_id: '999999', type: 'pelicula', language: 'Latino' }]
};
const pelispandaMovieDetail = {
  id: 20,
  slug: 'ejemplo',
  title: 'Ejemplo',
  original_title: 'Example',
  year: '2020',
  type: 'pelicula',
  language: 'Latino',
  downloads: [{
    quality: 'WEB-DL 1080p',
    size: '2.30 GB',
    language: 'Latino/Inglés',
    download_link: 'magnet:?xt=urn:btih:cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd&dn=Ejemplo.2020.1080p.Pelispanda.Dual.Lat&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce'
  }]
};

const yourBittorrentJson = {
  status: 'ok',
  results: [
    { name: 'Example 2020 1080p WEB-DL', infohash: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', size_bytes: 2147483648, seeds: 33, category_id: 1 },
    { name: 'Example 2020 1080p XXX', infohash: 'a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2', seeds: 999, category_id: 7 }
  ]
};
const torrentFunkJson = {
  status: 'ok',
  results: [
    { name: 'Example 2020 720p BluRay', infohash: 'b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1', size: '1.5 GB', seeds: 22, category_id: 1 }
  ]
};
// AniRena y ACG.RIP no publican el infoHash en sus listas: se entrega el .torrent para que el addon lo calcule.
const aniRenaTorrent = makeTorrent({ name: '[Erai-raws] Example 2020 1080p [MultiSub].mkv', length: 512 * 1024 ** 2 });
// El feed real solo publica título y enlace a la ficha; el .torrent se deriva de la ruta hermana.
const aniRenaRss = `<?xml version="1.0"?><rss><channel><item><title>[Erai-raws] Example 2020 1080p [MultiSub]</title><link>https://www.anirena.com/torrent/01a24888-5138-73a1-8fae-b60fd5e51fa0</link></item></channel></rss>`;
const acgRipTorrent = makeTorrent({ name: '[LoliHouse] Example 2020 1080p [简繁内封字幕].mkv', length: 480 * 1024 ** 2 });
const acgRipXml = `<?xml version="1.0"?><rss><channel><item><title>[LoliHouse] Example 2020 1080p [WebRip HEVC AAC][简繁内封字幕]</title><link>https://acg.rip/t/369339</link><size>503316480</size></item></channel></rss>`;
const torrentelaTable = `<html><body><table>
  <tr><td><a href="https://torrentela.com/torrent/333/example-2020-1080p.html">Example 2020 1080p</a></td><td>12/05</td><td>2.4 GB</td><td>44</td><td>5</td><td>unknown</td><td><img src="https://c.t0r.store/lang/en.svg"></td></tr>
</table></body></html>`;
const torrentelaDetail = `<html><body><h1>Example 2020 1080p</h1><p>${'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1'.toUpperCase()}</p></body></html>`;

const x1337xHash = 'a9'.repeat(20);
const x1337xSearch = `<html><body><table><tr>
  <td class="coll-1"><a href="/torrent/123/example-2020-1080p/">Example 2020 1080p</a></td>
  <td class="coll-2">17</td><td class="coll-3">2</td><td class="coll-4">1.5 GB</td>
</tr></table></body></html>`;
const x1337xDetail = `<html><body><div class="box-info-heading clearfix">Example 2020 1080p</div>
  <div class="torrent-category clearfix"><span>Movies</span></div>
  <div class="infohash-box"><span>${x1337xHash.toUpperCase()}</span></div>
  <a href="magnet:?xt=urn:btih:${x1337xHash}&amp;dn=Example&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet</a>
</body></html>`;

setRuntimeFetch(async (url, options) => {
  const value = String(url);
  if (/^https:\/\/v3-cinemeta\.strem\.io\/catalog\/(movie|series)\/[^/]+\/search=/.test(value)) {
    const parsed = new URL(value);
    const type = parsed.pathname.includes('/series/') ? 'series' : 'movie';
    return Response.json({ metas: [{ id: 'tt123', imdb_id: 'tt123', type, name: 'Example', releaseInfo: '2020' }] });
  }
  if (value.startsWith('https://v3-cinemeta.strem.io/meta/')) return Response.json({ meta: { name: 'Example', releaseInfo: '2020', moviedb_id: 999999 } });
  if (/^https:\/\/api\.themoviedb\.org\/3\/(movie|tv)\/999999/.test(value)) {
    const isMovie = value.includes('/3/movie/');
    return Response.json({
      id: 999999,
      ...(isMovie ? { title: 'Example', original_title: 'Example', release_date: '2020-05-01' } : { name: 'Example', original_name: 'Example', first_air_date: '2020-05-01' }),
      external_ids: { imdb_id: 'tt123' },
      poster_path: null
    });
  }
  if (value.startsWith('https://api.themoviedb.org/')) return new Response('{"status_code":34,"status_message":"The resource you requested could not be found."}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  if (value.startsWith('https://7e2a912be9c9-fanpelis-stremio.baby-beamup.club/stream/')) return Response.json({ streams: [{ name: 'FanPelis', title: 'Example 2020 · 1080p', url: 'https://media.example.com/fanpelis/example.m3u8' }] });
  if (value.startsWith('https://images-api.nasa.gov/search')) return Response.json({ collection: { items: [] } });
  if (value.startsWith('https://api.europeana.eu/record/v2/search.json')) return Response.json({ items: [] });
  if (value.startsWith('https://www.imdb.com/title/')) return new Response(imdbAkas, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://api.knaben.org/')) return Response.json({ hits: [{ title: 'Example 2020 1080p Latino', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 3 }] });
  if (value.startsWith('https://theblackholebay.lol/')) return Response.json({ results: [] });
  if (value.startsWith('https://torrents-csv.com/')) return Response.json({ torrents: [] });
  if (value.startsWith('https://apibay.org/')) return Response.json([]);
  if (value.startsWith('https://movies-api.accel.li/api/v2/list_movies.json') || value.startsWith('https://yts.pw/api/v2/list_movies.json')) return Response.json(ytsMovieJson);
  if (value.startsWith('https://youplex.cc/api/torrents')) {
    const category = new URL(value).searchParams.get('category');
    return Response.json(category === 'tv' ? youplexSeriesJson : youplexMovieJson);
  }
  if (value.startsWith('https://api.tsukihime.org/v1/search/torrents')) return Response.json(tsukihimeSearchJson);
  if (value.startsWith('https://api.tsukihime.org/v1/torrents/')) return Response.json(tsukihimeTorrentJson);
  if (value.startsWith('https://solidtorrents.eu/api/v1/search')) return Response.json(solidMovieJson);
  if (value.startsWith('https://bt4gprx.com/search')) return new Response(bt4gXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://www.torrentdownload.info/feed')) return new Response(torrentDownloadXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://www.torrentdownloads.pro/rss.xml')) return new Response(torrentDownloadsXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://www.limetorrents.fun/searchrss/')) return new Response(limeTorrentsXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://rutor.info/') || value.startsWith('https://rutor.is/')) return new Response(rutorHtml, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://eztvx.to/')) return Response.json({ torrents: [{ title: 'Example S01E02 1080p Latino', hash: '1212121212121212121212121212121212121212', magnet_url: 'magnet:?xt=urn:btih:1212121212121212121212121212121212121212', seeds: 6, size_bytes: 1073741824 }] });
  if (value.startsWith('https://therarbg.com/api/torznab') || value.startsWith('https://torrentgalaxy.info/api/torznab')) {
    const parsed = new URL(value);
    if (parsed.searchParams.get('t') === 'movie') return new Response(therarbgMovieXml, { headers: { 'Content-Type': 'application/xml' } });
    return new Response('<rss><channel></channel></rss>', { headers: { 'Content-Type': 'application/xml' } });
  }
  if (value.startsWith('https://therarbg.com/stremio/stream/') || value.startsWith('https://torrentgalaxy.info/stremio/stream/')) return Response.json({ streams: [] });
  if (value.startsWith('https://stremthru.13377001.xyz/stremio/torz/') && value.includes('/stream/')) {
    return Response.json({ streams: [{ name: '[P2P]\nTorz\n1080p', description: '🎙️ 🇲🇽 Latino\n📄 Example.2020.1080p.WEB-DL.Latino.mkv', infoHash: 'cccccccccccccccccccccccccccccccccccccccc', fileIdx: 2, behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.Latino.mkv', videoSize: 1500000000 } }] });
  }
  if (value.startsWith('https://feed.animetosho.net/json')) return Response.json(animeToshoJson);
  if (value.startsWith('https://subsplease.org/api/')) return Response.json(subsPleaseSeriesJson);
  if (value.startsWith('https://nekobt.to/api/torznab/api')) return new Response(nekobtXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://nyaa.si/')) return new Response(nyaaRss, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://nyaa.media/')) return new Response(nyaaRss, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://www.tokyotosho.info/')) return new Response(tokyoToshoRss, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://www48.mejortorrent.eu/busqueda/')) return new Response(mejorSearch, { headers: { 'Content-Type': 'text/html' } });
  if (value === 'https://www48.mejortorrent.eu/pelicula/100/ejemplo') return new Response(mejorMovieDetail, { headers: { 'Content-Type': 'text/html' } });
  if (value === 'https://www48.mejortorrent.eu/serie/200/200/ejemplo-1a-temporada') return new Response(mejorSeriesDetail, { headers: { 'Content-Type': 'text/html' } });
  if (value === 'https://www48.mejortorrent.eu/torrents/peliculas/ejemplo-2020.torrent') return new Response(mejorMovieTorrent);
  if (value === 'https://www48.mejortorrent.eu/torrents/series/ejemplo-1x01-1x02.torrent') return new Response(mejorSeriesTorrent);
  if (value.startsWith('https://divxtotal.foo/download_tt.php')) return new Response(divxMovieTorrent);
  if (value === 'https://divxtotal.foo/wp-content/uploads/2020/05/ejemplo.torrent') return new Response(divxMovieTorrent);
  if (value === 'https://divxtotal.foo/peliculas-hd/ejemplo/') return new Response(divxMovieDetail, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://divxtotal.foo/')) return new Response(divxSearch, { headers: { 'Content-Type': 'text/html' } });
  if (value === 'https://www.elitetorrent.wf/peliculas/ejemplo-2020/') return new Response(eliteDetailHtml, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://www.elitetorrent.wf/')) return new Response(eliteSearchHtml, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://hacktorrent.cc/wp-json/wpreact/v1/search')) return Response.json(hackSearchMovie);
  if (value === 'https://hacktorrent.cc/wp-json/wpreact/v1/movie/ejemplo') return Response.json(hackMovieDetail);
  if (value.startsWith('https://hacktorrent.cc/serie/')) return new Response('<html><body></body></html>', { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://pelispanda.org/wp-json/wpreact/v1/search')) return Response.json(pelispandaSearchMovie);
  if (value === 'https://pelispanda.org/wp-json/wpreact/v1/movie/ejemplo') return Response.json(pelispandaMovieDetail);
  if (value.startsWith('https://pelispanda.org/serie/')) return new Response('<html><body></body></html>', { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://pasateatorrent.org/wp-json/wp/v2/pages')) return Response.json(pasateaPages);
  if (value.startsWith('https://pasateatorrent.org/wp-json/wp/v2/series')) return Response.json([]);
  if (value === 'https://pasateatorrent.org/files/torrents/peliculas/ejemplo-2020.torrent') return new Response(pasateaMovieTorrent);
  if (value.startsWith('https://yourbittorrent.com/api/search.json')) return Response.json(yourBittorrentJson);
  if (value.startsWith('https://www.torrentfunk.com/api/search.json')) return Response.json(torrentFunkJson);
  if (value.startsWith('https://www.anirena.com/rss')) return new Response(aniRenaRss, { headers: { 'Content-Type': 'application/xml' } });
  if (value === 'https://www.anirena.com/torrents/01a24888-5138-73a1-8fae-b60fd5e51fa0.torrent') return new Response(aniRenaTorrent);
  if (value.startsWith('https://acg.rip/.xml')) return new Response(acgRipXml, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://share.dmhy.org/topics/rss/rss.xml')) {
    return new Response('<?xml version="1.0"?><rss version="2.0"><channel><title>動漫花園資源網</title></channel></rss>', { headers: { 'Content-Type': 'application/rss+xml' } });
  }
  if (value.startsWith('https://torrentsome276.com/search/index')) {
    return new Response('<!doctype html><html lang="ko"><title>토렌트썸</title><body>검색결과 0개</body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (value === 'https://acg.rip/t/369339.torrent') return new Response(acgRipTorrent);
  if (value === 'https://torrentela.com/all/torrents/example/lang-all.html') return new Response(torrentelaTable, { headers: { 'Content-Type': 'text/html' } });
  if (value === 'https://torrentela.com/torrent/333/example-2020-1080p.html') return new Response(torrentelaDetail, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://torrentgalaxy.online/api/rss/search/') || value.startsWith('https://torrentgalaxy.info/api/rss/search/')) {
    return new Response('<rss><channel><item><category>Movies</category><title>Example 2020 1080p Latino</title><guid>d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1</guid><description>2.1 GB - 28 seeders - quality 80/100</description></item></channel></rss>', { headers: { 'Content-Type': 'application/xml' } });
  }
  if (value.startsWith('https://extratorrent.st/search/')) {
    return new Response('<html><body><form action="/search/"></form><table><tr class="tlr"><td><span class="c_tor">in Movies</span><a href="/torrent/99/Example.html">Example 2020 1080p</a><a href="magnet:?xt=urn:btih:e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1&amp;dn=Example.2020.1080p">Magnet</a></td><td>2.0 GB</td><td class="sy">21</td></tr></table></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://www.cinecalidad.my/wp-json/wp/v2/posts')) {
    return Response.json([{
      id: 50,
      slug: 'ejemplo-2020-online-descarga',
      link: 'https://www.cinecalidad.my/pelicula/ejemplo-2020-online-descarga/',
      title: { rendered: 'Ejemplo (2020)' },
      content: { rendered: '<p>Títulos: Ejemplo | Example (2020)</p><p>Audio: Latino e Inglés subtitulada</p><p><a href="https://www.imdb.com/title/tt123/">IMDb</a></p>' }
    }]);
  }
  if (value === 'https://www.cinecalidad.my/pelicula/ejemplo-2020-online-descarga/') {
    return new Response('<html><body><h1>Ejemplo (2020)</h1><p>Audio: Latino e Inglés subtitulada</p><div>1080p <a href="https://www.cinecalidad.my/protect/ver.php?i=tok123">Torrent</a></div></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value === 'https://www.cinecalidad.my/protect/ver.php?i=tok123') {
    return new Response('<html><body><a href="magnet:?xt=urn:btih:e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2&amp;dn=Ejemplo.2020.1080p.Dual">Magnet</a></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://hdrtorrents.net/index.php')) {
    return new Response('<html><body><div class="col"><a class="media-card-link" href="https://hdrtorrents.net/example-torrent-download/">Example (2020) Dual Áudio</a></div></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value === 'https://hdrtorrents.net/example-torrent-download/') {
    return new Response('<html><body><h1>Example (2020)</h1><h2>Ficha Técnica</h2><p>Título Original: Example</p><p>Lançamento: 2020</p><p>Idiomas: Português / Inglês</p><p>IMDb <a href="https://www.imdb.com/title/tt123/">7.5/10</a></p><p>DOWNLOAD TORRENT DUAL ÁUDIO 5.1 MKV 1080P <a href="magnet:?xt=urn:btih:e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3&amp;dn=Example.2020.1080p.WEB-DL.DUAL">Magnet Link</a></p></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://zamunda.life/api/torrents')) {
    return Response.json([{
      id: 1,
      title: 'Example (2020) 1080p WEB-DL',
      category: 'Филми/HD',
      size: '2.10 GB',
      link: 'magnet:?xt=urn:btih:e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5&dn=Example.2020.1080p.WEB-DL'
    }]);
  }
  if (value.startsWith('https://filemood.com/result')) {
    return new Response('<html><title>FileMood</title><body><table><tr><td class="dn-title">Example 2020 1080p WEB-DL</td><td class="dn-size">1.95 GB</td><td class="dn-status">19/2</td><td><a href="/download?h=e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6&amp;t=Example">Download</a></td></tr></table></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://sktorrent.eu/torrent/torrents_v2.php')) {
    return new Response('<html><title>SkTorrent.eu</title><body><table><tr><td><a href="torrents_v2.php?category=19">Filmy</a><a href="details.php?name=Example&amp;id=e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7">Example 2020 1080p WEB-DL</a><div>Velkost 2.0 GB | Pridany 13/12/2026<br>Odosielaju : 15<br>Stahuju : 1</div></td></tr></table></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (/^https:\/\/www\.btmulu\.(?:cyou|cfd|help|beauty)\/en\/search\.html/.test(value)) {
    return new Response('<html><title>BT Directory</title><body><article class="item"><h4><span>Video</span><a href="/en/hash/e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8.html">Example 2020 1080p WEB-DL</a></h4><p>Size：1.88 GB Files：1</p></article></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://bigfangroup.org/browse.php') || value.startsWith('https://www.freebfg.org/browse.php')) {
    return new Response('<html><title>BigFANGroup</title><body><table id="releases-table"><tbody></tbody></table></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (value.startsWith('https://comando1.com/') || value.startsWith('https://comando.la/')) {
    return new Response('<html><title>Comando Torrents</title><body><main class="main">Nenhum resultado</main></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (value.startsWith('https://www.1lou.me/search-') || value.startsWith('https://www.1lou.pro/search-') || value.startsWith('https://www.1lou.org/search-')) {
    return new Response('<html><title>BT之家 1LOU</title><body><ul class="threadlist"></ul></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (value.startsWith('https://nnmclub.to/forum/tracker.php')) {
    return new Response('<html><title>NNM-Club :: Трекер</title><body><table class="tablesorter"><tbody></tbody></table></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (value.startsWith('https://seadex.moe/api/collections/torrents/records') || value.startsWith('https://releases.moe/api/collections/torrents/records')) {
    return Response.json({ page: 1, perPage: 50, totalItems: 0, items: [] });
  }
  if (value.startsWith('https://torrenttip256.top/search')) {
    return new Response('<html><body><ul class="page-list"></ul>검색결과 0개</body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://bangumi.moe/api/v2/torrent/search')) {
    return Response.json({ torrents: [] });
  }
  if (value.startsWith('https://aniliberty.top/api/v1/app/search/releases')) {
    return Response.json([]);
  }
  if (value.startsWith('https://anibt.net/rss/magnets.xml')) {
    return new Response('<?xml version="1.0"?><rss version="2.0"><channel></channel></rss>', { headers: { 'Content-Type': 'application/xml' } });
  }
  if (value.startsWith('https://www.shanaproject.com/search/')) {
    return new Response('<html><body><div class="release_block release_head"></div><div class="follows_empty">No releases</div></body></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://tpb.run/search')) {
    // El smoke específico de TPB.run tiene una fila completa; aquí el fixture
    // vacío mantiene las pruebas de configuración sin añadir resultados ajenos.
    return new Response('<html><h1>No results found</h1></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  if (value.startsWith('https://1337x.to/search/')) {
    // Las series se consultan por SxxEyy; su fixture vacío evita entregar la
    // película de este mock al comprobar la validación de episodio.
    if (/S\d{1,2}E\d{1,3}/i.test(value)) {
      return new Response('<html><body><table><tr><td>No results were returned</td></tr></table></body></html>', { headers: { 'Content-Type': 'text/html' } });
    }
    return new Response(x1337xSearch, { headers: { 'Content-Type': 'text/html' } });
  }
  if (value === 'https://1337x.to/torrent/123/example-2020-1080p/') return new Response(x1337xDetail, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://torznab.mock/')) return new Response(`<rss><channel><item><title>Example 2020 1080p Latino</title><link>magnet:?xt=urn:btih:ffffffffffffffffffffffffffffffffffffffff</link><torznab:attr name="seeders" value="4"/></item></channel></rss>`, { headers: { 'Content-Type': 'application/xml' } });
  if (!value.startsWith('http://127.0.0.1:')) return new Response('mock upstream unavailable', { status: 503 });
  return realFetch(url, options);
});
