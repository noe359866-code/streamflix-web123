import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPEN_POSTERDB_OPTIONS,
  OPEN_POSTERDB_PUBLIC_KEY,
  applyOpenPosterDb,
  normalizeOpenPosterDbOptions,
  openPosterDbUrlForMeta
} from '../addon/catalog-options.js';
import { parseConfig } from '../addon/config.js';
import { enrichMetaWithRatings } from '../addon/ratings.js';

const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const baseConfig = {
  qualities: ['1080p'], languages: ['latino'], languageVersion: 2,
  sort: 'seeders', limit: 20, region: 'NI'
};
const providerConfig = (overrides = {}) => ({
  posterProvider: 'openposterdb',
  posterOptions: { ...DEFAULT_OPEN_POSTERDB_OPTIONS, backdrops: true },
  ratings: { sources: ['imdb', 'tmdb', 'tomatoes'] },
  ...overrides
});

test('OpenPosterDB normaliza sólo opciones documentadas y conserva valores legacy', () => {
  assert.deepEqual(normalizeOpenPosterDbOptions({}), DEFAULT_OPEN_POSTERDB_OPTIONS);
  assert.equal(normalizeOpenPosterDbOptions(null), null);
  assert.equal(normalizeOpenPosterDbOptions([]), null);
  assert.equal(normalizeOpenPosterDbOptions({ position: 'center' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ badgeStyle: 'horizontal' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ labelStyle: 'plain' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ badgeSize: 'xxl' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ badgeShape: 'square' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ badgeBackground: 'blue' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ ratingsLimit: -1 }), null);
  assert.equal(normalizeOpenPosterDbOptions({ ratingsLimit: 11 }), null);
  assert.equal(normalizeOpenPosterDbOptions({ ratingsLimit: 2.5 }), null);
  assert.equal(normalizeOpenPosterDbOptions({ backdrops: 'yes' }), null);
  assert.equal(normalizeOpenPosterDbOptions({ apiKey: 'private-key' }), null);
  assert.deepEqual(normalizeOpenPosterDbOptions({
    position: 'tr', badgeStyle: 'v', labelStyle: 'i', badgeSize: 'xl',
    badgeShape: 'p', badgeBackground: 't', ratingsLimit: 0, backdrops: true
  }), {
    position: 'tr', badgeStyle: 'v', labelStyle: 'i', badgeSize: 'xl',
    badgeShape: 'p', badgeBackground: 't', ratingsLimit: 0, backdrops: true
  });

  const legacy = parseConfig(encodeToken(baseConfig), {});
  assert.equal('posterProvider' in legacy, false);
  assert.equal('posterOptions' in legacy, false);
  const configured = parseConfig(encodeToken({
    ...baseConfig,
    posterProvider: 'openposterdb',
    posterOptions: { position: 'tl', ratingsLimit: 2, backdrops: true }
  }), {});
  assert.equal(configured.posterProvider, 'openposterdb');
  assert.deepEqual(configured.posterOptions, {
    ...DEFAULT_OPEN_POSTERDB_OPTIONS,
    position: 'tl', ratingsLimit: 2, backdrops: true
  });
  assert.deepEqual(parseConfig(encodeToken({ ...baseConfig, posterProvider: 'openposterdb' }), {}).posterOptions,
    DEFAULT_OPEN_POSTERDB_OPTIONS);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig, posterProvider: 'openposterdb', posterOptions: { position: 'invalid' }
  }), {}), null);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig, posterProvider: 'none', posterOptions: {}
  }), {}), null);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig, posterProvider: 'openposterdb', posterOptions: { key: 'secret' }
  }), {}), null);
});

