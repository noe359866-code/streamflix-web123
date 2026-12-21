// Fixture exclusivo de la prueba HTTP: no depende de la red ni de credenciales.
// Se sustituye el transporte del servidor (`runtimeFetch`), no el fetch global:
// el servidor usa el fetch de undici para poder aplicar el dispatcher/DNS.
// Cualquier host no simulado devuelve 503: el smoke nunca toca Internet (antes
// `catalog.nuvio.tv` llegaba en vivo y añadía catálogos `nuvio_*` según la red del runner).
import { setRuntimeFetch } from '../addon/compat.js';

const MATRIX_HASH = '0123456789abcdef0123456789abcdef01234567';
const X1337X_HASH = '9'.repeat(40);
const X1337X_SEARCH = `<html><body><table><tr>
  <td class="coll-1"><a href="/torrent/123/the-matrix-1999-1080p/">The Matrix 1999 1080p</a></td>
  <td class="coll-2">19</td><td class="coll-3">2</td><td class="coll-4">1.5 GB</td>
</tr></table></body></html>`;
const X1337X_DETAIL = `<html><body><div class="box-info-heading clearfix">The Matrix 1999 1080p</div>
  <div class="torrent-category clearfix"><span>Movies</span></div>
  <div class="infohash-box"><span>${X1337X_HASH.toUpperCase()}</span></div>
  <a href="magnet:?xt=urn:btih:${X1337X_HASH}&amp;dn=The.Matrix&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet</a>
</body></html>`;
const TPBRUN_HASH = '8'.repeat(40);
const TPBRUN_NAME = 'The Matrix 1999 1080p';
const TPBRUN_SEARCH = `<html><body><h1>Results for: The Matrix</h1><table>
  <tr><th>Category</th><th>Name</th><th>Uploaded</th><th>Download</th><th>Size</th><th>SE</th><th>LE</th><th>ULed by</th></tr>
  <tr><td><a href="/search.html?q=category:200">Video</a> &gt; <a href="/search.html?q=category:201">Movies</a></td><td></td><td>2024-01-01</td>
    <td><a href="magnet:?xt=urn:btih:${TPBRUN_HASH}&amp;dn=${encodeURIComponent(TPBRUN_NAME)}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce"><img src="/images/icon-magnet.gif"></a></td>
    <td>1.50&nbsp;GiB</td><td>23</td><td>2</td><td>fixture</td></tr>
</table></body></html>`;

setRuntimeFetch(async input => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === 'v3-cinemeta.strem.io' && /\/catalog\/(movie|series)\//.test(url.pathname)) {
    const searchMatch = url.pathname.match(/\/search=([^/]+)\.json$/);
    if (searchMatch) {
      const query = decodeURIComponent(searchMatch[1]).trim().toLowerCase();
      return Response.json({
        metas: query.includes('matrix')
          ? [{ id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999', imdbRating: '8.7' }]
          : []
      });
    }
    const skip = Number(url.pathname.match(/skip=(\d+)/)?.[1] ?? 0);
    const type = url.pathname.includes('/catalog/series/') ? 'series' : 'movie';
    return Response.json({ metas: Array.from({ length: 100 }, (_, index) => ({
      id: `tt${String(1000000 + skip + index)}`,
      type,
      name: `Título ${skip + index}`,
      imdbRating: '8.7'
    })) });
  }
  if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt0133093.json') {
    return Response.json({
      meta: {
        id: 'tt0133093', imdb_id: 'tt0133093', moviedb_id: 603, type: 'movie',
        name: 'The Matrix', releaseInfo: '1999', imdbRating: '8.7',
        description: 'Neo learns the truth.',
        poster: 'https://images.metahub.space/poster/medium/tt0133093/img'
      }
    });
  }
  if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt0133094.json') {
    return Response.json({
      meta: {
        id: 'tt0133094', imdb_id: 'tt0133094', moviedb_id: 604, type: 'movie',
        name: 'Sin streams', releaseInfo: '1999', imdbRating: '8.7',
        poster: 'https://images.metahub.space/poster/medium/tt0133094/img'
      }
    });
  }
  if (url.hostname === '7e2a912be9c9-fanpelis-stremio.baby-beamup.club' && url.pathname.startsWith('/stream/')) {
    if (url.pathname.includes('tt0133094')) return Response.json({ streams: [] });
    return Response.json({ streams: [{ name: 'FanPelis', title: 'The Matrix HLS', url: 'https://media.example.com/matrix/master.m3u8' }] });
  }
  if (url.hostname === 'api.knaben.org') {
    return Response.json({
      hits: [{
        title: 'The.Matrix.1999.1080p.BluRay.x264',
        hash: MATRIX_HASH,
        magnetUrl: `magnet:?xt=urn:btih:${MATRIX_HASH}&dn=The.Matrix.1999.1080p&tr=${encodeURIComponent('http://user:secret@127.0.0.1:6969/announce')}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}`,
        bytes: 2_147_483_648,
        seeders: 25
      }]
    });
  }
  if (url.hostname === 'tpb.run' && url.pathname === '/search') {
    return new Response(TPBRUN_SEARCH, { headers: { 'Content-Type': 'text/html' } });
  }
  if (url.hostname === '1337x.to' && url.pathname.startsWith('/search/')) {
    return new Response(X1337X_SEARCH, { headers: { 'Content-Type': 'text/html' } });
  }
  if (url.hostname === '1337x.to' && url.pathname === '/torrent/123/the-matrix-1999-1080p/') {
    return new Response(X1337X_DETAIL, { headers: { 'Content-Type': 'text/html' } });
  }
  return new Response('upstream no simulado en http-smoke', { status: 503 });
});
