import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import {
  applyBetterPosters,
  applyPosterProvider,
  betterPosterUrlForMeta,
  isValidMdblistKey
} from '../addon/catalog-options.js';
import { parseConfig } from '../addon/config.js';
import { clearCatalogCache } from '../addon/catalog.js';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';
import { clearPlatformCache } from '../addon/platforms.js';
import {
  buildRatingsMetaLinks,
  buildRatingsStreamCard,
  clearRatingsCache,
  enrichMetaWithRatings,
  formatRatingsLine,
  formatSeasonRatingsMap,
  getTitleRatings,
  isValidRatingsIndexUrl,
  normalizeRatingsConfig,
  parseFilmAffinityScoreHtml,
  parseLetterboxdScoreHtml,
  parseMdblistPayload,
  parseMetacriticScoreHtml,
  parseRottenTomatoesScoresHtml,
  parseStaticIndexPayload,
  parseTmdbEpisodeRatings,
  parseWikidataIds
} from '../addon/ratings.js';
import { handleApiRequest } from '../addon/http.js';

function createMockRes() {
  const headers = {};
  return {
    status: 200,
    headers,
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status;
      this.headersSent = true;
      for (const [k, v] of Object.entries(extra)) headers[String(k).toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
      this.writableEnded = true;
    },
    json() { return JSON.parse(this.body); }
  };
}

const encodeToken = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');

test('BetterPosters sin clave genera URLs IMDb/TMDb y convive con RPDB', () => {
  const metas = [
    { id: 'tt0133093', type: 'movie', name: 'The Matrix', poster: 'https://orig/1.jpg' },
    { id: 'tmdb:1399', type: 'series', name: 'Game of Thrones', poster: 'https://orig/2.jpg' },
    { id: 'unknown:1', type: 'movie', name: 'Other', poster: 'https://orig/3.jpg' }
  ];
  assert.equal(betterPosterUrlForMeta(metas[0], 'avg'), 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg');
  assert.equal(betterPosterUrlForMeta(metas[0], 'MC'), 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg?rs=MC');
  assert.equal(betterPosterUrlForMeta(metas[1], 'RT'), 'https://btttr.cc/poster/tmdb/poster-default/series-1399.jpg?rs=RT');
  assert.equal(betterPosterUrlForMeta(metas[2], 'IM'), null);

  const bp = applyBetterPosters(metas, 'LB');
  assert.equal(bp[0].poster, 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg?rs=LB');
  assert.equal(bp[1].poster, 'https://btttr.cc/poster/tmdb/poster-default/series-1399.jpg?rs=LB');
  assert.equal(bp[2].poster, 'https://orig/3.jpg');

  // RPDB sigue funcionando en tokens heredados sin posterProvider explícito.
  const rpdbLegacy = applyPosterProvider(metas, { rpdbKey: 't0-free-rpdb' });
  assert.equal(rpdbLegacy[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  // posterProvider: 'betterposters' tiene prioridad.
  const bpOverride = applyPosterProvider(metas, { posterProvider: 'betterposters', posterRatingSource: 'RE', rpdbKey: 't0-free-rpdb' });
  assert.equal(bpOverride[0].poster, 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg?rs=RE');
  // posterProvider: 'none' no reescribe.
  assert.equal(applyPosterProvider(metas, { posterProvider: 'none', rpdbKey: 't0-free-rpdb' })[0].poster, 'https://orig/1.jpg');
});

test('parseConfig valida posterProvider, posterRatingSource, mdblistKey y ratings sin alterar tokens heredados', () => {
  const base = { qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 20 };
  const legacy = parseConfig(encodeToken(base), {});
  assert.equal('posterProvider' in legacy, false);
  assert.equal('posterRatingSource' in legacy, false);
  assert.equal('mdblistKey' in legacy, false);
  assert.equal('ratings' in legacy, false);

  assert.equal(isValidMdblistKey('abc12345_key'), true);
  assert.equal(isValidMdblistKey('short'), false);
  assert.equal(isValidMdblistKey('bad key 12345'), false);

  const parsed = parseConfig(encodeToken({
    ...base,
    posterProvider: 'betterposters',
    posterRatingSource: 'MC',
    mdblistKey: '  mdb_free_key_2026  ',
    ratings: { enabled: true, includeMeta: true, episodes: true, publicLookup: true, sources: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'filmaffinity'] }
  }), {});
  assert.equal(parsed.posterProvider, 'betterposters');
  assert.equal(parsed.posterRatingSource, 'MC');
  assert.equal(parsed.mdblistKey, 'mdb_free_key_2026');
  assert.deepEqual(parsed.ratings, {
    enabled: true,
    includeMeta: true,
    episodes: true,
    publicLookup: true,
    sources: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'filmaffinity']
  });

  // Valores inválidos se rechazan con null.
  assert.equal(parseConfig(encodeToken({ ...base, posterProvider: 'evil' }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, posterRatingSource: 'XX' }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, mdblistKey: 'no' }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, ratings: { enabled: 'yes' } }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, ratings: { enabled: true, sources: [] } }), {}), null);
  assert.equal(parseConfig(encodeToken({ ...base, ratings: { enabled: true, sources: ['invalid'] } }), {}), null);
  assert.equal(normalizeRatingsConfig({ enabled: true, extra: 1 }), null);
});

