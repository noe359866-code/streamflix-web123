import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import { parseAcgnxRss, queryAcgnx } from '../addon/providers/acgnx.js';

const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Estructura real del RSS con `?keyword=`: la <description> es
// «Categoría | Título del release | Tamaño | Grupo | [hash](magnet:?xt=urn:btih:hash)».
const item = ({ title, category = 'NyaaAnime', size = '739.7MB', group = 'A.E.T', infoHash, link }) => {
  const hash = infoHash || 'f7739c70440ba1152b89eac0beacce1b1cdcc412';
  return `<item><title><![CDATA[${title}]]></title>`
    + `<link>${link || `https://www.acgnx.se/show-${hash}.html`}</link>`
    + `<description><![CDATA[${category} | ${title} | ${size} | ${group} | [${hash}](magnet:?xt=urn:btih:${hash})]]></description>`
    + '<pubDate>Wed, 09 Dec 2026 15:45:54 +0000</pubDate></item>';
};
const FEED = `<rss version="2.0"><channel><title>Search results for the keyword: Example Story - Project AcgnX Torrent Global</title>${
  item({ title: '[ToonsHub] Example Story S02E11 1080p ADN WEB-DL AAC2.0 H.264 (Multi-Subs)', infoHash: 'f7739c70440ba1152b89eac0beacce1b1cdcc412' })
}${
  // El título real puede traer barras: el tamaño se cuenta desde el final de la descripción.
  item({ title: '[Erai-raws] Example Story II - 11 [1080p HIDIVE WEB-DL AVC AAC] | Example Story', size: '920.8MB', infoHash: '09ef6945328af78b082217d3858bd939f3a939a0' })
}${
  item({ title: 'Example Story v01-19 [Audiobook] [Seven Seas Siren]', category: 'NyaaBook', size: '8.9GB', infoHash: '255f07171827b2e5fdaea7d6d39ba1abde963299' })
}${
  item({ title: 'Paris Blue - Sing a Simple Song (1992) [FLAC]', category: 'NyaaMusic', size: '271.2MB', infoHash: '7d0fe53fd146d44da6afc7e495800e18945b647f' })
}${
  item({ title: '[Judas] Example Story - S02E11 [1080p][HEVC x265 10bit][Multi-Subs] (Weekly)', category: 'NyaaLive', size: '193.4MB', infoHash: '2c132c0f92228eb67b13d219de8c7dd0d2011027' })
}${
  item({ title: '[AnoZu] Example Story Movie (2026) 1080p BD Dual-Audio AAC 2.0 H.264', size: '4.2GB', infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1' })
}<item><title>Sin magnet</title><link>https://www.acgnx.se/show-1111111111111111111111111111111111111111.html</link><description><![CDATA[NyaaAnime | Sin magnet | 10MB | A.E.T | sin enlace]]></description></item></channel></rss>`;

test('AcgnX lee el RSS de búsqueda y descarta libros, música y items sin magnet', () => {
  const items = parseAcgnxRss(FEED);
  assert.deepEqual(items.map(entry => entry.name), [
    '[ToonsHub] Example Story S02E11 1080p ADN WEB-DL AAC2.0 H.264 (Multi-Subs)',
    '[Erai-raws] Example Story II - 11 [1080p HIDIVE WEB-DL AVC AAC] | Example Story',
    '[Judas] Example Story - S02E11 [1080p][HEVC x265 10bit][Multi-Subs] (Weekly)',
    '[AnoZu] Example Story Movie (2026) 1080p BD Dual-Audio AAC 2.0 H.264'
  ]);
  assert.equal(items[0].source, 'AcgnX');
  assert.equal(items[0].hash, 'f7739c70440ba1152b89eac0beacce1b1cdcc412');
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:f7739c70440ba1152b89eac0beacce1b1cdcc412&dn=/);
  assert.match(items[0].magnet, /tracker\.opentrackr\.org/);
  // 739.7MB y 920.8MB se convierten a bytes aunque el título traiga barras.
  assert.equal(items[0].size, Math.round(739.7 * 1024 ** 2));
  assert.equal(items[1].size, Math.round(920.8 * 1024 ** 2));
  assert.equal(items[0].seeders, undefined, 'el feed no publica seeders: no se inventa un 0');
});

test('AcgnX decodifica entidades escapadas dentro del CDATA', () => {
  const hash = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2';
  const xml = `<rss><channel><item><title><![CDATA[Sword &amp; Sorcery S02E11 1080p]]></title>`
    + `<link>https://www.acgnx.se/show-${hash}.html</link>`
    + `<description><![CDATA[NyaaAnime | Sword &amp; Sorcery S02E11 1080p | 1.2GB | A.E.T | [${hash}](magnet:?xt=urn:btih:${hash})]]></description></item></channel></rss>`;
  const items = parseAcgnxRss(xml);
  assert.equal(items[0].name, 'Sword & Sorcery S02E11 1080p');
  assert.equal(items[0].hash, hash);
});

test('AcgnX busca por título en el RSS y aplica los filtros habituales de episodio y calidad', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Example Story', year: 2026 } });
    if (url.hostname === 'www.acgnx.se') return response(FEED);
    return response('');
  };
  const series = await getStreams('series', 'tt123:2:11', fetcher, {
    providers: ['acgnx'], qualities: ['1080p', '720p'], languages: ['unknown', 'ingles'], sort: 'seeders', limit: 10
  });
  const search = calls.filter(call => call.hostname === 'www.acgnx.se');
  assert.equal(search.length, 1, 'una sola consulta por búsqueda');
  assert.equal(search[0].pathname, '/rss.xml');
  assert.equal(search[0].searchParams.get('keyword'), 'Example Story', 'se busca el título limpio, sin la etiqueta del episodio');
  assert.deepEqual(series.map(stream => stream.infoHash).sort(), [
    '2c132c0f92228eb67b13d219de8c7dd0d2011027',
    'f7739c70440ba1152b89eac0beacce1b1cdcc412'
  ]);
  assert.match(series[0].title, /⚡ AcgnX/);
  assert.match(series[0].title, /💾 /);
  assert.equal(series[0].fileIdx, undefined, 'no se toca fileIdx: el RSS no trae lista de archivos');
  assert.equal(series[0].sources.includes('tracker:udp://tracker.opentrackr.org:1337/announce'), true);
});

test('AcgnX no ofrece episodios vecinos ni mezcla películas con releases de episodio', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Example Story', year: 2026 } });
    return response(FEED);
  };
  const otherEpisode = await getStreams('series', 'tt123:2:07', fetcher, {
    providers: ['acgnx'], qualities: ['1080p', '720p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.deepEqual(otherEpisode, [], 'no entrega el E11 cuando se pide el E07');
  const movie = await getStreams('movie', 'tt123', fetcher, {
    providers: ['acgnx'], qualities: ['1080p', '720p'], languages: ['unknown', 'ingles'], sort: 'seeders', limit: 10
  });
  // Un release de episodio nunca se ofrece como película, ni con SxxExx ni con numeración suelta.
  assert.deepEqual(movie.map(stream => stream.infoHash), ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1']);
  assert.match(movie[0].title, /Example Story Movie/);
});

test('AcgnX rechaza una respuesta que no es el RSS esperado', async () => {
  await assert.rejects(queryAcgnx(async () => response('<html>error</html>'), 'movie', { name: 'Example' }, 0, 0, 'Example'), /AcgnX/);
});
