// Test fixtures only; never used by the production server.
import { makeTorrent } from './torrent-fixture.mjs';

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

globalThis.fetch = async (url, options) => {
  const value = String(url);
  if (value.startsWith('https://v3-cinemeta.strem.io/meta/')) return Response.json({ meta: { name: 'Example', releaseInfo: '2020' } });
  if (value.startsWith('https://www.imdb.com/title/')) return new Response(imdbAkas, { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://api.knaben.org/')) return Response.json({ hits: [{ title: 'Example 2020 1080p Latino', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 3 }] });
  if (value.startsWith('https://theblackholebay.lol/')) return Response.json({ results: [] });
  if (value.startsWith('https://torrents-csv.com/')) return Response.json({ torrents: [] });
  if (value.startsWith('https://apibay.org/')) return Response.json([]);
  if (value.startsWith('https://eztvx.to/')) return Response.json({ torrents: [{ title: 'Example S01E02 1080p Latino', hash: '1212121212121212121212121212121212121212', magnet_url: 'magnet:?xt=urn:btih:1212121212121212121212121212121212121212', seeds: 6, size_bytes: 1073741824 }] });
  if (value.startsWith('https://therarbg.com/api/torznab')) {
    const parsed = new URL(value);
    if (parsed.searchParams.get('t') === 'movie') return new Response(therarbgMovieXml, { headers: { 'Content-Type': 'application/xml' } });
    return new Response('<rss><channel></channel></rss>', { headers: { 'Content-Type': 'application/xml' } });
  }
  if (value.startsWith('https://therarbg.com/stremio/stream/')) return Response.json({ streams: [] });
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
  if (value.startsWith('https://hacktorrent.cc/wp-json/wpreact/v1/search')) return Response.json(hackSearchMovie);
  if (value === 'https://hacktorrent.cc/wp-json/wpreact/v1/movie/ejemplo') return Response.json(hackMovieDetail);
  if (value.startsWith('https://hacktorrent.cc/serie/')) return new Response('<html><body></body></html>', { headers: { 'Content-Type': 'text/html' } });
  if (value.startsWith('https://pasateatorrent.org/wp-json/wp/v2/pages')) return Response.json(pasateaPages);
  if (value.startsWith('https://pasateatorrent.org/wp-json/wp/v2/series')) return Response.json([]);
  if (value === 'https://pasateatorrent.org/files/torrents/peliculas/ejemplo-2020.torrent') return new Response(pasateaMovieTorrent);
  if (value.startsWith('https://torznab.mock/')) return new Response(`<rss><channel><item><title>Example 2020 1080p Latino</title><link>magnet:?xt=urn:btih:ffffffffffffffffffffffffffffffffffffffff</link><torznab:attr name="seeders" value="4"/></item></channel></rss>`, { headers: { 'Content-Type': 'application/xml' } });
  if (value.startsWith('https://vimeus.net/')) return new Response('<script id="data">{"embeds":[{"url":"https://vimeos.net/embed-123.html"}]}</script>');
  if (value.startsWith('https://vimeos.net/')) return new Response('file: "https://cdn.example/video.m3u8"; file: "https://cdn.example/video.mp4"');
  return realFetch(url, options);
};
