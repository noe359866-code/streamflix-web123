import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (path, encoding = 'utf8') => readFile(new URL(path, import.meta.url), encoding);

test('la portada carga el control opcional y las páginas legales no cargan audio innecesario', async () => {
  const html = await read('../public/index.html');
  assert.match(html, /<link rel="stylesheet" href="\/css\/background-music\.css">/);
  assert.match(html, /<script defer src="\/js\/background-music\.js"><\/script>/);
  for (const page of ['legal.html', 'terms.html', 'privacy.html', 'cookies.html', 'dmca.html']) {
    const legal = await read(`../public/${page}`);
    assert.doesNotMatch(legal, /background-music\.js|background-music\.css/, page);
  }
});

test('la demo de audio es un WAV válido y el despliegue la sirve con MIME y CSP correctas', async () => {
  const wav = await read('../public/audio/background-demo.wav', null);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(wav.length > 100000, `demo demasiado pequeña: ${wav.length} bytes`);
  const server = await read('../server.js');
  const security = await read('../addon/web-security.js');
  assert.match(server, /'\.mp3': 'audio\/mpeg'/);
  assert.match(server, /'\.wav': 'audio\/wav'/);
  assert.match(security, /media-src 'self';/);
});

const boot = async ({ saved } = {}) => {
  const script = await read('../public/js/background-music.js');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/', runScripts: 'outside-only' });
  const { window } = dom;
  if (saved) window.localStorage.setItem('torrent-pro-background-music', saved);
  const played = [];
  window.HTMLMediaElement.prototype.play = function () { played.push(this); return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function () { this.dataset.paused = '1'; };
  Object.defineProperty(window.HTMLMediaElement.prototype, 'currentSrc', { configurable: true, get() { return this._fakeSrc || ''; } });
  window.eval(script);
  return { window, played };
};

test('ningún gesto del buscador inicia audio; sólo su control lo activa, pausa y silencio', async () => {
  const { window, played } = await boot();
  const root = window.document.querySelector('.bg-music');
  assert.ok(root, 'falta el control');
  assert.equal(root.hidden, false, 'el control está disponible sin descargar audio');
  const audio = window.document.querySelector('audio');
  assert.ok(audio.loop);
  assert.equal(audio.preload, 'none');
  assert.deepEqual([...audio.querySelectorAll('source')].map(s => s.getAttribute('src')),
    ['/audio/toska.mp3', '/audio/toska.ogg', '/audio/background-demo.wav']);
  const [toggle, mute] = root.querySelectorAll('button');
  assert.match(toggle.getAttribute('aria-label'), /Activar música de fondo/);
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(mute.disabled, true);
  assert.equal(window.localStorage.getItem('torrent-pro-background-music'), null);

  audio.dispatchEvent(new window.Event('canplay'));
  window.dispatchEvent(new window.Event('click'));
  window.document.dispatchEvent(new window.Event('keydown'));
  assert.equal(played.length, 0, 'los gestos generales nunca reproducen audio');

  toggle.click();
  assert.equal(played.length, 1, 'el control específico sí solicita reproducción');
  assert.match(toggle.getAttribute('aria-label'), /Pausar música de fondo/);
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(mute.disabled, false);
  assert.equal(window.localStorage.getItem('torrent-pro-background-music'), null, 'reproducir no crea una preferencia persistente');

  mute.click();
  assert.equal(audio.muted, true);
  assert.deepEqual(JSON.parse(window.localStorage.getItem('torrent-pro-background-music')), { muted: true });
  toggle.click();
  assert.equal(audio.dataset.paused, '1');
  assert.match(toggle.getAttribute('aria-label'), /Activar música de fondo/);
  assert.deepEqual(JSON.parse(window.localStorage.getItem('torrent-pro-background-music')), { muted: true }, 'pausar no altera el mute guardado');

  audio.dispatchEvent(new window.Event('error'));
  assert.equal(root.hidden, true, 'sin audio disponible el control se oculta');
  window.close();
});

test('el crédito es honesto y una preferencia antigua o activada nunca reproduce al cargar', async () => {
  for (const saved of [JSON.stringify({ paused: false, muted: true }), JSON.stringify({ enabled: true, muted: true })]) {
    const { window, played } = await boot({ saved });
    const audio = window.document.querySelector('audio');
    const root = window.document.querySelector('.bg-music');
    const [toggle, mute] = root.querySelectorAll('button');
    assert.equal(audio.muted, true);
    assert.equal(played.length, 0, 'la carga nunca reproduce audio');
    assert.match(toggle.getAttribute('aria-label'), /Activar música de fondo/);
    assert.equal(mute.disabled, true);
    audio._fakeSrc = 'https://example.com/audio/background-demo.wav';
    audio.dispatchEvent(new window.Event('canplay'));
    assert.equal(root.querySelector('.bg-music__credit').textContent, 'Demo local');
    audio._fakeSrc = 'https://example.com/audio/toska.mp3';
    audio.dispatchEvent(new window.Event('canplay'));
    assert.equal(root.querySelector('.bg-music__credit').textContent, 'Toska · Molchat Doma');
    window.close();
  }
});
