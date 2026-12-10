import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  frozenLayerAnimeTitle, frozenLayerKeywords, frozenLayerPackRange, getStreams,
  parseFrozenLayerListHtml, parseTorrent
} from '../addon/index.js';
import { packTorrent } from './helpers/bencode.js';

// Fila real de frozen-layer.com: icono de .torrent y magnet en la primera celda, fansub, título en
// `td.tit`, fecha, tamaño y pares. Las filas de descarga directa no llevan ni torrent ni magnet.
const row = ({ id = 126182, name, magnet, size = '570 Mb', seeds = '0', peers = '0', formato = 'h264' }) => (
  `<tr>`
  + `<td><a href="/descargas/${id}.torrent" title="descargar torrent"><img src="/img/icon-torrent.gif"></a>`
  + `<a href="${magnet.replace(/&/g, '&amp;')}" title="descargar con magnet link"><img src="/img/icon-magnet.gif"></a>`
  + `<a href="/animes/eiji" title="informacion de Eiji"><img src="/img/ico-info.png"></a></td>`
  + `<td><a href="/fansubs/74">F&amp;G-F</a></td>`
  + `<td class="tit"><a href="/descargas/${id}-eiji-episodio-1">${name}</a><br>- ${formato}</td>`
  + `<td></td><td class="fecha">07 Nov 26</td><td>${size}</td><td>${seeds}</td><td>${peers}</td>`
  + `<td><a href="/descargas/${id}-eiji-episodio-1">Ver detalles</a></td>`
  + `</tr>`
);
const descargaDirecta = name => `<tr><td><a href="/descargas/75340-eiji-episodio-1">Ver detalles</a></td>`
  + `<td>DaiNF</td><td class="tit"><a href="/descargas/75340-eiji-episodio-1">${name}</a></td>`
  + `<td></td><td class="fecha">23 May 12</td><td>552 Mb</td><td>Descarga Directa</td><td></td></tr>`;
const page = (rows, heading = 'Buscando eiji en descargas') => `<html><head><title>Frozen-Layer</title></head>`
  + `<body><h1>${heading}</h1><table id="descargas"><tbody>${rows}</tbody></table></body></html>`;
const magnetOf = hash => `magnet:?xt=urn:btih:${hash}&dn=Eiji%20%281990%29%20%5BLD%20480p%5D.mkv`
  + `&tr=udp%3A%2F%2Ftracker.frozen-layer.net%3A6969%2Fannounce`;
// La tabla real publica el btih en base32; `hashOf` lo decodifica a hex.
const BASE32 = 'WOVJTOIQDECGIOVKSC3KYHGMT2SDBTKL';
const HEX = '6d9f2b0d87a4c1e57d0f3b28a1c4e56907b2d3f8';

test('Frozen-Layer: lee título, magnet base32, tamaño y pares de la tabla', () => {
  const items = parseFrozenLayerListHtml(page(
    row({ name: 'Eiji - Episodio 1', magnet: magnetOf(BASE32), seeds: '3', peers: '1' })
    + row({ id: 99, name: 'Eiji - Episodio 2', magnet: magnetOf(HEX), size: '48 GB', seeds: '???', peers: '???' })
    + descargaDirecta('Eiji - Episodio 1')
  ));
  assert.equal(items.length, 2, 'la fila de descarga directa no aporta hash');
  assert.equal(items[0].name, 'Eiji - Episodio 1');
  assert.match(items[0].hash, /^[0-9a-f]{40}$/, 'el btih base32 se decodifica a hex');
  assert.equal(items[0].size, 570 * 1024 ** 2);
  assert.equal(items[0].seeders, 3);
  assert.equal(items[0].torrentUrl, 'https://www.frozen-layer.com/descargas/126182.torrent');
  assert.deepEqual(items[0].magnetTrackers, ['udp://tracker.frozen-layer.net:6969/announce']);
  assert.equal(items[1].hash, HEX);
  assert.equal(items[1].size, 48 * 1024 ** 3, 'acepta el tamaño con dos unidades («48 GB Mb»)');
  assert.equal(items[1].seeders, undefined, '«???» no se convierte en cero');
  assert.match(items[0].fileName, /480p/);
});

test('Frozen-Layer: la consulta pierde la etiqueta SxxExx y los caracteres de ruta', () => {
  assert.equal(frozenLayerKeywords('Cossette no shouzou S01E05'), 'Cossette no shouzou');
  assert.equal(frozenLayerKeywords('Kidou Senshi Gundam: Dai 08 MS Shoutai'), 'Kidou Senshi Gundam Dai 08 MS Shoutai');
  assert.equal(frozenLayerKeywords('  '), '');
});

test('Frozen-Layer: el anime es la cabecera del título, no una franquicia parecida', () => {
  assert.equal(frozenLayerAnimeTitle('Naruto Shippuuden - Episodio 101 al 135'), 'naruto shippuuden');
  assert.equal(frozenLayerAnimeTitle('Nanami-chan 2nd Series - Episodio 1 al 16'), 'nanami chan 2nd series');
  assert.deepEqual(frozenLayerPackRange('Cossette no shouzou - Episodio 1 al 3'), [1, 3]);
  assert.deepEqual(frozenLayerPackRange('ANO Natsu de Matteru - OVA 01 al 11'), [1, 11]);
  assert.equal(frozenLayerPackRange('Eiji - Episodio 1'), null);
});

