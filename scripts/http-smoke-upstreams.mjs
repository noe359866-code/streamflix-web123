// Fixture offline del smoke web. Sustituye el transporte saliente del servidor;
// el cliente del smoke sigue usando fetch global contra el HTTP local.
// cualquier host no simulado devuelve 503: nunca se consulta Internet.
import { setRuntimeFetch } from '../addon/compat.js';

const H_LATINO = '1'.repeat(40);
const H_CASTELLANO = '2'.repeat(40);
const H_ESPANOL = '3'.repeat(40);
const H_DUAL = 'a'.repeat(40);
const H_INGLES = '4'.repeat(40);
const H_UNKNOWN = '5'.repeat(40);
const H_TORRENTIO = '6'.repeat(40);
const H_FREECLAW = '7'.repeat(40);
const H_PEERFLIX = '8'.repeat(40);
const H_ADDON_INGLES = '9'.repeat(40);
const H_FUSED = 'b'.repeat(40);
const H_STREMTHRU = 'c'.repeat(40);

const addonStream = (hash, name, size, seeders) => ({
  name: 'Addon integrado\n1080p',
  title: `${name}\n💾 2 GB\n👤 ${seeders}`,
  infoHash: hash,
  behaviorHints: { filename: name, videoSize: size, seeders },
  sources: ['tracker:udp://tracker.opentrackr.org:1337/announce']
});

setRuntimeFetch(async input => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);

  if (url.hostname === 'v3-cinemeta.strem.io') {
    if (url.pathname === '/meta/movie/tt0133093.json') {
      return Response.json({
        meta: {
          id: 'tt0133093',
          imdb_id: 'tt0133093',
          moviedb_id: 603,
          type: 'movie',
          name: 'The Matrix',
          year: '1999',
          releaseInfo: '1999',
          genre: ['Action', 'Sci-Fi'],
          description: 'Neo learns the truth.',
          poster: 'https://images.metahub.space/poster/medium/tt0133093/img'
        }
      });
    }
    if (/^\/catalog\/movie\/[^/]+\/search=/.test(url.pathname)) {
      const query = decodeURIComponent(url.pathname).toLowerCase();
      return Response.json({
        metas: query.includes('matrix')
          ? [{ id: 'tt0133093', imdb_id: 'tt0133093', moviedb_id: 603, type: 'movie', name: 'The Matrix', releaseInfo: '1999' }]
          : []
      });
    }
    if (url.pathname.startsWith('/catalog/')) return Response.json({ metas: [] });
    return Response.json({ meta: null });
  }

  if (url.hostname === 'api.knaben.org' && url.pathname === '/v1') {
    return Response.json({
      hits: [
        {
          title: 'The.Matrix.1999.1080p.WEB-DL.Latino',
          hash: H_LATINO,
          seeders: 10,
          bytes: 1_000_000_000,
          magnetUrl: `magnet:?xt=urn:btih:${H_LATINO}&dn=The.Matrix&tr=${encodeURIComponent('http://user:secret@127.0.0.1:6969/announce')}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}`
        },
        { title: 'The.Matrix.1999.1080p.WEB-DL.Castellano', hash: H_CASTELLANO, seeders: 20, bytes: 1_100_000_000 },
        { title: 'The.Matrix.1999.1080p.WEB-DL.Spanish', hash: H_ESPANOL, seeders: 30, bytes: 1_200_000_000 },
        { title: 'The.Matrix.1999.1080p.WEB-DL.Dual-Latino.English', hash: H_DUAL, seeders: 40, bytes: 1_300_000_000 },
        { title: 'The.Matrix.1999.1080p.WEB-DL.English', hash: H_INGLES, seeders: 999, bytes: 1_400_000_000 },
        { title: 'The.Matrix.1999.1080p.WEB-DL.x264-GROUP', hash: H_UNKNOWN, seeders: 888, bytes: 1_500_000_000 }
      ]
    });
  }

  if (url.pathname.endsWith('/stream/movie/tt0133093.json')) {
    if (url.hostname === 'torrentio.strem.fun') {
      return Response.json({ streams: [
        addonStream(H_TORRENTIO, 'The.Matrix.1999.1080p.BluRay.Latino-TORRENTIO', 2_100_000_000, 61),
        addonStream(H_FUSED, 'The.Matrix.1999.1080p.BluRay.Latino.FUSED', 2_400_000_000, 62),
        addonStream(H_ADDON_INGLES, 'The.Matrix.1999.1080p.BluRay.English-ONLY', 2_500_000_000, 999)
      ] });
    }
    if (url.hostname === 'freeclaw.duckbuck812.workers.dev') {
      return Response.json({ streams: [
        addonStream(H_FREECLAW, 'The.Matrix.1999.2160p.WEB-DL.Castellano-FREECLAW', 2_200_000_000, 72),
        addonStream(H_FUSED, 'The.Matrix.1999.1080p.BluRay.Latino.FUSED', 2_400_000_000, 62)
      ] });
    }
    if (url.hostname === 'peerflix.mov') {
      return Response.json({ streams: [
        addonStream(H_PEERFLIX, 'The.Matrix.1999.720p.BluRay.Spanish-PEERFLIX', 2_300_000_000, 83)
      ] });
    }
    if (url.hostname === 'stremthru.13377001.xyz') {
      return Response.json({ streams: [{
        ...addonStream(H_STREMTHRU, 'The.Matrix.1999.1080p.WEB-DL.Latino-STREMTHRU', 2_600_000_000, 94),
        title: undefined,
        description: '💿 WEB-DL 🎞️ x264\n🎙️ 🇲🇽 Latino\n📄 The.Matrix.1999.1080p.WEB-DL.mkv',
        fileIdx: 4,
        behaviorHints: { filename: 'The.Matrix.1999.1080p.WEB-DL.mkv', videoSize: 2_600_000_000, seeders: 94 }
      }] });
    }
  }

  if (url.hostname === 'www.imdb.com') {
    return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
  }
  return new Response('upstream no simulado en el smoke web', { status: 503 });
});
