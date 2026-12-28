import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTorrentquestSearchHtml, queryTorrentquest } from '../addon/providers/torrentquest.js';

const H1 = '9370954B0FD021BDE342C49BC157E6334C10440F';
const H1_LOWER = H1.toLowerCase();
const H_MUSIC = 'f06b4d64120ed5f019e627ee5623d8d84d5e2bd1';
const H_ADULT = 'a'.repeat(40);

const row = (hash, title, age, category, files, size, se, le) => `<tr>
  <td><a href="magnet:?xt=urn:btih:${hash}&amp;dn=${encodeURIComponent(title)}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce" title="Direct Download"><img src="https://torrentquest.com/img/m.gif" alt="Magnet Link"></a></td>
  <td><a href="https://torrentquest.com/file/6669292/example-story/" title="${title}">${title.slice(0, 30)}..</a></td>
  <td>${age}</td><td>${category}</td><td>${files}</td><td>${size}</td><td>${se}</td><td>${le}</td>
</tr>`;

const searchHtml = `<html><body>
<h1>Example Story</h1>
<p>Your search for <strong>Example Story</strong> has been found...</p>
<table>
  ${row(H1, 'Example.Story.2020.1080p.WEB-DL.x264-GROUP', '6 months', 'Movie', 3, '7 GB', 30, 6)}
  ${row(H_MUSIC, 'Example Story Live In Concert FLAC', '2 months', 'Music', 30, '694.45 MB', 5, 1)}
  ${row(H_ADULT, 'Example.Story.XXX.1080p', '1 months', 'Movie', 1, '1 GB', 9, 2)}
</table>
</body></html>`;

const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('TorrentQuest lee la fila completa en una petición: magnet, nombre del title, tamaño, seeds/leechs y edad; salta música y adulto', () => {
  const items = parseTorrentquestSearchHtml(searchHtml);
  assert.equal(items.length, 1, 'la categoría música y el título adulto se descartan en la fila');
  const item = items[0];
  assert.equal(item.source, 'TorrentQuest');
  assert.equal(item.hash, H1_LOWER);
  assert.equal(item.name, 'Example.Story.2020.1080p.WEB-DL.x264-GROUP');
  assert.equal(item.size, 7516192768);
  assert.equal(item.seeders, 30);
  assert.equal(item.leechers, 6);
  assert.equal(item.ageText, '6 months ago');
  assert.match(item.magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H1_LOWER}`));
  assert.match(item.magnet, /tracker\.opentrackr\.org/);
});

test('TorrentQuest consulta /search/?q= una sola vez', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    return response(searchHtml);
  };
  const result = await queryTorrentquest(fetcher, 'movie', 'Example Story 2020', {});
  assert.equal(calls.length, 1, 'sin fichas: el magnet viaja en la búsqueda');
  assert.equal(calls[0].hostname, 'torrentquest.com');
  assert.equal(calls[0].pathname, '/search/');
  assert.equal(calls[0].searchParams.get('q'), 'Example Story 2020');
  assert.equal(result.length, 1);
  assert.equal(result[0].hash, H1_LOWER);
});
