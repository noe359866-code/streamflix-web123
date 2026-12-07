import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseUindexHtml } from '../addon/index.js';

const hash = 'aa5cd63f732ea104a6f2401323e3a0d2a85e6184';
const secondHash = 'd45d618ec7e73cab0e66b1d2de98063fc6bb415e';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Fila real de uindex: celda de categoría, magnet, título con ficha, tamaño, fecha y pares.
const row = ({ category, name, magnet, size, uploaded, seeders, leechers, id }) => `<tr><td><a href="/search.php?c=${category}">Movies</a></td><td><a href="${magnet}">Download Magnet</a><a href="/details.php?id=${id}">${name}</a></td><td class="sr-col-size">${size}</td><td class="sr-col-uploaded">${uploaded}</td><td class="sr-col-seeders">${seeders}</td><td class="sr-col-leechers">${leechers}</td></tr>`;
const magma = value => `magnet:?xt=urn:btih:${value}&dn=Clayface&tr=udp://tracker.bittor.pw:1337/announce`;
const PAGE = `<html><head><title>UIndex – uindex.org</title></head><body><table class="sr-table"><tbody>${
  row({ category: 1, name: 'Clayface (2026) [1080p] [WEBRip] [5.1]', magnet: magma(hash), size: '2.00 GB', uploaded: '1.2 weeks ago', seeders: '13,126', leechers: '4,192', id: 246683192 })
}${row({ category: 1, name: 'Clayface (2026) [720p] [WEBRip]', magnet: magma(secondHash), size: '994.86 MB', uploaded: '2 days ago', seeders: '3,067', leechers: '750', id: 251044096 })
}${row({ category: 1, name: 'Clayface (2026) [1080p] [WEBRip] [5.1]', magnet: magma(hash), size: '2.00 GB', uploaded: '1.2 weeks ago', seeders: '13,126', leechers: '4,192', id: 246683192 })
}</tbody></table></body></html>`;

test('uindex extrae magnet, tamaño y seeders con separador de miles sin duplicar', () => {
  const items = parseUindexHtml(PAGE);
  assert.equal(items.length, 2, 'descarta el hash repetido');
  assert.equal(items[0].source, 'UIndex');
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].size, Math.round(2 * 1024 ** 3));
  assert.equal(items[0].seeders, 13126);
  assert.equal(items[1].size, Math.round(994.86 * 1024 ** 2));
  assert.equal(items[1].seeders, 3067);
});

test('uindex consulta search.php con el título y el año', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.hostname === 'uindex.org') {
      assert.equal(url.pathname, '/search.php');
      assert.equal(url.searchParams.get('search'), 'Clayface 2026');
      assert.equal(url.searchParams.get('c'), '0');
      return response(PAGE);
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['uindex'], qualities: ['1080p', '720p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'uindex.org').length, 1, 'una sola petición por consulta');
  assert.deepEqual(streams.map(item => item.infoHash), [hash, secondHash]);
  assert.match(streams[0].title, /UIndex/);
});

test('uindex no ofrece episodios vecinos ni packs de temporada', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Bad Monkey', year: 2026 } });
    if (url.hostname === 'uindex.org') return response(`<html><head><title>UIndex – uindex.org</title></head><body><table class="sr-table"><tbody>${
      row({ category: 2, name: 'Bad Monkey S02E05 1080p WEB-DL', magnet: magma(secondHash), size: '1.00 GB', uploaded: '1 day ago', seeders: '40', leechers: '3', id: 1 })
    }${row({ category: 2, name: 'Bad Monkey S02 Complete 1080p WEB-DL', magnet: magma(hash), size: '9.00 GB', uploaded: '1 day ago', seeders: '90', leechers: '9', id: 2 })
    }</tbody></table></body></html>`);
    throw Error(`URL inesperada: ${url}`);
  };
  const episode = await getStreams('series', 'tt123:2:1', fetcher, { providers: ['uindex'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10 });
  assert.deepEqual(episode, [], 'ni el S02E05 ni el pack completo sirven para S02E01');
});
