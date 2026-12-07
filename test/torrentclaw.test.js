import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseTorrentClawResults, queryTorrentClaw } from '../addon/index.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';
import { parseTorrent } from '../addon/torrent-file.js';

const hash = '0123456789abcdef0123456789abcdef01234567';
// La fuente solo se consulta con clave: las pruebas de integración la definen explícitamente.
process.env.TORRENTCLAW_API_KEY = 'test-key';
// Respuesta mínima: getStreams pide JSON y la lectura de .torrent pide bytes.
const response = value => ({ ok: true, json: async () => value, arrayBuffer: async () => value, headers: new Map() });
const secondHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

test('TorrentClaw usa solo fichas con el IMDb exacto, descarta episodios vecinos y respeta el tipo', () => {
  const data = {
    results: [
      {
        imdbId: 'tt123', contentType: 'movie',
        torrents: [
          { rawTitle: 'Example 2020 1080p WEB-DL', infoHash: hash, seeders: 12, sizeBytes: '2147483648', quality: '1080p', languages: ['es', 'en'] },
          { rawTitle: 'Example 2020 2160p', infoHash: 'malformed' },
          { rawTitle: 'Example S01E01 1080p', infoHash: secondHash, season: 1, episode: 1 }
        ]
      },
      { imdbId: 'tt999', contentType: 'movie', torrents: [{ rawTitle: 'Example 2021 1080p', infoHash: 'b'.repeat(40) }] }
    ]
  };
  const items = parseTorrentClawResults(data, { imdb: 'tt123', type: 'movie' });
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].size, 2147483648);
  assert.equal(items[0].seeders, 12);
  assert.equal(items[0].verified, true);
  assert.match(items[0].name, /\[Español\] \[Inglés\]/);
  assert.deepEqual(parseTorrentClawResults(data, { imdb: 'tt123', type: 'series', season: 1, episode: 2 }), []);
});

test('TorrentClaw exige clave, IMDb válido y no consulta sin configurar', async () => {
  let requested = false;
  const fetcher = async () => { requested = true; return response({ results: [] }); };
  assert.deepEqual(await queryTorrentClaw(fetcher, { type: 'movie', imdb: 'tt123', apiKey: '' }), []);
  assert.deepEqual(await queryTorrentClaw(fetcher, { type: 'movie', imdb: 'invalid', apiKey: 'k' }), []);
  assert.equal(requested, false);
  // El pipeline completo tampoco llama a la API si falta TORRENTCLAW_API_KEY.
  const previous = process.env.TORRENTCLAW_API_KEY;
  delete process.env.TORRENTCLAW_API_KEY;
  try {
    const streams = await getStreams('movie', 'tt123', async url => {
      if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
      requested = true; return response({ results: [] });
    }, { providers: ['torrentclaw'], qualities: ['1080p'], languages: ['espanol'], sort: 'seeders', limit: 5 });
    assert.deepEqual(streams, []);
    assert.equal(requested, false);
  } finally {
    if (previous === undefined) delete process.env.TORRENTCLAW_API_KEY;
    else process.env.TORRENTCLAW_API_KEY = previous;
  }
});

test('TorrentClaw envía clave y filtros de serie y valida el resultado por IMDb', async () => {
  const calls = [];
  const fetcher = async (rawUrl, options = {}) => {
    const url = new URL(String(rawUrl));
    calls.push({ url, options, host: url.hostname });
    if (url.hostname.includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (url.hostname === 'torrentclaw.com') {
      assert.equal(url.searchParams.get('imdbid'), 'tt123');
      assert.equal(url.searchParams.get('type'), 'show');
      assert.equal(url.searchParams.get('season'), '2');
      assert.equal(options.headers.Authorization, 'Bearer test-key');
      assert.match(options.headers['User-Agent'], /StreamFlix/);
      return response({ results: [{
        imdbId: 'tt123', contentType: 'show', title: 'Example',
        torrents: [
          { rawTitle: 'Example S02E03 1080p', infoHash: hash, seeders: 7, sizeBytes: 1500000000, quality: '1080p', languages: ['es-419'], season: 2, episode: 3 },
          { rawTitle: 'Example S02E04 1080p', infoHash: secondHash, season: 2, episode: 4 },
          { rawTitle: 'Example S01E03 1080p', infoHash: 'c'.repeat(40), season: 1, episode: 3 }
        ]
      }] });
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt123:2:3', fetcher, { providers: ['torrentclaw'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 });
  assert.equal(calls.filter(call => String(call.url).startsWith('https://torrentclaw.com')).length, 1);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, hash);
  assert.match(streams[0].title, /TorrentClaw/);
  assert.match(streams[0].title, /\[Latino\]/);
});

test('TorrentClaw fija fileIdx en packs de temporada leyendo el .torrent', async () => {
  const pack = makeTorrent({
    name: 'Example S02',
    files: [
      { path: 'Example S02E01.mkv', length: 900 * 1024 ** 2 },
      { path: 'Example S02E02.mkv', length: 1000 * 1024 ** 2 }
    ]
  });
  const packHash = parseTorrent(pack).infoHash;
  let torrentRequested = false;
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname.includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (url.hostname !== 'torrentclaw.com') throw Error(`URL inesperada: ${url}`);
    if (url.pathname === '/api/v1/search') {
      return response({ results: [{
        imdbId: 'tt123', contentType: 'show',
        torrents: [
          { rawTitle: 'Example S02 1080p WEB-DL', infoHash: packHash, seeders: 5, season: 2, episode: null, packEpisodes: [1, 2], quality: '1080p', languages: ['es'], torrentUrl: `/api/v1/torrent/${packHash}` },
          { rawTitle: 'Example S02 720p', infoHash: 'd'.repeat(40), season: 2, episode: null, packEpisodes: [1], torrentUrl: `/api/v1/torrent/${'d'.repeat(40)}` }
        ]
      }] });
    }
    if (url.pathname === `/api/v1/torrent/${packHash}`) {
      torrentRequested = true;
      return response(pack);
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt123:2:2', fetcher, { providers: ['torrentclaw'], qualities: ['1080p'], languages: ['espanol'], sort: 'seeders', limit: 10 });
  assert.equal(torrentRequested, true);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, packHash);
  assert.equal(streams[0].fileIdx, 1);
});
