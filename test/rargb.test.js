import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseRargbListHtml, parseRargbMagnetHtml } from '../addon/index.js';

const hash = '4216783bdee1aa8a32634117b63e1dfc1f77aa5e';
const secondHash = '6772122aa5cd63f732ea104a6f2401323e3a0d2a';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Fila real de rargb.to: icono de categoría, enlace con título, géneros, categoría, fecha, tamaño, seeds y peers.
const row = ({ slug, name, date, size, seeds, peers }) => `<tr><td><img src="/static/images/categories/cat_new17.gif"></td><td><a href="https://rargb.to/torrent/${slug}.html">${name}</a><br>Horror,Thriller</td><td><a href="/movies/">Movies</a></td><td>${date}</td><td>${size}</td><td>${seeds}</td><td>${peers}</td><td>uploader</td></tr>`;
const PAGE = `<html><head><title>Download Clayface torrents - RARBG</title></head><body><table>${
  row({ slug: 'clayface-2026-1080p-hc-repack-web-dl-aac5-1-h-264-dudu-6768533', name: 'Clayface.2026.1080p.HC.REPACK.WEB-DL.AAC5.1.H.264-DUDU', date: '2026-11-29 15:50:38', size: '3.7 GB', seeds: 3608, peers: 2421 })
}${row({ slug: 'clayface-2026-1080p-webrip-aac5-1-hevc-10bit-mrwhiskers-6772122', name: 'Clayface.2026.1080p.WEBRip.AAC5.1.HEVC.10bit-MRWHISKERS', date: '2026-12-04 02:46:47', size: '1.4 GB', seeds: 209, peers: 143 })
}${row({ slug: 'on-the-hunt-la-sua-caccia-2026-ita-eng-bluray-1080p-x264-dr4gon-mkv-6702690', name: 'On The Hunt La Sua Caccia (2026) iTA-ENG.Bluray.1080p.x264-Dr4gon.mkv', date: '2026-11-20 10:00:00', size: '2.3 GB', seeds: 5, peers: 1 })
}</table></body></html>`;

test('rargb lee la tabla con tamaño y pares reales', () => {
  const rows = parseRargbListHtml(PAGE);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].slug, 'clayface-2026-1080p-hc-repack-web-dl-aac5-1-h-264-dudu-6768533');
  assert.equal(rows[0].size, Math.round(3.7 * 1024 ** 3));
  assert.equal(rows[0].seeders, 3608);
  assert.equal(rows[1].seeders, 209);
  // Leechers (peers) y fecha de publicación reales de la misma fila.
  assert.equal(rows[0].leechers, 2421);
  assert.equal(rows[0].publishedAt, '2026-11-29T15:50:38.000Z', 'la hora real de la celda se conserva');
  assert.equal(rows[1].leechers, 143);
  assert.equal(rows[1].publishedAt, '2026-12-04T02:46:47.000Z');
});

test('rargb descarta la fecha imposible de la celda en vez de rodarla a otro día', () => {
  const bad = `<html><body><table>${row({ slug: 'bad-date-2026-1080p-web-x264-test-9999999', name: 'Bad.Date.2026.1080p.WEB.x264-TEST', date: '2026-02-31 25:00:00', size: '1.0 GB', seeds: 10, peers: 2 })}</table></body></html>`;
  const rows = parseRargbListHtml(bad);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].publishedAt, undefined, 'el 31 de febrero (y la hora 25) no se convierte en otra fecha ni se publica');
});

test('rargb detecta el audio italiano y no lo confunde con subtítulos', () => {
  const rows = parseRargbListHtml(PAGE);
  assert.match(rows[2].languages, /\[Italian\]/);
  assert.equal(rows[0].languages, undefined, 'sin etiqueta no se inventa idioma');
});

test('rargb extrae el magnet de la ficha', () => {
  const found = parseRargbMagnetHtml(`<a href="magnet:?xt=urn:btih:${hash}&dn=On+The+Hunt&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">m</a>`);
  assert.equal(found.hash, hash);
  assert.deepEqual(found.trackers, ['udp://tracker.opentrackr.org:1337/announce']);
  assert.equal(parseRargbMagnetHtml('<html></html>'), null);
});

test('rargb consulta la sección de películas y ordena por seeders reales', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.hostname === 'rargb.to' && url.pathname === '/search/') {
      assert.equal(url.searchParams.get('search'), 'Clayface 2026');
      assert.equal(url.searchParams.get('category[]'), 'movies');
      return response(PAGE);
    }
    if (url.pathname.includes('6768533')) return response(`<a href="magnet:?xt=urn:btih:${hash}">m</a>`);
    if (url.pathname.includes('6772122')) return response(`<a href="magnet:?xt=urn:btih:${secondHash}">m</a>`);
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['rargb'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10
  });
  // 1 lista + 2 fichas de Clayface: «On The Hunt» ya no se abre para descartarla después.
  assert.equal(calls.filter(call => call.hostname === 'rargb.to').length, 3);
  assert.deepEqual(streams.map(item => item.infoHash), [hash, secondHash]);
  assert.match(streams[0].title, /RARBG/);
});

test('rargb descarta fichas sin magnet sin romper la lista', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.pathname === '/search/' && url.searchParams.get('category[]') === 'movies') return response(PAGE);
    if (url.pathname.includes('6768533')) return response(`<a href="magnet:?xt=urn:btih:${hash}">m</a>`);
    return response('<html>sin magnet</html>');
  };
  const streams = await getStreams('movie', 'tt123', fetcher, { providers: ['rargb'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10 });
  assert.deepEqual(streams.map(item => item.infoHash), [hash]);
});

test('rargb prioriza la ficha del episodio pedido antes de abrir 12', async () => {
  const many = Array.from({ length: 8 }, (_, index) => row({
    slug: `clayface-s01e0${index + 1}-dudu-${800 + index}`,
    name: `Clayface.S01E0${index + 1}.1080p.WEB-DL.AAC5.1.H.264-DUDU`,
    date: '2026-11-29 15:50:38',
    size: '1.4 GB',
    seeds: 900 - index * 10,
    peers: 10
  })).join('');
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.pathname === '/search/' && url.searchParams.get('category[]') === 'tv') {
      return response(`<html><title>Clayface torrents - RARBG</title><table>${many}</table></html>`);
    }
    const episode = Number(url.pathname.match(/s01e0(\d)/i)?.[1]);
    return response(`<a href="magnet:?xt=urn:btih:${String(episode).repeat(40).slice(0, 40)}">m</a>`);
  };
  const streams = await getStreams('series', 'tt123:1:8', fetcher, {
    providers: ['rargb'], qualities: ['1080p'], languages: ['ingles', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'rargb.to').length, 2, 'lista + solo la ficha del S01E08');
  assert.deepEqual(streams.map(item => item.infoHash), ['8888888888888888888888888888888888888888']);
});