test('Frozen-Layer: series buscan por título y devuelven el episodio exacto sin abrir fichas', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Naruto', year: 2002, genres: ['Animation'] } });
    // «Naruto Shippuuden» no es el episodio 5 de «Naruto»: la cabecera no coincide y la fila se descarta.
    return new Response(page(
      row({ id: 1, name: 'Naruto - Episodio 5', magnet: magnetOf(HEX), seeds: '12' })
      + row({ id: 2, name: 'Naruto - Episodio 6', magnet: magnetOf(BASE32), seeds: '40' })
      + row({ id: 3, name: 'Naruto Shippuuden - Episodio 5', magnet: magnetOf('2'.repeat(40)), seeds: '99' })
    ));
  };
  const streams = await getStreams('series', 'tt123:1:5', fetcher, {
    providers: ['frozenlayer'], qualities: ['1080p', '720p', 'other'], languages: ['japones', 'unknown'], sort: 'seeders', limit: 10
  });
  const search = calls.find(call => call.hostname === 'www.frozen-layer.com');
  assert.equal(decodeURIComponent(search.pathname), '/buscar/descargas/anime/Naruto', 'la consulta va sin S01E05');
  assert.equal(search.searchParams.get('search'), 'Buscar');
  assert.equal(calls.filter(call => call.hostname === 'www.frozen-layer.com').length, 1, 'una sola petición, sin fichas');
  assert.deepEqual(streams.map(item => item.infoHash), [HEX]);
  assert.match(streams[0].title, /Frozen-Layer/);
  assert.match(streams[0].title, /👤 12/);
  // La resolución sale del nombre real del archivo (magnet `dn`), no se inventa.
  assert.match(streams[0].title, /\[480p\]/);
});

test('Frozen-Layer: un pack se ofrece solo si el `.torrent` contiene el episodio pedido', async () => {
  const pack = packTorrent(['Cossette.no.shouzou.01.mkv', 'Cossette.no.shouzou.02.mkv', 'Cossette.no.shouzou.03.mkv']);
  const { infoHash } = parseTorrent(pack);
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Cossette no shouzou', year: 2004, genres: ['Animation'] } });
    if (url.pathname.endsWith('.torrent')) return new Response(pack);
    return new Response(page(
      row({ id: 126107, name: 'Cossette no shouzou - Episodio 1 al 3', magnet: magnetOf(infoHash), size: '4.7 GB', seeds: '2' })
      + row({ id: 126200, name: 'Cossette no shouzou - Episodio 9', magnet: magnetOf('9'.repeat(40)), seeds: '1' })
    ));
  };
  const streams = await getStreams('series', 'tt123:1:2', fetcher, {
    providers: ['frozenlayer'], qualities: ['2160p', '1080p', '720p', 'other'], languages: ['japones', 'unknown'], sort: 'seeders', limit: 10
  });
  const torrentCalls = calls.filter(call => call.pathname.endsWith('.torrent'));
  assert.equal(torrentCalls.length, 1, 'solo el pack necesita el .torrent');
  assert.equal(torrentCalls[0].pathname, '/descargas/126107.torrent');
  assert.deepEqual(streams.map(item => item.infoHash), [infoHash]);
  assert.equal(streams[0].fileIdx, 1, 'el archivo del episodio 2 dentro del pack');
  assert.match(streams[0].title, /pack/);
  assert.doesNotMatch(streams[0].title, /👤 0\b/);
});

test('Frozen-Layer: un pack sin el archivo del episodio no produce ningún stream', async () => {
  const pack = packTorrent(['Cossette.no.shouzou.parte-a.mkv']);
  const { infoHash } = parseTorrent(pack);
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Cossette no shouzou', genres: ['Animation'] } });
    if (url.pathname.endsWith('.torrent')) return new Response(pack);
    return new Response(page(row({ id: 7, name: 'Cossette no shouzou - Episodio 1 al 3', magnet: magnetOf(infoHash) })));
  };
  const streams = await getStreams('series', 'tt123:1:2', fetcher, {
    providers: ['frozenlayer'], qualities: ['1080p', '720p', 'other'], languages: ['japones', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.deepEqual(streams, []);
});

test('Frozen-Layer: una ficha de episodio no se ofrece como película', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Eiji', year: 1990, genres: ['Animation'] } });
    return new Response(page(
      row({ id: 1, name: 'Eiji - Episodio 1', magnet: magnetOf(HEX), seeds: '4' })
      + row({ id: 2, name: 'Eiji - Película', magnet: magnetOf(BASE32), size: '2 GB', seeds: '1' })
    ));
  };
  const streams = await getStreams('movie', 'tt4272', fetcher, {
    providers: ['frozenlayer'], qualities: ['1080p', '720p', 'other'], languages: ['japones', 'unknown'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'www.frozen-layer.com').length, 1);
  assert.deepEqual(streams.map(item => item.infoHash), [parseFrozenLayerListHtml(page(row({ name: 'x', magnet: magnetOf(BASE32) })))[0].hash]);
});

test('Frozen-Layer: una página de error no se confunde con una búsqueda vacía', async () => {
  const diagnostics = { errors: [] };
  const fetcher = async rawUrl => new URL(String(rawUrl)).hostname === 'v3-cinemeta.strem.io'
    ? Response.json({ meta: { name: 'Naruto', genres: ['Animation'] } })
    : new Response('<html><body><h1>Service unavailable</h1></body></html>', { status: 200 });
  const streams = await getStreams('series', 'tt123:1:5', fetcher, {
    providers: ['frozenlayer'], qualities: ['1080p', 'other'], languages: ['japones', 'unknown'], sort: 'seeders', limit: 10
  }, diagnostics);
  assert.deepEqual(streams, []);
  assert.equal(diagnostics.successes ?? 0, 0);
  assert.deepEqual(diagnostics.errors.map(error => error.source), ['frozenlayer']);
});
