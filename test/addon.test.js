import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, manifest, matches } from '../addon/index.js';
const hash = '0123456789abcdef0123456789abcdef01234567';
const response = data => ({ ok: true, json: async () => data });
test('manifest declara streams IMDb sin catálogos', () => {
  assert.equal(manifest.name, 'Torrent Pro');
  assert.deepEqual(manifest.resources, ['stream']);
  assert.deepEqual(manifest.catalogs, []);
});
test('filtra título, año y episodio', () => {
  assert.equal(matches('Example', 'Example 2020 1080p', 'movie', 0, 0, 2020), true);
  assert.equal(matches('Example', 'Example 2021 1080p', 'movie', 0, 0, 2020), false);
  assert.equal(matches('Example', 'Other Example S01E02', 'series', 1, 2), true);
  assert.equal(matches('Example', 'Example S01E03', 'series', 1, 2), false);
  assert.equal(matches('Example', 'Example S01 complete', 'series', 1, 2), false);
});
test('combina fuentes, tolera errores y deduplica hashes', async () => {
  const fetcher = async url => {
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (url.includes('knaben')) return response({ hits: [{ title: 'Example 2020 1080p', hash, seeders: 5 }] });
    if (url.includes('blackhole')) return response({ results: [{ name: 'Example 2020', info_hash: hash }, { name: 'Example 2021', info_hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }] });
    throw Error('unexpected');
  };
  const streams = await getStreams('movie', 'tt123', fetcher);
  assert.equal(streams.length, 1); assert.equal(streams[0].infoHash, hash); assert.equal(streams[0].name, 'Torrent Pro');
});

