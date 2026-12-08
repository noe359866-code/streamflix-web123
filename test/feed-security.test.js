import test from 'node:test';
import assert from 'node:assert/strict';
import { feedItems } from '../addon/feed.js';
import { sanitizeTrackers } from '../addon/common.js';
import { parseShowRssFeed } from '../addon/showrss.js';
import { parseNyaaRss } from '../addon/providers/nyaa.js';
import { selectStreams } from '../addon/stream-results.js';
import { getStreams } from '../addon/index.js';
import { boundResponse } from '../addon/request.js';
import { handleApiRequest } from '../addon/http.js';

const a = 'a'.repeat(40), b = 'b'.repeat(40);

test('feed ignora comentarios y CDATA al detectar entradas y no expande DTD', () => {
  const feed = `<rss><channel><!-- <item><title>falso</title></item> --><item><title><![CDATA[Un <item> literal]]></title></item></channel></rss>`;
  assert.deepEqual(feedItems(feed), ['<title><![CDATA[Un <item> literal]]></title>']);
  assert.throws(() => feedItems('<!DOCTYPE rss [<!ENTITY e SYSTEM "file:///etc/passwd">]><rss></rss>'), SyntaxError);
  assert.throws(() => feedItems('<html><rss></rss></html>'), SyntaxError);
  assert.throws(() => feedItems('<rss><item><title>sin cerrar</title></rss>'), SyntaxError);
  assert.throws(() => feedItems('<rss><item><title>' + 'x'.repeat(128001) + '</title></item></rss>'), SyntaxError);
  assert.throws(() => feedItems('<rss><item ' + 'x'.repeat(8193) + '></item></rss>'), SyntaxError);
  assert.throws(() => feedItems('<rss>' + 'x'.repeat(6000001) + '</rss>'), SyntaxError);
  assert.equal(feedItems('<rss>' + '<item><title>x</title></item>'.repeat(1001) + '</rss>').length, 1000);
  assert.throws(() => parseNyaaRss('<html>just a moment <rss></rss></html>'), SyntaxError);
});

test('showRSS entiende CDATA y entidades y rechaza hashes contradictorios', () => {
  const good = `<item><title><![CDATA[Example & Name S01E01]]></title><link>magnet:?xt=urn:btih:${a}</link><info_hash>${a}</info_hash></item>`;
  const wrong = `<item><title>Example S01E02</title><link>magnet:?xt=urn:btih:${a}</link><info_hash>${b}</info_hash></item>`;
  const items = parseShowRssFeed(`<rss><channel>${good}${wrong}</channel></rss>`);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'Example & Name S01E01');
});

test('trackers rechazan redes privadas, localhost y representación IP alternativa', () => {
  const trackers = ['udp://localhost:80/announce', 'http://retracker.local/announce', 'udp://10.0.0.1:80/announce', 'http://127.1/announce', 'udp://2130706433:80/announce', 'https://[::1]/announce', 'udp://tracker.example:1337/announce'];
  assert.deepEqual(sanitizeTrackers(trackers), ['udp://tracker.example:1337/announce']);
});

test('no se combina el hash de un torrent con el magnet de otro', () => {
  const candidates = [{ name: 'Example 2020 1080p', hash: a, magnet: `magnet:?xt=urn:btih:${b}&tr=udp%3A%2F%2Ftracker.example%3A80`, seeders: 5 }];
  assert.deepEqual(selectStreams(candidates, { meta: { name: 'Example', year: 2020 }, type: 'movie', config: { qualities: ['1080p'], languages: ['unknown'], limit: 10 } }), []);
});

test('una fila JSON inválida no elimina el resto de resultados válidos', async () => {
  const fetcher = async url => ({ ok: true, json: async () => String(url).includes('cinemeta') ? { meta: { name: 'Example', year: 2020 } } : { hits: [null, 4, { title: 'Example 2020 1080p', hash: a }] } });
  const streams = await getStreams('movie', 'tt1234567', fetcher, { providers: ['knaben'], qualities: ['1080p'], languages: ['unknown'], limit: 10 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, a);
});

test('el proxy de catálogo no cachea HTML ni JSON inválido como una respuesta válida', async () => {
  for (const payload of ['<html>maintenance</html>', 'null', '"texto"']) {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    await handleApiRequest({ url: '/api/cinemeta/catalog/movie/top.json', method: 'GET', headers: { host: 'example.test' } }, res, async () => new Response(payload));
    assert.equal(res.status, 502);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(res.body, /maintenance/);
  }
});

test('el transporte acepta respuestas sin cuerpo 204 sin crear un cuerpo inválido', async () => {
  const response = await boundResponse(new Response(null, { status: 204 }));
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
});