test('parsers de MDBList, RT/Popcornmeter, Metacritic, Letterboxd, FilmAffinity, Wikidata y TMDb episodios', () => {
  const mdb = parseMdblistPayload({
    certification: 'R',
    ids: { tmdb: 603, trakt: 481, mal: 123 },
    ratings: [
      { source: 'imdb', value: 8.7, votes: 2100000 },
      { source: 'tomatoes', value: 83, url: '/m/matrix' },
      { source: 'popcorn', value: 85, url: '/m/matrix' },
      { source: 'metacritic', value: 73, url: '/the-matrix' },
      { source: 'metacriticuser', value: 8.9, url: '/the-matrix' },
      { source: 'letterboxd', value: 4.2, url: '/film/the-matrix/' },
      { source: 'trakt', value: 86 },
      { source: 'tmdb', value: 82 },
      { source: 'rogerebert', value: 3, url: '//evil.example/x' },
      { source: 'myanimelist', value: 8.8 },
      { source: 'mdblist', value: 84 }
    ]
  }, 'movie', 'tt0133093');
  assert.equal(mdb.certification, 'R');
  assert.equal(mdb.scores.imdb.value, 8.7);
  assert.equal(mdb.scores.tomatoes.value, 83);
  assert.equal(mdb.scores.popcorn.value, 85);
  assert.equal(mdb.scores.metacritic.url, 'https://www.metacritic.com/movie/the-matrix');
  assert.equal(mdb.scores.tmdb.value, 8.2, 'normaliza TMDB de 0-100 a /10');
  assert.equal(mdb.scores.rogerebert.url, 'https://www.imdb.com/title/tt0133093/', 'rechaza rutas protocol-relative');
  assert.equal(mdb.scores.mal.url, 'https://myanimelist.net/anime/123');

  assert.deepEqual(
    parseRottenTomatoesScoresHtml('<script id="media-scorecard-json">{"criticsScore":{"scorePercent":"92%","certified":true},"audienceScore":{"scorePercent":"89%","certified":true}}</script>'),
    { tomatoes: 92, popcorn: 89, criticsCertified: true, audienceCertified: true }
  );
  assert.equal(
    parseMetacriticScoreHtml('<script type="application/ld+json">{"aggregateRating":{"ratingValue":81}}</script>'),
    81
  );
  assert.equal(
    parseLetterboxdScoreHtml('<meta name="twitter:data2" content="4.1 out of 5">'),
    4.1
  );
  assert.equal(
    parseFilmAffinityScoreHtml('<div itemprop="ratingValue" content="7,9">7,9</div>'),
    7.9
  );
  assert.deepEqual(
    parseWikidataIds({ results: { bindings: [{
      rt: { value: 'm/the_matrix' },
      mc: { value: 'movie/the-matrix' },
      lb: { value: 'the-matrix' },
      fa: { value: '932476' }
    }] } }),
    { rt: 'm/the_matrix', mc: 'movie/the-matrix', lb: 'the-matrix', fa: '932476' }
  );

  const ep = parseTmdbEpisodeRatings({
    episodes: [
      { episode_number: 1, vote_average: 8.4, vote_count: 100 },
      { episode_number: 2, vote_average: 7.2, vote_count: 90 },
      { episode_number: 3, vote_average: 9.1, vote_count: 150 }
    ]
  }, 3);
  assert.equal(ep.current.value, 9.1);
  assert.match(formatSeasonRatingsMap(ep, 3), /E1 8\.4 · E2 7\.2 · \[E3 9\.1\]/);

  const staticParsed = parseStaticIndexPayload({ imdb: 8.4, tomatoes: 92, popcorn: 89, filmaffinity: 7.9, rtUrl: 'https://www.rottentomatoes.com/m/matrix' }, 'tt0133093');
  assert.equal(staticParsed.scores.popcorn.value, 89);
  assert.equal(staticParsed.scores.filmaffinity.value, 7.9);

  assert.equal(isValidRatingsIndexUrl('https://example.github.io/ratings'), 'https://example.github.io/ratings');
  assert.equal(isValidRatingsIndexUrl('http://example.github.io/ratings'), null);
  assert.equal(isValidRatingsIndexUrl('https://127.0.0.1/ratings'), null);
  assert.equal(isValidRatingsIndexUrl('https://user:pass@example.com/ratings'), null);
  assert.equal(isValidRatingsIndexUrl('https://example.com/ratings?x=1'), null);
});

