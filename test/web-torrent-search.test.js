import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWebApiRequest } from '../addon/web-http.js';
import { createResponseCache } from '../addon/http-shared.js';
import { runSharedStreamTask } from '../addon/http-shared.js';
import {
  lookupWebTitles, parseImdbInput, parseTmdbInput, parseWebSearchParams,
  resolveWebWork, safePosterUrl, sameWorkTitle, searchWebTorrents,
  WEB_SPANISH_AUDIO, hasDetectedSpanishAudio
} from '../addon/web-torrents.js';
import { selectStreams } from '../addon/stream-results.js';
import { getStreams } from '../addon/index.js';
import { FANPELIS_ORIGIN } from '../addon/fanpelis.js';

const H1 = '0123456789abcdef0123456789abcdef01234567';
const H2 = 'a'.repeat(40);
const H3 = 'b'.repeat(40);
const H4 = 'c'.repeat(40);
const H5 = 'd'.repeat(40);

const matrixMeta = {
  id: 'tt0133093', imdb_id: 'tt0133093', moviedb_id: 603, type: 'movie',
  name: 'The Matrix', year: '1999', releaseInfo: '1999', genre: ['Action', 'Sci-Fi'],
  poster: 'https://images.metahub.space/poster/small/tt0133093/img',
  background: 'https://images.metahub.space/background/medium/tt0133093/img'
};

