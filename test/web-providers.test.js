import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_PROVIDERS, buildUrl, isProviderCompatible, validProviderTemplate } from '../public/js/providers.js';

const custom = { id: 'custom', movie: 'https://player.example/movie/{imdb}', series: 'https://player.example/tv/{tmdb}/{s}/{e}' };

test('las plantillas rechazan esquemas inseguros, credenciales y variables desconocidas', () => {
  for (const template of ['javascript:alert({imdb})', 'data:text/html,{imdb}', 'http://player.example/{imdb}', 'https://user:password@player.example/{imdb}', 'https://player.example/{unknown}', 'https://player.example/{imdb}/{other}', 'https://player.example/static', 'not a url', null]) {
    assert.equal(validProviderTemplate(template), false, String(template));
    assert.equal(buildUrl({ movie: template }, { type: 'movie', imdb: 'tt1234567' }), null);
  }
  assert.equal(validProviderTemplate(custom.movie), true);
});

test('compatibilidad depende de la plantilla y del tipo, no de un idType compartido', () => {
  const movie = { id: 'tt1234567', type: 'movie' };
  assert.equal(isProviderCompatible(custom, movie), true);
  assert.equal(isProviderCompatible(custom, { ...movie, type: 'series' }), false);
  assert.equal(isProviderCompatible(custom, { ...movie, type: 'series', tmdbId: 42 }), true);
  assert.equal(buildUrl(custom, { type: 'series', tmdb: 42, season: 2, episode: 3 }), 'https://player.example/tv/42/2/3');
  assert.equal(isProviderCompatible({ series: custom.series }, movie), false);
});

test('se validan IDs y episodios y se codifica el idioma', () => {
  for (const tmdb of [-1, 0, 'oops', 1.5, Infinity]) assert.equal(buildUrl(custom, { type: 'series', tmdb }), null);
  for (const episode of [-1, 0, 1000, 2.5, NaN]) assert.equal(buildUrl(custom, { type: 'series', tmdb: 42, episode }), null);
  assert.equal(buildUrl(custom, { type: 'unknown', imdb: 'tt1234567' }), null);
  assert.equal(buildUrl(custom, { type: 'movie', imdb: 'unsafe' }), null);
  const url = buildUrl({ ...custom, langQuery: 'lang' }, { type: 'movie', imdb: 'tt1234567', lang: 'es&admin=true' });
  assert.equal(new URL(url).searchParams.get('lang'), 'es&admin=true');
  assert.equal(new URL(url).searchParams.has('admin'), false);
});

test('las fuentes configuradas no se anuncian como reproducción ni publicidad verificadas', () => {
  assert.ok(BUILTIN_PROVIDERS.every(provider => provider.verificationStatus === 'unknown' && provider.adFree !== true));
  for (const provider of BUILTIN_PROVIDERS) assert.doesNotMatch(provider.description, /sin anuncios|sin publicidad|verificado/i);
});
