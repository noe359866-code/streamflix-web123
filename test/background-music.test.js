import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = (p) => readFile(new URL(p, import.meta.url), 'utf8');

test('todas las páginas cargan el control y los estilos de la música de fondo', async () => {
  for (const page of ['index.html', 'addon.html', 'donation.html']) {
    const html = await read(`../public/${page}`);
    assert.match(html, /<link rel="stylesheet" href="\/css\/background-music\.css">/, page);
    assert.match(html, /<script defer src="\/js\/background-music\.js"><\/script>/, page);
  }
});

test('la demo de audio es un WAV válido y el despliegue la sirve con MIME y CSP correctas', async () => {
  const wav = await readFile(new URL('../public/audio/background-demo.wav', import.meta.url));
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(wav.length > 100000, `demo demasiado pequeña: ${wav.length} bytes`);
  const server = await read('../server.js');
  assert.match(server, /'\.mp3': 'audio\/mpeg'/);
  assert.match(server, /'\.wav': 'audio\/wav'/);
  const vercel = JSON.parse(await read('../vercel.json'));
  const csp = vercel.headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /media-src 'self'/);
  assert.match(JSON.stringify(vercel), /audio/);
});

const boot = async ({ saved } = {}) => {
  const script = await read('../public/js/background-music.js');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/', runScripts: 'dangerously' });
  const { window } = dom;
  if (saved) window.localStorage.setItem('streamflix-background-music', saved);
  const played = [];
  window.HTMLMediaElement.prototype.play = function () { played.push(this); return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function () { this.dataset.paused = '1'; };
  Object.defineProperty(window.HTMLMediaElement.prototype, 'currentSrc', { configurable: true, get() { return this._fakeSrc || ''; } });
  window.eval(script);
  return { window, played };
};

test('el control aparece cuando el audio carga y permite pausar y silenciar', async () => {
  const { window, played } = await boot();
  const root = window.document.querySelector('.bg-music');
  assert.ok(root, 'falta el control');
  assert.equal(root.hidden, true);
  const audio = window.document.querySelector('audio');
  assert.ok(audio.loop);
  assert.equal(audio.preload, 'auto');
  assert.deepEqual([...audio.querySelectorAll('source')].map((s) => s.getAttribute('src')),
    ['/audio/toska.mp3', '/audio/toska.ogg', '/audio/background-demo.wav']);
  audio.dispatchEvent(new window.Event('canplay'));
  assert.equal(root.hidden, false);
  assert.ok(played.length >= 1, 'intenta reproducir al estar listo');
  const [toggle, mute] = root.querySelectorAll('button');
  assert.match(toggle.getAttribute('aria-label'), /Pausar música de fondo/);
  toggle.click();
  assert.match(toggle.getAttribute('aria-label'), /Reproducir música de fondo/);
  assert.equal(JSON.parse(window.localStorage.getItem('streamflix-background-music')).paused, true);
  mute.click();
  assert.equal(JSON.parse(window.localStorage.getItem('streamflix-background-music')).muted, true);
  audio.dispatchEvent(new window.Event('error'));
  assert.equal(root.hidden, true, 'sin audio disponible el control se oculta');
  window.close();
});

test('el crédito es honesto según la fuente y la pausa guardada se respeta', async () => {
  const { window, played } = await boot({ saved: JSON.stringify({ paused: true, muted: true }) });
  const audio = window.document.querySelector('audio');
  assert.equal(audio.muted, true);
  audio._fakeSrc = 'https://example.com/audio/background-demo.wav';
  audio.dispatchEvent(new window.Event('canplay'));
  const root = window.document.querySelector('.bg-music');
  assert.equal(root.querySelector('.bg-music__credit').textContent, 'Demo · sube toska.mp3');
  const [toggle] = root.querySelectorAll('button');
  assert.match(toggle.getAttribute('aria-label'), /Reproducir música de fondo/);
  assert.equal(played.length, 0, 'con pausa guardada no se reproduce sola');
  window.dispatchEvent(new window.Event('click'));
  assert.equal(played.length, 0, 'un gesto no reanuda una pausa explícita');
  audio._fakeSrc = 'https://example.com/audio/toska.mp3';
  audio.dispatchEvent(new window.Event('canplay'));
  assert.equal(root.querySelector('.bg-music__credit').textContent, 'Toska · Molchat Doma');
  window.close();
});
