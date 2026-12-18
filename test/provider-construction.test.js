import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTheRarbgStremioStreams } from '../addon/providers/general.js';
import { parseSubsPleaseJson } from '../addon/providers/anime.js';
import { parseAnilibriaTorrents } from '../addon/providers/anilibria.js';
import { queryBtsow } from '../addon/btsow.js';

const hash = value => value.repeat(40);

function rarbgEntry(title, infoHash = hash('a'), fileIdx = 3) {
  return { infoHash, fileIdx, title: `${title}\n✔ verified`, name: '1080p', sources: [] };
}

test('TheRARBG valida el episodio también cuando un pack está marcado verified', () => {
  const wrongEpisode = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example Episode 5 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 2
  );
  assert.deepEqual(wrongEpisode, [], 'no se marca verificado un episodio que no es el pedido');

  const wrongCompactEpisode = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example Cap.305 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 2
  );
  assert.deepEqual(wrongCompactEpisode, []);

  const validPack = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example Season 2 S02 (1080p) season pack')] },
    { name: 'Example', year: 2020 }, 'series', 2, 5
  );
  assert.equal(validPack.length, 1, 'un pack de temporada válido conserva su fileIdx');
  assert.equal(validPack[0].fileIdx, 3);
  assert.equal(validPack[0].verified, true);

  const validRange = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example S02 05-08 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 6
  );
  assert.equal(validRange.length, 1, 'un rango con fileIdx conserva el pack válido');
  const validExplicitRange = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example S02E05-E08 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 6
  );
  assert.equal(validExplicitRange.length, 1);
  const compactPack = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example S02E05E08 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 8
  );
  assert.equal(compactPack.length, 1);
  const xRangePack = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example 2x05-2x08 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 8
  );
  assert.equal(xRangePack.length, 1);
  const wrongRange = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example S02 09-12 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 6
  );
  assert.deepEqual(wrongRange, []);

  const validSingle = parseTheRarbgStremioStreams(
    { streams: [rarbgEntry('Example S02E05 1080p')] },
    { name: 'Example', year: 2020 }, 'series', 2, 5
  );
  assert.equal(validSingle.length, 1);
});

test('SubsPlease no confunde una secuela con el título solicitado', () => {
  const payload = show => ({
    result: {
      show,
      episode: '02',
      downloads: [{ res: '1080', magnet: `magnet:?xt=urn:btih:${hash('b')}` }]
    }
  });
  assert.deepEqual(parseSubsPleaseJson(payload('Example 2'), 'Example', 1, 2), []);
  assert.equal(parseSubsPleaseJson(payload('Example'), 'Example', 1, 2).length, 1);
  assert.equal(parseSubsPleaseJson(payload('Example S02'), 'Example', 2, 2).length, 1);
});

test('AniLibria no presenta un pack como episodio sin fileIdx', () => {
  const release = { title: 'Example' };
  const row = {
    hash: hash('e'), size: 1000, description: '1-12', label: 'Example',
    quality: { value: '1080p' }, magnet: `magnet:?xt=urn:btih:${hash('e')}`
  };
  assert.deepEqual(parseAnilibriaTorrents([row], release, { type: 'series', season: 1, episode: 5 }), []);
  const selectedPack = parseAnilibriaTorrents([{ ...row, fileIdx: 4 }], release, { type: 'series', season: 1, episode: 5 });
  assert.equal(selectedPack.length, 1);
  assert.equal(selectedPack[0].fileIdx, 4);
  assert.equal(selectedPack[0].totalSize, 1000);
  const single = parseAnilibriaTorrents([{ ...row, description: '5' }], release, { type: 'series', season: 1, episode: 5 });
  assert.equal(single.length, 1);
  assert.equal(single[0].size, 1000);
});

test('BTSOW rechaza una ficha cuyo magnet no coincide con el hash de la fila', async () => {
  const rowHash = hash('c');
  const otherHash = hash('d');
  const fetcher = async raw => {
    const url = new URL(String(raw));
    if (url.pathname.startsWith('/search/')) {
      return new Response(`<a href="/magnet/detail/${rowHash}">Example 2020 1080p</a><div>Size: 1 GB / Convert Date: 2020-01-01</div>`);
    }
    if (url.pathname === `/magnet/detail/${rowHash}`) {
      return new Response(`<a href="magnet:?xt=urn:btih:${otherHash}">magnet</a>`);
    }
    throw new Error(`URL inesperada: ${url}`);
  };
  await assert.rejects(
    queryBtsow(fetcher, 'movie', { name: 'Example', year: 2020 }, 0, 0, 'Example 2020', { BTSOW_BASE_URL: 'https://btsow.yachts' }),
    SyntaxError
  );

  const coherent = await queryBtsow(async raw => {
    const url = new URL(String(raw));
    if (url.pathname.startsWith('/search/')) {
      return new Response(`<a href="/magnet/detail/${rowHash}">Example 2020 1080p</a>`);
    }
    return new Response(`<a href="magnet:?xt=urn:btih:${rowHash}">magnet</a>`);
  }, 'movie', { name: 'Example', year: 2020 }, 0, 0, 'Example 2020', { BTSOW_BASE_URL: 'https://btsow.yachts' });
  assert.equal(coherent.length, 1);
  assert.equal(coherent[0].hash, rowHash);
});
