import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseTroveSearchHtml, queryTrove } from '../addon/trove.js';

const fixture = await readFile(new URL('./fixtures/trove-search.html', import.meta.url), 'utf8');
const href = '08ada5a7a6183aae1e09d831df6748d566095a10';
const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('Trove Search lee los magnets incrustados en el estado RSC de la búsqueda', () => {
  const items = parseTroveSearchHtml(fixture);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(item => item.hash), [
    '08ada5a7a6183aae1e09d831df6748d566095a10',
    'abcdef0123456789abcdef0123456789abcdef01',
    '1234567890abcdef1234567890abcdef12345678'
  ]);
  // Nombre, tamaño total y seeders reales del propio objeto; nada se inventa.
  assert.equal(items[0].title, 'Sintel');
  assert.equal(items[0].size, 129312345);
  assert.equal(items[0].seeders, 11);
  assert.equal(items[1].title, 'Sintel (2010) [720p] [BluRay] [YTS.MX]');
  assert.equal(items[1].seeders, 42);
  // Unicode escapado en la cadena RSC y comillas intermedias en el título.
  assert.equal(items[2].title, 'Синтел / Sintel (Колин Леви) [2010, фэнтези]');
});

test('Trove Search tolera los distintos niveles de escape de la cadena RSC', () => {
  const payloadFor = depth => {
    const quote = '\\'.repeat(depth) + '"';
    const unicode = '\\'.repeat(depth) + 'u0421';
    const object = '{' + quote + 'resource_id' + quote + ':' + quote + 'abc' + quote + ',' +
      quote + 'resource_kind' + quote + ':' + quote + 'magnet' + quote + ',' +
      quote + 'resource_url' + quote + ':' + quote + 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10' + quote + ',' +
      quote + 'seed' + quote + ':7,' + quote + 'title' + quote + ':' + quote + unicode + 'intel 2010' + quote + ',' +
      quote + 'total_size_bytes' + quote + ':12345}';
    return `<html><body><div>Search results for “sintel”</div><script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({ items: [object] }))}])</script></body></html>`;
  };
  for (const depth of [1, 2, 3]) {
    const [item] = parseTroveSearchHtml(payloadFor(depth));
    assert.equal(item.title, 'Сintel 2010', `escape ${depth}`);
    assert.equal(item.seeders, 7);
    assert.equal(item.size, 12345);
  }
});

test('Trove Search consulta /search?q=…&type=magnet y filtra título, año y episodio', async () => {
  const calls = [];
  const result = await queryTrove(async raw => { calls.push(new URL(raw)); return response(fixture); },
    'movie', { name: 'Sintel', year: 2010 }, 0, 0, 'Sintel 2010');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hostname, 'trovesearch.org');
  assert.equal(calls[0].pathname, '/search');
  assert.equal(calls[0].searchParams.get('q'), 'Sintel 2010');
  assert.equal(calls[0].searchParams.get('type'), 'magnet');
  // El resultado de 720p declara 2010 y pasa; «Синтел… [2010]» también.
  assert.deepEqual(result.map(item => item.hash), [href, 'abcdef0123456789abcdef0123456789abcdef01', '1234567890abcdef1234567890abcdef12345678']);
  assert.equal(result[0].source, 'Trove Search');
  assert.equal(result[0].seeders, 11);
  assert.match(result[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${href}`));
  // Se añaden los trackers públicos para que el cliente tenga pares desde el primer momento.
  assert.match(result[0].magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org/);

  // Un año distinto descarta el release: no se sirve otra película con el mismo nombre.
  const other = await queryTrove(async () => response(fixture), 'movie', { name: 'Sintel', year: 2012 }, 0, 0, 'Sintel 2012');
  assert.deepEqual(other.map(item => item.hash), ['08ada5a7a6183aae1e09d831df6748d566095a10']);
});

test('Trove Search exige la etiqueta de episodio en series y no abre fichas', async () => {
  const episodes = `<html><body><script>self.__next_f.push([1,"x"])</script><script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({
    items: [
      { resource_id: 'a1', resource_kind: 'magnet', resource_url: 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seed: 9, title: 'Example S01E02 1080p', total_size_bytes: 100 },
      { resource_id: 'b2', resource_kind: 'magnet', resource_url: 'magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seed: 5, title: 'Example S01E03 1080p', total_size_bytes: 200 }
    ]
  }))}])</script></body></html>`;
  const calls = [];
  const result = await queryTrove(async raw => { calls.push(raw); return response(episodes); },
    'series', { name: 'Example', year: 2020 }, 1, 2, 'Example S01E02');
  assert.equal(calls.length, 1, 'una sola petición: la búsqueda ya trae el magnet');
  assert.deepEqual(result.map(item => item.name), ['Example S01E02 1080p']);
});

test('Trove Search distingue un vacío real de un reto o un esquema cambiado', async () => {
  const empty = '<html><body><div class="results-no-results">No matching resources</div><script>self.__next_f.push([1,"x"])</script></body></html>';
  assert.deepEqual(parseTroveSearchHtml(empty), []);
  assert.throws(() => parseTroveSearchHtml('<html><title>Just a moment...</title></html>'), /bloqueada/);
  const changed = '<html><body><script>self.__next_f.push([1,"x"])</script></body></html>';
  assert.throws(() => parseTroveSearchHtml(changed), /no reconocida/);
  // Un magnet sin BTIH válido no se convierte en stream.
  const invalid = `<html><body><script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({ resource_id: 'z', resource_kind: 'magnet', resource_url: 'magnet:?dn=sin-xt', title: 'Example' }))}])</script><div class="search results for"></div></body></html>`;
  assert.deepEqual(parseTroveSearchHtml(invalid), []);
});

test('Trove Search descarta fichas para adultos antes de comparar el título', async () => {
  const adultTitle = 'Example 1080p xxx';
  const mixed = `<html><body><div class="app">Search results for “example”</div><script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({
    items: [
      { resource_id: 'a1', resource_kind: 'magnet', resource_url: 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seed: 2, title: adultTitle, total_size_bytes: 10 },
      { resource_id: 'a2', resource_kind: 'magnet', resource_url: 'magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', seed: 3, title: 'Example 1999 1080p', total_size_bytes: 20 }
    ]
  }))}])</script></body></html>`;
  // El parser no decide sobre el contenido: conserva todo y el filtro de la consulta descarta.
  assert.equal(parseTroveSearchHtml(mixed).length, 2);
  const result = await queryTrove(async () => response(mixed), 'movie', { name: 'Example', year: 1999 }, 0, 0, 'Example 1999');
  assert.deepEqual(result.map(item => item.name), ['Example 1999 1080p']);
});
