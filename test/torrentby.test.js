import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseTorrentByHtml } from '../addon/index.js';

const hash = '8b06fe44d0e509cdc67bee6a61f301e223f29b29';
const secondHash = '6fbffaf5adbbee76cb21b08802d96def24efffa8';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Fragmento con la estructura actual del buscador: fila con magnet en el icono, título en la ficha,
// tamaño en una celda y pares en otra. No se inventan columnas ni clases inexistentes.
const row = ({ id, name, magnet, size, peers }) => `<tr><td>Сегодня</td><td><a href="/d/?id=${id}">torrent</a><a href="${magnet}">magnet</a></td><td><a href="https://torrent.by/${id}/slug">${name}</a></td><td>${size}</td><td>${peers}</td></tr>`;
const magnetFor = value => `magnet:?xt=urn:btih:${value}&dn=Example&xl=1565836618&tr=http%3A%2F%2Fretracker.local%2Fannounce&tr=udp%3A%2F%2Ftorrent.by%3A2710`;
const PAGE = '<html><head><title>Поиск - torrent.by</title></head><body>';
const searchPage = [
  row({ id: 225055, name: 'Клэйфейс / Clayface (2026) UHD WEB-DL 2160p | 4K | D, P', magnet: magnetFor(hash).replace(/&/g, '&amp;'), size: '19.16 GB', peers: '↑ 0↓ 7' }),
  row({ id: 225048, name: 'Клэйфейс / Clayface (2026) WEB-DL 1080p | D | WinMedia', magnet: magnetFor(secondHash), size: '1.74 GB', peers: '↑ 12↓ 1' }),
  row({ id: 225046, name: 'Клэйфейс / Clayface (2026) WEB-DLRip-AVC | D', magnet: 'https://torrent.by/d/?id=1', size: '1.47 GB', peers: '↑ 0↓ 0' })
].join('');
const page = rows => `${PAGE}${rows}</body></html>`;

test('torrent.by extrae magnets, tamaño y seeders sin duplicar hashes', () => {
  const items = parseTorrentByHtml(searchPage);
  assert.equal(items.length, 2, 'descarta filas sin magnet y hashes repetidos');
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].source, 'torrent.by');
  assert.equal(items[0].size, Math.round(19.16 * 1024 ** 3));
  assert.equal(items[0].seeders, 0);
  assert.equal(items[1].seeders, 12);
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:8b06fe44d0e509cdc67bee6a61f301e223f29b29/);
  assert.equal(items[0].magnet.includes(encodeURIComponent('http://retracker.local/announce')), false, 'no se envían trackers de red local');
  assert.match(items[0].languages, /\[Russian\]/);
});

test('torrent.by consulta /search/?search= y aplica los filtros habituales', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.hostname === 'torrent.by') {
      assert.equal(url.pathname, '/search/');
      assert.equal(url.searchParams.get('search'), 'Clayface 2026');
      return response(page(searchPage));
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['torrentby'], qualities: ['2160p'], languages: ['ruso'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'torrent.by').length, 1);
  assert.equal(streams.length, 1, 'solo la ficha UHD con audio ruso y título coincidente');
  assert.equal(streams[0].infoHash, hash);
  assert.match(streams[0].title, /torrent\.by/);
  assert.match(streams[0].title, /🇷🇺 Ruso/);
});

test('torrent.by no confunde packs de temporada ni episodios vecinos', async () => {
  const seriesRow = (id, name) => row({ id, name, magnet: magnetFor(hash), size: '3.97 GB', peers: '↑ 0↓ 4' });
  const packHash = '369400522a26c7368c3c1ce15524ee5f851ed211';
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Bad Monkey', year: 2026 } });
    if (url.hostname === 'torrent.by') return response(page([
      seriesRow(224969, 'Плохая обезьяна / Bad Monkey [02x01 их 10] (2026) WEB-DL 1080p | D'),
      row({ id: 224970, name: 'Плохая обезьяна / Bad Monkey [02x05 их 10] (2026) WEB-DL 1080p', magnet: magnetFor(packHash), size: '4 GiB', peers: '↑ 1↓ 1' })
    ].join('')));
    throw Error(`URL inesperada: ${url}`);
  };
  const first = await getStreams('series', 'tt123:2:1', fetcher, { providers: ['torrentby'], qualities: ['1080p'], languages: ['ruso'], sort: 'seeders', limit: 10 });
  assert.deepEqual(first.map(item => item.infoHash), [hash]);
  const other = await getStreams('series', 'tt123:2:9', fetcher, { providers: ['torrentby'], qualities: ['1080p'], languages: ['ruso'], sort: 'seeders', limit: 10 });
  assert.deepEqual(other, [], 'un pack con otro episodio no se ofrece');
});
