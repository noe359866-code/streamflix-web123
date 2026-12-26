import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, getStreams, parseTorrent, selectVideoFile, animeReleaseMatches } from '../addon/index.js';
import { queryYts } from '../addon/providers/general.js';
import { queryShowRss } from '../addon/showrss.js';
import { makeTorrent, bencode } from '../scripts/torrent-fixture.mjs';

const metadata = { name: 'Example & Story', year: 2020, genres: ['Animation'] };
const torrentProviders = defaults.providers.filter(p => !['archive', 'loc', 'nasa', 'europeana'].includes(p));
const sampleType = provider => ['eztv', 'subsplease', 'showrss'].includes(provider) ? 'series' : 'movie';
const sampleId = type => type === 'series' ? 'tt123:1:2' : 'tt123';
const routeContracts = {
  torrentsdb: ['torrentsdb.com', '/stream/movie/tt123.json', {}],
  freeclaw: ['freeclaw.duckbuck812.workers.dev', '/stream/movie/tt123.json', {}],
  magnetio: ['magnetio.peterdsp.dev', '/sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|languages=es|subtitleLanguages=es/stream/movie/tt123.json', {}],
  latinobox: ['latinobox.daleplay.biz', '/c/eyJ1c2VyS2V5IjoidXNyX3AycF8wOTJlMzAwOWM3MjdkZWE2NTViIiwidG9yYm94QXBpS2V5IjoiIiwicmVzb2x1dGlvbnMiOlsiMjE2MHAiLCIxMDgwcCIsIjcyMHAiLCI0ODBwIl0sIm1heFNpemVHQiI6MTIwLCJhbGxvd0NhbSI6ZmFsc2UsIm9ubHlDYWNoZWQiOmZhbHNlLCJsYW5nTW9kZSI6ImNhc2NhZGVfbGF0aW5vIn0/stream/movie/tt123.json', {}],
  knaben: ['api.knaben.org', '/v1', {}, 'POST'],
  blackhole: ['theblackholebay.lol', '/api/search', { q: metadata.name, category: '200' }],
  torrentscsv: ['torrents-csv.com', '/service/search', { q: metadata.name, size: '100' }],
  apibay: ['apibay.org', '/q.php', { q: metadata.name, cat: '200' }],
  yts: ['movies-api.accel.li', '/api/v2/list_movies.json', { query_term: 'tt123' }],
  solid: ['solidtorrents.eu', '/api/v1/search', { q: 'Example Story 2020', sort: 'seeders' }],
  bitsearch: ['bitsearch.eu', '/api/v1/search', { q: 'Example Story 2020', category: '2', limit: '100' }],
  yggmy: ['www.yggtorrent.rest', '/recherche/Example & Story', {}],
  eztv: ['eztvx.to', '/api/get-torrents', { imdb_id: '123', limit: '100', page: '1' }],
  therarbg: ['therarbg.com', '/api/torznab', { t: 'movie', imdbid: 'tt123' }],
  bt4g: ['bt4gprx.com', '/search', { q: 'Example Story 2020', category: 'movie', page: 'rss' }],
  trove: ['trovesearch.org', '/search', { q: 'Example Story 2020', type: 'magnet' }],
  kickass: ['kkat.net', '/usearch/Example Story 2020/', { field: 'seeders', sorder: 'desc' }],
  '1337x': ['1337x.to', '/search/Example Story 2020/1/', {}],
  tpbrun: ['tpb.run', '/search', { q: 'Example Story 2020', cat: '200' }],
  btsow: ['btsow.yachts', '/search/Example Story 2020', {}],
  torrentkitty: ['www.torrentkitty.cam', '/search/Example Story 2020/', {}],
  mikan: ['mikanani.me', '/Home/Search', { searchstr: 'Example Story' }],
  torrentgalaxy: ['torrentgalaxy.online', '/api/rss/search/', { q: 'Example Story 2020' }],
  extratorrent: ['extratorrent.st', '/search/', { srt: 'added', order: 'desc', search: 'Example.Story.2020', new: '1', x: '0', y: '0' }],
  hdrtorrent: ['hdrtorrents.net', '/index.php', { busca: 'Example Story' }],
  torrenttip: ['torrenttip256.top', '/search', { q: 'Example Story 2020', sort: 'time', page: '1' }],
  bangumimoe: ['bangumi.moe', '/api/v2/torrent/search', {}, 'POST'],
  anilibria: ['aniliberty.top', '/api/v1/app/search/releases', { query: 'Example Story' }],
  anibt: ['anibt.net', '/rss/magnets.xml', { q: 'Example Story' }],
  shanaproject: ['www.shanaproject.com', '/search/', { title: 'Example Story', subber: '' }],
  seadex: ['seadex.moe', '/api/collections/torrents/records', { perPage: '50', skipTotal: '1' }],
  zamundalife: ['zamunda.life', '/api/torrents', { q: 'Example Story 2020' }],
  filemood: ['filemood.com', '/result', { q: 'Example Story 2020 in:title' }],
  sktorrent: ['sktorrent.eu', '/torrent/torrents_v2.php', { search: 'Example Story 2020', category: '0', active: '1', order: 'seeders', by: 'DESC' }],
  btdirectory: ['www.btmulu.cyou', '/en/search.html', { name: 'Example Story 2020' }],
  bigfangroup: ['bigfangroup.org', '/browse.php', { ajax: '1', search: 'Example Story 2020', cat: '0', incldead: '0' }],
  comando: ['comando1.com', '/', { s: 'Example Story' }],
  bt1lou: ['www.1lou.me', '/search-_Example_20Story_202020.htm', {}],
  nnmclub: ['nnmclub.to', '/forum/tracker.php', {}, 'POST'],
  torrentdownload: ['www.torrentdownload.info', '/feed', { q: 'Example Story 2020' }],
  torrentdownloads: ['www.torrentdownloads.pro', '/rss.xml', { type: 'search', cid: '4', search: 'Example Story 2020' }],
  limetorrents: ['www.limetorrents.fun', '/searchrss/Example Story 2020/', {}],
  yourbittorrent: ['yourbittorrent.com', '/api/search.json', { q: 'Example Story 2020', category: 'movies', sort: 'seeds', order: 'desc', limit: '50' }],
  torrentfunk: ['www.torrentfunk.com', '/api/search.json', { q: 'Example Story 2020', category: 'movies', sort: 'seeds' }],
  torrentela: ['torrentela.com', '/all/torrents/example-story/lang-all.html', {}],
  rutor: ['rutor.info', '/search/0/0/010/2/tt123', {}],
  nyaa: ['nyaa.si', '/', { page: 'rss', q: 'Example Story', c: '0_0', f: '0' }],
  nekobt: ['nekobt.to', '/api/torznab/api', { t: 'search', batch: 'false', q: 'Example Story' }],
  animetosho: ['feed.animetosho.net', '/json', { q: 'Example Story' }],
  subsplease: ['subsplease.org', '/api/', { f: 'search', tz: 'UTC', s: 'Example Story 02' }],
  tokyotosho: ['www.tokyotosho.info', '/rss.php', { filter: '1,7,8,10', magnet: '1', terms: 'Example Story' }],
  anirena: ['www.anirena.com', '/rss', { q: 'Example Story' }],
  acgrip: ['acg.rip', '/.xml', { term: 'Example Story' }],
  acgnx: ['www.acgnx.se', '/rss.xml', { keyword: 'Example Story' }],
  dmhy: ['share.dmhy.org', '/topics/rss/rss.xml', { keyword: 'Example Story', sort_id: '2', team_id: '0', order: 'date-desc' }],
  animegarden: ['api.animes.garden', '/resources', { search: metadata.name, type: '动画', pageSize: '100', tracker: 'true' }],
  tsukihime: ['api.tsukihime.org', '/v1/search/torrents', { q: 'Example Story 2020', is_adult: '0', limit: '100' }],
  frozenlayer: ['www.frozen-layer.com', '/buscar/descargas/anime/Example Story', { search: 'Buscar' }],
  youplex: ['youplex.cc', '/api/torrents', { q: metadata.name, year: '2020', category: 'movies' }],
  torrent9: ['www7.torrent9.to', '/search_torrent/Example-Story-2020.html', {}],
  uindex: ['uindex.org', '/search.php', { search: 'Example Story 2020', c: '0' }],
  torrentsome: ['torrentsome276.com', '/search/index', { keywords: 'Example Story 2020', search_type: '0', order: 'time', page: '1' }],
  torlock: ['www.torlock.com', '/movie/torrents/example-story-2020.html', {}],
  rargb: ['rargb.to', '/search/', { search: 'Example Story 2020', 'category[]': 'movies' }],
  showrss: ['showrss.info', '/other/all.rss', {}],
  mejortorrent: ['www48.mejortorrent.eu', '/busqueda/page/1/', { q: metadata.name }],
  divxtotal: ['divxtotal.foo', '/', { s: metadata.name }],
  elitetorrent: ['www.elitetorrent.wf', '/', { s: 'Example Story' }],
  hacktorrent: ['hacktorrent.cc', '/wp-json/wpreact/v1/search', { query: metadata.name }],
  pelispanda: ['pelispanda.org', '/wp-json/wpreact/v1/search', { query: metadata.name }],
  pasateatorrent: ['pasateatorrent.org', '/wp-json/wp/v2/pages', { search: 'Example Story', per_page: '10', _fields: 'id,slug,link,title,content' }],
  cinecalidad: ['www.cinecalidad.my', '/wp-json/wp/v2/posts', { search: 'Example Story', per_page: '10', _fields: 'id,slug,link,title,content' }]
};