function mockRes() {
  return {
    headers: {}, body: undefined, ended: false,
    get headersSent() { return this.ended; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(status, headers = {}) { this.status = status; Object.assign(this.headers, headers); return this; },
    end(chunk) { this.ended = true; if (chunk !== undefined) this.body = String(chunk); },
    json() { return JSON.parse(this.body); }
  };
}

function matrixFetcher({ hits = null, onCall = null, othersStatus = 503, knabenStatus = 200, meta = matrixMeta } = {}) {
  return async (raw, options = {}) => {
    const url = new URL(raw);
    onCall?.(url, options);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      if (url.pathname === '/meta/movie/tt0133093.json') return meta ? Response.json({ meta }) : Response.json({ meta: null });
      if (url.pathname.startsWith('/catalog/movie/top/search=')) {
        return Response.json({
          metas: [
            { id: 'tt0234215', imdb_id: 'tt0234215', type: 'movie', name: 'The Matrix Reloaded', releaseInfo: '2003' },
            { id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999', poster: matrixMeta.poster },
            { id: 'tt0106062', imdb_id: 'tt0106062', type: 'movie', name: 'Armitage III', releaseInfo: '1995' }
          ]
        });
      }
      if (url.pathname.startsWith('/catalog/')) return Response.json({ metas: [] });
      return Response.json({ meta: null });
    }
    if (url.hostname === 'api.knaben.org') {
      if (knabenStatus !== 200) return new Response('knaben down', { status: knabenStatus });
      return Response.json({
        hits: hits ?? [
          {
            title: 'The.Matrix.1999.1080p.BluRay.x264.Castellano-GROUP', hash: H1, seeders: 25, leechers: 7, bytes: 2_000_000_000,
            magnetUrl: `magnet:?xt=urn:btih:${H1}&dn=Spoofed&xs=https%3A%2F%2Fevil.example%2Fxs&tr=https%3A%2F%2F1.tracker.eu.org%2Fannounce`
          },
          { title: 'The.Matrix.1999.2160p.WEB-DL.Latino', hash: H2, seeders: null, bytes: 0 },
          { title: 'The.Matrix.Reloaded.2003.1080p.BluRay', hash: H3, seeders: 90, bytes: 3_000_000_000 },
          { title: 'The.Matrix.1999.1080p.BluRay.x264-GROUP', hash: H4, seeders: 80, bytes: 2_000_000_000 },
          { title: 'The.Matrix.1999.1080p.BluRay.English', hash: H5, seeders: 70, bytes: 2_000_000_000 }
        ]
      });
    }
    if (url.hostname === 'www.imdb.com') return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
    return new Response('unavailable', { status: othersStatus });
  };
}

function withEnv(t, patch) {
  const before = Object.fromEntries(Object.keys(patch).map(k => [k, process.env[k]]));
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test('parseo de Nombre, IMDb y TMDb: acepta IDs y URLs oficiales y rechaza formatos ajenos', () => {
  assert.equal(parseImdbInput('tt0133093'), 'tt0133093');
  assert.equal(parseImdbInput(' TT0133093 '), 'tt0133093');
  assert.equal(parseImdbInput('https://www.imdb.com/title/tt0133093/?ref_=fn_al_tt_1'), 'tt0133093');
  assert.equal(parseImdbInput(''), null);
  for (const bad of ['0133093', 'ttabc', 'javascript:alert(1)', 'https://evil.example/title/tt0133093', 'http://imdb.com.evil.test/title/tt1']) {
    assert.throws(() => parseImdbInput(bad), { code: 'INVALID_IMDB_ID' }, bad);
  }

  assert.deepEqual(parseTmdbInput('603'), { id: 603, hint: null });
  assert.deepEqual(parseTmdbInput('tv:1399'), { id: 1399, hint: 'series' });
  assert.deepEqual(parseTmdbInput('https://www.themoviedb.org/movie/603-the-matrix'), { id: 603, hint: 'movie' });
  assert.deepEqual(parseTmdbInput('https://www.themoviedb.org/tv/1399/season/2'), { id: 1399, hint: 'series' });
  for (const bad of ['0', '-2', '3.5', '1e3', '99999999999', 'abc', 'https://evil.test/movie/603']) {
    assert.throws(() => parseTmdbInput(bad), { code: 'INVALID_TMDB_ID' }, bad);
  }

  const parsed = parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=603&debrid=realdebrid:secret&providers=knaben&token=abc'));
  assert.deepEqual(parsed, { name: '', nameYear: null, imdbId: 'tt0133093', tmdbId: 603, tmdbHint: null, type: 'auto', season: 1, episode: 1, languages: [], qualities: [] });
  assert.equal('debrid' in parsed, false);
  assert.equal('providers' in parsed, false);
  assert.throws(() => parseWebSearchParams(new URLSearchParams('')), { code: 'MISSING_QUERY' });
  assert.throws(() => parseWebSearchParams(new URLSearchParams('name=Matrix&type=movie&season=1')), { code: 'INVALID_EPISODE' });
  assert.throws(() => parseWebSearchParams(new URLSearchParams('name=Obra&type=series&season=0')), { code: 'INVALID_EPISODE' });
  assert.throws(() => parseWebSearchParams(new URLSearchParams('name=Obra&type=series&episode=1000')), { code: 'INVALID_EPISODE' });
  assert.throws(() => parseWebSearchParams(new URLSearchParams('tmdb=https://www.themoviedb.org/tv/1399&type=movie')), { code: 'TYPE_MISMATCH' });
  assert.throws(() => parseWebSearchParams(new URLSearchParams('name=---')), { code: 'INVALID_NAME' });
  assert.equal(sameWorkTitle('Matrix', 'The Matrix'), true);
  assert.equal(sameWorkTitle('Dune', 'Dune: Part Two'), false);
  assert.equal(sameWorkTitle('Dune Part Two', 'Dune: Part Two'), true);
});

test('póster: solo MetaHub o image.tmdb.org HTTPS sin credenciales', () => {
  assert.equal(safePosterUrl('https://images.metahub.space/poster/small/tt0133093/img'), 'https://images.metahub.space/poster/medium/tt0133093/img');
  assert.equal(safePosterUrl('https://image.tmdb.org/t/p/w342/abc.jpg'), 'https://image.tmdb.org/t/p/w342/abc.jpg');
  assert.equal(safePosterUrl('https://image.tmdb.org/t/p/w780/abc.jpg'), 'https://image.tmdb.org/t/p/w780/abc.jpg');
  assert.equal(safePosterUrl('https://image.tmdb.org/t/p/w1280/backdrop.jpg'), 'https://image.tmdb.org/t/p/w1280/backdrop.jpg');
  assert.equal(safePosterUrl('http://images.metahub.space/poster/small/tt1/img'), null);
  assert.equal(safePosterUrl('https://evil.example/poster.jpg'), null);
  assert.equal(safePosterUrl('https://user:pass@images.metahub.space/poster/small/tt1/img'), null);
});

test('la política web acepta solo español, castellano o latino detectado; unknown y otros idiomas no valen', () => {
  assert.deepEqual(WEB_SPANISH_AUDIO, ['latino', 'castellano', 'espanol']);
  for (const id of ['latino', 'castellano', 'espanol', 'spa']) {
    assert.equal(hasDetectedSpanishAudio({ languages: [{ id, label: id }] }), true, id);
  }
  for (const languages of [[], [{ id: 'unknown' }], [{ id: 'ingles' }], [{ id: 'multi-audio' }]]) {
    assert.equal(hasDetectedSpanishAudio({ languages }), false);
  }
  assert.equal(hasDetectedSpanishAudio({ languages: [{ id: 'ingles' }, { id: 'latino' }] }), true, 'dual con latino sí contiene audio ES');
});

test('GET /api/torrent-search devuelve todos los resultados por defecto y filtra solo si se pide idioma', async () => {
  const res = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search?imdb=tt0133093&debrid=torbox:leak', method: 'GET', headers: { host: 'example.test' } }, res, matrixFetcher());
  assert.equal(res.status, 200);
  // Alguna de las 49 fuentes devuelve 503 en este mock: respuesta parcial honesta, nunca cacheada.
  assert.equal(res.headers['Cache-Control'] || res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  const data = res.json();
  assert.equal(data.ok, true);
  assert.equal(data.status, 'results');
  const posterUrl = new URL(data.work.poster);
  assert.equal(posterUrl.pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(posterUrl.searchParams.get('position'), 'bc');
  assert.equal(posterUrl.searchParams.get('badge_style'), 'h');
  assert.equal(posterUrl.searchParams.get('fit'), 'blur');
  assert.equal(posterUrl.searchParams.get('ratings_limit'), '5');
  assert.equal(posterUrl.searchParams.get('ratings_order'), 'imdb,tmdb,rt,mc,lb');
  // El fondo es el de Cinemeta (MetaHub por IMDb), no el de OpenPosterDB: el
  // póster manda OpenPosterDB y el fondo queda libre para Cinemeta/TMDB.
  assert.equal(data.work.backdrop, 'https://images.metahub.space/background/medium/tt0133093/img');
  assert.equal(data.work.backdropSource, 'cinemeta');
  assert.deepEqual({ ...data.work, poster: data.work.poster, backdrop: data.work.backdrop }, {
    type: 'movie', name: 'The Matrix', year: 1999, imdbId: 'tt0133093', tmdbId: 603,
    poster: data.work.poster,
    posterFallback: 'https://images.metahub.space/poster/medium/tt0133093/img',
    posterFallbacks: ['https://images.metahub.space/poster/medium/tt0133093/img'],
    posterSource: 'openposterdb',
    backdrop: data.work.backdrop,
    backdropSource: 'cinemeta',
    description: '',
    genres: ['Action', 'Sci-Fi'], nameMatch: null
  });
  // Sin filtro de idioma: entran todos los del mismo trabajo, incluso inglés.
  assert.deepEqual(
    [...data.torrents.map(t => t.infoHash)].sort(),
    [H1, H2, H4, H5].sort(),
    'el Reloaded (obra distinta) sigue excluido; inglés y dual entran sin política estricta'
  );
  assert.equal(data.stats.audioFilter, undefined, 'sin política estricta por defecto');
  const byHash = Object.fromEntries(data.torrents.map(t => [t.infoHash, t]));
  const first = byHash[H1];
  assert.equal(first.name, 'The.Matrix.1999.1080p.BluRay.x264.Castellano-GROUP');
  assert.equal(first.quality, '1080p');
  assert.equal(first.sizeBytes, 2_000_000_000);
  assert.equal(first.seeders, 25);
  assert.equal(first.leechers, 7, 'leechers reales del hit de Knaben');
  assert.equal(first.publishedAt, null, 'sin fecha publicada no se inventa');
  assert.equal(first.source, 'Knaben');
  assert.deepEqual(first.languages, [{ id: 'castellano', label: '🇪🇸 Castellano' }]);
  assert.match(first.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1}&dn=The\\.Matrix\\.1999`));
  assert.doesNotMatch(first.magnet, /Spoofed|xs=|evil\.example/);
  assert.match(first.magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org/);
  const second = byHash[H2];
  assert.equal(second.seeders, null);
  assert.equal(second.sizeBytes, null);
  assert.equal(second.quality, '2160p');
  assert.deepEqual(second.languages, [{ id: 'latino', label: '🇲🇽 Latino' }]);
  assert.ok(data.stats.degraded);
  assert.ok(data.stats.failed > 0);
  assert.ok(data.stats.failures.every(f => /^[A-Z_]+$/.test(f.code)));
  assert.doesNotMatch(res.body, /leak|discord|ko-fi|kofi|donation-card|crypto-wallet/i);
});

test('la búsqueda web reutiliza la ficha Cinemeta ya resuelta', async () => {
  let metaCalls = 0;
  const base = matrixFetcher();
  const fetcher = async (raw, options = {}) => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt0133093.json') {
      metaCalls++;
      if (metaCalls > 1) return new Response('segunda lectura no disponible', { status: 503 });
    }
    return base(raw, options);
  };
  const result = await searchWebTorrents(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093')),
    fetcher,
    { env: {}, providers: ['knaben'] }
  );
  assert.equal(result.status, 200);
  assert.equal(metaCalls, 1, 'no se repite la ficha que ya validó resolveWebWork');
  assert.equal(JSON.parse(result.body).status, 'results');
});

test('GET /api/torrent-search filtra por idioma solo cuando el cliente lo pide', async () => {
  const res = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search?imdb=tt0133093&languages=ingles', method: 'GET', headers: { host: 'example.test' } }, res, matrixFetcher());
  assert.equal(res.status, 200);
  const data = res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.torrents.map(t => t.infoHash), [H5]);
  assert.equal(data.stats.audioFilter, undefined, 'el filtro del cliente no activa la política estricta');
  assert.ok(data.torrents.every(t => t.languages.some(l => l.id === 'ingles')));
});

test('openPosterDbWorkImages construye póster y fondo públicos sin credenciales', async () => {
  const { openPosterDbWorkImages } = await import('../addon/web-torrents.js');
  const movie = openPosterDbWorkImages({ type: 'movie', imdbId: 'tt0133093', tmdbId: 603 });
  const posterUrl = new URL(movie.poster);
  const backdropUrl = new URL(movie.backdrop);
  // Póster por IMDb y backdrop por TMDb, como en el addon.
  assert.equal(posterUrl.pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(backdropUrl.pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
  // Diseños curados explícitos: no se hereda el orden público (mal primero).
  assert.equal(posterUrl.searchParams.get('position'), 'bc');
  assert.equal(posterUrl.searchParams.get('badge_style'), 'h');
  assert.equal(posterUrl.searchParams.get('label_style'), 'o');
  assert.equal(posterUrl.searchParams.get('badge_shape'), 'r');
  assert.equal(posterUrl.searchParams.get('badge_background'), 'd');
  assert.equal(posterUrl.searchParams.get('fit'), 'blur');
  assert.equal(posterUrl.searchParams.get('imageSize'), 'medium');
  assert.equal(posterUrl.searchParams.get('lang'), 'es');
  assert.equal(posterUrl.searchParams.get('ratings_limit'), '5');
  assert.equal(posterUrl.searchParams.get('ratings_order'), 'imdb,tmdb,rt,mc,lb');
  assert.equal(posterUrl.searchParams.get('ratings_exclude'), 'rta,trakt,mal,mdblist,ebert');
  assert.equal(backdropUrl.searchParams.get('position'), 'tr');
  assert.equal(backdropUrl.searchParams.get('badge_style'), 'v');
  assert.equal(backdropUrl.searchParams.get('imageSize'), 'small');
  assert.equal(backdropUrl.searchParams.get('ratings_limit'), '3');
  assert.equal(backdropUrl.searchParams.get('ratings_order'), 'imdb,tmdb,rt,mc,lb');
  assert.equal(backdropUrl.searchParams.get('ratings_exclude'), 'rta,trakt,mal,mdblist,ebert');
  assert.equal(backdropUrl.searchParams.get('edge_inset_x'), '2');
  assert.equal(backdropUrl.searchParams.get('edge_inset_y'), '5');
  assert.equal(backdropUrl.searchParams.has('fit'), false);
  assert.equal(backdropUrl.searchParams.has('lang'), false);
  const series = openPosterDbWorkImages({ type: 'series', imdbId: 'tt1160419', tmdbId: 438631 });
  assert.match(series.poster, /imdb\/poster-default\/tt1160419\.jpg\?/);
  assert.match(series.backdrop, /tmdb\/backdrop-default\/series-438631\.jpg\?/);
  const noTmdb = openPosterDbWorkImages({ type: 'movie', imdbId: 'tt0133093' });
  assert.match(noTmdb.poster, /imdb\/poster-default\/tt0133093\.jpg/, 'sin TMDb usa IMDb');
  assert.match(noTmdb.backdrop, /imdb\/backdrop-default\/tt0133093\.jpg/, 'sin TMDb el backdrop cae a IMDb');
  assert.equal(openPosterDbWorkImages({ type: 'movie', imdbId: 'bad' }), null, 'sin identidad válida no inventa URL');
});

test('búsqueda limpia sin degradación fija caché pública; vacío real dura 60 s; fallo total da 503/504 + Retry-After', async () => {
  const seenOrigins = [];
  const ok = await searchWebTorrents(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093')),
    matrixFetcher({ onCall: url => seenOrigins.push(url.origin) }),
    { providers: ['knaben'] }
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.ttlMs, 15 * 60_000);
  assert.match(ok.cacheControl, /s-maxage=900/);
  const okBody = JSON.parse(ok.body);
  assert.equal(okBody.stats.degraded, false);
  assert.equal(okBody.stats.failed, 0);
  assert.equal(seenOrigins.includes(FANPELIS_ORIGIN), false, 'la búsqueda web solo consulta proveedores torrent directos');

  const empty = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('imdb=tt0133093')), matrixFetcher({ hits: [] }), { providers: ['knaben'] });
  assert.equal(empty.status, 200);
  assert.equal(empty.ttlMs, 60_000);
  assert.match(empty.cacheControl, /s-maxage=60/);
  assert.equal(JSON.parse(empty.body).status, 'empty');

  const down = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('imdb=tt0133093')), matrixFetcher({ knabenStatus: 503, hits: [] }), { providers: ['knaben'] });
  assert.equal(down.status, 503);
  assert.equal(down.retryAfter, 15);
  assert.equal(down.ttlMs, 0);
  assert.equal(down.cacheControl, 'no-store');
  assert.equal(JSON.parse(down.body).code, 'SOURCES_UNAVAILABLE');

  const timeoutFetcher = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: matrixMeta });
    if (url.hostname === 'www.imdb.com') return new Response('<html></html>');
    const err = new Error('timed out'); err.name = 'TimeoutError'; throw err;
  };
  const timedOut = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('imdb=tt0133093')), timeoutFetcher, { providers: ['knaben'] });
  assert.equal(timedOut.status, 504);
  assert.equal(JSON.parse(timedOut.body).code, 'UPSTREAM_TIMEOUT');
});

test('subtítulos del proveedor se exponen como «Sub …» y Stremio no cambia cuando no hay colector', async () => {
  const collected = [];
  const items = [
    { name: 'The.Matrix.1999.KORSUB.1080p', hash: H1, languages: '[Sub Korean]' },
    { name: 'The.Matrix.1999.1080p.CHT', hash: H2, languages: '[Sub Chinese]' }
  ];
  const params = { meta: { name: 'The Matrix', year: 1999 }, type: 'movie', config: { qualities: ['1080p'], languages: ['coreano', 'chino', 'unknown'], limit: 10 } };
  const withoutCollector = selectStreams(items, params);
  assert.equal(withoutCollector.length, 2);
  assert.ok(withoutCollector.every(s => !('magnet' in s) && !('sizeBytes' in s)));
  const withCollector = selectStreams(items, { ...params, collect: collected });
  assert.equal(withCollector.length, 2);
  assert.deepEqual(collected[0].subtitles, [{ id: 'sub-coreano', label: 'Sub 🇰🇷 Coreano' }]);
  assert.deepEqual(collected[0].languages, [{ id: 'unknown', label: 'Idioma sin etiqueta' }]);
  assert.deepEqual(collected[1].subtitles, [{ id: 'sub-chino', label: 'Sub 🇨🇳 Chino' }]);
  // Sin fuga entre diagnósticos de Stremio (`getStreams` normal).
  const diagnostics = { errors: [] };
  await getStreams('movie', 'tt0133093', matrixFetcher(), { providers: ['knaben'] }, diagnostics);
  assert.equal('webItems' in diagnostics, false);
});

test('cruce IMDb + TMDb: coincide, contradice (409) o requiere credencial TMDb si Cinemeta no lo declara', async t => {
  withEnv(t, { TMDB_API_KEY: undefined, TMDB_READ_ACCESS_TOKEN: undefined, TMDB_ACCESS_TOKEN: undefined });
  const agree = await resolveWebWork(parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=603')), matrixFetcher(), {});
  assert.equal(agree.work.tmdbId, 603);
  await assert.rejects(
    resolveWebWork(parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=999')), matrixFetcher(), {}),
    { code: 'ID_MISMATCH', status: 409 }
  );
  const noTmdbMeta = { ...matrixMeta }; delete noTmdbMeta.moviedb_id;
  await assert.rejects(
    resolveWebWork(parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=603')), matrixFetcher({ meta: noTmdbMeta }), {}),
    { code: 'ID_CROSSCHECK_UNAVAILABLE', status: 409 }
  );

  const tmdbCalls = [];
  const tmdbFetcher = async (raw, options = {}) => {
    const url = new URL(raw);
    if (url.hostname === 'api.themoviedb.org') {
      tmdbCalls.push({ url, auth: new Headers(options.headers).get('authorization') });
      return Response.json({ id: 603, title: 'The Matrix', external_ids: { imdb_id: 'tt0133093' } });
    }
    return matrixFetcher({ meta: noTmdbMeta })(raw, options);
  };
  const viaBearer = await resolveWebWork(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=603')),
    tmdbFetcher,
    { TMDB_READ_ACCESS_TOKEN: 'bearer-secret' }
  );
  assert.equal(viaBearer.work.tmdbId, 603);
  assert.equal(tmdbCalls[0].auth, 'Bearer bearer-secret');
  assert.equal(tmdbCalls[0].url.searchParams.get('api_key'), null);
});

test('ficha TMDB: reparto, duración y estreno salen de la misma ficha, solo con datos reales', async t => {
  withEnv(t, { TMDB_API_KEY: undefined, TMDB_READ_ACCESS_TOKEN: undefined, TMDB_ACCESS_TOKEN: undefined });
  const fetcher = async (raw, options = {}) => {
    const url = new URL(raw);
    if (url.hostname === 'api.themoviedb.org') {
      return Response.json({
        id: 603, title: 'The Matrix', release_date: '1999-03-31', runtime: 136,
        genres: [{ name: 'Action' }],
        credits: {
          cast: [
            { id: 6384, name: 'Keanu Reeves', character: 'Neo', profile_path: '/keanu.jpg' },
            { id: 2975, name: 'Laurence Fishburne', character: 'Morpheus', profile_path: null },
            { id: '', name: '', character: '', profile_path: null }
          ]
        },
        external_ids: { imdb_id: 'tt0133093' }
      });
    }
    return matrixFetcher()(raw, options);
  };
  const result = await searchWebTorrents(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093')),
    fetcher,
    { env: { TMDB_API_KEY: 'test-key' }, providers: ['knaben'] }
  );
  const data = JSON.parse(result.body);
  assert.equal(data.work.runtimeMinutes, 136);
  assert.equal(data.work.releaseDate, '1999-03-31');
  assert.deepEqual(data.work.cast, [
    { name: 'Keanu Reeves', character: 'Neo', photo: 'https://image.tmdb.org/t/p/w185/keanu.jpg', personId: 6384 },
    { name: 'Laurence Fishburne', character: 'Morpheus', photo: null, personId: 2975 }
  ], 'reparto limpio: sin nombres vacíos y con foto TMDB w185');
});

test('TMDb solo: con clave de servidor resuelve IMDb sin exponer la clave; sin clave pide nombre o IMDb, o cruza por moviedb_id', async t => {
  withEnv(t, { TMDB_API_KEY: undefined, TMDB_READ_ACCESS_TOKEN: undefined, TMDB_ACCESS_TOKEN: undefined });
  await assert.rejects(
    resolveWebWork(parseWebSearchParams(new URLSearchParams('tmdb=603')), matrixFetcher(), {}),
    { code: 'TMDB_LOOKUP_UNAVAILABLE', status: 400 }
  );
  // Sin clave: nombre + moviedb_id de Cinemeta basta y no llama a TMDb.
  const keyless = await resolveWebWork(parseWebSearchParams(new URLSearchParams('tmdb=603&name=The+Matrix')), matrixFetcher(), {});
  assert.equal(keyless.work.imdbId, 'tt0133093');
  assert.equal(keyless.work.tmdbId, 603);
  await assert.rejects(
    resolveWebWork(parseWebSearchParams(new URLSearchParams('tmdb=999&name=The+Matrix')), matrixFetcher(), {}),
    { code: 'ID_MISMATCH', status: 409 }
  );

  const env = { TMDB_API_KEY: 'tmdb-server-key' };
  const calls = [];
  const fetcher = async (raw, options = {}) => {
    const url = new URL(raw);
    calls.push(url);
    if (url.hostname === 'api.themoviedb.org') {
      assert.equal(url.pathname, '/3/movie/603');
      assert.equal(url.searchParams.get('api_key'), 'tmdb-server-key');
      return Response.json({ id: 603, title: 'The Matrix', release_date: '1999-03-31', imdb_id: 'tt0133093', poster_path: '/p.jpg' });
    }
    return matrixFetcher({ meta: { ...matrixMeta, poster: 'https://evil.example/no.png' } })(raw, options);
  };
  const result = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('tmdb=603&name=Matrix')), fetcher, { env, providers: ['knaben'] });
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.body, /tmdb-server-key/);
  const body = JSON.parse(result.body);
  assert.equal(body.tmdbLookup, true);
  assert.equal(body.work.tmdbId, 603);
  assert.equal(body.work.imdbId, 'tt0133093');
  assert.equal(body.work.nameMatch, 'exact');
  // Póster ajeno de Cinemeta: manda el diseño de OpenPosterDB y el póster
  // oficial de TMDb queda como fallback si aquél no carga.
  assert.match(body.work.poster, /^https:\/\/openposterdb\.com\/t0-free-rpdb\/imdb\/poster-default\/tt0133093\.jpg\?/);
  assert.equal(body.work.posterSource, 'openposterdb');
  assert.equal(body.work.posterFallback, 'https://image.tmdb.org/t/p/w342/p.jpg');

  const noImdb = await resolveWebWork(parseWebSearchParams(new URLSearchParams('tmdb=603')), async raw => {
    const url = new URL(raw);
    if (url.hostname === 'api.themoviedb.org') return Response.json({ id: 603, title: 'Sin IMDb', external_ids: {} });
    return matrixFetcher()(raw);
  }, env).then(() => null, err => err);
  assert.equal(noImdb.code, 'NO_IMDB_ID');
  assert.equal(noImdb.status, 422);
});

test('nombre solo: exacto único busca; varias obras con el mismo nombre piden elegir sin gastar fuentes torrent', async () => {
  let torrentCalls = 0;
  const fetcher = matrixFetcher({ onCall: url => { if (url.hostname !== 'v3-cinemeta.strem.io' && url.hostname !== 'www.imdb.com') torrentCalls++; } });
  const single = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('name=The+Matrix')), fetcher, { providers: ['knaben'] });
  assert.equal(single.status, 200);
  assert.equal(JSON.parse(single.body).work.imdbId, 'tt0133093');
  assert.equal(JSON.parse(single.body).work.nameMatch, 'exact');
  assert.ok(torrentCalls > 0);

  torrentCalls = 0;
  const duneFetcher = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname.startsWith('/catalog/movie/top/search=')) {
      return Response.json({
        metas: [
          { id: 'tt1160419', type: 'movie', name: 'Dune', releaseInfo: '2021' },
          { id: 'tt15239678', type: 'movie', name: 'Dune: Part Two', releaseInfo: '2024' },
          { id: 'tt0087182', type: 'movie', name: 'Dune', releaseInfo: '1984' }
        ]
      });
    }
    if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt1160419.json') {
      return Response.json({ meta: { id: 'tt1160419', imdb_id: 'tt1160419', moviedb_id: 438631, name: 'Dune', year: '2021' } });
    }
    if (url.hostname === 'v3-cinemeta.strem.io' && url.pathname === '/meta/movie/tt0087182.json') {
      return Response.json({ meta: { id: 'tt0087182', imdb_id: 'tt0087182', moviedb_id: 841, name: 'Dune', year: '1984' } });
    }
    torrentCalls++;
    return Response.json({ hits: [] });
  };
  const choose = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('name=Dune')), duneFetcher, { providers: ['knaben'] });
  assert.equal(choose.status, 200);
  const chooseBody = JSON.parse(choose.body);
  assert.equal(chooseBody.status, 'choose');
  assert.deepEqual(chooseBody.candidates.map(c => [c.imdbId, c.year, c.tmdbId]), [['tt1160419', 2021, 438631], ['tt0087182', 1984, 841]]);
  assert.equal(torrentCalls, 0);

  const withYear = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('name=Dune+1984')), duneFetcher, { providers: ['knaben'] });
  assert.equal(JSON.parse(withYear.body).work.imdbId, 'tt0087182');

  torrentCalls = 0;
  const missing = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('name=Dunee')), duneFetcher, { providers: ['knaben'] }).then(() => null, err => err);
  assert.equal(missing.code, 'TITLE_NOT_FOUND');
  assert.equal(missing.status, 404);
  assert.equal(torrentCalls, 0);
});

test('series: ID TMDb /tv/ resuelve serie y exige el episodio S:E exacto', async () => {
  const env = { TMDB_API_KEY: 'k' };
  const seen = [];
  const fetcher = async raw => {
    const url = new URL(raw);
    seen.push(url.href);
    if (url.hostname === 'api.themoviedb.org') {
      assert.equal(url.pathname, '/3/tv/999');
      return Response.json({ id: 999, name: 'Example', external_ids: { imdb_id: 'tt1234567' } });
    }
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return Response.json({ meta: { id: 'tt1234567', imdb_id: 'tt1234567', moviedb_id: 999, type: 'series', name: 'Example', releaseInfo: '2020-' } });
    }
    if (url.hostname === 'api.knaben.org') {
      return Response.json({
        hits: [
          { title: 'Example.S02E03.1080p.WEB-DL', hash: H1, seeders: 4 },
          { title: 'Example.S02E04.1080p.WEB-DL', hash: H2, seeders: 40 },
          { title: 'Example.S01E03.1080p.WEB-DL', hash: H3, seeders: 90 }
        ]
      });
    }
    return new Response('<html></html>');
  };
  const params = new URLSearchParams('tmdb=https://www.themoviedb.org/tv/999-example&season=2&episode=3');
  const result = await searchWebTorrents(parseWebSearchParams(params), fetcher, { env, providers: ['knaben'] });
  const body = JSON.parse(result.body);
  assert.equal(body.work.type, 'series');
  assert.deepEqual([body.work.season, body.work.episode], [2, 3]);
  assert.deepEqual(body.torrents.map(t => t.infoHash), [H1]);
});

test('/api/torrent-search/titles: sugiere sin clave, valida métodos/esquema y no pega en <2 caracteres', async () => {
  let calls = 0;
  const fetcher = matrixFetcher({ onCall: () => { calls++; } });
  const shortRes = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search/titles?q=M', method: 'GET', headers: { host: 'example.test' } }, shortRes, fetcher);
  assert.equal(shortRes.status, 200);
  assert.deepEqual(shortRes.json().titles, []);
  assert.equal(calls, 0);

  const res = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search/titles?q=Matrix', method: 'GET', headers: { host: 'example.test' } }, res, fetcher);
  assert.equal(res.status, 200);
  const data = res.json();
  assert.equal(data.titles[0].imdbId, 'tt0133093'); // exacto primero, aunque Cinemeta lo devolviera segundo
  assert.equal(data.titles[0].name, 'The Matrix');
  assert.equal(data.tmdbLookup, false);

  const badSchema = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search/titles?q=Matrix', method: 'GET', headers: { host: 'example.test' } }, badSchema, async () => Response.json({ wrong: true }));
  assert.equal(badSchema.status, 502);
  assert.equal(badSchema.json().code, 'INVALID_RESPONSE');

  const head = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search?imdb=tt0133093', method: 'HEAD', headers: { host: 'example.test' } }, head, matrixFetcher());
  assert.equal(head.status, 200);
  assert.equal(head.body, undefined);

  const post = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search', method: 'POST', headers: { host: 'example.test' } }, post, matrixFetcher());
  assert.equal(post.status, 405);

  const options = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search/titles', method: 'OPTIONS', headers: { host: 'example.test' } }, options, matrixFetcher());
  assert.equal(options.status, 204);

  const invalid = mockRes();
  await handleWebApiRequest({ url: '/api/torrent-search?imdb=javascript:alert(1)', method: 'GET', headers: { host: 'example.test' } }, invalid, matrixFetcher());
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.json(), { ok: false, error: 'Usa un ID de IMDb como tt0133093 o su enlace imdb.com/title/tt…', code: 'INVALID_IMDB_ID', field: 'imdb' });
});

test('caché por obra resuelta: nombre e IMDb/TMDb comparten entrada solo con transporte real y nunca si está degradada', async () => {
  const cache = createResponseCache({ maxEntries: 4 });
  let knabenCalls = 0;
  const { setRuntimeFetch } = await import('../addon/compat.js');
  const restore = setRuntimeFetch(matrixFetcher({ onCall: url => { if (url.hostname === 'api.knaben.org') knabenCalls++; } }));
  try {
    const opts = { cache, env: {}, runShared: task => runSharedStreamTask(task), providers: ['knaben'] };
    // Con `providers` forzado se omite la caché compartida; la ruta HTTP real usa las 49 fuentes.
    await searchWebTorrents(parseWebSearchParams(new URLSearchParams('imdb=tt0133093')), undefined, opts);
    assert.equal(knabenCalls, 1);
    const liveOpts = { cache, env: {}, runShared: task => runSharedStreamTask(task) };
    const a = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('name=The+Matrix')), undefined, liveOpts);
    const b = await searchWebTorrents(parseWebSearchParams(new URLSearchParams('imdb=tt0133093&tmdb=603')), undefined, liveOpts);
    assert.equal(JSON.parse(a.body).status, 'results');
    assert.equal(JSON.parse(b.body).status, 'results');
    assert.equal(JSON.parse(b.body).cacheControl, undefined);
    // Al estar degradada (otras fuentes 503), ttlMs=0: no queda retenida como éxito limpio.
    assert.equal(cache.size, 0);
  } finally { restore(); }
});

test('lookupWebTitles valida tipo y recorta consulta sin propagar parámetros extra', async () => {
  await assert.rejects(lookupWebTitles(new URLSearchParams('q=Matrix&type=books'), matrixFetcher(), {}), { code: 'INVALID_TYPE', status: 400 });
  const result = await lookupWebTitles(new URLSearchParams('q=Matrix&type=movie'), matrixFetcher(), { TMDB_API_KEY: 'x' });
  const body = JSON.parse(result.body);
  assert.equal(body.tmdbLookup, true);
  assert.ok(body.titles.every(t => t.type === 'movie'));
});

test('la selección conserva calidad, reserva de español y detalles del archivo verificado', () => {
  const hash = n => n.toString(16).padStart(40, '0');
  const candidates = [
    { name: 'Example 2160p English', hash: hash(1), seeders: 100, leechers: 5, publishedAt: '2026-01-10', verified: true },
    { name: 'Example 1080p English', hash: hash(2), seeders: 90, ageText: '3 days ago', verified: true },
    { name: 'Example 1080p Latino', hash: hash(3), seeders: 0, verified: true },
    { name: 'Example 2160p English verified', hash: hash(1), seeders: 1, leechers: 9, publishedAt: '2025-12-01', verified: true, fileIdx: 3 }
  ];
  const collect = [];
  const result = selectStreams(candidates, {
    meta: { name: 'Example' }, type: 'series', season: 1, episode: 1,
    config: { qualities: ['2160p', '1080p'], languages: ['ingles', 'latino'], sort: 'quality', limit: 3 }, collect
  });
  assert.deepEqual(result.map(item => item.infoHash), [hash(1), hash(2), hash(3)]);
  assert.equal(result[0].fileIdx, 3);
  assert.equal(collect[0].fileIdx, 3);
  assert.equal(collect[0].name, 'Example 2160p English verified');
  assert.equal(collect[0].quality, '2160p');
  assert.equal(collect[2].languages[0].id, 'latino');
  // Leechers fusionados por hash (máximo real) y fecha publicada más antigua;
  // la edad relativa se conserva tal cual solo cuando la fuente la publica.
  assert.equal(collect[0].leechers, 9);
  assert.equal(collect[0].publishedAt, '2025-12-01T00:00:00.000Z');
  assert.equal(collect[1].ageText, '3 days ago');
  assert.equal(collect[1].leechers, null);
  assert.equal(collect[2].publishedAt, null);
});

test('la selección descarta la fecha ISO imposible en vez de rodarla a otro día', () => {
  const hash = 'c'.repeat(40);
  const collect = [];
  const result = selectStreams([
    { name: 'Example 1080p English', hash, seeders: 10, verified: true, publishedAt: '2025-02-31T10:00:00.000Z' }
  ], {
    meta: { name: 'Example' }, type: 'series', season: 1, episode: 1,
    config: { qualities: ['1080p'], languages: ['ingles'], sort: 'quality', limit: 1 }, collect
  });
  assert.deepEqual(result.map(item => item.infoHash), [hash]);
  assert.equal(collect[0].publishedAt, null, 'el 31 de febrero no se convierte en 3 de marzo');
});

test('la ficha de una serie muy larga cabe; el límite sigue existiendo y no cambia en películas', async () => {
  const { resolveWebWork } = await import('../addon/web-torrents.js');
  const resolver = (type, bytes) => {
    const meta = { id: 'tt0063951', type, name: 'Sesame Street', year: '1969', description: 'x'.repeat(bytes) };
    return resolveWebWork({ imdbId: 'tt0063951', type, season: 1, episode: 1 }, async () => new Response(JSON.stringify({ meta })), {});
  };
  assert.equal((await resolver('series', 3_000_000)).work.name, 'Sesame Street');
  await assert.rejects(resolver('series', 4_100_000), /demasiado grande/);
  await assert.rejects(resolver('movie', 1_000_000), /demasiado grande/);
});

test('filtro ES estricto: entra español genérico, latino y castellano; salen 720p, inglés y unknown', async () => {
  const H720 = 'c'.repeat(40), H1080 = 'd'.repeat(40), H2160 = 'e'.repeat(40);
  const HESP = 'f'.repeat(40), HENG = 'g'.repeat(40), HUNK = 'h'.repeat(40);
  const fetcher = matrixFetcher({
    hits: [
      { title: 'The.Matrix.1999.720p.WEB-DL.Latino', hash: H720, seeders: 900, bytes: 1_000_000_000 },
      { title: 'The.Matrix.1999.1080p.WEB-DL.Latino', hash: H1080, seeders: 3, bytes: 2_000_000_000 },
      { title: 'The.Matrix.1999.2160p.WEB-DL.Castellano', hash: H2160, seeders: 1, bytes: 9_000_000_000 },
      { title: 'The.Matrix.1999.1080p.WEB-DL.Spanish', hash: HESP, seeders: 2, bytes: 2_000_000_000 },
      { title: 'The.Matrix.1999.1080p.WEB-DL.English', hash: HENG, seeders: 999, bytes: 2_000_000_000 },
      { title: 'The.Matrix.1999.1080p.WEB-DL.x264-GROUP', hash: HUNK, seeders: 888, bytes: 2_000_000_000 }
    ]
  });
  const res = await searchWebTorrents(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093')),
    fetcher,
    { providers: ['knaben'], languages: WEB_SPANISH_AUDIO, qualities: ['2160p', '1080p'], env: {}, strictSpanish: true }
  );
  const data = JSON.parse(res.body);
  assert.deepEqual(data.torrents.map(t => t.infoHash).sort(), [H1080, H2160, HESP].sort());
  assert.equal(data.stats.audioFilter, 'spanish-strict');
});

test('la caché separa la política strict de la interna aunque idiomas y obra sean idénticos', async () => {
  const compat = await import('../addon/compat.js');
  const restore = compat.setRuntimeFetch(matrixFetcher());
  try {
    const keys = [];
    const cache = {
      get(key) {
        keys.push(key);
        return Promise.resolve({ status: 200, body: '{}', ttlMs: 1000 });
      }
    };
    const input = parseWebSearchParams(new URLSearchParams('imdb=tt0133093'));
    await searchWebTorrents(input, compat.runtimeFetch, {
      cache, env: {}, languages: WEB_SPANISH_AUDIO, strictSpanish: true
    });
    await searchWebTorrents(input, compat.runtimeFetch, {
      cache, env: {}, languages: WEB_SPANISH_AUDIO, strictSpanish: false
    });
    assert.equal(keys.length, 2);
    assert.match(keys[0], /\nspanish-strict$/);
    assert.match(keys[1], /\ninternal$/);
    assert.notEqual(keys[0], keys[1]);
  } finally { restore(); }
});

test('la búsqueda interna con unknown conserva su contrato y no hereda el filtro estricto de la web', async () => {
  const res = await searchWebTorrents(
    parseWebSearchParams(new URLSearchParams('imdb=tt0133093')),
    matrixFetcher(),
    { providers: ['knaben'], languages: ['unknown'], qualities: ['1080p'], env: {} }
  );
  const data = JSON.parse(res.body);
  assert.deepEqual(data.torrents.map(t => t.infoHash), [H4]);
  assert.equal(data.torrents[0].languages[0].id, 'unknown');
  assert.equal(data.stats.audioFilter, undefined);
});
