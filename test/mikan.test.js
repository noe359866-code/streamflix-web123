import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseMikanSearchHtml, mikanLanguageTags, queryMikan } from '../addon/providers/mikan.js';

const fixture = await readFile(new URL('./fixtures/mikan-search.html', import.meta.url), 'utf8');
const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('Mikan lee el magnet de data-clipboard-text, el tamaño y la fecha de la tabla', () => {
  const items = parseMikanSearchHtml(fixture);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(item => item.hash), [
    '8e4e8471b226e311eb7b3b77476eec7834052dbd',
    '89e33e8eac2caf3272abd1f6ec0c483bcf63fdd3',
    '65ed56b97ab6b35eaeadd5843014a7bdb3812d0f'
  ]);
  assert.equal(items[0].source, 'Mikan');
  assert.equal(items[0].size, 8160437862);
  assert.equal(items[0].date, '2026-10-17');
  // El magnet conserva sus trackers y recibe los públicos.
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:8e4e8471b226e311eb7b3b77476eec7834052dbd/);
  assert.match(items[0].magnet, /tr=https%3A%2F%2Ftr\.bangumi\.moe%3A9696%2Fannounce/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org%3A1337%2Fannounce/);
  // Mikan no publica seeders en la búsqueda: no se inventan.
  assert.equal(items[0].seeders, undefined);
  // CHT/CHS/双语 son subtítulos chinos, no doblaje.
  assert.equal(items[0].languages, '[Sub Chinese]');
  assert.equal(mikanLanguageTags('Obra [简日双语][1080p]'), '[Sub Chinese]');
  assert.equal(mikanLanguageTags('Obra [国配]'), '[Chinese]');
  assert.equal(mikanLanguageTags('Obra [1080p]'), '');
});

test('Mikan consulta /Home/Search?searchstr= sin SxxEyy y valida temporada y episodio', async () => {
  const calls = [];
  const result = await queryMikan(async raw => { calls.push(new URL(raw)); return response(fixture); },
    'series', { name: 'Sousou no Frieren', year: 2023, genres: ['Animation'] }, 2, 10, 'Sousou no Frieren S02E10');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hostname, 'mikanani.me');
  assert.equal(calls[0].pathname, '/Home/Search');
  assert.equal(calls[0].searchParams.get('searchstr'), 'Sousou no Frieren');
  // Solo el episodio 10 de la segunda temporada pasa; el pack [29-38] y el [38] no identifican S02E10.
  assert.deepEqual(result.map(item => item.hash), ['89e33e8eac2caf3272abd1f6ec0c483bcf63fdd3']);
  assert.equal(result[0].verified, true, 'lo validado por animeReleaseMatches se marca verificado');
});

test('Mikan solo se consulta para animación y no confunde un HTML sin tabla con un vacío', async () => {
  let called = 0;
  const fetcher = async () => { called += 1; return response(fixture); };
  assert.deepEqual(await queryMikan(fetcher, 'movie', { name: 'Example', year: 2020, genres: ['Drama'] }, 0, 0, 'Example'), []);
  assert.equal(called, 0, 'sin género de animación no se hace la petición');

  await assert.rejects(
    () => queryMikan(async () => response('<html><body><p>nada</p></body></html>'),
      'series', { name: 'Sousou no Frieren', year: 2023, genres: ['Animation'] }, 1, 1, 'Sousou no Frieren'),
    /no reconocida/i
  );
  // La marca de búsqueda sin resultados es un vacío válido.
  const empty = await queryMikan(async () => response('<html><body><div>搜索结果</div><p>没有找到</p></body></html>'),
    'series', { name: 'Sousou no Frieren', year: 2023, genres: ['Animation'] }, 1, 1, 'Sousou no Frieren');
  assert.deepEqual(empty, []);
});