test('Torrents-CSV y ApiBay normalizan resultados, filtran y deduplican', async () => {
  const requested = [];
  const secondHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const fetcher = async url => {
    requested.push(String(url));
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (String(url).startsWith('https://torrents-csv.com/')) {
      const parsed = new URL(String(url));
      assert.equal(parsed.searchParams.get('q'), 'Example');
      assert.equal(parsed.searchParams.get('size'), '100');
      return response({ torrents: [
        { name: 'Example 2020 1080p', infohash: hash, size_bytes: 2147483648, seeders: 12 },
        { name: 'Example 2019 1080p', infohash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seeders: 99 }
      ] });
    }
    if (String(url).startsWith('https://apibay.org/q.php')) {
      const parsed = new URL(String(url));
      assert.equal(parsed.searchParams.get('q'), 'Example');
      assert.equal(parsed.searchParams.get('cat'), '200');
      return response([
        { name: 'Example 2020 1080p', info_hash: hash, size: '2147483648', seeders: '7' },
        { name: 'Example 2020 1080p', info_hash: secondHash, size: '1073741824', seeders: '5' },
        { name: 'No results returned', info_hash: '0', seeders: '0' }
      ]);
    }
    throw Error(`unexpected URL: ${url}`);
  };
  const config = { providers: ['torrentscsv', 'apibay'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 };
  const streams = await getStreams('movie', 'tt123', fetcher, config);
  assert.equal(requested.length, 3);
  assert.deepEqual(streams.map(item => item.infoHash), [hash, secondHash]);
  assert.match(streams[0].title, /12/);
  assert.match(streams[0].title, /2\.00 GB/);
});
test('series solo entrega el episodio solicitado', async () => {
  const fetcher = async url => {
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (url.includes('knaben')) return response({ hits: [{ title: 'Example S01E02', magnetUrl: `magnet:?xt=urn:btih:${hash}` }, { title: 'Example S01E03', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }] });
    return response({ results: [] });
  };
  assert.equal((await getStreams('series', 'tt123:1:2', fetcher)).length, 1);
  assert.deepEqual(await getStreams('series', 'tt123', fetcher), []);
});

test('la configuración limita proveedores, calidad, orden y cantidad', async () => {
  const requested = [];
  const fetcher = async url => {
    requested.push(url);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (url.includes('knaben')) return response({ hits: [
      { title: 'Example 720p', hash, seeders: 20 },
      { title: 'Example 1080p', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 1 },
      { title: 'Example 2160p', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seeders: 2 }
    ] });
    throw Error('Proveedor no seleccionado');
  };
  const config = { providers: ['knaben'], qualities: ['1080p', '2160p'], sort: 'quality', limit: 1 };
  const result = await getStreams('movie', 'tt123', fetcher, config);
  assert.equal(result.length, 1);
  assert.equal(result[0].infoHash, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(requested.length, 2);
});

test('valida configuración en la URL', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const valid = { providers: ['knaben'], qualities: ['720p'], sort: 'seeders', limit: 10 };
  assert.deepEqual(parseConfig(encode(valid)), { ...valid, direct: [], formats: ['hls', 'mp4'], languages: ['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino', 'unknown'] });
  assert.deepEqual(parseConfig(encode({ ...valid, providers: ['torrentscsv', 'apibay'] })).providers, ['torrentscsv', 'apibay']);
  assert.deepEqual(parseConfig(encode({ ...valid, languages: ['portugues'] })).languages, ['portugues', 'portugues-br']);
  assert.deepEqual(parseConfig(encode({ ...valid, languages: ['portugues'], languageVersion: 2 })).languages, ['portugues']);
  assert.equal(parseConfig(encode({ ...valid, languageVersion: 1 })), null);
  assert.equal(parseConfig(encode({ ...valid, providers: [] })), null);
  assert.equal(parseConfig(encode({ ...valid, limit: 1000 })), null);
  assert.equal(parseConfig('!'), null);
});

test('idioma explícito y filtro sin asumir que el desconocido es inglés', async () => {
  const { languagesOf, parseConfig } = await import('../addon/index.js');
  assert.deepEqual(languagesOf('Example 1080p Español Latino'), ['latino']);
  assert.deepEqual(languagesOf('Example Castellano English'), ['castellano', 'ingles']);
  assert.deepEqual(languagesOf('Example 1080p'), ['unknown']);
  const base = { providers: ['knaben'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 };
  const token = Buffer.from(JSON.stringify(base)).toString('base64url');
  assert.deepEqual(parseConfig(token), { ...base, direct: [], formats: ['hls', 'mp4'] });
  assert.equal(parseConfig(Buffer.from(JSON.stringify({ ...base, languages: [] })).toString('base64url')), null);
  const fetcher = async url => url.includes('cinemeta') ? response({ meta: { name: 'Example' } }) : response({ hits: [
    { title: 'Example 1080p Latino', hash },
    { title: 'Example 1080p English', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    { title: 'Example 1080p', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }
  ] });
  const results = await getStreams('movie', 'tt123', fetcher, base);
  assert.equal(results.length, 1);
  assert.equal(results[0].infoHash, hash);
});

test('el filtro de idioma devuelve solo releases compatibles con el idioma seleccionado', async () => {
  const hashLatino = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const hashEnglish = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const hashSubtitleOnly = 'cccccccccccccccccccccccccccccccccccccccc';
  const hashDual = 'dddddddddddddddddddddddddddddddddddddddd';
  const hashUnknown = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const hashFrench = 'ffffffffffffffffffffffffffffffffffffffff';
  const hashFrenchSubs = '1111111111111111111111111111111111111111';
  const hashPortuguese = '2222222222222222222222222222222222222222';
  const hashPortugueseBr = '3333333333333333333333333333333333333333';
  const hashPortugueseSubs = '4444444444444444444444444444444444444444';
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (String(url).includes('knaben')) return response({ hits: [
      { title: 'Example 2020 1080p Español Latino', hash: hashLatino, seeders: 10 },
      { title: 'Example 2020 1080p English', hash: hashEnglish, seeders: 9 },
      { title: 'Example 2020 1080p Spanish subs', hash: hashSubtitleOnly, seeders: 8 },
      { title: 'Example 2020 1080p Dual Audio [ES-LA ENG]', hash: hashDual, seeders: 7 },
      { title: 'Example 2020 1080p', hash: hashUnknown, seeders: 6 },
      { title: 'Example 2020 1080p French audio', hash: hashFrench, seeders: 5 },
      { title: 'Example 2020 1080p French subtitles', hash: hashFrenchSubs, seeders: 4 },
      { title: 'Example 2020 1080p Portuguese (Portugal)', hash: hashPortuguese, seeders: 3 },
      { title: 'Example 2020 1080p Brazilian Portuguese [PT-BR]', hash: hashPortugueseBr, seeders: 2 },
      { title: 'Example 2020 1080p Portuguese subtitles', hash: hashPortugueseSubs, seeders: 1 }
    ] });
    throw Error(`unexpected URL: ${url}`);
  };
  const config = { providers: ['knaben'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 };
  const latino = await getStreams('movie', 'tt123', fetcher, config);
  assert.deepEqual(latino.map(item => item.infoHash), [hashLatino, hashDual]);
  const english = await getStreams('movie', 'tt123', fetcher, { ...config, languages: ['ingles'] });
  assert.deepEqual(english.map(item => item.infoHash), [hashEnglish, hashDual]);
  const unknown = await getStreams('movie', 'tt123', fetcher, { ...config, languages: ['unknown'] });
  assert.deepEqual(unknown.map(item => item.infoHash), [hashSubtitleOnly, hashUnknown, hashFrenchSubs, hashPortugueseSubs]);
  const french = await getStreams('movie', 'tt123', fetcher, { ...config, languages: ['frances'] });
  assert.deepEqual(french.map(item => item.infoHash), [hashFrench]);
  const portuguese = await getStreams('movie', 'tt123', fetcher, { ...config, languages: ['portugues'] });
  assert.deepEqual(portuguese.map(item => item.infoHash), [hashPortuguese]);
  const portugueseBr = await getStreams('movie', 'tt123', fetcher, { ...config, languages: ['portugues-br'] });
  assert.deepEqual(portugueseBr.map(item => item.infoHash), [hashPortugueseBr]);
});

test('reconoce alias de audio y no clasifica subtítulos como audio', async () => {
  const { languagesOf } = await import('../addon/index.js');
  assert.deepEqual(languagesOf('Example subbed in Spanish, English audio', 'Example'), ['ingles']);
  assert.deepEqual(languagesOf('Example Spanish audio, English subtitles', 'Example'), ['espanol']);
  assert.deepEqual(languagesOf('Example Dual Audio [ES-LA ENG] 1080p', 'Example'), ['latino', 'ingles']);
  assert.deepEqual(languagesOf('Example [ES-ES] 1080p', 'Example'), ['castellano']);
  assert.deepEqual(languagesOf('Example [PT-PT] 1080p', 'Example'), ['portugues']);
  assert.deepEqual(languagesOf('Example [PT-BR] 1080p', 'Example'), ['portugues-br']);
  assert.deepEqual(languagesOf('Example Brazilian Portuguese subtitles 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example Spanish subs 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('The Spanish Prisoner 1997 1080p English Dub', 'The Spanish Prisoner'), ['ingles']);
});

test('reconoce francés y más idiomas por nombres y códigos, y valida sus filtros', async () => {
  const { defaults, languagesOf, parseConfig } = await import('../addon/index.js');
  const cases = [
    ['Example French 1080p', 'frances'],
    ['Example [PT-BR] 1080p', 'portugues-br'],
    ['Example Portuguese audio 1080p', 'portugues'],
    ['Example [PT-PT] 1080p', 'portugues'],
    ['Example Deutsch 1080p', 'aleman'],
    ['Example [ITA] 1080p', 'italiano'],
    ['Example [JPN] 1080p', 'japones'],
    ['Example [KOR] 1080p', 'coreano'],
    ['Example [RUS] 1080p', 'ruso'],
    ['Example [ZH] 1080p', 'chino']
  ];
  for (const [release, language] of cases) assert.deepEqual(languagesOf(release, 'Example'), [language], release);
  for (const language of cases.map(([, language]) => language)) assert.ok(defaults.languages.includes(language));
  const config = { providers: ['knaben'], qualities: ['1080p'], languages: [...new Set(cases.map(([, language]) => language))], sort: 'seeders', limit: 10 };
  assert.deepEqual(parseConfig(Buffer.from(JSON.stringify(config)).toString('base64url')).languages, config.languages);
  assert.equal(parseConfig(Buffer.from(JSON.stringify({ ...config, languages: ['arabic'] })).toString('base64url')), null);
});

test('conecta Torznab administrado y respeta las etiquetas Portuguese (Brazil)', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const oldUrl = process.env.TORZNAB_URL, oldKey = process.env.TORZNAB_API_KEY;
  process.env.TORZNAB_URL = 'http://torznab.internal:7006/torznab/brazil';
  process.env.TORZNAB_API_KEY = 'server-only-test-key';
  const requested = [];
  const movieXml = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Example 2020 1080p]]></title><link>magnet:?xt=urn:btih:${hash}</link><size>2147483648</size><torznab:attr name="seeders" value="15"/><torznab:attr name="infohash" value="${hash}"/><torznab:attr name="language" value="Portuguese (Brazil)"/></item>
    <item><title>Example 2020 1080p</title><link>magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</link><torznab:attr name="seeders" value="12"/><torznab:attr name="language" value="Portuguese (Portugal)"/></item>
  </channel></rss>`;
  const seriesXml = `<rss><channel><item><title>Example S01E02 1080p</title><link>magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</link><torznab:attr name="seeders" value="8"/><torznab:attr name="language" value="Portuguese (Portugal)"/></item></channel></rss>`;
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    const parsed = new URL(value); requested.push(parsed);
    assert.equal(parsed.searchParams.get('q'), 'Example');
    assert.equal(parsed.searchParams.get('imdbid'), 'tt123');
    assert.equal(parsed.searchParams.get('apikey'), 'server-only-test-key');
    return { ok: true, text: async () => parsed.searchParams.get('t') === 'movie' ? movieXml : seriesXml };
  };
  try {
    const base = { providers: ['torznab'], qualities: ['1080p'], sort: 'seeders', limit: 10 };
    const parsed = parseConfig(Buffer.from(JSON.stringify({ ...base, languages: ['portugues-br'] })).toString('base64url'));
    assert.deepEqual(parsed.providers, ['torznab']);
    assert.deepEqual(parsed.languages, ['portugues-br']);
    const brazilian = await getStreams('movie', 'tt123', fetcher, { ...base, languages: ['portugues-br'] });
    assert.deepEqual(brazilian.map(item => item.infoHash), [hash]);
    const portuguese = await getStreams('series', 'tt123:1:2', fetcher, { ...base, languages: ['portugues'] });
    assert.deepEqual(portuguese.map(item => item.infoHash), ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']);
    assert.equal(requested[0].searchParams.get('t'), 'movie');
    assert.equal(requested[1].searchParams.get('t'), 'tvsearch');
    assert.equal(requested[1].searchParams.get('season'), '1');
    assert.equal(requested[1].searchParams.get('ep'), '2');
    assert.equal(JSON.stringify(parsed).includes('server-only-test-key'), false);
  } finally {
    if (oldUrl === undefined) delete process.env.TORZNAB_URL; else process.env.TORZNAB_URL = oldUrl;
    if (oldKey === undefined) delete process.env.TORZNAB_API_KEY; else process.env.TORZNAB_API_KEY = oldKey;
  }
});

test('magnet conserva trackers válidos y convierte hashes base32', async () => {
  const fetcher = async url => url.includes('cinemeta') ? response({ meta: { name: 'Example' } }) : response({ hits: [{ title: 'Example 1080p', magnetUrl: 'magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&tr=udp%3A%2F%2Ftracker.example%3A1337%2Fannounce&tr=javascript%3Aalert(1)' }] });
  const result = await getStreams('movie', 'tt123', fetcher, { providers: ['knaben'], qualities: ['1080p'], sort: 'seeders', limit: 10 });
  assert.equal(result[0].infoHash, '0000000000000000000000000000000000000000');
  assert.deepEqual(result[0].sources, ['tracker:udp://tracker.example:1337/announce']);
});

test('evita episodios múltiples y no confunde subtítulos con audio', async () => {
  const { languagesOf } = await import('../addon/index.js');
  assert.equal(matches('Example', 'Example S01E02E03', 'series', 1, 2), false);
  assert.equal(matches('Example', 'Example S01E02-E03', 'series', 1, 2), false);
  assert.deepEqual(languagesOf('Example 1080p subs español'), ['unknown']);
});


test('enlaces antiguos ignoran fuentes retiradas sin consultar sus API', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const old = { providers: ['yts', 'solid', 'knaben'], qualities: ['1080p'], sort: 'seeders', limit: 10 };
  const config = parseConfig(Buffer.from(JSON.stringify(old)).toString('base64url'));
  assert.deepEqual(config.providers, ['knaben']);
  const retiredOnly = parseConfig(Buffer.from(JSON.stringify({ ...old, providers: ['yts', 'solid'] })).toString('base64url'));
  assert.deepEqual(retiredOnly.providers, []);
  const fetcher = async url => { if (url.includes('cinemeta')) return response({ meta: { name: 'Example' } }); throw Error('No se deben consultar fuentes retiradas'); };
  assert.deepEqual(await getStreams('movie', 'tt123', fetcher, retiredOnly), []);
});


test('torrents activados por defecto y vídeo directo opcional', async () => {
  const { defaults, parseConfig } = await import('../addon/index.js');
  assert.deepEqual(defaults.providers, ['knaben', 'blackhole', 'torrentscsv', 'apibay']); assert.deepEqual(defaults.direct, []);
  const cfg = { providers: ['knaben'], direct: ['vimeus'], formats: ['hls'], limit: 10 };
  assert.deepEqual(parseConfig(Buffer.from(JSON.stringify(cfg)).toString('base64url')).direct, ['vimeus']);
});

test('fallo del catálogo no impide vídeo directo y limita cantidad total', async () => {
  const { defaults } = await import('../addon/index.js');
  const config = { ...defaults, direct: ['vimeus'], formats: ['hls'], limit: 1 };
  const oldKey = process.env.VIMEUS_VIEW_KEY;
  process.env.VIMEUS_VIEW_KEY = 'test';
  try {
    const fetcher = async url => {
      if (String(url).includes('cinemeta')) throw Error('no disponible');
      if (String(url).includes('vimeus.net')) return new Response('file: "https://cdn.example/master.m3u8"');
      throw Error('no esperado');
    };
    const streams = await getStreams('movie', 'tt123', fetcher, config);
    assert.equal(streams.length, 1); assert.equal(streams[0].url, 'https://cdn.example/master.m3u8');
  } finally { if (oldKey === undefined) delete process.env.VIMEUS_VIEW_KEY; else process.env.VIMEUS_VIEW_KEY = oldKey; }
});
