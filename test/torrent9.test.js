import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseTorrent9DetailMagnet, parseTorrent9SearchHtml } from '../addon/index.js';

const hash = 'e826bef747f9a32f5586b8d0e5ffd485c5c2bdc8';
const secondHash = 'f099de4d3c7a27c80077a894a25834995ed53f0f';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Tabla real del buscador: icono de categoría, fecha dd/mm/aaaa, tamaño en «Go» y pares con iconos.
const row = ({ path, name, size, seeders, leechers }) => `<tr><td><i class="fa fa-video-camera"></i></td><td><a href="/torrent/${path}" title="${name}">${name.slice(0, 18)}...</a></td><td>06/12/2026</td><td>${size}</td><td>${seeders} <img src="/static/images/up.png"></td><td>${leechers} <img src="/static/images/down.png"></td></tr>`;
const LIST = [
  row({ path: '136081/clayface-2026-multi-truefrench-hdr-dv-2160p-web-h265-harold', name: 'Clayface.2026.MULTi.TRUEFRENCH.HDR.DV.2160p.WEB.H265-HAROLD', size: '18.9Go', seeders: 660, leechers: 861 }),
  row({ path: '136080/clayface-2026-multi-truefrench-webrip-notag', name: 'Clayface.2026.Multi.Truefrench.WEBRIP-NOTAG', size: '1.1Go', seeders: 1262, leechers: 438 })
].join('');
const detail = magnet => `<html><body><h1>Clayface</h1><a href="${magnet.replace(/&/g, '&amp;')}">Magnet download</a></body></html>`;

test('torrent9 lee la tabla de resultados con tamaño y pares reales', () => {
  const rows = parseTorrent9SearchHtml(LIST);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].path, '/torrent/136081/clayface-2026-multi-truefrench-hdr-dv-2160p-web-h265-harold');
  assert.equal(rows[0].size, Math.round(18.9 * 1024 ** 3));
  assert.equal(rows[0].seeders, 660);
  assert.equal(rows[1].seeders, 1262);
  // Leechers y fecha dd/mm/aaaa de la tabla, convertida a AAAA-MM-DD.
  assert.equal(rows[0].leechers, 861);
  assert.equal(rows[0].publishedAt, '2026-12-06');
  assert.equal(rows[1].leechers, 438);
  assert.match(rows[0].languages, /\[French\]/);
});

test('torrent9 obtiene el magnet de la ficha y no ofrece VOSTFR como audio francés', () => {
  const found = parseTorrent9DetailMagnet(detail(`magnet:?xt=urn:btih:${hash}&dn=Clayface&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`));
  assert.equal(found.hash, hash);
  assert.deepEqual(found.trackers, ['udp://tracker.opentrackr.org:1337/announce']);
  assert.equal(parseTorrent9DetailMagnet('<html>sin magnet</html>'), null);
  const [vostfr] = parseTorrent9SearchHtml(row({ path: '1/clayface-vostfr', name: 'Clayface.2026.VOSTFR.WEBRIP', size: '1.1Go', seeders: 5, leechers: 1 }));
  assert.match(vostfr.languages, /\[Sub French\]/);
  assert.doesNotMatch(vostfr.languages, /\[French\]/);
});

test('torrent9 consulta la lista y luego la ficha de cada resultado', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.hostname === 'www7.torrent9.to' && url.pathname.startsWith('/search_torrent/')) {
      assert.equal(url.pathname, '/search_torrent/Clayface-2026.html');
      return response(`<html>${LIST}</html>`);
    }
    if (url.pathname.includes('136081')) return response(detail(`magnet:?xt=urn:btih:${hash}&dn=Clayface+2026`));
    if (url.pathname.includes('136080')) return response(detail(`magnet:?xt=urn:btih:${secondHash}&dn=Clayface+2026`));
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['torrent9'], qualities: ['2160p', '1080p', 'other'], languages: ['frances'], sort: 'quality', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'www7.torrent9.to').length, 3);
  // sort=quality: primero el 2160p y luego el release sin resolución; los seeders no reordenan.
  assert.deepEqual(streams.map(item => item.infoHash), [hash, secondHash]);
  assert.match(streams[0].title, /👤 660/, 'seeders reales de la celda de la tabla');
  assert.match(streams[0].title, /torrent9/);
  assert.match(streams[0].title, /🇫🇷 Francés/);
});

test('torrent9 descarta fichas sin magnet sin romper el resto', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.pathname.startsWith('/search_torrent/')) return response(`<html>${LIST}</html>`);
    if (url.pathname.includes('136081')) return response(detail(`magnet:?xt=urn:btih:${hash}`));
    return response('<html>sin magnet</html>');
  };
  const streams = await getStreams('movie', 'tt123', fetcher, { providers: ['torrent9'], qualities: ['2160p'], languages: ['frances'], sort: 'seeders', limit: 10 });
  assert.deepEqual(streams.map(item => item.infoHash), [hash]);
});

test('torrent9 abre primero la ficha del episodio pedido aunque la temporada tenga 8 capítulos', async () => {
  const many = Array.from({ length: 8 }, (_, index) => row({
    path: `${900 + index}/clayface-s01e0${index + 1}`,
    name: `Clayface S01E0${index + 1} 1080p WEB H264`,
    size: '1.1Go',
    seeders: 900 - index * 10,
    leechers: 5
  })).join('');
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.pathname.startsWith('/search_torrent/')) return response(`<html>${many}</html>`);
    const episode = Number(url.pathname.match(/s01e0(\d)/i)?.[1]);
    return response(detail(`magnet:?xt=urn:btih:${String(episode).repeat(40).slice(0, 40)}`));
  };
  const streams = await getStreams('series', 'tt123:1:7', fetcher, {
    providers: ['torrent9'], qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'www7.torrent9.to').length, 2, 'lista + solo la ficha del S01E07');
  assert.deepEqual(streams.map(item => item.infoHash), ['7777777777777777777777777777777777777777']);
  assert.match(streams[0].title, /S01E07/);
});