// No se consulta ninguna web real: el contrato es la petición que construiría el adaptador.
test('los 72 adaptadores construyen su ruta/método/parámetros y no ocultan HTTP 503', async t => {
  assert.deepEqual(Object.keys(routeContracts).sort(), [...torrentProviders].sort());
  for (const provider of torrentProviders) await t.test(provider, async () => {
    const calls = [];
    const fetcher = async (raw, options) => {
      const url = new URL(raw);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: metadata });
      if (url.hostname !== 'www.imdb.com') calls.push({ url, options });
      return new Response('', { status: 503 });
    };
    const diagnostics = { errors: [] };
    const type = sampleType(provider);
    assert.deepEqual(await getStreams(type, sampleId(type), fetcher, { providers: [provider] }, diagnostics), []);
    assert.equal(diagnostics.successes, 0);
    assert.deepEqual(diagnostics.errors, [{ source: provider, code: 'UPSTREAM_UNAVAILABLE' }]);
    assert.ok(calls.length > 0, 'debe haber intentado consultar la fuente');
    const [host, path, params, method = 'GET'] = routeContracts[provider];
    const { url, options } = calls[0];
    assert.equal(url.protocol, 'https:', provider);
    assert.equal(url.hostname, host);
    assert.equal(decodeURIComponent(url.pathname), path);
    assert.equal(options.method, method);
    for (const [key, value] of Object.entries(params)) assert.equal(url.searchParams.get(key), value, key);
    assert.ok(options.signal instanceof AbortSignal);
    if (provider === 'knaben') {
      const body = JSON.parse(options.body);
      assert.equal(body.query, metadata.name);
      assert.equal(body.hide_unsafe, true);
      assert.equal(new Headers(options.headers).get('content-type'), 'application/json');
    }
    if (provider === 'bangumimoe') {
      const body = JSON.parse(options.body);
      assert.equal(body.query, 'Example Story');
      assert.equal(new Headers(options.headers).get('content-type'), 'application/json');
    }
    if (provider === 'nnmclub') {
      assert.match(String(options.body), /(?:^|&)nm=Example\+Story\+2020(?:&|$)/);
      assert.match(String(options.body), /(?:^|&)sds=4(?:&|$)/);
      assert.equal(new Headers(options.headers).get('content-type'), 'application/x-www-form-urlencoded');
    }
  });
});

