import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WEB_ORIGIN, resolveWebOrigin, webSearchLink, webSearchUrl } from '../addon/web-links.js';

test('el origen web por defecto es el dominio que sirve el sitio, sin www', () => {
  assert.equal(DEFAULT_WEB_ORIGIN, 'https://torrent-pro.top');
  assert.equal(resolveWebOrigin({}), DEFAULT_WEB_ORIGIN);
  assert.equal(resolveWebOrigin({ MAGNETAR_WEB_ORIGIN: 'https://torrent-pro.top/' }), 'https://torrent-pro.top');
  assert.equal(resolveWebOrigin({ PUBLIC_ORIGIN: 'https://staging.torrent-pro.top' }), 'https://staging.torrent-pro.top');
  // Un host http ajeno no se publica: se cae al origen por defecto.
  assert.equal(resolveWebOrigin({ MAGNETAR_WEB_ORIGIN: 'http://evil.example' }), DEFAULT_WEB_ORIGIN);
  assert.equal(resolveWebOrigin({ MAGNETAR_WEB_ORIGIN: 'http://localhost:3011' }), 'http://localhost:3011');
});

test('la URL web lleva tipo, IMDb y episodio cuando la obra los tiene', () => {
  assert.equal(
    webSearchUrl({ type: 'series', imdbId: 'tt0944947', season: 2, episode: 5 }),
    'https://torrent-pro.top/search?type=series&imdb=tt0944947&season=2&episode=5'
  );
  // Una película no arrastra temporada ni episodio.
  assert.equal(
    webSearchUrl({ type: 'movie', imdbId: 'tt0133093', season: 2, episode: 5 }),
    'https://torrent-pro.top/search?type=movie&imdb=tt0133093'
  );
  assert.equal(
    webSearchUrl({ type: 'movie', tmdbId: 603 }),
    'https://torrent-pro.top/search?type=movie&tmdb=603'
  );
});

test('sin identidad válida el enlace usa el título o no se publica', () => {
  assert.equal(
    webSearchUrl({ type: 'movie', title: '  Matrix   Reloaded ', imdbId: 'no-es-imdb' }),
    'https://torrent-pro.top/search?type=movie&q=Matrix+Reloaded'
  );
  assert.equal(webSearchUrl({ type: 'movie', title: '   ' }), '');
  assert.equal(webSearchLink({ title: '' }), '');
  assert.equal(
    webSearchLink({ type: 'movie', imdbId: 'tt0133093' }),
    '[Ver en la web](https://torrent-pro.top/search?type=movie&imdb=tt0133093)'
  );
});