test('OpenPosterDB construye URLs públicas allowlistadas, orden y exclusiones de fuentes', () => {
  const config = providerConfig({
    posterOptions: {
      position: 'br', badgeStyle: 'h', labelStyle: 'o', badgeSize: 'm',
      badgeShape: 'r', badgeBackground: 'd', ratingsLimit: 3, backdrops: false
    },
    ratings: { sources: ['tmdb', 'imdb', 'filmaffinity'] }
  });
  const raw = openPosterDbUrlForMeta({ id: 'tt0133093', type: 'movie' }, 'poster', config);
  const url = new URL(raw);
  assert.equal(url.origin, 'https://openposterdb.com');
  assert.equal(url.pathname, `/t0-free-rpdb/imdb/poster-default/tt0133093.jpg`);
  assert.equal(url.pathname.includes(OPEN_POSTERDB_PUBLIC_KEY), true);
  assert.equal(url.searchParams.get('position'), 'br');
  assert.equal(url.searchParams.get('badge_style'), 'h');
  assert.equal(url.searchParams.get('label_style'), 'o');
  assert.equal(url.searchParams.get('badge_size'), 'm');
  assert.equal(url.searchParams.get('badge_shape'), 'r');
  assert.equal(url.searchParams.get('badge_background'), 'd');
  assert.equal(url.searchParams.get('ratings_limit'), '3');
  assert.equal(url.searchParams.get('ratings_order'), 'tmdb,imdb');
  assert.deepEqual(url.searchParams.get('ratings_exclude').split(',').sort(),
    ['rt', 'rta', 'mc', 'trakt', 'lb', 'mal', 'mdblist', 'ebert'].sort());
  // Contrato deliberadamente limitado: diseño curado del póster (fit=blur
  // para el marco 2:3 exacto, imageSize medium y font_size explícitos).
  assert.equal(url.searchParams.get('font_size'), 'm');
  assert.equal(url.searchParams.get('fit'), 'blur');
  assert.equal(url.searchParams.get('imageSize'), 'medium');
  assert.deepEqual([...url.searchParams.keys()].sort(), [
    'position', 'badge_style', 'label_style', 'badge_size', 'badge_shape',
    'badge_background', 'font_size', 'ratings_limit', 'ratings_order', 'ratings_exclude',
    'fit', 'imageSize'
  ].sort());
  for (const unsupported of [
    'backdrops', 'badge_direction', 'image_source',
    'lang', 'textless', 'split', 'blur', 'api_key'
  ]) {
    assert.equal(url.searchParams.has(unsupported), false, unsupported);
  }
  assert.equal(url.username, '');
  assert.equal(url.password, '');
});