test('HTTP 429 y HTML de mantenimiento se notifican; no se confunden con listas vacías', async () => {
  for (const provider of torrentProviders) {
    for (const status of [429, 200]) {
      const diagnostics = { errors: [] };
      const fetcher = async raw => new URL(raw).hostname === 'v3-cinemeta.strem.io'
        ? Response.json({ meta: metadata }) : new Response('<html><h1>Maintenance</h1></html>', { status });
      const type = sampleType(provider);
      await getStreams(type, sampleId(type), fetcher, { providers: [provider] }, diagnostics);
      assert.equal(diagnostics.successes, 0, `${provider}: ${status}`);
      assert.equal(diagnostics.errors.length, 1, provider);
      if (status === 429) assert.equal(diagnostics.errors[0].code, 'RATE_LIMITED', provider);
    }
  }
});

test('esquemas JSON erróneos no cuentan como búsquedas vacías', async () => {
  for (const provider of ['knaben', 'blackhole', 'torrentscsv', 'apibay', 'yts', 'solid', 'bitsearch', 'eztv', 'animetosho', 'animegarden', 'tsukihime', 'youplex', 'yourbittorrent', 'torrentfunk', 'hacktorrent', 'pelispanda', 'pasateatorrent', 'cinecalidad', 'bangumimoe', 'anilibria', 'seadex', 'zamundalife']) {
    const diagnostics = { errors: [] };
    const fetcher = async raw => Response.json(new URL(raw).hostname === 'v3-cinemeta.strem.io' ? { meta: metadata } : {});
    const type = sampleType(provider);
    await getStreams(type, sampleId(type), fetcher, { providers: [provider] }, diagnostics);
    assert.equal(diagnostics.successes, 0, provider);
    assert.equal(diagnostics.errors.length, 1, provider);
  }
});

