import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
const h = '0123456789abcdef0123456789abcdef01234567';
const response = value => ({ ok: true, text: async () => value, json: async () => value });
const row = (category, id, title) => `<tr><td><a href="/category/${category}">category</a></td><td><a href="/detail/${id}" title="${title}">${title}</a></td></tr>`;
test('Yggtorrent.my agrega magnets validados, filtra categoría y año', async () => {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (String(url).endsWith('/recherche/Example')) return response([
      row('films', 1, 'Example.2020.FRENCH.1080p'), row('films', 2, 'Example.2021.FRENCH.1080p'),
      row('jeux', 3, 'Example.2020.FRENCH.1080p'), row('films', 4, 'Example.FRENCH.1080p')
    ].join(''));
    if (String(url).endsWith('/detail/1')) { assert.equal(options.redirect, 'error'); return response(`<a href="magnet:?xt=urn:btih:${h}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet</a>`); }
    throw Error('unexpected ' + url);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, { providers: ['yggmy'], languages: ['frances'], qualities: ['1080p'], limit: 5 });
  assert.equal(streams.length, 1); assert.equal(streams[0].infoHash, h);
  assert.match(streams[0].title, /Yggtorrent\.my/);
  assert.equal(calls.filter(x => x.includes('/detail/')).length, 1);
});
test('Ygg no entrega packs de series o archivos de episodio equivocado', async () => {
  const fetcher = async url => {
    if (String(url).includes('cinemeta')) return response({ meta: { name: 'Example', year: 2020 } });
    if (String(url).includes('/recherche/')) return response(row('series', 2, 'Example.S01.FRENCH.1080p') + row('series', 3, 'Example.S01E03.FRENCH.1080p'));
    throw Error('Unexpected detail request');
  };
  assert.deepEqual(await getStreams('series', 'tt123:1:2', fetcher, { providers: ['yggmy'], limit: 5 }), []);
});
