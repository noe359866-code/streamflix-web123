import test from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';

const HASH = 'a'.repeat(40);
const WRONG_EPISODE = 'b'.repeat(40);

function fetcherFor(host, stream) {
  return async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      if (url.pathname.includes('/catalog/')) return Response.json({ metas: [] });
      if (url.pathname.includes('/series/')) return Response.json({ meta: { name: 'Breaking Bad', year: 2008 } });
      return Response.json({ meta: { name: 'The Matrix', year: 1999 } });
    }
    if (url.hostname === host) return Response.json({ streams: [stream] });
    throw new Error(`URL inesperada: ${url}`);
  };
}

for (const [provider, host, source] of [
  ['torrentio', 'torrentio.strem.fun', 'Torrentio'],
  ['freeclaw', 'freeclaw.duckbuck812.workers.dev', 'FreeClaw']
]) {
  test(`${provider}: conserva el título original cuando el filename está localizado`, async () => {
    const streams = await getStreams('movie', 'tt0133093', fetcherFor(host, {
      name: `${source}\n4K`,
      title: 'Матрица / The Matrix [1999 WEB-DL 2160p HDR10 Dolby Vision]\n👤 402 💾 18.45 GB',
      infoHash: HASH,
      fileIdx: 0,
      behaviorHints: { filename: 'Матрица.1999.WEB-DL.2160p.mkv' }
    }), {
      providers: [provider], qualities: ['2160p'], languages: ['unknown'],
      sort: 'seeders', limit: 10, srrdb: false
    });
    assert.deepEqual(streams.map(stream => stream.infoHash), [HASH]);
  });
}

test('Torrentio: un título alternativo conserva el episodio correcto en una serie', async () => {
  const streams = await getStreams('series', 'tt0903747:1:1', fetcherFor('torrentio.strem.fun', {
    name: 'Torrentio\n4K',
    title: 'Во все тяжкие / Breaking Bad / Сезон: 1 / Серии: 1-7 из 7 [2008 WEB-DL 2160p 4k]\nBreaking.Bad.S01E01.Pilot.2160p.AMZN.WEB-DL.mkv\n👤 55 💾 12.42 GB',
    infoHash: HASH,
    fileIdx: 0,
    behaviorHints: { filename: 'Во все тяжкие.2160p.mkv' }
  }), {
    providers: ['torrentio'], qualities: ['2160p'], languages: ['unknown'],
    sort: 'seeders', limit: 10, srrdb: false
  });
  assert.deepEqual(streams.map(stream => stream.infoHash), [HASH]);
});

test('Torrentio: las banderas de audio sobreviven a un filename localizado', async () => {
  const streams = await getStreams('movie', 'tt0133093', fetcherFor('torrentio.strem.fun', {
    name: 'Torrentio\n4K',
    title: 'Матрица / The Matrix [1999 WEB-DL 2160p HDR10 Dolby Vision]\n👤 402 💾 18.45 GB\n🇬🇧 / 🇷🇺',
    infoHash: HASH,
    fileIdx: 0,
    behaviorHints: { filename: 'Матрица.1999.WEB-DL.2160p.mkv' }
  }), {
    providers: ['torrentio'], qualities: ['2160p'], languages: ['ingles'],
    sort: 'seeders', limit: 10, srrdb: false
  });
  assert.deepEqual(streams.map(stream => stream.infoHash), [HASH]);
  assert.equal(Object.hasOwn(streams[0], '_releaseTitles'), false);
});

test('un título alternativo no permite salvar un filename de otro episodio', async () => {
  const streams = await getStreams('series', 'tt0903747:1:1', fetcherFor('torrentio.strem.fun', {
    name: 'Torrentio\n1080p',
    title: 'Breaking.Bad.S01E01.Pilot.1080p.WEB-DL\n👤 10 💾 2 GB',
    infoHash: WRONG_EPISODE,
    fileIdx: 0,
    behaviorHints: { filename: 'Breaking.Bad.S01E02.1080p.WEB-DL.mkv' }
  }), {
    providers: ['torrentio'], qualities: ['1080p'], languages: ['unknown'],
    sort: 'seeders', limit: 10, srrdb: false
  });
  assert.deepEqual(streams, []);
});