test('fuentes no aplicables no ocultan la caída de las que sí se consultan', async () => {
  const diagnostics = { errors: [] };
  const calls = [];
  await getStreams('movie', 'tt123', async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', genres: ['Drama'] } });
    calls.push(url.hostname);
    return new Response('', { status: 503 });
  }, { providers: ['eztv', 'subsplease', 'showrss', 'tsukihime', 'knaben'] }, diagnostics);
  assert.equal(diagnostics.successes, 0);
  assert.deepEqual(diagnostics.skipped.sort(), ['eztv', 'subsplease', 'showrss', 'tsukihime'].sort());
  assert.deepEqual(calls, ['api.knaben.org']);
});

test('los índices exclusivos de anime no se consultan para metadata no animada', async () => {
  const animeOnly = [
    'animetosho', 'tokyotosho', 'anirena', 'acgrip', 'acgnx', 'frozenlayer',
    'dmhy', 'animegarden', 'tsukihime', 'mikan', 'bangumimoe', 'anilibria',
    'anibt', 'shanaproject', 'seadex'
  ];
  const diagnostics = { errors: [] };
  const calls = [];
  await getStreams('movie', 'tt0133093', async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return Response.json({ meta: {
        id: 'tt0133093', type: 'movie', name: 'The Matrix', year: '1999',
        genres: ['Action', 'Sci-Fi']
      } });
    }
    calls.push(url.hostname);
    return new Response('', { status: 503 });
  }, { providers: [...animeOnly, 'subsplease', 'eztv', 'showrss', 'knaben'] }, diagnostics);

  assert.deepEqual(calls, ['api.knaben.org']);
  assert.deepEqual(
    diagnostics.skipped.sort(),
    [...animeOnly, 'subsplease', 'eztv', 'showrss'].sort()
  );
  assert.deepEqual(diagnostics.errors, [{ source: 'knaben', code: 'UPSTREAM_UNAVAILABLE' }]);
});

test('la falta de géneros no desactiva los índices de anime', async () => {
  let called = false;
  const diagnostics = { errors: [] };
  await getStreams('series', 'tt123:1:2', async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return Response.json({ meta: { name: 'Example Anime', year: 2026 } });
    }
    if (url.hostname === 'api.animes.garden') {
      called = true;
      return Response.json({ resources: [] });
    }
    throw new Error(`URL inesperada: ${url}`);
  }, { providers: ['animegarden'] }, diagnostics);
  assert.equal(called, true);
  assert.deepEqual(diagnostics.skipped, []);
  assert.equal(diagnostics.successes, 1);
});

test('los adaptadores de anime no convierten errores 429 en vacíos cuando faltan géneros', async () => {
  const providers = ['dmhy', 'mikan', 'bangumimoe', 'anilibria', 'anibt', 'shanaproject', 'tsukihime'];
  const calls = [];
  const diagnostics = { errors: [] };
  await getStreams('series', 'tt123:1:2', async raw => {
    const url = new URL(String(raw));
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return Response.json({ meta: { id: 'tt123', type: 'series', name: 'Example Anime', year: 2026 } });
    }
    calls.push(url.hostname);
    return new Response('Rate limit', { status: 429, headers: { 'Retry-After': '42' } });
  }, { providers }, diagnostics);

  assert.equal(calls.length, providers.length);
  assert.deepEqual([...new Set(calls)].sort(), [
    'api.tsukihime.org', 'anibt.net', 'aniliberty.top', 'bangumi.moe',
    'mikanani.me', 'share.dmhy.org', 'www.shanaproject.com'
  ].sort());
  assert.equal(diagnostics.successes, 0);
  assert.deepEqual(diagnostics.skipped, []);
  assert.deepEqual(diagnostics.errors.map(error => error.source).sort(), [...providers].sort());
  assert.ok(diagnostics.errors.every(error => error.code === 'RATE_LIMITED'));
});

