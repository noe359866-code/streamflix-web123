import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseKickassSearchHtml, kickassMagnetFromHref, queryKickass, KICKASS_BASES } from '../addon/kickass.js';

const fixture = await readFile(new URL('./fixtures/kickass-search.html', import.meta.url), 'utf8');
const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const withMagnet = hash => `https://mylink.cloud/?url=${encodeURIComponent(`magnet:?xt=urn:btih:${hash}&dn=Example`)}`;

test('Kickass decodifica el magnet del intermediario mylink y lee tamaño y seeders de la tabla', () => {
  const items = parseKickassSearchHtml(fixture);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map(item => item.hash), [
    '41f7f0595b84c7c53cc11e947ff65ae3aed006f8',
    '9f20001052a321005749eaafebf9e18e0b5e1691',
    '55e082c8155434a3b444513a3cd429c348311c37',
    '7e4b5a6c7d8e9f0a1b2c3d4e5f60718293a4b5c6'
  ]);
  // El título completo está en `title`; el texto visible viene recortado con «…».
  assert.equal(items[0].name, 'Severance.S02E04.1080p.WEBRip.10bit.DDP5.1.x265-HODL');
  // 4.6 GB, no 4.6 MB; y el seed de la columna, no el leech.
  assert.equal(items[0].size, 4939212390);
  assert.equal(items[0].seeders, 149);
  assert.equal(items[1].seeders, 88);
  // Leechers tras el seed y la edad relativa tal como la publica la fuente.
  assert.equal(items[0].leechers, 39);
  assert.equal(items[0].ageText, '6 months ago');
  assert.equal(items[1].leechers, 12);
  // El magnet conserva los trackers del enlace y añade los públicos para tener pares desde el inicio.
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:41f7f0595b84c7c53cc11e947ff65ae3aed006f8/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org%3A1337%2Fannounce/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Ftracker\.tiny-vps\.com%3A6969%2Fannounce/);
  // La fila «magnet:» directa (sin mylink) también se acepta.
  assert.match(items[2].magnet, /^magnet:\?xt=urn:btih:55e082c8155434a3b444513a3cd429c348311c37/);
});

test('Kickass acepta el magnet directo y rechaza enlaces que no son magnet', () => {
  const magnet = 'magnet:?xt=urn:btih:9F20001052A321005749EAAFEBF9E18E0B5E1691&dn=Example';
  assert.equal(kickassMagnetFromHref(magnet), magnet);
  assert.equal(kickassMagnetFromHref(withMagnet('9F20001052A321005749EAAFEBF9E18E0B5E1691')), `magnet:?xt=urn:btih:9F20001052A321005749EAAFEBF9E18E0B5E1691&dn=Example`);
  // `&amp;` del HTML se normaliza dentro del magnet directo.
  assert.equal(kickassMagnetFromHref('magnet:?xt=urn:btih:9F20001052A321005749EAAFEBF9E18E0B5E1691&amp;dn=A'), 'magnet:?xt=urn:btih:9F20001052A321005749EAAFEBF9E18E0B5E1691&dn=A');
  assert.equal(kickassMagnetFromHref('https://otro.example/?url=https%3A%2F%2Fexample.com'), null);
  assert.equal(kickassMagnetFromHref(''), null);
});

test('Kickass consulta /usearch/<consulta>/?field=seeders y prioriza el episodio pedido', async () => {
  const calls = [];
  const result = await queryKickass(async raw => { calls.push(new URL(raw)); return response(fixture); },
    'series', 'Severance S02E04');
  assert.equal(calls.length, 1, 'una sola petición: el magnet ya viene en la lista');
  assert.equal(calls[0].hostname, 'kkat.net');
  assert.equal(decodeURIComponent(calls[0].pathname), '/usearch/Severance S02E04/');
  assert.equal(calls[0].searchParams.get('field'), 'seeders');
  assert.equal(calls[0].searchParams.get('sorder'), 'desc');
  // El episodio 4 y su pack de temporada se conservan; los capítulos vecinos se descartan antes.
  assert.deepEqual(result.map(item => item.name), [
    'Severance.S02E04.1080p.WEBRip.10bit.DDP5.1.x265-HODL',
    'Severance.Scissione.S02E04.La.Valle.Del.Dolore.ITA-ENG.2160p.ATVP.WEB-DL.DDP5.1.Atmos.HDR.DV.H.265-gattopollo.mkv',
    'Severance Season 1-3 Complete 1080p WEB-DL'
  ]);
});

test('Kickass prueba los espejos en orden y no confunde un HTML de desafío con un vacío', async () => {
  const seen = [];
  const blocked = await queryKickass(async raw => {
    const url = new URL(raw);
    seen.push(url.hostname);
    return url.hostname === KICKASS_BASES[0].replace('https://', '')
      ? new Response('<html><title>Just a moment...</title><body>Checking your browser</body></html>', { status: 200 })
      : response(fixture);
  }, 'movie', 'Severance 2020');
  assert.deepEqual(seen, ['kkat.net', 'kickass.ws']);
  assert.equal(blocked.length, 4);

  // Todos los espejos con desafío: es un fallo, no una búsqueda vacía.
  await assert.rejects(
    () => queryKickass(async () => new Response('<html><title>Just a moment...</title></html>', { status: 200 }), 'movie', 'Severance'),
    /bloqueada|no reconocida/i
  );
  // Una página con el contador de resultados y ninguna fila sí es un vacío válido.
  const empty = await queryKickass(async () => response('<html><body><div>results page 1 from 0</div></table></body></html>'), 'movie', 'Nada');
  assert.deepEqual(empty, []);
});

test('Kickass.to busca por q y lee magnets directos si el principal no tiene resultados', async () => {
  const hash = 'b'.repeat(40);
  const calls = [];
  const rows = await queryKickass(async raw => {
    const url = new URL(raw);
    calls.push(url.hostname);
    if (url.hostname === 'kkat.net') return response('<html><body>No results</body></html>');
    assert.equal(url.searchParams.get('q'), 'Example 2020');
    return response(`<html><table><tr><td><a class="cellMainLink">Example 2020</a><a href="magnet:?xt=urn:btih:${hash}">Download</a></td><td>1 GB</td><td>3</td><td>Yesterday</td><td>42</td><td>8</td></tr></table></html>`);
  }, 'movie', 'Example 2020');
  assert.deepEqual(calls, ['kkat.net', 'kickass.torrentbay.st']);
  assert.equal(rows[0].hash, hash);
  assert.equal(rows[0].seeders, 42);
});
