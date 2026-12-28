import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, manifest, matches, createRequestGate, parseYouplexTorrents, parseTsukihimeResults } from '../addon/index.js';
const hash = '0123456789abcdef0123456789abcdef01234567';
const allPublicProviders = [
  'knaben', 'blackhole', 'torrentscsv', 'apibay', 'yts', 'solid', 'bitsearch', 'archive', 'loc', 'nasa', 'europeana', 'yggmy',
  'eztv', 'therarbg', 'bt4g', 'torrentdownload', 'torrentdownloads', 'limetorrents',
  'yourbittorrent', 'torrentfunk', 'torrentela', 'rutor',
  'nyaa', 'nekobt', 'animetosho', 'subsplease', 'tokyotosho', 'anirena', 'acgrip', 'acgnx', 'dmhy', 'animegarden', 'tsukihime', 'youplex',
  'frozenlayer', 'torrent9', 'uindex', 'torrentsome', 'torlock', 'rargb', 'showrss', 'trove',
  'kickass', 'btsow', 'torrentkitty', 'mikan', '1337x', 'tpbrun',
  'torrentgalaxy', 'extratorrent', 'hdrtorrent', 'torrenttip', 'extto', 'trk', 'dhtso', '0mag', 'torrentquest', 'damag',
  'bangumimoe', 'anilibria', 'anibt', 'shanaproject', 'seadex',
  'zamundalife', 'filemood', 'sktorrent', 'btdirectory',
  'bigfangroup', 'comando', 'bt1lou', 'nnmclub',
  'mejortorrent', 'divxtotal', 'elitetorrent', 'hacktorrent', 'pelispanda', 'pasateatorrent', 'cinecalidad',
  'torrentio', 'peerflix', 'torrentsdb', 'freeclaw', 'magnetio', 'comet', 'mediafusion', 'latinobox', 'torrentclaw', 'meteor', 'spanishstreams', 'stremthru'
];
const allLanguages = [
  'latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano',
  'japones', 'coreano', 'ruso', 'chino',
  'turco', 'arabe', 'polaco', 'hungaro', 'tailandes', 'holandes', 'sueco', 'danes', 'noruego',
  'finlandes', 'griego', 'hebreo', 'ucraniano', 'rumano', 'checo', 'tamil', 'hindi',
  'unknown'
];
const response = data => ({ ok: true, json: async () => data });
test('el manifiesto lleva la identidad Magnetar (ID propio y versión 0.0.11)', () => {
  // El ID es la identidad del addon en Stremio: un cambio de nombre de marca
  // sin ID nuevo dejaría a los clientes con la identidad antigua.
  assert.equal(manifest.id, 'app.magnetar.stremio');
  assert.equal(manifest.name, 'Magnetar');
  assert.match(manifest.version, /^0\.0\.11$/);
});

test('manifiesto base declara streams y las listas públicas de Cinemeta', () => {
  assert.equal(manifest.name, 'Magnetar');
  assert.deepEqual(manifest.resources, ['stream', 'catalog']);
  // El manifiesto estático ya trae las listas sin clave; el servidor añade las de plataforma.
  assert.deepEqual(manifest.catalogs.map(catalog => [catalog.type, catalog.id]), [
    ['movie', 'cm_top'],
    ['series', 'cm_top'],
    ['movie', 'cm_year'],
    ['series', 'cm_year'],
    ['movie', 'cm_featured'],
    ['series', 'cm_featured']
  ]);
  assert.deepEqual(manifest.idPrefixes, ['tt', 'tmdb:']);
});
test('filtra título, año y episodio', () => {
  assert.equal(matches('Example', 'Example 2020 1080p', 'movie', 0, 0, 2020), true);
  assert.equal(matches('Example', 'Example 2021 1080p', 'movie', 0, 0, 2020), false);
  assert.equal(matches('Example', 'Other Example S01E02', 'series', 1, 2), true);
  assert.equal(matches('Example', 'Example S01E03', 'series', 1, 2), false);
  assert.equal(matches('Example', 'Example S01 complete', 'series', 1, 2), false);
});

test('acepta separadores de episodio y títulos no latinos', () => {
  // Antes S01.E02, S01 E02 y S01-E02 no coincidían y la serie aparecía sin resultados.
  for (const release of ['Example.S01.E02.1080p', 'Example S01 E02 720p', 'Example.S01-E02.WEB', 'Example 1x02']) {
    assert.equal(matches('Example', release, 'series', 1, 2), true, release);
  }
  // Los packs multi-episodio siguen rechazándose sin fileIdx.
  for (const release of ['Example S01E02E03', 'Example S01E02-E03', 'Example S01E02.03', 'Example S01E02-04']) {
    assert.equal(matches('Example', release, 'series', 1, 2), false, release);
  }
  // «&» y «and» son el mismo título en los releases.
  assert.equal(matches('Fast & Furious 9', 'Fast.and.Furious.9.2021.1080p', 'movie', 0, 0, 2021), true);
  assert.equal(matches('Fast & Furious 9', 'Fast.&.Furious.9.2021.1080p', 'movie', 0, 0, 2021), true);
  // Títulos en otros alfabetos ya no quedan vacíos al normalizar.
  assert.equal(matches('Игра в кальмара', 'Игра.в.Кальмара.S01E01.1080p', 'series', 1, 1), true);
  assert.equal(matches('進撃の巨人', '[Lilith] 進撃の巨人 S01E03 [1080p]', 'series', 1, 3), true);
});

