import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';

const CORRECT = 'a'.repeat(40);
const WRONG_WORK = 'b'.repeat(40);
const UNKNOWN_IMDB = 'c'.repeat(40);
const REQUESTED_IMDB = 'tt0133093';

function fetcherFor(host, rows) {
  return async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      if (url.pathname.includes('/catalog/')) return Response.json({ metas: [] });
      return Response.json({ meta: { name: 'The Matrix', year: 1999 } });
    }
    if (url.hostname === host) {
      return host === 'apibay.org' ? Response.json(rows) : Response.json({ status: 'ok', results: rows });
    }
    throw new Error(`URL inesperada: ${url}`);
  };
}

const cases = [
  {
    provider: 'apibay',
    host: 'apibay.org',
    row: (name, hash, seeders, imdb) => ({ name, info_hash: hash, size: '2000000000', seeders: String(seeders), imdb })
  },
  {
    provider: 'torrentfunk',
    host: 'www.torrentfunk.com',
    row: (name, hash, seeders, imdb) => ({ name, infohash: hash, size_bytes: 2000000000, seeds: seeders, category_id: 1, imdb })
  },
  {
    provider: 'yourbittorrent',
    host: 'yourbittorrent.com',
    row: (name, hash, seeders, imdb) => ({ name, infohash: hash, size_bytes: 2000000000, seeds: seeders, category_id: 1, imdb })
  }
];

for (const { provider, host, row } of cases) {
  test(`${provider} rechaza un IMDb válido de otra obra y conserva el fallback sin IMDb`, async () => {
    const rows = [
      row('The Matrix (1999) 1080p BrRip x264', CORRECT, 10, REQUESTED_IMDB),
      row('The Matrix Reloaded (1999) 1080p BrRip x264', WRONG_WORK, 99, 'tt0234215'),
      row('The Matrix (1999) 1080p BrRip x264', UNKNOWN_IMDB, 5, '')
    ];
    const streams = await getStreams('movie', REQUESTED_IMDB, fetcherFor(host, rows), {
      providers: [provider],
      qualities: ['1080p'],
      languages: ['unknown'],
      sort: 'seeders',
      limit: 10,
      srrdb: false
    });
    assert.equal(streams.length, 2);
    assert.deepEqual(new Set(streams.map(stream => stream.infoHash)), new Set([CORRECT, UNKNOWN_IMDB]));
    assert.equal(streams.some(stream => stream.infoHash === WRONG_WORK), false);
  });
}
