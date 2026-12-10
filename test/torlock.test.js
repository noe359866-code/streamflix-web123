import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseTorlockListHtml, parseTorlockMagnetHtml } from '../addon/index.js';

const hash = 'aa5cd63f732ea104a6f2401323e3a0d2a85e6184';
const secondHash = 'd45d618ec7e73cab0e66b1d2de98063fc6bb415e';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Fila real de torlock: portada, categoría, título, fecha MM/DD/YY, tamaño, seeds y peers.
const row = ({ id, name, date, size, seeds, peers }) => `<tr><td><img src="https://l.t0r.store/t/180/cover/${hash}.webp"></td><td><a href="https://www.torlock.com/movies.html">MOV</a> <a href="https://www.torlock.com/torrent/${id}/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html">${name}</a></td><td>${date}</td><td>${size}</td><td>${seeds}</td><td>${peers}</td></tr>`;
const PAGE = `<html><head><title>Clayface Torrents - Torlock</title></head><body><table>${
  row({ id: 68518856, name: 'Clayface (2026) [1080p] [WEBRip] [5.1]', date: '11/28', size: '2 GB', seeds: 3725, peers: 2279 })
}${row({ id: 68517868, name: 'Clayface 2026 1080p REPACK WEB-DL AAC 5.1 H.264-DUDU', date: '11/28', size: '3.7 GB', seeds: 2711, peers: 1508 })
}${row({ id: 68547171, name: 'Clayface (2026) [Bluray 720p][Esp]', date: '12/01/26', size: '4.7 GB', seeds: 12, peers: 3 })
}</table></body></html>`;

test('torlock lee la tabla con tamaño y pares reales', () => {
  const rows = parseTorlockListHtml(PAGE);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, '68518856');
  assert.equal(rows[0].name, 'Clayface (2026) [1080p] [WEBRip] [5.1]');
  assert.equal(rows[0].size, 2 * 1024 ** 3);
  assert.equal(rows[0].seeders, 3725);
  assert.equal(rows[1].seeders, 2711);
  assert.equal(rows[2].date, '12/01/26', 'acepta también la fecha larga');
});

test('torlock extrae el magnet de la ficha', () => {
  const found = parseTorlockMagnetHtml(`<a href="magnet:?xt=urn:btih:${hash}&dn=Clayface&tr=udp%3A%2F%2Fexplodie.org%3A6969">Magnet</a>`);
  assert.equal(found.hash, hash);
  assert.deepEqual(found.trackers, ['udp://explodie.org:6969']);
  assert.equal(parseTorlockMagnetHtml('<p>sin magnet</p>'), null);
});

test('torlock consulta la sección de series y solo abre las fichas más sembradas', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Bad Monkey', year: 2026 } });
    if (url.hostname === 'www.torlock.com' && url.pathname.startsWith('/television/torrents/')) {
      assert.equal(url.pathname, '/television/torrents/bad-monkey.html');
      return response(`<html><head><title>Bad Monkey Torrents - Torlock</title></head><body><table>${
        row({ id: 1, name: 'Bad Monkey S02E01 1080p WEB H264-CAKES', date: '12/02', size: '3.9 GB', seeds: 761, peers: 230 })
      }${row({ id: 2, name: 'Bad Monkey S02E02 1080p WEB H264-CAKES', date: '12/05', size: '3.8 GB', seeds: 900, peers: 100 })
      }</table></body></html>`);
    }
    if (url.pathname.includes('bad-monkey-s02e01')) return response(`<a href="magnet:?xt=urn:btih:${hash}">m</a>`);
    if (url.pathname.includes('bad-monkey-s02e02')) return response(`<a href="magnet:?xt=urn:btih:${secondHash}">m</a>`);
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt123:2:1', fetcher, {
    providers: ['torlock'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'www.torlock.com').length, 2, 'lista + solo la ficha del S02E01');
  assert.deepEqual(streams.map(item => item.infoHash), [hash], 'solo el S02E01, no el episodio vecino');
  assert.match(streams[0].title, /Torlock/);
  assert.match(streams[0].title, /👤 761/);
});

test('torlock no inventa seeders cuando la tabla no los trae', () => {
  const [only] = parseTorlockListHtml('<tr><td><a href="/torrent/9/x.html">Sin datos</a></td><td>11/28</td></tr>');
  assert.equal(only.seeders, undefined);
  assert.equal(only.size, undefined);
});

test('torlock prioriza la ficha del episodio pedido antes de abrir 12', async () => {
  const many = Array.from({ length: 8 }, (_, index) => row({
    id: 700 + index,
    name: `Bad Monkey S02E0${index + 1} 1080p WEB H264-CAKES`,
    date: '12/02',
    size: '3.9 GB',
    seeds: 900 - index * 10,
    peers: 10
  })).join('');
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Bad Monkey', year: 2026 } });
    if (url.pathname.startsWith('/television/torrents/')) return response(`<html><title>Bad Monkey Torrents - Torlock</title>${many}</html>`);
    const episode = Number(url.pathname.match(/s02e0(\d)/i)?.[1]);
    return response(`<a href="magnet:?xt=urn:btih:${String(episode).repeat(40).slice(0, 40)}">m</a>`);
  };
  const streams = await getStreams('series', 'tt123:2:6', fetcher, {
    providers: ['torlock'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'www.torlock.com').length, 2, 'lista + solo la ficha del S02E06');
  assert.deepEqual(streams.map(item => item.infoHash), ['6666666666666666666666666666666666666666']);
});
