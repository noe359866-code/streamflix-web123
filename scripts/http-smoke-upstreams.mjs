// Fixture exclusivo de la prueba HTTP: no depende de la red ni de credenciales.
// Se sustituye el transporte del servidor (`runtimeFetch`), no el fetch global:
// el servidor usa el fetch de undici para poder aplicar el dispatcher/DNS.
// Cualquier host no simulado devuelve 503: el smoke nunca toca Internet (antes
// `catalog.nuvio.tv` llegaba en vivo y añadía catálogos `nuvio_*` según la red del runner).
import { setRuntimeFetch } from '../addon/compat.js';

const MATRIX_HASH = '0123456789abcdef0123456789abcdef01234567';

setRuntimeFetch(async input => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === 'v3-cinemeta.strem.io' && /\/catalog\/(movie|series)\//.test(url.pathname)) {
    const searchMatch = url.pathname.match(/\/search=([^/]+)\.json$/);
    if (searchMatch) {
      const query = decodeURIComponent(searchMatch[1]).trim().toLowerCase();
      return Response.json({
        metas: query.includes('matrix')
          ? [{ id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999' }]
          : []
      });
    }
    const skip = Number(url.pathname.match(/skip=(\d+)/)?.[1] ?? 0);
    const type = url.pathname.includes('/catalog/series/') ? 'series' : 'movie';
    return Response.json({ metas: Array.from({ length: 100 }, (_, index) => ({
      id: `tt${String(1000000 + skip + index)}`,
      type,
      name: `Título ${skip + index}`
    })) });
  }
  if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt0133093.json') {
    return Response.json({
      meta: {
        id: 'tt0133093', imdb_id: 'tt0133093', moviedb_id: 603, type: 'movie',
        name: 'The Matrix', releaseInfo: '1999',
        poster: 'https://images.metahub.space/poster/medium/tt0133093/img'
      }
    });
  }
  if (url.hostname === '7e2a912be9c9-fanpelis-stremio.baby-beamup.club' && url.pathname.startsWith('/stream/')) {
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
  return new Response('upstream no simulado en http-smoke', { status: 503 });
});
