import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDirectStreams } from '../addon/direct.js';
import { parseConfig } from '../addon/index.js';
const config = { direct: ['videoapp', 'vimeus'], formats: ['hls', 'mp4'], limit: 30 };
test('resuelve HLS y MP4, limita embeds y deduplica', async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.themoviedb.org/')) return Response.json({ movie_results: [{ id: 157336 }] });
    if (String(url).startsWith('https://videoapp.zip/')) return new Response('<iframe src="https://vimeos.net/embed-123.html"></iframe><iframe src="https://127.0.0.1/private"></iframe>');
    if (String(url).startsWith('https://vimeus.net/')) return new Response('<script id="data" type="text/json">{"embeds":[{"url":"https://vimeos.net/embed-123.html"}]}</script>');
    if (String(url).startsWith('https://vimeos.net/')) return new Response('file: "https://cdn.example/video.m3u8?token=xyz"; file: "https://cdn.example/video.mp4"');
    throw Error('Origen inesperado');
  };
  const streams = await getDirectStreams('movie', 'tt123', 0, 0, config, fetcher, { TMDB_API_KEY: 'test', VIMEUS_VIEW_KEY: 'test' });
  assert.equal(streams.length, 2); assert.ok(streams.some(s => s.url.includes('.m3u8'))); assert.ok(streams.some(s => s.url.endsWith('.mp4')));
  assert.equal(streams[0].behaviorHints.proxyHeaders.request.Referer, 'https://vimeos.net/');
  assert.ok(calls.includes('https://videoapp.zip/e/movie/157336')); assert.ok(!calls.some(u => u.includes('127.0.0.1')));
  assert.equal(parseConfig(Buffer.from(JSON.stringify(config)).toString('base64url')).formats.length, 2);
  const hls = await getDirectStreams('movie', 'tt123', 0, 0, { ...config, formats: ['hls'] }, fetcher, { TMDB_API_KEY: 'test' });
  assert.equal(hls.length, 1); assert.ok(hls[0].url.includes('.m3u8'));
});
test('desempaqueta código sin ejecutar y descarta enlaces que no son HLS o MP4', async () => {
  const html = `<script>eval(function(p,a,c,k,e,d){return p}('0:"1://2/3.4"',10,5,'file|https|cdn.example|master|m3u8'.split('|'),0,{}))</script>`;
  const fetcher = async () => new Response(html);
  const streams = await getDirectStreams('movie', 'tt123', 0, 0, { ...config, direct: ['vimeus'] }, fetcher, { VIMEUS_VIEW_KEY: 'test' });
  assert.equal(streams.length, 1); assert.equal(streams[0].url, 'https://cdn.example/master.m3u8');
});
test('sin claves o con error no entrega páginas HTML', async () => {
  const fetcher = async () => { throw Error('offline'); };
  assert.deepEqual(await getDirectStreams('movie', 'tt123', 0, 0, config, fetcher, {}), []);
  assert.deepEqual(await getDirectStreams('movie', 'tt123', 0, 0, config, fetcher, { VIMEUS_VIEW_KEY: 'test' }), []);
});