test('getTitleRatings fusiona MDBList, índice estático, TMDb episodios y búsqueda pública sin clave', async () => {
  clearRatingsCache();
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return { ok: true, json: async () => ({ meta: { id: 'tt0944947', name: 'Demo Show', imdbRating: '9.2', description: 'Original' } }) };
    }
    if (url.hostname === 'query.wikidata.org') {
      return { ok: true, json: async () => ({ results: { bindings: [{
        rt: { value: 'tv/demo_show' }, mc: { value: 'tv/demo-show' }, lb: { value: 'demo-show' }, fa: { value: '123456' }
      }] } }) };
    }
    if (url.hostname === 'www.rottentomatoes.com') {
      return { ok: true, text: async () => '<script id="media-scorecard-json">{"criticsScore":{"scorePercent":"89%"},"audienceScore":{"scorePercent":"91%"}}</script>' };
    }
    if (url.hostname === 'www.metacritic.com') {
      return { ok: true, text: async () => '<script type="application/ld+json">{"aggregateRating":{"ratingValue":86}}</script>' };
    }
    if (url.hostname === 'letterboxd.com') {
      return { ok: true, text: async () => '<meta name="twitter:data2" content="4.3 out of 5">' };
    }
    if (url.hostname === 'www.filmaffinity.com') {
      return { ok: true, text: async () => '<div itemprop="ratingValue" content="8,5">8,5</div>' };
    }
    if (url.hostname === 'ratings.example.org') {
      if (url.pathname.endsWith('/by-imdb/tt0944947.json')) {
        return { ok: true, json: async () => ({ imdb: 9.2, trakt: 90 }) };
      }
      if (url.pathname.endsWith('/episodes/tt0944947.json')) {
        return { ok: true, json: async () => ({ seasons: { '1': [{ e: 1, r: 8.8, v: 5000 }, { e: 2, r: 7.4, v: 4200 }] } }) };
      }
    }
    if (url.hostname === 'api.themoviedb.org') {
      if (url.pathname.includes('/find/')) {
        return { ok: true, json: async () => ({ tv_results: [{ id: 1399, vote_average: 8.4, vote_count: 20000 }] }) };
      }
      if (url.pathname.includes('/season/1')) {
        return { ok: true, json: async () => ({ episodes: [{ episode_number: 1, vote_average: 8.7 }] }) };
      }
    }
    return { ok: false, json: async () => ({}), text: async () => '' };
  };

  const ratings = await getTitleRatings({
    type: 'series',
    id: 'tt0944947:1:1',
    config: {
      ratings: {
        enabled: true, includeMeta: true, episodes: true, publicLookup: true,
        sources: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'trakt', 'tmdb', 'filmaffinity']
      }
    },
    fetcher,
    env: { RATINGS_INDEX_URL: 'https://ratings.example.org', TMDB_API_KEY: '0123456789abcdef0123456789abcdef' }
  });
  const line = formatRatingsLine(ratings);
  assert.match(line, /IMDb 9\.2/);
  assert.match(line, /RT 89%/);
  assert.match(line, /Popcorn 91%/);
  assert.match(line, /MC 86/);
  assert.match(line, /LB 4\.3\/5/);
  assert.match(line, /Trakt 90%/);
  assert.match(line, /TMDb 8\.4/);
  assert.match(line, /FA 8\.5/);
  assert.doesNotMatch(line, /[🟩🟨🟧🟥🍅🍿🤢]/);

  const card = buildRatingsStreamCard({
    ratings, type: 'series', imdbId: 'tt0944947', season: 1, episode: 1,
    selectedSources: ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'letterboxd', 'trakt', 'tmdb', 'filmaffinity'],
    showEpisodes: true
  });
  assert.equal(card.name, 'Puntuaciones');
  assert.match(card.title, /Episodio S01E01: 8\.8\/10 \(IMDb\)/);
  assert.match(card.title, /Mapa T1: \[E1 8\.8\] · E2 7\.4/);
  assert.doesNotMatch(card.title, /[🟩🟨🟧🟥🍅🍿🤢]/);

  const links = buildRatingsMetaLinks(ratings, ['imdb', 'tomatoes', 'popcorn', 'filmaffinity'], 'tt0944947');
  assert.equal(links.length, 4);
  assert.ok(links.every(l => l.category === 'Ratings' && l.url.startsWith('https://')));

  const meta = enrichMetaWithRatings(ratings.cinemetaMeta, ratings, {
    posterProvider: 'betterposters',
    posterRatingSource: 'RT',
    ratings: { sources: ['imdb', 'tomatoes', 'popcorn'] }
  });
  assert.equal(meta.poster, 'https://btttr.cc/poster/imdb/poster-default/tt0944947.jpg?rs=RT');
  assert.equal(meta.imdbRating, '9.2');
  assert.match(meta.description, /RT 89%/);
  assert.equal(meta.links[0].category, 'Ratings');
});