test('los resultados y errores españoles se atribuyen a su web, no a las siete juntas', async () => {
  const diagnostics = { errors: [] };
  await getStreams('movie', 'tt123', async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example' } });
    if (url.hostname.includes('mejortorrent')) return new Response('<div class="w-11/12">Sin resultados</div>');
    return new Response('', { status: 503 });
  }, { providers: ['mejortorrent', 'divxtotal'] }, diagnostics);
  assert.equal(diagnostics.successes, 1);
  assert.deepEqual(diagnostics.errors, [{ source: 'divxtotal', code: 'UPSTREAM_UNAVAILABLE' }]);
});

test('un YTS sin IMDb explícito no valida ciegamente otra película', async () => {
  const fetcher = async raw => new URL(raw).hostname === 'v3-cinemeta.strem.io'
    ? Response.json({ meta: { name: 'Example', year: 2020 } })
    : Response.json({ status: 'ok', data: { movies: [{ title: 'Wrong Movie', year: 2020, torrents: [{ hash: 'a'.repeat(40), quality: '1080p' }] }] } });
  assert.deepEqual(await getStreams('movie', 'tt123', fetcher, { providers: ['yts'] }), []);
});

test('los mirrors en cooldown siguen siendo fallos, no éxitos vacíos cacheables', async t => {
  const old = process.env.YTS_API_URL;
  process.env.YTS_API_URL = 'https://cooldown.example/api';
  t.after(() => { if (old === undefined) delete process.env.YTS_API_URL; else process.env.YTS_API_URL = old; });
  let count = 0;
  const fetcher = async () => { count++; return new Response('', { status: 503 }); };
  await assert.rejects(queryYts(fetcher, 'movie', 'tt123', true), /HTTP 503/);
  await assert.rejects(queryYts(fetcher, 'movie', 'tt123', true), { code: 'UPSTREAM_UNAVAILABLE' });
  assert.equal(count, 1);
});

