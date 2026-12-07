import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import { parseShowRssFeed, queryShowRss } from '../addon/showrss.js';

const hash = 'f5b28c9ddac5fb02c458c331b5171ed94e2514e4';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Estructura real del feed global: cada item es plano y trae title, link (magnet con `&amp;`),
// raw_title con SxxExx, info_hash, show_id, show_name y pubDate. No publica seeders ni tamaño.
const item = ({ title, magnet, rawTitle, infoHash, showId = '44340', pubDate = 'Mon, 07 Dec 2026 19:55:05 +0000' }) =>
  `<item><title>${title}</title><link>${magnet.replace(/&/g, '&amp;')}</link><raw_title>${rawTitle}</raw_title>` +
  `<info_hash>${infoHash}</info_hash><show_id>${showId}</show_id><pubDate>${pubDate}</pubDate></item>`;
const magnetFor = value => `magnet:?xt=urn:btih:${value.toUpperCase()}&dn=Example&tr=udp%3A%2F%2Ftracker.coppersurfer.tk%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`;
const FEED = `<rss><channel><title>showRSS global feed</title>${
  item({ title: '60 Minutes (US) 59x12 Sex, Lies and Microchips 1080p', rawTitle: '60 Minutes S59E12 1080p WEB h264 DiRT', magnet: magnetFor(hash), infoHash: hash.toUpperCase() })
}${
  item({ title: 'The Gilded Age 4x06 The Talk of the Town 2160p', rawTitle: 'The Gilded Age S04E06 2160p HMAX WEB DL ENG Atmos ITA DDP5 1 H265 TBK', magnet: magnetFor('0635185276703d3cfbb3ae807506637db7e0b45a'), infoHash: '0635185276703D3CFBB3AE807506637DB7E0B45A', showId: '151934685' })
}${
  item({ title: 'Sin magnet', rawTitle: 'Sin Magnet S01E01', magnet: 'https://showrss.info/browse/1', infoHash: '' })
}</channel></rss>`;

test('showRSS lee el feed global con magnet, hash y título del episodio', () => {
  const items = parseShowRssFeed(FEED);
  assert.equal(items.length, 2, 'descarta el item sin magnet ni info_hash');
  assert.equal(items[0].source, 'showRSS');
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].name, '60 Minutes S59E12 1080p WEB h264 DiRT');
  assert.equal(items[0].showId, '44340');
  // Conserva los trackers propios del magnet (coppersurfer) y añade los públicos del addon.
  assert.match(items[0].magnet, /coppersurfer\.tk/);
  assert.match(items[0].magnet, /tracker\.opentrackr\.org/);
  assert.equal(items[0].seeders, undefined, 'no inventa seeders que el feed no publica');
  assert.equal(items[0].size, undefined, 'no inventa tamaño que el feed no publica');
});

test('showRSS solo se consulta para series, una vez, y aplica los filtros habituales', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'The Gilded Age', year: 2022 } });
    if (url.hostname === 'showrss.info') return response(FEED);
    return response('');
  };
  const series = await getStreams('series', 'tt123:4:6', fetcher, {
    providers: ['showrss'], qualities: ['2160p', '1080p'], languages: ['unknown', 'ingles'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'showrss.info').length, 1, 'un solo feed por búsqueda');
  assert.deepEqual(series.map(stream => stream.infoHash), ['0635185276703d3cfbb3ae807506637db7e0b45a']);
  assert.match(series[0].title, /showRSS/);
  assert.equal(series[0].fileIdx, undefined, 'no se toca fileIdx: el feed no trae lista de archivos');
  assert.equal(series[0].sources.includes('tracker:udp://tracker.opentrackr.org:1337/announce'), true);

  // Película: no se pide el feed porque showRSS no tiene películas.
  calls.length = 0;
  const movie = await getStreams('movie', 'tt123', fetcher, {
    providers: ['showrss'], qualities: ['2160p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.deepEqual(movie, []);
  assert.equal(calls.filter(call => call.hostname === 'showrss.info').length, 0);
});

test('showRSS descarta un feed que no es RSS y recorta items futuros o ajenos al episodio', async () => {
  await assert.rejects(queryShowRss(async () => response('<html>error</html>')), /RSS/);
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'The Gilded Age', year: 2022 } });
    return response(FEED);
  };
  const otherEpisode = await getStreams('series', 'tt123:4:7', fetcher, {
    providers: ['showrss'], qualities: ['2160p', '1080p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.deepEqual(otherEpisode, [], 'no ofrece el E06 cuando se pide el E07');
});