test('1080i, 1080 sin sufijo y UHD cuentan como su resolución', async () => {
  const fetcher = async url => {
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (url.includes('knaben')) return response({ hits: [
      { title: 'Example 2020 1080i HDTV', hash, seeders: 9 },
      { title: 'Example 2020 1080 WEB', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 8 },
      { title: 'Example 2020 UHD BluRay', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seeders: 7 }
    ] });
    throw Error('Proveedor no seleccionado');
  };
  const fullHd = await getStreams('movie', 'tt123', fetcher, { providers: ['knaben'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 });
  assert.deepEqual(fullHd.map(item => item.infoHash), [hash, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']);
  const uhd = await getStreams('movie', 'tt123', fetcher, { providers: ['knaben'], qualities: ['2160p'], languages: ['unknown'], sort: 'seeders', limit: 10 });
  assert.deepEqual(uhd.map(item => item.infoHash), ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']);
});
test('combina fuentes, tolera errores y deduplica hashes', async () => {
  const fetcher = async url => {
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (url.includes('knaben')) return response({ hits: [{ title: 'Example 2020 1080p', hash, seeders: 5 }] });
    if (url.includes('blackhole')) return response({ results: [{ name: 'Example 2020', info_hash: hash }, { name: 'Example 2021', info_hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }] });
    throw Error('unexpected');
  };
  const streams = await getStreams('movie', 'tt123', fetcher);
  assert.equal(streams.length, 1); assert.equal(streams[0].infoHash, hash); assert.equal(streams[0].name, 'Magnetar');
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

test('el modo de resultados controla torrents y HLS sin seleccionar proveedores individuales', async () => {
  const calls = [];
  const fanpelisUrl = 'https://media.example.com/fanpelis/example.m3u8';
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    calls.push(url);
    if (url.includes('/stream/movie/')) return response({ streams: [{ name: 'FanPelis', title: 'Example HLS', url: fanpelisUrl }] });
    if (url.includes('/meta/movie/')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (url.startsWith('https://archive.org/advancedsearch.php')) return response({ response: { docs: [{ identifier: 'example-open-media', title: 'Example', year: '2020' }] } });
    if (url.startsWith('https://archive.org/metadata/')) return response({ metadata: { title: 'Example', year: '2020', mediatype: 'movies' }, files: [{ name: 'Example.mp4', size: 1200 }] });
    if (url.includes('api.knaben.org')) return response({ hits: [{ title: 'Example 2020 1080p Latino', hash, seeders: 5 }] });
    throw Error(`Proveedor no seleccionado: ${url}`);
  };
  const base = { providers: ['knaben', 'archive'], hlsProviders: ['fanpelis'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 };

  const combined = await getStreams('movie', 'tt123', fetcher, { ...base, linkMode: 'both' });
  assert.equal(combined.some(stream => stream.infoHash === hash), true);
  assert.equal(combined.some(stream => stream.url === fanpelisUrl), true);
  assert.ok(combined.some(stream => stream.url?.includes('archive.org/download/')), 'el modo combinado conserva los vídeos abiertos');
  assert.ok(calls.some(url => url.includes('api.knaben.org')));
  assert.ok(calls.some(url => url.includes('/stream/movie/')));
  assert.ok(calls.some(url => url.includes('archive.org/advancedsearch.php')));

  calls.length = 0;
  const torrents = await getStreams('movie', 'tt123', fetcher, { ...base, linkMode: 'torrents' });
  assert.deepEqual(torrents.map(stream => stream.infoHash), [hash]);
  assert.ok(calls.some(url => url.includes('api.knaben.org')));
  assert.equal(calls.some(url => url.includes('/stream/movie/')), false);
  assert.equal(calls.some(url => url.includes('archive.org/')), false, 'solo torrents omite fuentes de vídeo directo');

  calls.length = 0;
  const hls = await getStreams('movie', 'tt123', fetcher, { ...base, linkMode: 'hls' });
  assert.deepEqual(hls.map(stream => stream.url), [fanpelisUrl]);
  assert.equal(calls.some(url => url.includes('/meta/movie/')), false);
  assert.equal(calls.some(url => url.includes('api.knaben.org')), false);
  assert.equal(calls.some(url => url.includes('archive.org/')), false);

  calls.length = 0;
  const tmdbHls = await getStreams('movie', 'tmdb:603', fetcher, { ...base, linkMode: 'hls' });
  assert.deepEqual(tmdbHls.map(stream => stream.url), [fanpelisUrl]);
  assert.deepEqual(await getStreams('movie', 'tmdb:603', fetcher, { ...base, linkMode: 'torrents' }), []);
});

test('valida configuración en la URL y siempre activa todos los proveedores', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const valid = { providers: ['knaben'], qualities: ['720p'], sort: 'seeders', limit: 10 };
  assert.deepEqual(parseConfig(encode(valid), {}), { providers: allPublicProviders, hlsProviders: ['fanpelis'], linkMode: 'both', qualities: ['720p'], sort: 'seeders', limit: 10, languages: allLanguages, region: 'NI', debrid: [] });
  for (const linkMode of ['both', 'torrents', 'hls']) assert.equal(parseConfig(encode({ ...valid, linkMode }), {}).linkMode, linkMode);
  assert.equal(parseConfig(encode({ ...valid, linkMode: 'unsupported' }), {}), null);
  assert.equal(parseConfig(encode({ ...valid, region: 'MX' })).region, 'MX');
  assert.equal(parseConfig(encode({ ...valid, region: 'XX1' })), null);
  const modern = { direct: ['legacy-source'], formats: ['hls'], qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'quality', limit: 20 };
  const parsedModern = parseConfig(encode(modern), {});
  assert.deepEqual(parsedModern.providers, allPublicProviders);
  assert.equal(parsedModern.linkMode, 'both');
  assert.equal('direct' in parsedModern, false);
  assert.equal('formats' in parsedModern, false);
  assert.deepEqual(parseConfig(encode({ ...valid, providers: ['torrentscsv', 'apibay'] }), {}).providers, allPublicProviders);
  assert.deepEqual(parseConfig(encode({ ...valid, providers: [] }), {}).providers, allPublicProviders);
  assert.equal('formats' in parseConfig(encode({ ...valid, formats: [] }), {}), false);
  assert.deepEqual(parseConfig(encode({ ...valid, languages: ['portugues'] })).languages, ['portugues', 'portugues-br']);
  assert.deepEqual(parseConfig(encode({ ...valid, languages: ['portugues'], languageVersion: 2 })).languages, ['portugues']);
  assert.equal(parseConfig(encode({ ...valid, languageVersion: 1 })), null);
  assert.equal(parseConfig(encode({ ...valid, providers: ['desconocido'] })), null);
  assert.ok(parseConfig(encode({ ...valid, formats: ['obsolete'] })));
  assert.equal(parseConfig(encode({ ...valid, limit: 1000 })), null);
  assert.equal(parseConfig('!'), null);
});

test('idioma explícito y filtro sin asumir que el desconocido es inglés', async () => {
  const { languagesOf, parseConfig } = await import('../addon/index.js');
  assert.deepEqual(languagesOf('Example 1080p Español Latino'), ['latino']);
  assert.deepEqual(languagesOf('Example Castellano English'), ['castellano', 'ingles']);
  assert.deepEqual(languagesOf('Example 1080p'), ['unknown']);
  // Turco: marcadores reales de trackers turcos, sin falsos positivos con títulos ingleses.
  assert.deepEqual(languagesOf('Kurtulus 2026 1080p Yerli Film'), ['turco']);
  assert.deepEqual(languagesOf('Bir Zamanlar Anadolu 720p Yerli Film', 'Bir Zamanlar Anadolu'), ['turco']);
  assert.deepEqual(languagesOf('Dune 2 2024 TR Dublaj 1080p', 'Dune 2'), ['turco']);
  assert.deepEqual(languagesOf('Gibi S01 1080p Turkce Altyazi', 'Gibi'), ['turco']);
  assert.deepEqual(languagesOf('Yellowstone S05 1080p'), ['unknown']);
  assert.deepEqual(languagesOf('The Office US S01E01 720p'), ['unknown']);
  const base = { providers: ['knaben'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 };
  const token = Buffer.from(JSON.stringify(base)).toString('base64url');
  assert.deepEqual(parseConfig(token, {}), { ...base, providers: allPublicProviders, region: 'NI', debrid: [], hlsProviders: ['fanpelis'], linkMode: 'both' });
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
  assert.equal(parseConfig(Buffer.from(JSON.stringify({ ...config, languages: ['klingon'] })).toString('base64url')), null);
});

test('reconoce los idiomas ampliados del config y mantiene los subtítulos fuera del audio', async () => {
  const { defaults, languagesOf, LANGUAGE_BADGES, parseConfig } = await import('../addon/index.js');
  const cases = [
    ['Example [Turco] 1080p', 'turco'],
    ['Example Arabic audio 1080p', 'arabe'],
    ['Example [PL] 1080p', 'polaco'],
    ['Example Magyar 1080p', 'hungaro'],
    ['Example [THA] 1080p', 'tailandes'],
    ['Example Nederlands 1080p', 'holandes'],
    ['Example [SWE] 1080p', 'sueco'],
    ['Example Dansk 1080p', 'danes'],
    ['Example Norsk 1080p', 'noruego'],
    ['Example Suomi 1080p', 'finlandes'],
    ['Example Griego 1080p', 'griego'],
    ['Example [HEB] 1080p', 'hebreo'],
    ['Example Ucraniano 1080p', 'ucraniano'],
    ['Example Română 1080p', 'rumano'],
    ['Example Cestina 1080p', 'checo'],
    ['Example Tamil audio 1080p', 'tamil'],
    ['Example [TAM] 1080p', 'tamil'],
    ['Example [TA] 1080p', 'tamil'],
    ['Example [தமிழ்] 1080p', 'tamil'],
    ['Example Hindi audio 1080p', 'hindi'],
    ['Example [HIN] 1080p', 'hindi'],
    ['Example [HI] 1080p', 'hindi'],
    ['Example [हिंदी] 1080p', 'hindi']
  ];
  for (const [release, language] of cases) assert.deepEqual(languagesOf(release, 'Example'), [language], release);
  // Cada idioma nuevo está en el config, tiene badge y el servidor lo acepta.
  for (const [, language] of cases) {
    assert.ok(defaults.languages.includes(language), language);
    assert.ok(LANGUAGE_BADGES[language], language);
    const config = { providers: ['knaben'], qualities: ['1080p'], languages: [language], sort: 'seeders', limit: 10 };
    assert.deepEqual(parseConfig(Buffer.from(JSON.stringify(config)).toString('base64url')).languages, [language], language);
  }
  // Los subtítulos no son idioma de audio en los idiomas nuevos.
  assert.deepEqual(languagesOf('Example Turco subtitles 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example subs in Hebrew 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example Tamil subtitles 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example subs in தமிழ் 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example Hindi subtitles 1080p', 'Example'), ['unknown']);
  assert.deepEqual(languagesOf('Example subs in हिंदी 1080p', 'Example'), ['unknown']);
  // Todos los valores del config tienen badge salvo 'unknown'.
  for (const language of defaults.languages) {
    if (language === 'unknown') assert.equal(LANGUAGE_BADGES[language], undefined);
    else assert.ok(LANGUAGE_BADGES[language], `falta badge para ${language}`);
  }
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
    assert.deepEqual(parsed.providers, [...allPublicProviders, 'torznab']);
    assert.deepEqual(parseConfig(Buffer.from(JSON.stringify(base)).toString('base64url'), {}).providers, allPublicProviders);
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


test('enlaces antiguos con lista parcial de proveedores activan todas las fuentes actuales del servidor', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const old = { providers: ['yts', 'solid', 'knaben'], qualities: ['1080p'], sort: 'seeders', limit: 10 };
  const config = parseConfig(Buffer.from(JSON.stringify(old)).toString('base64url'), {});
  assert.deepEqual(config.providers, allPublicProviders);
  const partialOnly = parseConfig(Buffer.from(JSON.stringify({ ...old, providers: ['yts', 'solid'] })).toString('base64url'), {});
  assert.deepEqual(partialOnly.providers, allPublicProviders);
  const fetcher = async url => {
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (url.includes('knaben')) return response({ hits: [{ title: 'Example 1080p', hash, seeders: 2 }] });
    throw Error('Proveedor externo no disponible en prueba');
  };
  const streams = await getStreams('movie', 'tt123', fetcher, partialOnly);
  assert.deepEqual(streams.map(s => s.infoHash), [hash]);
});


test('todas las fuentes públicas se activan por defecto y se ignoran opciones antiguas de reproducción', async () => {
  const { defaults, parseConfig, serverProviders, serverConfig } = await import('../addon/index.js');
  assert.deepEqual(defaults.providers, allPublicProviders);
  assert.deepEqual(serverProviders({}), allPublicProviders);
  assert.deepEqual(serverProviders({ TORZNAB_URL: 'https://indexer.internal/api' }), [...allPublicProviders, 'torznab']);
  assert.deepEqual(serverProviders({ TORZNAB_URL: 'javascript:alert(1)' }), allPublicProviders);
  const cfg = { direct: ['legacy-source'], formats: ['hls'], limit: 10 };
  const parsed = parseConfig(Buffer.from(JSON.stringify(cfg)).toString('base64url'), {});
  assert.deepEqual(parsed.providers, allPublicProviders);
  assert.equal('direct' in parsed, false);
  assert.equal('formats' in parsed, false);
  assert.deepEqual(serverConfig({}).providers, allPublicProviders);
  assert.equal(serverConfig({}).linkMode, 'both');
  assert.equal('direct' in serverConfig({}), false);
  assert.equal('formats' in serverConfig({}), false);
});

test('fallo del catálogo no intenta fuentes de reproducción heredadas', async () => {
  const { defaults } = await import('../addon/index.js');
  const config = { ...defaults, direct: ['legacy-source'], formats: ['hls'], limit: 1 };
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    if (String(url).includes('cinemeta')) throw Error('no disponible');
    throw Error('no se deben consultar otras fuentes');
  };
  assert.deepEqual(await getStreams('movie', 'tt123', fetcher, config), []);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /cinemeta/);
});

test('normaliza apóstrofos de Cinemeta sin admitir numeración absoluta ni packs', async () => {
  const { languagesOf } = await import('../addon/index.js');
  const title = "Frieren: Beyond Journey's End";
  assert.equal(matches(title, 'Frieren Beyond Journeys End S02E09 Himmels Memoirs 1080p CR WEB-DL', 'series', 2, 9), true);
  assert.equal(matches(title, '[Judas] Sousou no Frieren (Frieren Beyond Journey`s End) - S02E09 [1080p]', 'series', 2, 9), true);
  assert.equal(matches(title, '[Ironclad] Sousou no Frieren 2nd Season - S02E09 [WEB.1080p.AV1] | Frieren: Beyond Journey’s End', 'series', 2, 9), true);
  assert.equal(matches('One Piece', '[NanakoRaws] One Piece - 999 (BS8 TV 1080p HEVC AAC).mkv', 'series', 1, 999), false);
  assert.equal(matches(title, '[Ironclad] Sousou no Frieren - S02 [BD.1080p.AV1]', 'series', 2, 9), false);
  assert.deepEqual(languagesOf('[DantalianSubs] Sousou no Frieren - S02E09 [1080p HEVC] (Sub. Español)', title), ['unknown']);
});

test('decodifica XML seguro, conserva entidades dentro de CDATA y tolera referencias numéricas inválidas', async () => {
  const { decodeXml } = await import('../addon/common.js');
  assert.equal(decodeXml('<![CDATA[A &amp; B]]> &amp; &#x1F37F;'), 'A &amp; B & 🍿');
  assert.equal(decodeXml('A&#0;B&#x110000;C'), 'A&#0;B&#x110000;C');
});

test('convierte tamaños MB/MiB/GB/GiB a bytes y descarta valores inválidos', async () => {
  const { parseSize } = await import('../addon/index.js');
  assert.equal(parseSize('461.24MB'), Math.round(461.24 * 1024 ** 2));
  assert.equal(parseSize('1.6 GiB'), Math.round(1.6 * 1024 ** 3));
  assert.equal(parseSize('512 KiB'), 512 * 1024);
  assert.equal(parseSize('2 TB'), 2 * 1024 ** 4);
  assert.equal(parseSize('1,024 bytes'), 1024);
  assert.equal(parseSize('1,5 GB'), Math.round(1.5 * 1024 ** 3));
  assert.equal(parseSize('1.234,5 MB'), Math.round(1234.5 * 1024 ** 2));
  assert.equal(parseSize('1,234.5 MB'), Math.round(1234.5 * 1024 ** 2));
  assert.equal(parseSize('-5 GB'), 0);
  assert.equal(parseSize('desconocido'), 0);
  assert.equal(parseSize('1e309 GB'), 0);
});

test('Nyaa RSS conserva seeders, añade trackers y bloquea AMV, Idol PV y nombres de Sukebei', async () => {
  const { parseNyaaRss } = await import('../addon/index.js');
  const xml = `<?xml version="1.0"?><rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel>
    <item><title><![CDATA[Example S01E02 1080p]]></title><link>https://nyaa.si/download/1.torrent</link><nyaa:seeders>42</nyaa:seeders><nyaa:leechers>3</nyaa:leechers><nyaa:infoHash>${hash.toUpperCase()}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - English-translated</nyaa:category><nyaa:size>700.5 MiB</nyaa:size></item>
    <item><title>Example S01E02 AMV</title><nyaa:infoHash>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</nyaa:infoHash><nyaa:categoryId>1_1</nyaa:categoryId><nyaa:category>Anime - Anime Music Video</nyaa:category></item>
    <item><title>Example S01E02 Idol</title><nyaa:infoHash>bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</nyaa:infoHash><nyaa:categoryId>4_2</nyaa:categoryId><nyaa:category>Live Action - Idol/Promotional Video</nyaa:category></item>
    <item><title>Example S01E02 Adulto</title><nyaa:infoHash>cccccccccccccccccccccccccccccccccccccccc</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Real Life - Photobooks and Pictures</nyaa:category></item>
    <item><title>Example S01E02 Dorama</title><nyaa:infoHash>dddddddddddddddddddddddddddddddddddddddd</nyaa:infoHash><nyaa:categoryId>4_3</nyaa:categoryId><nyaa:category>Live Action - Non-English-translated</nyaa:category><nyaa:size>1.4 GiB</nyaa:size></item>
  </channel></rss>`;
  const items = parseNyaaRss(xml);
  assert.deepEqual(items.map(item => item.hash), [hash, 'dddddddddddddddddddddddddddddddddddddddd']);
  assert.equal(items[0].seeders, 42);
  assert.equal(items[0].size, Math.round(700.5 * 1024 ** 2));
  assert.ok(items[0].magnet.includes('nyaa.tracker.wf'));
  assert.throws(() => parseNyaaRss('<html><title>DDOS-GUARD</title></html>'));
});

test('Nyaa cae de nyaa.si bloqueado al RSS sin hash y al HTML con magnets de nyaa.media', async () => {
  const requested = [];
  const proxyRss = `<?xml version="1.0"?><rss><channel><item><title>Example S01E02 1080p</title><link>https://nyaa.media/view/55</link><nyaa:seeders>12</nyaa:seeders><nyaa:size>446 MiB</nyaa:size><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - English-translated</nyaa:category></item></channel></rss>`;
  const magnet = `magnet:?xt=urn:btih:${hash}&amp;dn=Example&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`;
  const proxyHtml = `<html><body><table class="torrent-list"><tbody>
    <tr class="default">
      <td><a href="?q=Example&amp;c=1_2"><img src="1_2.png" alt="Anime - English-translated"></a></td>
      <td><a href="/view/55#comments">1</a><a href="/view/55" title="Example Journeys End S01E02 1080p [English Dub]">Example Journeys End S01E02 1080p [English Dub]</a></td>
      <td><a href="https://nyaa.si/download/55.torrent">DL</a><a href="${magnet}">Magnet</a></td>
      <td class="text-center">446 MiB</td><td>2026-04-10 12:33</td><td>12</td><td>2</td><td>40</td>
    </tr>
    <tr class="success">
      <td><a href="?c=1_1"><img alt="Anime - Anime Music Video"></a></td>
      <td><a href="/view/56">Example S01E02 AMV 1080p</a></td>
      <td><a href="magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa">Magnet</a></td>
      <td>100 MiB</td><td>2026-04-10</td><td>99</td><td>1</td><td>5</td>
    </tr>
  </tbody></table></body></html>`;
  const fetcher = async url => {
    const value = String(url); requested.push(value);
    if (value.includes('cinemeta')) return response({ meta: { name: "Example: Journey's End" } });
    const parsed = new URL(value);
    assert.equal(parsed.searchParams.get('q'), 'Example Journeys End', 'Nyaa se consulta por título y el episodio se valida localmente');
    if (parsed.hostname === 'nyaa.si') return { ok: true, text: async () => '<html><head><title>DDOS-GUARD</title></head><body>Checking</body></html>' };
    if (parsed.hostname === 'nyaa.media') {
      assert.equal(parsed.searchParams.get('c'), '0_0');
      if (parsed.searchParams.get('page') === 'rss') return { ok: true, text: async () => proxyRss };
      assert.equal(parsed.searchParams.get('s'), 'seeders');
      return { ok: true, text: async () => proxyHtml };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const streams = await getStreams('series', 'tt123:1:2', fetcher, { providers: ['nyaa'], qualities: ['1080p'], languages: ['ingles'], sort: 'seeders', limit: 10 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, hash);
  assert.match(streams[0].title, /👤 12/);
  assert.match(streams[0].title, /0\.44 GB/);
  assert.deepEqual(streams[0].sources, ['tracker:udp://tracker.opentrackr.org:1337/announce']);
  assert.equal(requested.length, 4);
});

test('TokyoTosho convierte base32, filtra adulto/batch y deduplica dejando ganar al proveedor con seeders', async () => {
  const { parseConfig } = await import('../addon/index.js');
  const base32 = 'MOBRHHCTHNIVGFGHXNNGSM6MYSEZ6CBF';
  const hex = '6383139c533b515314c7bb5a6933ccc4899f0825';
  const ttXml = `<?xml version="1.0"?><rss><channel>
    <item><category>Anime</category><title><![CDATA[Example S01E02 1080p]]></title><description><![CDATA[<a href="magnet:?xt=urn:btih:${base32}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet Link</a><br />
Size: 461.24MB<br />
Authorized: Yes<br />]]></description></item>
    <item><category>Non-English</category><title>Example S01E02 720p [Sub. Español]</title><description><![CDATA[magnet:?xt=urn:btih:${hash}<br />Size: 300MB<br />]]></description></item>
    <item><category>Hentai (Anime)</category><title>Example S01E02 1080p</title><description>magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</description></item>
    <item><category>JAV</category><title>Example S01E02 1080p</title><description>magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</description></item>
    <item><category>Batch</category><title>Example S01E02 1080p</title><description>magnet:?xt=urn:btih:cccccccccccccccccccccccccccccccccccccccc</description></item>
  </channel></rss>`;
  const requested = [];
  const fetcher = async url => {
    const value = String(url); requested.push(value);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example' } });
    if (value.includes('tokyotosho')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('filter'), '1,7,8,10');
      assert.equal(parsed.searchParams.get('terms'), 'Example');
      return { ok: true, text: async () => ttXml };
    }
    if (value.includes('nyaa.si')) {
      return { ok: true, text: async () => `<rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel><item><title>Example S01E02 1080p</title><nyaa:seeders>25</nyaa:seeders><nyaa:infoHash>${hex}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - English-translated</nyaa:category><nyaa:size>461.24 MiB</nyaa:size></item></channel></rss>` };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const base = { providers: ['nyaa', 'tokyotosho'], qualities: ['1080p', '720p'], languages: ['unknown'], sort: 'seeders', limit: 10 };
  const parsed = parseConfig(Buffer.from(JSON.stringify(base)).toString('base64url'), {});
  assert.deepEqual(parsed.providers, allPublicProviders);
  const streams = await getStreams('series', 'tt123:1:2', fetcher, base);
  assert.deepEqual(streams.map(item => item.infoHash), [hex, hash]);
  assert.match(streams[0].title, /👤 25/);
  assert.equal(streams[1].title.includes('👤'), false);
  assert.equal(streams[1].sources, undefined);
  assert.equal(requested.length, 3);

  const emptyFetcher = async url => url.includes('cinemeta') ? response({ meta: { name: 'Example' } }) : { ok: false, status: 500, text: async () => 'Internal Server Error' };
  assert.deepEqual(await getStreams('movie', 'tt123', emptyFetcher, { ...base, providers: ['tokyotosho'] }), []);
});

test('el limitador agrupa llamadas simultáneas, cachea y frena al llegar a 30 por hora', async () => {
  const { createRequestGate } = await import('../addon/index.js');
  let calls = 0;
  const gate = createRequestGate({ ttlMs: 60_000, hourlyCap: 2 });
  const task = async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return [{ n: calls }]; };
  const [a, b, c] = await Promise.all([gate('misma', task), gate('misma', task), gate('misma', task)]);
  assert.deepEqual(a, [{ n: 1 }]); assert.deepEqual(b, [{ n: 1 }]); assert.deepEqual(c, [{ n: 1 }]);
  assert.deepEqual(await gate('misma', task), [{ n: 1 }]);
  assert.equal(calls, 1);
  await gate('segunda', task);
  assert.equal(calls, 2);
  assert.deepEqual(await gate('tercera', task), []);
  assert.equal(calls, 2);
});

test('EZTV consulta imdb_id sin prefijo tt solo en series y descarta colisiones con otro título', async () => {
  const requested = [];
  const otherShowHash = '9999999999999999999999999999999999999999';
  const fetcher = async url => {
    const value = String(url); requested.push(value);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Breaking Bad', releaseInfo: '2008' } });
    if (value.startsWith('https://eztvx.to/api/get-torrents')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('imdb_id'), '0903747');
      assert.equal(parsed.searchParams.get('limit'), '100');
      return response({
        torrents: [
          { title: 'Breaking Brad S05E14 1080p WEB H264', hash: otherShowHash, magnet_url: `magnet:?xt=urn:btih:${otherShowHash}`, seeds: 50, size_bytes: 1073741824 },
          { title: 'Breaking Bad S05E14 1080p WEB-DL x264', hash, magnet_url: `magnet:?xt=urn:btih:${hash}`, seeds: 35, size_bytes: 2147483648 }
        ]
      });
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const cfg = { providers: ['eztv'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 };
  const seriesStreams = await getStreams('series', 'tt0903747:5:14', fetcher, cfg);
  assert.deepEqual(seriesStreams.map(s => s.infoHash), [hash]);
  assert.match(seriesStreams[0].title, /EZTV/);
  assert.match(seriesStreams[0].title, /👤 35/);
  const movieStreams = await getStreams('movie', 'tt0903747', fetcher, cfg);
  assert.deepEqual(movieStreams, []);
  assert.equal(requested.filter(u => u.includes('eztvx.to')).length, 1);
});

test('TheRARBG combina Torznab con packs verificados fileIdx en series y busca por imdbid en películas', async () => {
  const packHash = '740262c2354a5cb1c8bf4a4668694a1906c8383c';
  const wrongYearPack = '13343964f9e3043ad372dd315a0ab12536476038';
  const singleHash = 'a4b3e4c6fddbe978c848d66e9cada4bcc2b9306d';
  const movieHash = 'bb590e5b4618241a59b68942bd64284b2e15c975';
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) {
      return value.includes('/movie/')
        ? response({ meta: { name: 'Deadpool & Wolverine', releaseInfo: '2024' } })
        : response({ meta: { name: 'Dark Matter', releaseInfo: '2024–' } });
    }
    if (value.startsWith('https://therarbg.com/api/torznab')) {
      const parsed = new URL(value);
      if (parsed.searchParams.get('t') === 'movie') {
        assert.equal(parsed.searchParams.get('imdbid'), 'tt6263850');
        return {
          ok: true,
          text: async () => `<rss><channel><item><title>Deadpool And Wolverine 2024 1080p BluRay ENG LATINO</title><size>10737418240</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${movieHash}"/><torznab:attr name="seeders" value="44"/><torznab:attr name="infohash" value="${movieHash}"/></item></channel></rss>`
        };
      }
      assert.equal(parsed.searchParams.get('t'), 'search');
      assert.equal(parsed.searchParams.get('q'), 'Dark Matter S01E01');
      return {
        ok: true,
        text: async () => `<rss><channel><item><title>Dark Matter 2024 S01E01 1080p WEB-DL</title><size>3758096384</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${singleHash}"/><torznab:attr name="seeders" value="10"/><torznab:attr name="infohash" value="${singleHash}"/></item></channel></rss>`
      };
    }
    if (value.startsWith('https://therarbg.com/stremio/stream/series/')) {
      return response({
        streams: [
          {
            infoHash: packHash,
            fileIdx: 6,
            name: 'The RarBg\n2160p WEB-DL',
            title: 'Dark Matter (2024) Season 1 S01 (2160p ATVP WEB-DL x265)\n👤 68  💾 17.3 GB  ⭐ 79  📦 season pack  ✔ verified',
            sources: ['tracker:udp://tracker.opentrackr.org:1337/announce']
          },
          {
            infoHash: wrongYearPack,
            fileIdx: 0,
            name: 'The RarBg\n1080p',
            title: 'Dark.Matter.2015.S01.MULTi.1080p.x265-CHK\n👤 90  💾 8.1 GB  📦 season pack  ✔ verified',
            sources: []
          }
        ]
      });
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const cfg = { providers: ['therarbg'], qualities: ['2160p', '1080p'], languages: ['latino', 'ingles', 'unknown'], sort: 'seeders', limit: 10 };
  const seriesStreams = await getStreams('series', 'tt19231492:1:1', fetcher, cfg);
  assert.deepEqual(seriesStreams.map(s => s.infoHash), [packHash, singleHash]);
  assert.equal(seriesStreams[0].fileIdx, 6);
  assert.equal(seriesStreams[1].fileIdx, undefined);
  const movieStreams = await getStreams('movie', 'tt6263850', fetcher, { ...cfg, languages: ['latino'] });
  assert.deepEqual(movieStreams.map(s => s.infoHash), [movieHash]);
});

test('nekoBT extrae pistas de audio desde {Tags:...;A=...} sin confundir subtítulos S=/F= ni pedir t=caps', async () => {
  const { parseNekoBtTitle } = await import('../addon/index.js');
  const multi = parseNekoBtTitle('[VARYG] Frieren Beyond Journeys End S02E09 1080p CR WEB-DL {Tags:L0;V9;C1;A=ja,en,es419,eses;S=en,frfr;}');
  assert.equal(multi.name, '[VARYG] Frieren Beyond Journeys End S02E09 1080p CR WEB-DL');
  assert.equal(multi.languages, '[Japanese] [English] [Latino] [Castellano]');
  const southAsian = parseNekoBtTitle('[Group] Example S01E01 1080p {Tags:A=hi,ta;}');
  assert.equal(southAsian.languages, '[Hindi] [Tamil]');

  const requested = [];
  const latinoHash = 'e03f7c6f1c7777fcb961aaf570c9e4c036af4288';
  const subOnlyHash = '16d81ff1d821b280c15042e121ac9ed88eacd570';
  const fetcher = async url => {
    const value = String(url); requested.push(value);
    if (value.includes('cinemeta')) return response({ meta: { name: "Frieren: Beyond Journey's End", tvdb_id: 424536, releaseInfo: '2023–' } });
    if (value.startsWith('https://nekobt.to/api/torznab/api')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('t'), 'search');
      assert.equal(parsed.searchParams.get('tvdbid'), '424536');
      assert.equal(parsed.searchParams.get('q'), 'S02E09');
      assert.equal(parsed.searchParams.get('batch'), 'false');
      return {
        ok: true,
        text: async () => `<rss><channel>
          <item><title><![CDATA[[VARYG] Frieren Beyond Journeys End S02E09 1080p CR WEB-DL {Tags:L0;V9;C1;A=ja,en,es419,eses;S=en,es419;}]]></title><size>1763821634</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${latinoHash}"/><torznab:attr name="seeders" value="9"/><torznab:attr name="infohash" value="${latinoHash}"/></item>
          <item><title><![CDATA[[Kakumei] Frieren Beyond Journeys End S02E09 1080p [Sub. Español] {Tags:OTL;L3;V8;C2;A=ja;F=es419;}]]></title><size>2691058197</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${subOnlyHash}"/><torznab:attr name="seeders" value="20"/><torznab:attr name="infohash" value="${subOnlyHash}"/></item>
        </channel></rss>`
      };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const latino = await getStreams('series', 'tt22248376:2:9', fetcher, { providers: ['nekobt'], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 });
  assert.deepEqual(latino.map(s => s.infoHash), [latinoHash]);
  const japanese = await getStreams('series', 'tt22248376:2:9', fetcher, { providers: ['nekobt'], qualities: ['1080p'], languages: ['japones'], sort: 'seeders', limit: 10 });
  assert.deepEqual(japanese.map(s => s.infoHash), [subOnlyHash, latinoHash]);
  assert.equal(requested.some(u => u.includes('t=caps')), false);
});

test('YTS, SolidTorrents, BT4G, TorrentDownload, TorrentDownloads y LimeTorrents resuelven y filtran resultados', async () => {
  const ytsHash = '1111111111111111111111111111111111111111';
  const solidHash = '2222222222222222222222222222222222222222';
  const bt4gHash = '3333333333333333333333333333333333333333';
  const tdHash = '4444444444444444444444444444444444444444';
  const tdsHash = '5555555555555555555555555555555555555555';
  const limeHash = '6666666666666666666666666666666666666666';

  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (value.startsWith('https://movies-api.accel.li/api/v2/list_movies.json')) {
      assert.equal(new URL(value).searchParams.get('query_term'), 'tt123');
      return response({
        status: 'ok',
        data: {
          movies: [
            { imdb_code: 'tt999', title_english: 'Wrong Movie', year: 2020, language: 'en', torrents: [{ hash: 'ffffffffffffffffffffffffffffffffffffffff', quality: '1080p', seeds: 99, size_bytes: 1000 }] },
            { imdb_code: 'tt123', title_english: 'Example', year: 2020, language: 'en', torrents: [{ hash: ytsHash, quality: '1080p', type: 'bluray', video_codec: 'x264', seeds: 80, size_bytes: 2147483648 }] }
          ]
        }
      });
    }
    if (value.startsWith('https://solidtorrents.eu/api/v1/search')) {
      return response({
        success: true,
        results: [
          { infohash: solidHash, title: 'Example (2020) 1080p WEB-DL', size: 2000000000, category: 2, seeders: 40 },
          { infohash: '9999999999999999999999999999999999999990', title: 'Example (2020) 1080p Soundtrack', size: 500000000, category: 5, seeders: 99 }
        ]
      });
    }
    if (value.startsWith('https://bt4gprx.com/search')) {
      return {
        ok: true,
        text: async () => `<rss><channel>
          <item><title>Example 2020 1080p BluRay</title><link>magnet:?xt=urn:btih:${bt4gHash}</link><description><![CDATA[Movie<br>2.5GB<br>2020-05-10<br>${bt4gHash}]]></description></item>
          <item><title>Example 2020 1080p XXX</title><link>magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</link><description><![CDATA[XXX<br>1.5GB]]></description></item>
        </channel></rss>`
      };
    }
    if (value.startsWith('https://www.torrentdownload.info/feed')) {
      return {
        ok: true,
        text: async () => `<rss><channel><item><title>Example 2020 1080p WEB-DL</title><description>Size: 1.8 GB Seeds: 25 , Peers: 4 Hash: ${tdHash}</description></item></channel></rss>`
      };
    }
    if (value.startsWith('https://www.torrentdownloads.pro/rss.xml')) {
      assert.equal(new URL(value).searchParams.get('cid'), '4');
      return {
        ok: true,
        text: async () => `<rss><channel><item><title>- Example 2020 1080p</title><size>1900000000</size><seeders>15</seeders><info_hash>${tdsHash}</info_hash></item></channel></rss>`
      };
    }
    if (value.startsWith('https://www.limetorrents.fun/searchrss/')) {
      return {
        ok: true,
        text: async () => `<rss><channel>
          <item><title>Example 2020 1080p</title><category>Movies</category><size>1700000000</size><description>Seeds: 12 , Leechers 1</description><enclosure url="http://itorrents.org/torrent/${limeHash}.torrent" length="1700000000" type="application/x-bittorrent"/></item>
          <item><title>Example 2020 1080p</title><category>Applications</category><size>1700000000</size><description>Seeds: 99 , Leechers 1</description><enclosure url="http://itorrents.org/torrent/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.torrent" length="1700000000" type="application/x-bittorrent"/></item>
        </channel></rss>`
      };
    }
    throw Error(`URL inesperada: ${value}`);
  };

  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['yts', 'solid', 'bt4g', 'torrentdownload', 'torrentdownloads', 'limetorrents'],
    qualities: ['1080p'],
    languages: ['ingles', 'unknown'],
    sort: 'seeders',
    limit: 20
  });
  assert.deepEqual(streams.map(s => s.infoHash), [ytsHash, solidHash, tdHash, tdsHash, limeHash, bt4gHash]);
  const bt4gStream = streams.find(s => s.infoHash === bt4gHash);
  assert.doesNotMatch(bt4gStream.title, /👤/, 'BT4G no debe inventar seeders 0 cuando el RSS no los informa');
});

test('YourBittorrent, TorrentFunk y Torrentela resuelven con su API/HTML y descartan adultos y ruido', async () => {
  const ybtHash = 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111';
  const tfHash = 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222';
  const telaHash = 'cccc3333cccc3333cccc3333cccc3333cccc3333';

  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (value.startsWith('https://yourbittorrent.com/api/search.json')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('q'), 'Example 2020');
      assert.equal(parsed.searchParams.get('category'), 'movies');
      return response({
        status: 'ok',
        results: [
          { name: 'Example 2020 1080p WEB-DL', infohash: ybtHash, size_bytes: 2147483648, seeds: 321, category_id: 1, verified: true },
          { name: 'Example 2020 1080p XXX', infohash: 'ffff0000ffff0000ffff0000ffff0000ffff0000', seeds: 999, category_id: 7 },
          { name: 'Other Movie 2020 1080p', infohash: 'eeee0000eeee0000eeee0000eeee0000eeee0000', seeds: 500, category_id: 1 }
        ]
      });
    }
    if (value.startsWith('https://www.torrentfunk.com/api/search.json')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('category'), 'movies');
      return response({
        status: 'ok',
        results: [
          { name: 'Example 2020 720p BluRay', infohash: tfHash, size: '1.5 GB', seeds: 51, category_id: 1, verified: false },
          { name: 'Example 2020 720p Soundtrack', infohash: 'dddd0000dddd0000dddd0000dddd0000dddd0000', seeds: 900, category_id: 2 }
        ]
      });
    }
    if (value === 'https://torrentela.com/all/torrents/example/lang-all.html') {
      return {
        ok: true,
        text: async () => `<html><body><table>
          <tr><td><a href="https://torrentela.com/torrent/111/example-2020-1080p.html">Example 2020 1080p</a></td><td>12/05</td><td>2.4 GB</td><td>150</td><td>20</td><td>unknown</td><td><img src="https://c.t0r.store/lang/es.svg"></td></tr>
          <tr><td><a href="https://torrentela.com/torrent/222/example-2021-1080p.html">Example 2021 1080p</a></td><td>12/05</td><td>2.4 GB</td><td>900</td><td>20</td><td>unknown</td><td><img src="https://c.t0r.store/lang/en.svg"></td></tr>
        </table></body></html>`
      };
    }
    if (value === 'https://torrentela.com/torrent/111/example-2020-1080p.html') {
      return {
        ok: true,
        text: async () => `<html><body><h1>Example 2020 1080p</h1><p>${telaHash.toUpperCase()}</p><a href="magnet:?xt=urn:btih:${telaHash}&amp;dn=Example%202020%201080p&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet</a></body></html>`
      };
    }
    throw Error(`URL inesperada: ${value}`);
  };

  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['yourbittorrent', 'torrentfunk', 'torrentela'],
    qualities: ['1080p', '720p'],
    languages: ['ingles', 'espanol', 'unknown'],
    sort: 'seeders',
    limit: 10
  });
  assert.deepEqual(streams.map(s => s.infoHash), [ybtHash, telaHash, tfHash]);
  const torrentela = streams.find(s => s.infoHash === telaHash);
  assert.match(torrentela.title, /Torrentela|150/);
  assert.equal(streams.some(s => s.infoHash === 'ffff0000ffff0000ffff0000ffff0000ffff0000'), false, 'no debe incluir categoría adulta');
});

test('AniRena y ACG.RIP no confunden subtítulos con audio al leer .torrent', async () => {
  const { parseTorrent } = await import('../addon/torrent-file.js');
  const { makeTorrent } = await import('../scripts/torrent-fixture.mjs');
  const anirenaTorrent = makeTorrent({ name: '[Erai-raws] Black Clover 2nd Season - 10 [1080p CR WEBRip HEVC AAC][MultiSub][F7342F48].mkv', length: 731 * 1024 ** 2 });
  const acgripTorrent = makeTorrent({ name: '[LoliHouse] Romelia Senki - 10 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕].mkv', length: 487 * 1024 ** 2 });
  const anirenaHash = parseTorrent(anirenaTorrent).infoHash;
  const acgripHash = parseTorrent(acgripTorrent).infoHash;

  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Black Clover', releaseInfo: '2025' } });
    if (value.startsWith('https://www.anirena.com/rss')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('q'), 'Black Clover');
      // El feed real solo trae título y enlace a la ficha; ni hash ni seeders.
      return {
        ok: true,
        text: async () => `<rss><channel>
          <item><title>[Erai-raws] Black Clover 2nd Season - 09 [1080p][MultiSub]</title><link>https://www.anirena.com/torrent/01a22277-97ab-7236-b439-cea25b2cca56</link></item>
          <item><title>[Otro] Another Show - 10 [1080p]</title><link>https://www.anirena.com/torrent/01a10000-0000-0000-0000-000000000000</link></item>
          <item><title>[Erai-raws] Black Clover 2nd Season - 10 [1080p CR WEBRip HEVC AAC][MultiSub][F7342F48]</title><link>https://www.anirena.com/torrent/01a24888-5138-73a1-8fae-b60fd5e51fa0</link></item>
        </channel></rss>`
      };
    }
    if (value === 'https://www.anirena.com/torrents/01a24888-5138-73a1-8fae-b60fd5e51fa0.torrent') {
      return { ok: true, arrayBuffer: async () => anirenaTorrent.buffer.slice(anirenaTorrent.byteOffset, anirenaTorrent.byteOffset + anirenaTorrent.byteLength), headers: { get: () => null } };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  // MultiSub no identifica ni garantiza las pistas de audio o subtítulos concretos.
  const streams = await getStreams('series', 'tt123:2:10', fetcher, {
    providers: ['anirena'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, anirenaHash);
  assert.match(streams[0].title, /⚡ AniRena/);
  assert.doesNotMatch(streams[0].title, /👤|🔊/);
  for (const language of ['espanol', 'japones', 'chino', 'ingles']) {
    const filtered = await getStreams('series', 'tt123:2:10', fetcher, {
      providers: ['anirena'], qualities: ['1080p'], languages: [language], sort: 'seeders', limit: 10
    });
    assert.equal(filtered.length, 0, `no inferir audio ${language}`);
  }

  const acgFetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Romelia Senki', releaseInfo: '2026' } });
    if (value.startsWith('https://acg.rip/.xml')) {
      const parsed = new URL(value);
      assert.equal(parsed.searchParams.get('term'), 'Romelia Senki');
      return {
        ok: true,
        text: async () => `<rss><channel>
          <item><title>[LoliHouse] 罗梅莉亚战记 / Romelia Senki - 09 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]</title><link>https://acg.rip/t/368752</link></item>
          <item><title>[LoliHouse] 罗梅莉亚战记 / Romelia Senki - 10 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]</title><link>https://acg.rip/t/369339</link><size>510642435</size></item>
        </channel></rss>`
      };
    }
    if (value === 'https://acg.rip/t/369339.torrent') {
      return { ok: true, arrayBuffer: async () => acgripTorrent.buffer.slice(acgripTorrent.byteOffset, acgripTorrent.byteOffset + acgripTorrent.byteLength), headers: { get: () => null } };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  // El título del feed es solo chino salvo el nombre romaji: si no coincide, no debe aparecer nada.
  const none = await getStreams('series', 'tt123:1:10', acgFetcher, {
    providers: ['acgrip'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(none.length, 1);
  assert.equal(none[0].infoHash, acgripHash);
  assert.match(none[0].title, /⚡ ACG\.RIP/);
  assert.doesNotMatch(none[0].title, /🔊|🇨🇳 Chino/);
  assert.doesNotMatch(none[0].title, /👤/, 'ACG.RIP no publica seeders: no debe inventar un 0');
});

test('Youplex convierte infoHash y magnetUrl, preservando size, seeders y trackers', () => {
  const youplexTracker = 'udp://tracker.youplex.test:6969/announce';
  const items = parseYouplexTorrents({
    success: true,
    torrents: [
      {
        title: 'Example 2020 1080p WEB-DL',
        infoHash: hash,
        magnetUrl: `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(youplexTracker)}`,
        seeders: 23,
        rawSize: 1_500_000_000,
        indexer: 'Example Indexer'
      },
      { title: 'Missing hash 1080p', magnetUrl: 'https://example.test/file.torrent' }
    ]
  });
  assert.equal(items.length, 1, 'omite resultados sin hash BTIH utilizable');
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].source, 'Youplex');
  assert.equal(items[0].size, 1_500_000_000);
  assert.equal(items[0].seeders, 23);
  assert.ok(items[0].magnet.includes(`tr=${encodeURIComponent(youplexTracker)}`));
});

test('Youplex consulta películas por título/año y filtra resultados por título y año', async () => {
  const youplexTracker = 'udp://tracker.youplex.test:6969/announce';
  const validHash = 'a'.repeat(40);
  let requested = false;
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (url.startsWith('https://youplex.cc/api/torrents?')) {
      requested = true;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('q'), 'Example');
      assert.equal(parsed.searchParams.get('category'), 'movies');
      assert.equal(parsed.searchParams.get('year'), '2020');
      assert.equal(parsed.searchParams.get('limit'), '40');
      return response({
        success: true,
        total: 3,
        torrents: [
          {
            title: 'Example (2020) 1080p WEB-DL Latino',
            infoHash: validHash,
            magnetUrl: `magnet:?xt=urn:btih:${validHash}&tr=${encodeURIComponent(youplexTracker)}`,
            seeders: 41,
            rawSize: 2_147_483_648
          },
          { title: 'Example (2019) 1080p WEB-DL', infoHash: 'b'.repeat(40), seeders: 90 },
          { title: 'Another Film (2020) 1080p WEB-DL', infoHash: 'c'.repeat(40), seeders: 70 }
        ]
      });
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['youplex'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10
  });
  assert.equal(requested, true);
  assert.equal(streams.length, 1, 'rechaza años y títulos que no coinciden con la ficha');
  assert.equal(streams[0].infoHash, validHash);
  assert.match(streams[0].title, /⚡ Youplex/);
  assert.match(streams[0].title, /👤 41/);
  assert.ok(streams[0].sources.includes(`tracker:${youplexTracker}`));
});

test('Youplex no trata una respuesta success=false como búsqueda vacía', async () => {
  const diagnostics = { errors: [] };
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (url.startsWith('https://youplex.cc/api/torrents?')) {
      return response({ success: false, torrents: [] });
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['youplex'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10
  }, diagnostics);
  assert.deepEqual(streams, []);
  assert.equal(diagnostics.successes, 0);
  assert.deepEqual(diagnostics.errors, [{ source: 'youplex', code: 'INVALID_RESPONSE' }]);
});

test('Youplex consulta TV con temporada/episodio y descarta episodios adyacentes y packs', async () => {
  const validHash = 'd'.repeat(40);
  let requested = false;
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example Show', year: 2021 } });
    if (url.startsWith('https://youplex.cc/api/torrents?')) {
      requested = true;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('q'), 'Example Show');
      assert.equal(parsed.searchParams.get('category'), 'tv');
      assert.equal(parsed.searchParams.get('year'), '2021');
      assert.equal(parsed.searchParams.get('season'), '1');
      assert.equal(parsed.searchParams.get('episode'), '2');
      assert.equal(parsed.searchParams.get('ep'), '2');
      return response({
        success: true,
        torrents: [
          { title: 'Example Show S01E02 1080p WEB-DL', infoHash: validHash, seeders: 12, size: '1.5 GB' },
          { title: 'Example Show S01E01 1080p WEB-DL', infoHash: 'e'.repeat(40), seeders: 99 },
          { title: 'Example Show S02E02 1080p WEB-DL', infoHash: 'f'.repeat(40), seeders: 98 },
          { title: 'Example Show S01E02-E03 1080p WEB-DL', infoHash: '1'.repeat(40), seeders: 97 }
        ]
      });
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt124:1:2', fetcher, {
    providers: ['youplex'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10
  });
  assert.equal(requested, true);
  assert.equal(streams.length, 1, 'solo devuelve el episodio solicitado, no un episodio vecino ni un pack');
  assert.equal(streams[0].infoHash, validHash);
  assert.match(streams[0].title, /⚡ Youplex/);
  assert.match(streams[0].title, /1\.50 GB/);
});

test('Tsukihime exige metadata anime, torrent completado/no adulto y archivos verificables', () => {
  const episode = overrides => ({
    id: 12,
    state: 'completed',
    main_source: 1,
    name: '[Group] Example Anime S01E02 1080p WEB-DL.mkv',
    btih: hash,
    is_adult: 0,
    totalsize: 1_500_000_000,
    filecount: 1,
    episode_no: 2,
    audiolangs: ['ja', 'en'],
    sublangs: ['es-419', 'en'],
    anime: { id: 55, title: 'Example Anime', english_title: 'Example Anime' },
    ...overrides
  });
  const detail = overrides => ({
    id: 12,
    state: 'completed',
    main_source: 1,
    btih: hash,
    is_adult: 0,
    totalsize: 1_500_000_000,
    filecount: 1,
    audiolangs: ['ja', 'en'],
    anime: { id: 55, title: 'Example Anime', english_title: 'Example Anime', is_movie: 0, release_year: 2024 },
    files: [{ state: 'completed', filename: '[Group] Example Anime S01E02 1080p WEB-DL.mkv', size: 1_500_000_000 }],
    ...overrides
  });
  const results = [
    episode({ animetosho: true }),
    episode({ id: 13, btih: 'a'.repeat(40), is_adult: 1 }),
    episode({ id: 14, btih: 'b'.repeat(40), state: 'skipped' }),
    episode({ id: 15, btih: 'c'.repeat(40), main_source: 2 }),
    episode({ id: 16, btih: 'd'.repeat(40), filecount: 28, episode_no: null, name: 'Example Anime S01 v2' }),
    episode({ id: 17, btih: 'e'.repeat(40), anime: { id: 99, title: 'Unrelated Anime', english_title: null } })
  ];
  const items = parseTsukihimeResults({ results }, { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2, [detail()]);
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].source, 'Tsukihime · AnimeTosho');
  assert.equal(items[0].size, 1_500_000_000);
  assert.equal(items[0].languages, '[Japanese] [English]', 'solo usa audiolangs; es-419 está en sublangs y no cuenta como doblaje');
  const southAsian = parseTsukihimeResults(
    { results: [episode({ audiolangs: ['hi', 'ta'] })] },
    { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2,
    [detail({ audiolangs: ['hi', 'ta'] })]
  );
  assert.equal(southAsian[0].languages, '[Hindi] [Tamil]');
  assert.doesNotMatch(items[0].magnet, /Sukebei/i);
  assert.deepEqual(parseTsukihimeResults({ results: [episode()] }, { name: 'Example Anime', genres: ['Drama'] }, 'series', 1, 2, [detail()]), []);
  assert.deepEqual(parseTsukihimeResults({ results: [episode()] }, { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2, []), [], 'sin detalle de archivos no se devuelve ni siquiera un torrent de episodio individual');
  assert.deepEqual(parseTsukihimeResults({ results: [episode()] }, { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2, [detail({ is_adult: 1 })]), [], 'vuelve a verificar el indicador adulto en el detalle');
  assert.deepEqual(parseTsukihimeResults({ results: [episode()] }, { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2, [detail({ anime: { id: 55, title: 'Example Anime', english_title: 'Example Anime', is_movie: 1 } })]), [], 'una ficha de película no pasa como serie');
  assert.deepEqual(parseTsukihimeResults({ results: [episode()] }, { name: 'Example Anime', genres: ['Animation'] }, 'series', 1, 2, [detail({ filecount: 2 })]), [], 'rechaza listas de archivos incompletas o inconsistentes');
  const japanese = episode({
    id: 18, btih: 'f'.repeat(40), name: '葬送のフリーレン S01E02 1080p.mkv',
    anime: { id: 19, title: '葬送のフリーレン', english_title: '' }
  });
  const japaneseDetail = detail({
    id: 18, btih: 'f'.repeat(40),
    anime: { id: 19, title: '葬送のフリーレン', english_title: '', is_movie: 0, release_year: 2023 },
    files: [{ state: 'completed', filename: '葬送のフリーレン S01E02 1080p.mkv', size: 1_500_000_000 }]
  });
  assert.equal(parseTsukihimeResults({ results: [japanese] }, { name: '葬送のフリーレン', genres: ['Animation'] }, 'series', 1, 2, [japaneseDetail]).length, 1, 'admite títulos anime en japonés');
});

test('Tsukihime verifica el episodio y fileIdx en detalles, acepta solo packs con archivo coincidente y etiqueta solo audio', async () => {
  const makeSearch = overrides => ({
    state: 'completed',
    main_source: 1,
    name: '[Group] Example Anime S01E02 1080p WEB-DL.mkv',
    btih: 'a'.repeat(40),
    is_adult: 0,
    totalsize: 1_500_000_000,
    filecount: 1,
    episode_no: 2,
    audiolangs: ['ja', 'en'],
    sublangs: ['es-419'],
    anime: { id: 55, title: 'Example Anime', english_title: 'Example Anime' },
    ...overrides
  });
  const searchResults = [
    makeSearch({ id: 12, main_source: 3, animetosho: true, seeders: 12 }),
    makeSearch({ id: 13, btih: 'b'.repeat(40), name: '[Group] Example Anime S01E01 1080p WEB-DL.mkv', episode_no: 1 }),
    makeSearch({ id: 14, btih: 'c'.repeat(40), name: '[Group] Example Anime S01 v2 1080p WEB-DL', filecount: 3, episode_no: null, audiolangs: ['ja'], totalsize: 8_000_000_000, seeders: 5 }),
    makeSearch({ id: 15, btih: 'd'.repeat(40), seeders: 50 }),
    makeSearch({ id: 16, btih: 'e'.repeat(40), name: '[Group] Example Anime S01 v2 1080p WEB-DL', filecount: 2, episode_no: null, totalsize: 4_000_000_000, seeders: 60 })
  ];
  const makeDetail = (entry, overrides = {}) => ({
    id: entry.id,
    state: 'completed',
    main_source: entry.main_source,
    animetosho: entry.animetosho,
    btih: entry.btih,
    is_adult: entry.is_adult,
    totalsize: entry.totalsize,
    filecount: entry.filecount,
    audiolangs: entry.audiolangs,
    anime: { id: 55, title: 'Example Anime', english_title: 'Example Anime', is_movie: 0, release_year: 2024 },
    files: [{ state: 'completed', filename: entry.name, size: entry.totalsize }],
    ...overrides
  });
  const detailResults = {
    12: makeDetail(searchResults[0]),
    13: makeDetail(searchResults[1]),
    14: makeDetail(searchResults[2], {
      files: [
        { state: 'completed', filename: '[Group] Example Anime S01 v2/Example Anime S01E01.mkv', size: 650_000_000 },
        { state: 'completed', filename: '[Group] Example Anime S01 v2/Example Anime S01E02.mkv', size: 700_000_000 },
        { state: 'completed', filename: '[Group] Example Anime S01 v2/readme.nfo', size: 2000 }
      ]
    }),
    15: makeDetail(searchResults[3], { is_adult: 1 }),
    16: makeDetail(searchResults[4], {
      files: [
        { state: 'completed', filename: '[Group] Example Anime S01 v2/Example Anime S01E01.mkv', size: 650_000_000 },
        { state: 'completed', filename: '[Group] Example Anime S01 v2/Example Anime S01E03.mkv', size: 700_000_000 }
      ]
    })
  };
  let requested = false;
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example Anime', year: 2024, genres: ['Animation'] } });
    if (url.startsWith('https://api.tsukihime.org/v1/search/torrents?')) {
      requested = true;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('q'), 'Example Anime');
      assert.equal(parsed.searchParams.get('limit'), '100');
      assert.equal(parsed.searchParams.get('offset'), '0');
      assert.equal(parsed.searchParams.get('is_adult'), '0');
      return response({ total: searchResults.length, start: 0, limit: 100, error: false, results: searchResults });
    }
    const detailMatch = /^https:\/\/api\.tsukihime\.org\/v1\/torrents\/(\d+)$/.exec(url);
    if (detailMatch) return response(detailResults[detailMatch[1]]);
    throw Error(`URL inesperada: ${url}`);
  };
  const config = { providers: ['tsukihime'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10 };
  const streams = await getStreams('series', 'tt123:1:2', fetcher, config);
  assert.equal(requested, true);
  assert.equal(streams.length, 2, 'descarta el episodio vecino y el detalle marcado adulto');
  assert.equal(streams[0].infoHash, 'a'.repeat(40));
  assert.equal(streams[0].fileIdx, undefined, 'el release individual no necesita selección de archivo');
  assert.match(streams[0].title, /Tsukihime · AnimeTosho/);
  assert.equal(streams[1].infoHash, 'c'.repeat(40));
  assert.equal(streams[1].fileIdx, 1, 'solo se ofrece el archivo S01E02 del pack');
  assert.match(streams[1].title, /pack 7\.45 GB/);
  assert.match(streams[0].title, /🇯🇵 Japonés/);
  assert.match(streams[0].title, /🇬🇧 Inglés/);
  assert.doesNotMatch(streams[0].title, /🇲🇽 Latino/, 'no interpreta los subtítulos es-419 como audio latino');
  const latinoOnly = await getStreams('series', 'tt123:1:2', fetcher, { ...config, languages: ['latino'] });
  assert.deepEqual(latinoOnly, []);
});

test('Tsukihime solo busca películas animadas y exige que la película coincida con el anime y año', () => {
  const movie = {
    id: 41,
    state: 'completed', main_source: 1, name: '[Group] Your Name (2016) 1080p WEB-DL.mkv',
    btih: 'a'.repeat(40), is_adult: 0, totalsize: 1_500_000_000, filecount: 1, episode_no: 1,
    audiolangs: ['ja', 'en'],
    anime: { id: 4068, title: 'Kimi no Na wa.', english_title: 'Your Name.' }
  };
  const movieDetail = {
    id: 41, state: 'completed', main_source: 1, btih: 'a'.repeat(40), is_adult: 0,
    totalsize: 1_500_000_000, filecount: 1, audiolangs: ['ja', 'en'],
    anime: { id: 4068, title: 'Kimi no Na wa.', english_title: 'Your Name.', is_movie: 1, release_year: 2016 },
    files: [{ state: 'completed', filename: '[Group] Your Name (2016) 1080p WEB-DL.mkv', size: 1_500_000_000 }]
  };
  const animeMovieMeta = { name: 'Your Name', year: 2016, genres: ['Animation', 'Drama'] };
  const items = parseTsukihimeResults({ results: [movie] }, animeMovieMeta, 'movie', 0, 0, [movieDetail]);
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, 'a'.repeat(40));
  assert.match(items[0].source, /Tsukihime/);
  assert.deepEqual(parseTsukihimeResults({ results: [movie] }, { ...animeMovieMeta, genres: ['Drama'] }, 'movie', 0, 0, [movieDetail]), []);
  assert.deepEqual(parseTsukihimeResults({ results: [{ ...movie, anime: { id: 99, title: 'Suntory Minami Alps no Tennen Mizu', english_title: null } }] }, animeMovieMeta, 'movie', 0, 0, [movieDetail]), []);
  assert.deepEqual(parseTsukihimeResults({ results: [movie] }, animeMovieMeta, 'movie', 0, 0, [{ ...movieDetail, anime: { ...movieDetail.anime, is_movie: 0 } }]), []);
  assert.deepEqual(parseTsukihimeResults({ results: [movie] }, animeMovieMeta, 'movie', 0, 0, [{ ...movieDetail, anime: { ...movieDetail.anime, release_year: 2020 } }]), []);
});

test('Tsukihime no consulta películas ni series que Cinemeta no marca como anime/animación', async () => {
  let tsukihimeRequested = false;
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Ordinary Drama', year: 2020, genres: ['Drama'] } });
    tsukihimeRequested = true;
    throw Error(`No debe consultar Tsukihime para metadata no anime: ${url}`);
  };
  const config = { providers: ['tsukihime'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10 };
  assert.deepEqual(await getStreams('movie', 'tt123', fetcher, config), []);
  assert.deepEqual(await getStreams('series', 'tt123:1:1', fetcher, config), []);
  assert.equal(tsukihimeRequested, false);
});

test('AnimeGarden busca por título y convierte su magnet directo más trackers en un stream', async () => {
  const gardenTracker = 'udp://tracker.cn.nyaa.net:6969/announce';
  const gardenBase32 = 'MOBRHHCTHNIVGFGHXNNGSM6MYSEZ6CBF';
  let requested = false;
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example Anime', releaseInfo: '2026' } });
    if (url.startsWith('https://api.animes.garden/resources?')) {
      requested = true;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('search'), 'Example Anime');
      assert.equal(parsed.searchParams.get('type'), '动画');
      assert.equal(parsed.searchParams.get('pageSize'), '100');
      assert.equal(parsed.searchParams.get('tracker'), 'true');
      return response({
        status: 'OK',
        resources: [
          {
            provider: 'dmhy',
            title: '[Fansub] 例子动画 / Example Anime - 10 [1080p][简繁内嵌]',
            magnet: `magnet:?xt=urn:btih:${gardenBase32}`,
            tracker: `&dn=&tr=${encodeURIComponent(gardenTracker)}`,
            size: 700_000_000
          },
          {
            provider: 'dmhy',
            title: '[Fansub] 例子动画 / Example Anime - 09 [1080p][简繁内嵌]',
            magnet: 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            tracker: `&tr=${encodeURIComponent(gardenTracker)}`,
            size: 700_000_000
          }
        ]
      });
    }
    throw Error(`URL inesperada: ${url}`);
  };

  const streams = await getStreams('series', 'tt123:1:10', fetcher, {
    providers: ['animegarden'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10
  });
  assert.equal(requested, true);
  assert.equal(streams.length, 1, 'debe descartar el episodio 09');
  assert.equal(streams[0].infoHash, '6383139c533b515314c7bb5a6933ccc4899f0825', 'el BTIH base32 del magnet se convierte a infoHash hexadecimal');
  assert.match(streams[0].title, /AnimeGarden · DMHY/);
  assert.ok(streams[0].sources.includes(`tracker:${gardenTracker}`), 'conserva el tracker devuelto para ese magnet');
  assert.doesNotMatch(streams[0].title, /👤/, 'la API no publica seeders; no se inventa el recuento');
});

test('AnimeGarden consulta subject solo cuando la metadata incluye un ID Bangumi numérico', async () => {
  const fetcher = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('cinemeta')) return response({ meta: { name: 'Example Anime', bangumi_id: '123456' } });
    if (url.startsWith('https://api.animes.garden/resources?')) {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('subject'), '123456');
      assert.equal(parsed.searchParams.has('search'), false);
      return response({
        status: 'OK',
        resources: [{
          provider: 'moe',
          title: '[Fansub] Example Anime - 10 [1080p]',
          magnet: `magnet:?xt=urn:btih:${hash}`,
          size: 700_000_000
        }]
      });
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt124:1:10', fetcher, {
    providers: ['animegarden'], qualities: ['1080p'], languages: allLanguages, sort: 'seeders', limit: 10
  });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, hash);
});

test('AniRena/ACG.RIP aceptan numeración sin temporada sin abrir la puerta a la numeración absoluta', async () => {
  const { animeReleaseMatches } = await import('../addon/index.js');
  assert.equal(animeReleaseMatches('Romelia Senki', '[LoliHouse] 罗梅莉亚战记 / Romelia Senki - 10 [WebRip 1080p]', 'series', 1, 10), true);
  assert.equal(animeReleaseMatches('Romelia Senki', '[LoliHouse] 罗梅莉亚战记 / Romelia Senki - 09 [WebRip 1080p]', 'series', 1, 10), false);
  assert.equal(animeReleaseMatches('Black Clover', '[Erai-raws] Black Clover 2nd Season - 10 [1080p][MultiSub]', 'series', 2, 10), true);
  assert.equal(animeReleaseMatches('Black Clover', '[Erai-raws] Black Clover 2nd Season - 10 [1080p][MultiSub]', 'series', 3, 10), false);
  // La numeración absoluta sigue vetada, igual que en `matches`.
  assert.equal(animeReleaseMatches('One Piece', '[NanakoRaws] One Piece - 999 (BS8 TV 1080p HEVC AAC).mkv', 'series', 1, 999), false);
  assert.equal(matches('Example', 'Example 2020 1080p', 'movie', 0, 0, 2021), false);
});

test('TheRARBG conmuta al espejo TorrentGalaxy cuando el dominio primario falla', async () => {
  const tgxHash = 'abababababababababababababababababababab';
  const fetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (value.startsWith('https://therarbg.com/')) return { ok: false, status: 502 };
    if (value.startsWith('https://torrentgalaxy.info/api/torznab')) {
      return {
        ok: true,
        text: async () => `<rss><channel><item><title>Example 2020 1080p</title><size>2147483648</size><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${tgxHash}"/><torznab:attr name="seeders" value="31"/><torznab:attr name="infohash" value="${tgxHash}"/></item></channel></rss>`
      };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, { providers: ['therarbg'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 });
  assert.deepEqual(streams.map(s => s.infoHash), [tgxHash]);
});

test('RuTor, AnimeTosho y SubsPlease resuelven películas y episodios con etiquetas de idioma reales', async () => {
  const rutorHash = '7777777777777777777777777777777777777777';
  const toshoHash = '8888888888888888888888888888888888888888';
  const subsPleaseHash = '9999999999999999999999999999999999999999';

  const movieFetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (value === 'https://rutor.info/search/0/0/010/2/tt123') {
      return {
        ok: true,
        text: async () => `<html><body><table id="index"><tr><td>01 Янв 20</td><td><a href="magnet:?xt=urn:btih:${rutorHash}&amp;dn=rutor">M</a><a href="/torrent/10/ex">Пример / Example (2020) BDRip 1080p | D, A</a></td><td>4.50\u00a0GB</td><td><span class="green">&nbsp;33</span></td></tr></table></body></html>`
      };
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const ruStreams = await getStreams('movie', 'tt123', movieFetcher, { providers: ['rutor'], qualities: ['1080p'], languages: ['ruso'], sort: 'seeders', limit: 10 });
  assert.equal(ruStreams.length, 1);
  assert.equal(ruStreams[0].infoHash, rutorHash);
  assert.match(ruStreams[0].title, /🇷🇺 Ruso/);
  assert.match(ruStreams[0].title, /🇬🇧 Inglés/);

  const animeFetcher = async url => {
    const value = String(url);
    if (value.includes('cinemeta')) return response({ meta: { name: 'Solo Leveling', releaseInfo: '2024–' } });
    if (value.startsWith('https://feed.animetosho.net/json')) {
      return response([
        {
          is_seadex: true,
          info_hash: toshoHash,
          magnet_uri: `magnet:?xt=urn:btih:${toshoHash}&dn=%5BVARYG%5D%20Solo%20Leveling%20S01E02%201080p%20%7BTags%3AL0%3BA%3Dja%2Ces419%3B%7D`,
          title: '[VARYG] Solo Leveling S01E02 1080p',
          num_files: 1,
          seeders: 45,
          total_size: 1500000000
        },
        {
          info_hash: 'cccccccccccccccccccccccccccccccccccccccc',
          title: '[Batch] Solo Leveling S01E02 1080p Pack',
          num_files: 12,
          seeders: 90,
          total_size: 15000000000
        }
      ]);
    }
    if (value.startsWith('https://subsplease.org/api/')) {
      assert.equal(new URL(value).searchParams.get('s'), 'Solo Leveling 02');
      return response({
        'Solo Leveling - 01-12': { show: 'Solo Leveling', episode: '01-12', downloads: [{ res: '1080', magnet: 'magnet:?xt=urn:btih:dddddddddddddddddddddddddddddddddddddddd' }] },
        'Solo Leveling - 02': { show: 'Solo Leveling', episode: '02', downloads: [{ res: '1080', magnet: `magnet:?xt=urn:btih:${subsPleaseHash}&xl=1420000000` }] }
      });
    }
    throw Error(`URL inesperada: ${value}`);
  };
  const animeStreams = await getStreams('series', 'tt21209876:1:2', animeFetcher, {
    providers: ['animetosho', 'subsplease'],
    qualities: ['1080p'],
    languages: ['latino', 'japones'],
    sort: 'seeders',
    limit: 10
  });
  assert.deepEqual(animeStreams.map(s => s.infoHash), [toshoHash, subsPleaseHash]);
  assert.match(animeStreams[0].title, /AnimeTosho ★/);
  assert.match(animeStreams[0].title, /🇲🇽 Latino/);
  assert.match(animeStreams[1].title, /SubsPlease/);
  assert.match(animeStreams[1].title, /🇯🇵 Japonés/);
});

test('Bitsearch usa categoría correcta y filtra idioma, año y episodio', async () => {
  const fetcher = async url => {
    const u = new URL(String(url));
    if (u.hostname.includes('cinemeta')) return response({ meta: { name: 'Example', releaseInfo: '2020' } });
    if (u.hostname === 'bitsearch.eu') {
      assert.equal(u.searchParams.get('category'), '3');
      return response({ success: true, results: [
        { title: 'Example S01E02 Latino 1080p', infohash: hash, seeders: 7, size: 123456 },
        { title: 'Example S01E03 Latino 1080p', infohash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 99 },
        { title: 'Example S01E02 English 1080p', infohash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seeders: 10 },
        { title: 'Example S01E02 Latino 1080p', infohash: 'malformed' }
      ] });
    }
    throw Error('unexpected');
  };
  const streams = await getStreams('series', 'tt123:1:2', fetcher, { providers: ['bitsearch'], languages: ['latino'], qualities: ['1080p'], sort: 'seeders', limit: 10 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, hash);
  assert.match(streams[0].title, /Bitsearch/);
});


test('limitador permite reintentar tras vencer la ventana configurable', async () => {
  const gate = createRequestGate({ ttlMs: 1, emptyTtlMs: 1, hourlyCap: 1, windowMs: 30 });
  let calls = 0;
  const task = async () => { calls++; return ['ok']; };
  assert.deepEqual(await gate('a', task), ['ok']);
  assert.deepEqual(await gate('b', task), []);
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.deepEqual(await gate('b', task), ['ok']);
  assert.equal(calls, 2);
});
