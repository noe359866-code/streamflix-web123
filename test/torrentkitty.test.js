import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseTorrentkittyHtml, queryTorrentkitty, TORRENTKITTY_BASES } from '../addon/torrentkitty.js';

const fixture = await readFile(new URL('./fixtures/torrentkitty-search.html', import.meta.url), 'utf8');
const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('Torrent Kitty lee el magnet completo de la tabla y descarta la barra lateral adulta', () => {
  const items = parseTorrentkittyHtml(fixture);
  // La fila de FapHouse es material para adultos: el addon no lo sirve.
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(item => item.hash), [
    'f66008699dbee820082b4de1ce59c560d9d6dd85',
    '9af4abe45464a9c2ca2db2b456b4f558e18adc0e'
  ]);
  assert.equal(items[0].name, 'www.UIndex.org - Severance.S02E10.1080p.WEB.H264-SuccessfulCrab');
  assert.equal(items[0].source, 'Torrent Kitty');
  // El magnet conserva `dn` y los trackers de la fila y añade los públicos.
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:f66008699dbee820082b4de1ce59c560d9d6dd85&dn=/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Ftracker\.ktxp\.com%3A6868%2Fannounce/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org%3A1337%2Fannounce/);
  // El «size» de la tabla es el del .torrent (8.39 MB), no el del contenido: no se publica.
  assert.equal('size' in items[0], false);
  assert.equal(items[0].seeders, undefined);
  // Nada de la barra lateral ni del pie se cuela como resultado.
  assert.equal(items.some(item => /MEVR|MIDA|肉便器/.test(item.name)), false);
});

test('Torrent Kitty consulta /search/<texto>/ y cae al siguiente espejo si la tabla no está', async () => {
  const calls = [];
  const result = await queryTorrentkitty(async raw => { calls.push(new URL(raw)); return response(fixture); },
    'Severance S02E10');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hostname, 'www.torrentkitty.cam');
  // El `SxxEyy` se quita de la consulta: el índice se busca por nombre de release.
  assert.equal(decodeURIComponent(calls[0].pathname), '/search/Severance/');
  assert.equal(result.length, 2);
});

test('Torrent Kitty rota de espejo ante un desafío y un HTML irreconocible es fallo, no vacío', async () => {
  const seen = [];
  const result = await queryTorrentkitty(async raw => {
    const url = new URL(raw);
    seen.push(url.hostname);
    return url.hostname === new URL(TORRENTKITTY_BASES[0]).hostname
      ? new Response('<html><title>Just a moment...</title></html>', { status: 403 })
      : response(fixture);
  }, 'Severance');
  assert.deepEqual(seen, ['www.torrentkitty.cam', 'www.torrentkitty.tv']);
  assert.equal(result.length, 2);

  await assert.rejects(
    () => queryTorrentkitty(async () => response('<html><body><p>nada</p></body></html>'), 'Severance'),
    /no reconocida/i
  );
  // La marca de búsqueda sin filas sí es un vacío válido.
  const empty = await queryTorrentkitty(async () => response('<html><body>Search result for severance</body></html>'), 'Severance');
  assert.deepEqual(empty, []);
});