test('OpenPosterDB usa IMDb para póster y conserva TMDb para backdrop sin inventar IDs', () => {
  const config = providerConfig();
  const meta = {
    id: 'tt0133093', tmdbId: 603, type: 'movie', name: 'Matrix',
    poster: 'https://images.example/original-poster.jpg',
    background: 'https://images.example/original-backdrop.jpg'
  };
  const [result] = applyOpenPosterDb([meta], config);
  assert.equal(new URL(result.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  const backdropUrl = new URL(result.background);
  assert.equal(backdropUrl.pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
  // Con los defaults del póster, el backdrop usa su diseño curado propio
  // (tr/v/5, insets) en vez de heredar la fila inferior del póster.
  assert.equal(backdropUrl.searchParams.get('position'), 'tr');
  assert.equal(backdropUrl.searchParams.get('badge_style'), 'v');
  assert.equal(backdropUrl.searchParams.get('ratings_limit'), '5');
  assert.equal(backdropUrl.searchParams.get('font_size'), 'm');
  assert.equal(backdropUrl.searchParams.get('imageSize'), 'medium');
  assert.equal(backdropUrl.searchParams.get('edge_inset_x'), '2');
  assert.equal(backdropUrl.searchParams.get('edge_inset_y'), '5');
  assert.equal(backdropUrl.searchParams.has('fit'), false, 'fit es sólo de póster');
  assert.equal(backdropUrl.searchParams.has('backdrops'), false);
  assert.equal(result.id, 'tt0133093');
  assert.equal(result.tmdbId, 603);

  const series = applyOpenPosterDb([{ id: 'tmdb:1399', type: 'series', poster: 'original' }], config)[0];
  assert.equal(new URL(series.poster).pathname, '/t0-free-rpdb/tmdb/poster-default/series-1399.jpg');
  assert.equal(new URL(series.background).pathname, '/t0-free-rpdb/tmdb/backdrop-default/series-1399.jpg');

  // Una opción explícita distinta del default manda también en el backdrop.
  const customBackdrop = new URL(applyOpenPosterDb([meta], providerConfig({
    posterOptions: { ...DEFAULT_OPEN_POSTERDB_OPTIONS, position: 'br', badgeStyle: 'h', ratingsLimit: 4, backdrops: true }
  }))[0].background);
  assert.equal(customBackdrop.searchParams.get('position'), 'br');
  assert.equal(customBackdrop.searchParams.get('badge_style'), 'h');
  assert.equal(customBackdrop.searchParams.get('ratings_limit'), '4');

  const withoutBackdrops = applyOpenPosterDb([meta], providerConfig({
    posterOptions: { ...DEFAULT_OPEN_POSTERDB_OPTIONS, backdrops: false }
  }))[0];
  assert.equal(withoutBackdrops.background, meta.background);

  const incompatible = { id: 'local:42', type: 'movie', poster: 'original', background: 'fondo' };
  assert.equal(applyOpenPosterDb([incompatible], config)[0], incompatible);
  assert.equal(openPosterDbUrlForMeta(incompatible, 'poster', config), null);
  assert.equal(openPosterDbUrlForMeta({ id: 'tt0133093', type: 'movie' }, 'logo', config), null);
});

test('OpenPosterDB no activa imágenes externas en offline ni inventa fuentes incompatibles', () => {
  const meta = { id: 'tt0133093', type: 'movie', poster: 'original', background: 'fondo' };
  const offline = providerConfig({ ratings: { offline: true, sources: ['imdb'] } });
  assert.equal(applyOpenPosterDb([meta], offline)[0], meta);
  assert.equal(openPosterDbUrlForMeta(meta, 'poster', offline), null);

  const unsupported = providerConfig({ ratings: { sources: ['filmaffinity', 'metacriticuser'] } });
  assert.equal(applyOpenPosterDb([meta], unsupported)[0], meta);
  assert.equal(openPosterDbUrlForMeta(meta, 'poster', unsupported), null);

  const noBadges = providerConfig({
    posterOptions: { ...DEFAULT_OPEN_POSTERDB_OPTIONS, ratingsLimit: 0 }
  });
  const url = new URL(openPosterDbUrlForMeta(meta, 'poster', noBadges));
  assert.equal(url.searchParams.get('ratings_limit'), '0');
});

test('las fichas enriquecidas comparten OpenPosterDB y conservan la carátula original en fallback', () => {
  const base = {
    id: 'tt0133093', moviedb_id: 603, type: 'movie', name: 'Matrix',
    poster: 'https://images.example/poster.jpg', background: 'https://images.example/backdrop.jpg',
    description: 'Sinopsis'
  };
  const ratings = { imdbId: 'tt0133093', scores: { imdb: { source: 'imdb', value: 8.7, scale: 10 } } };
  const enriched = enrichMetaWithRatings(base, ratings, providerConfig());
  assert.equal(new URL(enriched.poster).pathname, '/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(new URL(enriched.background).pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
  assert.match(enriched.description, /8\.7/);

  const offline = enrichMetaWithRatings(base, ratings, providerConfig({
    ratings: { offline: true, sources: ['imdb'] }
  }));
  assert.equal(offline.poster, base.poster);
  assert.equal(offline.background, base.background);

  const legacyRpdb = enrichMetaWithRatings(base, ratings, {
    posterProvider: 'rpdb', rpdbKey: 't0-free-rpdb'
  });
  assert.equal(legacyRpdb.poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg');
  assert.equal(legacyRpdb.background, base.background);
});
