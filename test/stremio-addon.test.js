import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStremioStreams, queryStremioAddon, stremioBase, validStremioBase, STREMIO_ADDON_PROVIDERS } from '../addon/providers/stremio-addon.js';

const HASH = 'a'.repeat(40);
const HASH2 = 'b'.repeat(40);
const sample = {
  streams: [
    {
      name: 'Torrentio\n4K',
      title: 'Example.2020.2160p.WEB-DL.DV.HDR\n👤 42 💾 18.5 GB ⚙️ 1337x',
      infoHash: HASH,
      sources: ['tracker:udp://tracker.example.org:1337/announce', 'dht:' + HASH],
      behaviorHints: { filename: 'Example.2020.2160p.WEB-DL.mkv' }
    },
    { name: 'sin hash', title: 'Solo URL', url: 'https://example.org/file.mp4' },
    { name: 'duplicado', title: 'Example 720p\n👤 1', infoHash: HASH },
    { name: 'otro', title: 'Example.2020.1080p.x265\n👤 7,123 💾 2.1 GB', infoHash: HASH2.toUpperCase() }
  ]
};

test('parseStremioStreams convierte streams con info-hash en magnets saneados', () => {
  const items = parseStremioStreams(sample, 'Torrentio');
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'Torrentio');
  assert.equal(items[0].hash, HASH);
  assert.equal(items[0].name, 'Example.2020.2160p.WEB-DL.mkv');
  assert.equal(items[0].seeders, 42);
  assert.equal(items[0].size, 18.5 * 1024 ** 3);
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:a{40}&dn=/);
  assert.match(items[0].magnet, /tracker\.example\.org/);
  assert.equal(items[1].hash, HASH2);
  assert.equal(items[1].seeders, 7123);
});

test('parseStremioStreams rechaza formatos inválidos', () => {
  assert.throws(() => parseStremioStreams({ foo: 1 }, 'Torrentio'), SyntaxError);
});

test('las URLs base solo aceptan HTTPS sin credenciales ni consulta', () => {
  assert.equal(validStremioBase('http://torrentio.strem.fun'), null);
  assert.equal(validStremioBase('https://user:pw@torrentio.strem.fun'), null);
  assert.equal(validStremioBase('https://torrentio.strem.fun/?x=1'), null);
  assert.equal(validStremioBase('https://torrentio.strem.fun/'), 'https://torrentio.strem.fun');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentio, { TORRENTIO_BASE_URL: 'http://evil.example' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.peerflix, {}), 'https://peerflix.mov');
});

test('queryStremioAddon pide /stream/{type}/{id}.json con temporada y episodio', async () => {
  const calls = [];
  const fetcher = async raw => {
    calls.push(new URL(raw));
    return Response.json(sample);
  };
  const movie = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tt1234567' }, {});
  assert.equal(movie.length, 2);
  assert.equal(calls[0].href, 'https://torrentio.strem.fun/stream/movie/tt1234567.json');
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.peerflix, { type: 'series', imdb: 'tt7654321', season: 2, episode: 5 }, {});
  assert.equal(calls[1].href, 'https://peerflix.mov/stream/series/tt7654321:2:5.json');
});

test('queryStremioAddon no consulta IDs que no sean IMDb válidos', async () => {
  let called = false;
  const fetcher = async () => { called = true; return Response.json(sample); };
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tmdb:123' }, {}), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'series', imdb: 'tt1', season: 0, episode: 1 }, {}), []);
  assert.equal(called, false);
});