test('Torznab construye tvsearch y no permite redirecciones con la clave', async t => {
  const before = { url: process.env.TORZNAB_URL, key: process.env.TORZNAB_API_KEY };
  process.env.TORZNAB_URL = 'http://127.0.0.1:9117/api';
  process.env.TORZNAB_API_KEY = 'test-only-key';
  t.after(() => {
    for (const [key, value] of [['TORZNAB_URL', before.url], ['TORZNAB_API_KEY', before.key]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  let calls = 0;
  const diagnostics = { errors: [] };
  await getStreams('series', 'tt123:2:3', async (raw, options) => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: metadata });
    calls++;
    assert.equal(url.origin, 'http://127.0.0.1:9117');
    assert.equal(url.searchParams.get('t'), 'tvsearch');
    assert.equal(url.searchParams.get('imdbid'), 'tt123');
    assert.equal(url.searchParams.get('season'), '2');
    assert.equal(url.searchParams.get('ep'), '3');
    assert.equal(url.searchParams.get('apikey'), 'test-only-key');
    assert.equal(options.redirect, 'error');
    return new Response(null, { status: 302, headers: { location: 'https://other.example/' } });
  }, { providers: ['torznab'] }, diagnostics);
  assert.equal(calls, 1);
  assert.equal(diagnostics.successes, 0);
  assert.deepEqual(diagnostics.errors, [{ source: 'torznab', code: 'INVALID_RESPONSE' }]);
});

test('archivos de otra temporada, rangos y números técnicos no pasan por el fallback anime', () => {
  const cases = [
    ['Season 1/Example - 02.mkv', 2, 2, false],
    ['Season 2/Example - 02.mkv', 2, 2, true],
    ['Season 1/Example.S02E02.mkv', 2, 2, false],
    ['Example.S01E03.02.mkv', 1, 2, false],
    ['Example.S02.E02.mkv', 2, 2, true],
    ['Example.S02E02-E03.mkv', 2, 2, false],
    ['Example.2x02-2x03.mkv', 2, 2, false],
    ['Example.Cap202.mkv', 2, 2, true],
    ['Example - 02.mkv', 3, 2, false],
    ['Example - 02.mkv', 0, 2, false],
    ['Example - 02.mkv', 1, 2, true],
    ['Example - 02-03.mkv', 1, 2, false],
    ['Example 2nd Season - 03.mkv', 2, 2, false],
    ['Example 2nd Season - 02.mkv', 2, 2, true],
    ['Example 1080p 10bit.mkv', 1, 10, false],
    ['Example 10.5 GB.mkv', 1, 10, false],
    ['Example - 02 [10bit].mkv', 1, 2, true],
    ['Example - 02 [10bit].mkv', 1, 10, false],
    ['Example 第02集.mkv', 1, 2, true]
  ];
  for (const [path, season, episode, expected] of cases) {
    const torrent = { isMultiFile: true, files: [{ index: 0, path, length: 100_000_000 }] };
    assert.equal(!!selectVideoFile(torrent, { type: 'series', season, episode }), expected, path);
  }
  assert.equal(animeReleaseMatches('Example', 'Example - 02 [1080p]', 'series', 3, 2), false);
  assert.equal(animeReleaseMatches('Example', 'Example S01E03 [02]', 'series', 1, 2), false);
  const rootSeason = parseTorrent(makeTorrent({ name: 'Example Season 2', files: [{ path: '02.mkv', length: 100_000_000 }] }));
  assert.equal(selectVideoFile(rootSeason, { type: 'series', season: 2, episode: 2 }).fileIdx, 0);
});

test('bencode ambiguo, sobrantes y torrents v2 puros se rechazan en vez de fabricar hash v1', () => {
  const first = bencode({ name: 'A', length: 100_000_000 });
  const second = bencode({ name: 'B', length: 100_000_000 });
  assert.throws(() => parseTorrent(Buffer.concat([Buffer.from('d4:info'), first, Buffer.from('4:info'), second, Buffer.from('e')])), /duplicada/);
  assert.throws(() => parseTorrent(Buffer.concat([makeTorrent({ name: 'A.mkv', length: 100_000_000 }), Buffer.from('junk')])), /tras el bencode/);
  assert.throws(() => parseTorrent(bencode({ info: { name: 'A.mkv', length: 100_000_000, 'meta version': 2 } })), /v2/);
});

test('showRSS admite su feed grande con límite explícito, no el límite HTML de 2 MB', async () => {
  const feed = `<rss><channel><!--${'x'.repeat(2_100_000)}--></channel></rss>`;
  assert.deepEqual(await queryShowRss(async () => new Response(feed)), []);
});

test('Torrent9, Torlock y rargb conservan el episodio para abrir primero su ficha entre más de 12 filas', async () => {
  const requestedHash = 'abcdef0123456789abcdef0123456789abcdef01';
  for (const provider of ['torrent9', 'torlock', 'rargb']) {
    const detailCalls = [];
    const rows = Array.from({ length: 16 }, (_, i) => {
      const ep = String(i + 1).padStart(2, '0');
      const name = `Example S01E${ep} 1080p`;
      const path = provider === 'rargb' ? `/torrent/example-s01e${ep}-${i + 1}.html` : `/torrent/${i + 1}/example-s01e${ep}.html`;
      return `<tr><td><a href="${path}" title="${name}">${name}</a></td><td>12/01</td><td>1 GB</td><td>${100 - i}</td><td>0</td></tr>`;
    }).join('');
    const fetcher = async raw => {
      const url = new URL(raw);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example' } });
      if (!url.pathname.startsWith('/torrent/')) return new Response(`<html>torlock.com rargb.to<table>${rows}</table></html>`);
      detailCalls.push(url.pathname);
      return new Response(`<a href="magnet:?xt=urn:btih:${requestedHash}">magnet</a>`);
    };
    const streams = await getStreams('series', 'tt123:1:16', fetcher, { providers: [provider] });
    assert.equal(streams.length, 1, provider);
    assert.match(streams[0].title, /S01E16/);
    assert.match(detailCalls[0], /s01e16/i, provider);
    assert.equal(detailCalls.length, 1, 'los episodios vecinos se descartan antes de abrir su ficha');
  }
});

test('AniRena y ACG.RIP no ofrecen packs sin el archivo pedido ni esconden descargas fallidas', async () => {
  for (const provider of ['anirena', 'acgrip']) {
    const link = provider === 'anirena'
      ? 'https://www.anirena.com/torrent/01a24888-5138-73a1-8fae-b60fd5e51fa0'
      : 'https://acg.rip/t/123';
    const feed = `<rss><channel><item><title>Example S01E02 1080p</title><link>${link}</link></item></channel></rss>`;
    const wrong = makeTorrent({ name: 'Example', files: [{ path: 'Season 2/02.mkv', length: 100_000_000 }] });
    for (const fails of [false, true]) {
      const diagnostics = { errors: [] };
      const fetcher = async raw => {
        const url = new URL(raw);
        if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', genres: ['Animation'] } });
        if (url.pathname.endsWith('.torrent')) return fails ? new Response('', { status: 503 }) : new Response(wrong);
        return new Response(feed);
      };
      assert.deepEqual(await getStreams('series', 'tt123:1:2', fetcher, { providers: [provider] }, diagnostics), []);
      assert.equal(diagnostics.successes, fails ? 0 : 1, provider);
      assert.equal(diagnostics.errors.length, fails ? 1 : 0, provider);
    }
  }
});

test('TheRARBG no convierte una película ajena ni un pack de otra temporada en verificado', async () => {
  const hash = 'a'.repeat(40);
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', year: 2020 } });
    if (url.pathname.includes('/stremio/')) return Response.json({ streams: [{ infoHash: hash, fileIdx: 1, title: 'Example Season 1 S01 1080p\n✔ verified' }] });
    if (url.searchParams.get('t') === 'movie') return new Response(`<rss><channel><item><title>Wrong Movie 2020 1080p</title><link>magnet:?xt=urn:btih:${hash}</link></item></channel></rss>`);
    return new Response('<rss><channel></channel></rss>');
  };
  assert.deepEqual(await getStreams('movie', 'tt123', fetcher, { providers: ['therarbg'] }), []);
  assert.deepEqual(await getStreams('series', 'tt123:2:2', fetcher, { providers: ['therarbg'] }), []);
});
// Los cuatro addons de Stremio apagados por defecto en el código (26-dic-2026): cero peticiones sin variable; se reactivan con su `*_BASE_URL`.
for (const [id, host, envName, validUrl] of [
  ['torrentio', 'torrentio.strem.fun', 'TORRENTIO_BASE_URL', 'https://torrentio.strem.fun'],
  ['peerflix', 'peerflix.mov', 'PEERFLIX_BASE_URL', 'https://peerflix.mov'],
  ['comet', 'comet.elfhosted.com', 'COMET_BASE_URL', 'https://comet.elfhosted.com'],
  ['mediafusion', 'mediafusion.elfhosted.com', 'MEDIAFUSION_BASE_URL', 'https://mediafusion.elfhosted.com']
]) {
  test(`${id} inactivo sin variable y reactivado con ${envName}`, async () => {
    const old = process.env[envName];
    delete process.env[envName];
    try {
      const diagnostics = { errors: [] };
      const calls = [];
      const fetcherOff = async raw => {
        calls.push(new URL(raw));
        if (new URL(raw).hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: metadata });
        return new Response('Service unavailable', { status: 503 });
      };
      assert.deepEqual(await getStreams('movie', 'tt123', fetcherOff, { providers: [id] }, diagnostics), []);
      assert.deepEqual(calls.filter(call => call.hostname !== 'v3-cinemeta.strem.io'), []);
      assert.deepEqual(diagnostics.errors, []);

      process.env[envName] = validUrl;
      const diagnosticsOn = { errors: [] };
      const callsOn = [];
      const fetcherOn = async raw => {
        callsOn.push(new URL(raw));
        if (new URL(raw).hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: metadata });
        return new Response('Service unavailable', { status: 503 });
      };
      assert.deepEqual(await getStreams('movie', 'tt123', fetcherOn, { providers: [id] }, diagnosticsOn), []);
      assert.equal(callsOn.filter(call => call.hostname === host).length, 1, 'con la variable HTTPS, consulta el host configurado');
      assert.deepEqual(diagnosticsOn.errors, [{ source: id, code: 'UPSTREAM_UNAVAILABLE' }]);
    } finally {
      if (old === undefined) delete process.env[envName]; else process.env[envName] = old;
    }
  });
}