test('HTTP sirve BetterPosters sin clave, tarjeta en streams, recurso meta opcional y no-store con mdblistKey', async () => {
  clearCatalogCache();
  clearNuvioCatalogCache();
  clearPlatformCache();
  clearRatingsCache();

  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname.includes('cinemeta')) {
      if (url.pathname.includes('/meta/')) {
        return { ok: true, json: async () => ({ meta: { id: 'tt0133093', type: 'movie', name: 'The Matrix', imdbRating: '8.7', description: 'Neo learns the truth.' } }) };
      }
      return { ok: true, json: async () => ({ metas: [{ id: 'tt0133093', type: 'movie', name: 'The Matrix' }] }) };
    }
    if (url.hostname === 'api.mdblist.com') {
      return { ok: true, json: async () => ({
        ids: { tmdb: 603, trakt: 481 },
        certification: 'R',
        ratings: [
          { source: 'imdb', value: 8.7 },
          { source: 'tomatoes', value: 83, url: '/m/matrix' },
          { source: 'popcorn', value: 85, url: '/m/matrix' },
          { source: 'metacritic', value: 73, url: '/the-matrix' }
        ]
      }) };
    }
    if (url.hostname.includes('fanpelis') || url.pathname.includes('/stream/')) {
      return { ok: true, json: async () => ({ streams: [{ name: 'FanPelis · HLS', url: 'https://cdn.example/master.m3u8' }] }) };
    }
    return { ok: false, json: async () => ({}), text: async () => '' };
  };

  const request = async url => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url, headers: { host: 'example.test' } }, res, fetcher);
    return res;
  };

  // Manifiesto por defecto NO anuncia meta.
  const defaultManifest = await request('/manifest.json');
  assert.equal(defaultManifest.json().resources.includes('meta'), false);

  const token = encodeToken({
    region: 'NI', linkMode: 'hls', qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 20,
    catalogs: { imdb: true, nuvio: false, tmdb: false },
    posterProvider: 'betterposters',
    posterRatingSource: 'MC',
    mdblistKey: 'mdb_user_key_1234',
    ratings: { enabled: true, includeMeta: true, episodes: true, publicLookup: false, sources: ['imdb', 'tomatoes', 'popcorn', 'metacritic'] }
  });

  const manifestRes = await request(`/${token}/manifest.json`);
  assert.equal(manifestRes.headers['cache-control'], 'no-store');
  assert.deepEqual(manifestRes.json().resources, ['stream', 'catalog', 'meta']);

  const catalogRes = await request(`/${token}/catalog/movie/cm_top.json`);
  assert.equal(catalogRes.headers['cache-control'], 'no-store');
  assert.equal(catalogRes.json().metas[0].poster, 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg?rs=MC');

  const metaRes = await request(`/${token}/meta/movie/tt0133093.json`);
  assert.equal(metaRes.status, 200);
  assert.equal(metaRes.headers['cache-control'], 'no-store');
  const metaBody = metaRes.json().meta;
  assert.equal(metaBody.poster, 'https://btttr.cc/poster/imdb/poster-default/tt0133093.jpg?rs=MC');
  assert.equal(metaBody.imdbRating, '8.7');
  assert.match(metaBody.description, /Popcorn 85%/);
  assert.ok(metaBody.links.some(l => l.name === 'MC 73'));

  const streamRes = await request(`/${token}/stream/movie/tt0133093.json`);
  assert.equal(streamRes.status, 200);
  assert.equal(streamRes.headers['cache-control'], 'no-store');
  const streams = streamRes.json().streams;
  assert.equal(streams[0].name, 'Magnetar');
  assert.equal(streams[1].name, 'Puntuaciones');
  assert.match(streams[1].title, /IMDb 8\.7/);
  assert.match(streams[1].title, /RT 83%/);
  assert.match(streams[1].title, /Popcorn 85%/);
  assert.match(streams[1].title, /MC 73/);
  assert.equal(streams[1].externalUrl, 'https://www.imdb.com/title/tt0133093/');
});

