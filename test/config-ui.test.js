import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

// Start a real HTTP server with deterministic upstream fixtures.
test('configuración desde la página hasta streams y reapertura', async () => {
  const port = 18984, origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', './scripts/mock-upstreams.mjs', 'server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', VIMEUS_VIEW_KEY: 'test' }, stdio: 'ignore' });
  let dom, restored;
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${origin}/health`)).ok) { ready = true; break; } } catch {} await delay(100); }
    assert.ok(ready);
    const html = await (await fetch(`${origin}/configure`)).text();
    const errors = [];
    const console = new VirtualConsole(); console.on('jsdomError', err => errors.push(err));
    dom = new JSDOM(html, { url: `${origin}/configure`, runScripts: 'dangerously', virtualConsole: console });
    const { document, Event } = dom.window;
    const change = (selector, prop, value) => { const el = document.querySelector(selector); el[prop] = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
    for (const language of ['frances', 'portugues', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino']) {
      assert.ok(document.querySelector(`[name="languages"][value="${language}"]`), `falta la opción ${language}`);
      assert.ok([...document.querySelector('#language-preset').options].some(option => option.value === language), `falta el filtro rápido ${language}`);
    }
    change('#language-preset', 'value', 'frances');
    assert.equal(document.querySelector('[name="languages"][value="frances"]').checked, true);
    assert.equal(document.querySelector('[name="languages"][value="ingles"]').checked, false);
    assert.equal(document.querySelector('#language-preset').value, 'frances');
    const frenchManifestUrl = document.querySelector('#url').textContent;
    let res = await fetch(frenchManifestUrl.replace('/manifest.json', '/stream/movie/tt123.json'));
    assert.equal((await res.json()).streams.filter(stream => stream.infoHash).length, 0);
    change('#language-preset', 'value', 'latino');
    assert.equal(document.querySelector('[name="languages"][value="latino"]').checked, true);
    assert.equal(document.querySelector('[name="languages"][value="ingles"]').checked, false);
    assert.equal(document.querySelector('#language-preset').value, 'latino');
    assert.equal(document.querySelector('[name="direct"][value="vimeus"]').checked, false);
    change('[name="direct"][value="vimeus"]', 'checked', true);
    change('[name="formats"][value="mp4"]', 'checked', false);
    change('#limit', 'value', '10');
    const manifestUrl = document.querySelector('#url').textContent;
    assert.ok(manifestUrl.startsWith(origin));
    const configToken = new URL(manifestUrl).pathname.split('/')[1];
    assert.deepEqual(JSON.parse(Buffer.from(configToken, 'base64url').toString()).languages, ['latino']);
    assert.equal(document.querySelector('#install').getAttribute('href'), manifestUrl.replace(/^http:/, 'stremio:'));
    res = await fetch(manifestUrl); assert.equal(res.status, 200);
    assert.equal((await res.json()).name, 'Torrent Pro');
    res = await fetch(manifestUrl.replace('/manifest.json', '/stream/movie/tt123.json'));
    const data = await res.json();
    assert.ok(data.streams.some(s => s.infoHash === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    assert.ok(data.streams.some(s => s.url === 'https://cdn.example/video.m3u8'));
    assert.ok(data.streams.every(s => !s.url || !s.url.endsWith('.mp4')));
    const configureUrl = manifestUrl.replace('/manifest.json', '/configure');
    restored = new JSDOM(await (await fetch(configureUrl)).text(), { url: configureUrl, runScripts: 'dangerously', virtualConsole: console });
    assert.equal(restored.window.document.querySelector('[name="direct"][value="videoapp"]').checked, false);
    assert.equal(restored.window.document.querySelector('[name="languages"][value="latino"]').checked, true);
    assert.equal(restored.window.document.querySelector('[name="languages"][value="ingles"]').checked, false);
    assert.equal(restored.window.document.querySelector('[name="formats"][value="mp4"]').checked, false);
    assert.equal(restored.window.document.querySelector('#limit').value, '10');
    assert.equal(restored.window.document.querySelector('#url').textContent, manifestUrl);
    change('[name="direct"][value="vimeus"]', 'checked', false);
    change('[name="providers"][value="knaben"]', 'checked', false);
    change('[name="providers"][value="blackhole"]', 'checked', false);
    change('[name="providers"][value="torrentscsv"]', 'checked', false);
    change('[name="providers"][value="apibay"]', 'checked', false);
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.equal(document.querySelector('#install').hasAttribute('href'), false);
    assert.match(document.querySelector('#status').textContent, /Elige|Selecciona/i);
    assert.deepEqual(errors, []);
  } finally { dom?.window.close(); restored?.window.close(); child.kill(); }
});