test('UI /configure soporta BetterPosters, tarjeta WuPlay, MDBList, strip de URL y 4 idiomas', async () => {
  const scripts = {};
  for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js']) {
    scripts[file] = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
  }
  let html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
  for (const file of Object.keys(scripts)) {
    html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${scripts[file]}</script>`);
  }

  const dom = new JSDOM(html, { url: 'https://example.com/configure', runScripts: 'dangerously' });
  let restored;
  try {
    await new Promise(resolve => dom.window.setTimeout(resolve, 25));
    const { document, Event } = dom.window;
    // Seleccionar BetterPosters oculta campo RPDB y muestra fuente.
    const provider = document.querySelector('#poster-provider');
    provider.value = 'betterposters';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#poster-rating-source-wrap').hidden, false);
    assert.equal(document.querySelector('#rpdb-key-wrap').hidden, true);
    assert.equal(document.querySelector('#summary-posters').textContent, 'BetterPosters (sin clave)');
    assert.equal(document.querySelector('#catalog-rpdb-badge').textContent, 'Sin clave');

    document.querySelector('#poster-rating-source').value = 'MC';
    document.querySelector('#poster-rating-source').dispatchEvent(new Event('change', { bubbles: true }));

    // Activar puntuaciones + meta + episodios + búsqueda pública + MDBList.
    document.querySelector('#ratings-enabled').checked = true;
    document.querySelector('#ratings-include-meta').checked = true;
    document.querySelector('#ratings-episodes').checked = true;
    document.querySelector('#ratings-public-lookup').checked = true;
    document.querySelector('#ratings-enabled').dispatchEvent(new Event('change', { bubbles: true }));

    const mdb = document.querySelector('#mdblist-key');
    mdb.value = 'bad';
    mdb.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.ok(document.querySelector('#ratings-card').hasAttribute('data-credential-invalid'));

    mdb.value = 'mdb_free_key_2026';
    mdb.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.equal(document.querySelector('#mdblist-badge').textContent, 'Usando tu clave');
    assert.equal(document.querySelector('#ratings-badge').textContent, 'Activo');
    assert.match(document.querySelector('#ratings-preview-line').textContent, /Popcorn 89%/);
    assert.equal(document.querySelectorAll('.rating-logo-sprite symbol').length, 12);
    assert.equal(document.querySelectorAll('.rating-source-chip .rating-logo use').length, 12);
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 12);
    assert.equal(document.querySelectorAll('#ratings-preview-chips .rating-pill svg use').length, 12);
    assert.equal(document.querySelector('#ratings-preview-chips [data-rating-source="popcorn"] strong').textContent, '89%');
    assert.equal(document.querySelector('#ratings-preview-chips [data-rating-source="mal"] strong').textContent, '8.7');
    assert.equal(document.querySelector('#ratings-preview-map .episode-pill--current').textContent, 'E3 8.6');
    assert.doesNotMatch(document.querySelector('#ratings-preview-card').textContent, /[🟩🟨🟧🟥🍅🍿🤢]/);

    // Idioma inglés actualiza etiquetas y textos dinámicos.
    document.querySelector('#page-language').value = 'en';
    document.querySelector('#page-language').dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#summary-posters').textContent, 'BetterPosters (no key)');
    assert.equal(document.querySelector('#ratings-badge').textContent, 'Active');
    assert.equal(document.querySelector('#ratings-count').textContent, '12 selected');
    assert.equal(document.querySelector('#summary-ratings').textContent, '12 plat. · card · meta · map · public');
    assert.ok(document.querySelector('#ratings-section'));
    assert.ok(document.querySelector('.config-navigation a[href="#ratings-section"]'));

    // Atajos de plataformas de puntuación (core, keyless, anime, none, all).
    document.querySelector('[data-rating-preset="core"]').click();
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 6);
    assert.equal(document.querySelector('[data-rating-preset="core"]').getAttribute('aria-pressed'), 'true');
    assert.equal(document.querySelector('#ratings-count').textContent, '6 selected');

    document.querySelector('[data-rating-preset="keyless"]').click();
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 2);

    document.querySelector('[data-rating-preset="anime"]').click();
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 5);

    document.querySelector('[data-rating-preset="none"]').click();
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 0);
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.equal(document.querySelector('#ratings-count').textContent, 'None selected');

    document.querySelector('[data-rating-preset="all"]').click();
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 12);
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.equal(document.querySelector('[data-rating-preset="all"]').getAttribute('aria-pressed'), 'true');

    const cfgUrl = document.querySelector('#url').textContent;
    const cfg = JSON.parse(Buffer.from(new URL(cfgUrl).pathname.split('/')[1], 'base64url').toString());
    assert.equal(cfg.posterProvider, 'betterposters');
    assert.equal(cfg.posterRatingSource, 'MC');
    assert.equal(cfg.mdblistKey, 'mdb_free_key_2026');
    assert.equal(cfg.ratings.enabled, true);
    assert.equal(cfg.ratings.includeMeta, true);
    assert.equal(cfg.ratings.episodes, true);
    assert.equal(cfg.ratings.publicLookup, true);
    assert.equal('sources' in cfg.ratings, false, 'con las 12 plataformas por defecto se omite sources para acortar el token');
    assert.equal(parseConfig(new URL(cfgUrl).pathname.split('/')[1], {}).ratings.sources.length, 12);

    // Reabrir enlace con mdblistKey limpia la barra de direcciones.
    restored = new JSDOM(html, { url: cfgUrl.replace('/manifest.json', '/configure'), runScripts: 'dangerously' });
    assert.equal(restored.window.location.pathname, '/configure');
    assert.equal(restored.window.document.querySelector('#poster-provider').value, 'betterposters');
    assert.equal(restored.window.document.querySelector('#poster-rating-source').value, 'MC');
    assert.equal(restored.window.document.querySelector('#mdblist-key').value, 'mdb_free_key_2026');
    assert.equal(restored.window.document.querySelector('#ratings-enabled').checked, true);

    // Reset limpia los interruptores y mantiene las 12 plataformas marcadas por defecto.
    document.querySelector('#reset-config').click();
    assert.equal(document.querySelector('#poster-provider').value, 'openposterdb');
    assert.equal(document.querySelector('#display-info').checked, true);
    assert.equal(document.querySelector('#display-poster').checked, false);
    assert.equal(document.querySelector('#mdblist-key').value, '');
    assert.equal(document.querySelector('#ratings-enabled').checked, false);
    assert.equal(document.querySelectorAll('.rating-source-chip input:checked').length, 12);
    assert.equal(document.querySelectorAll('#ratings-preview-chips .rating-pill svg use').length, 12);
  } finally {
    restored?.window.close();
    dom.window.close();
  }
});
