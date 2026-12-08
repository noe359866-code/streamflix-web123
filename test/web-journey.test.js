import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDetail } from '../public/js/views/detail.js';
import { renderPlayer, episodeNavHTML } from '../public/js/views/player.js';
import { getContinueWatching } from '../public/js/store.js';
import { setupWeb, waitFor, routeContext } from './helpers/web-dom.js';

const ok = data => ({ ok: true, json: async () => data });

test('buscar → ficha → reproductor: cambio de servidor, recarga, offline y limpieza al salir', async t => {
  const browser = await setupWeb(t, '#/buscar?q=recorrido');
  const item = { id: 'tt9100001', name: 'Película de prueba', type: 'movie', moviedb_id: 1234 };
  t.mock.method(globalThis, 'fetch', async url => ok(String(url).includes('/meta/') ? { meta: item } : { metas: String(url).includes('/movie/') ? [item] : [] }));
  await import('../public/js/app.js?journey');
  const view = browser.document.querySelector('#view');
  await waitFor(() => view.querySelector('.card'));
  view.querySelector('.card').click();
  await waitFor(() => view.querySelector('.detail-actions'));
  assert.equal(view.querySelector('h1').textContent, item.name);
  assert.match(view.textContent, /no disponibilidad confirmada/);
  view.querySelector('.detail-actions a').click();
  await waitFor(() => view.querySelector('#load-provider'));
  assert.equal(view.querySelector('#player-iframe'), null);
  view.querySelector('#load-provider').click();
  await waitFor(() => view.querySelector('#player-iframe'));
  assert.equal(getContinueWatching()[0].id, item.id);
  const frame = view.querySelector('#player-iframe');
  frame.dispatchEvent(new browser.Event('load'));
  assert.equal(view.querySelector('#player-status').dataset.state, 'loaded-unverified');
  assert.match(view.querySelector('#player-status').textContent, /No podemos confirmar/);
  view.querySelector('#next-server').click();
  assert.equal(view.querySelector('#player-iframe'), null);
  view.querySelector('#load-provider').click();
  const changed = view.querySelector('#player-iframe');
  assert.notEqual(changed, frame);
  assert.match(changed.src, /embedwave/);
  assert.match(browser.location.hash, /server=embedwave/);
  assert.equal(view.querySelector('[data-server="embedwave"]').getAttribute('aria-pressed'), 'true');
  assert.match(view.querySelector('#selected-server-info').textContent, /EmbedWave/);
  assert.equal(view.querySelector('#open-external').href, changed.src);
  view.querySelector('#reload-frame').click();
  assert.notEqual(view.querySelector('#player-iframe'), changed);
  assert.equal(view.querySelector('#player-status').dataset.state, 'loading');
  Object.defineProperty(browser.navigator, 'onLine', { configurable: true, value: false });
  browser.dispatchEvent(new browser.Event('offline'));
  assert.equal(view.querySelector('#player-status').dataset.state, 'offline');
  browser.location.hash = '#/mi-lista';
  await waitFor(() => view.querySelector('.library-summary'));
  assert.equal(view.querySelector('iframe'), null);
  assert.doesNotMatch(view.textContent, /reproduciendo|sin anuncios/i);
});

test('serie sin episodios permite navegar con el formulario manual y valida los números', async t => {
  const browser = await setupWeb(t, '#/serie/tt9100002');
  t.mock.method(globalThis, 'fetch', async () => ok({ meta: { id: 'tt9100002', name: 'Serie sin listado', type: 'series', videos: [] } }));
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderDetail(context, 'series', 'tt9100002');
  const form = context.view.querySelector('[data-manual-ep]');
  form.elements.season.value = '2';
  form.elements.episode.value = '0';
  form.dispatchEvent(new browser.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(browser.location.hash, '#/serie/tt9100002');
  form.elements.episode.value = '7';
  form.dispatchEvent(new browser.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(browser.location.hash, '#/ver/series/tt9100002/2/7');
});

test('episodios conservan servidor, cruzan temporadas y eligen el primero disponible', async t => {
  const browser = await setupWeb(t, '#/ver/series/tt9100003/1/2');
  const episodes = [{ season: 1, episode: 2, name: 'Final' }, { season: 2, episode: 3, name: 'Inicio' }];
  t.mock.method(globalThis, 'fetch', async () => ok({ meta: { id: 'tt9100003', name: 'Serie de prueba', type: 'series', moviedb_id: 22, videos: episodes } }));
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'series', 'tt9100003', 1, 2, 'bingeapi');
  const next = [...context.view.querySelectorAll('.ep-nav a')].find(link => link.textContent.includes('Siguiente'));
  assert.equal(next.getAttribute('href'), '#/ver/series/tt9100003/2/3?server=bingeapi');
  context.view.querySelector('[data-server="playlatinsrc"]').click();
  assert.equal(context.view.querySelector('#provider-episode-hint').hidden, false);
  context.view.querySelector('[data-server="embedwave"]').click();
  assert.equal(context.view.querySelector('#provider-episode-hint').hidden, true);
  const season = context.view.querySelector('#season-select');
  season.value = '2';
  season.dispatchEvent(new browser.Event('change'));
  assert.equal(browser.location.hash, '#/ver/series/tt9100003/2/3?server=embedwave');
  const unknown = episodeNavHTML('tt9100003', episodes, 1, 99, 'bingeapi');
  assert.match(unknown, /aria-disabled="true">Siguiente/);
});

test('enlaces inválidos no lanzan consultas ni crean iframes', async t => {
  const browser = await setupWeb(t);
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('No debe consultarse'); });
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  for (const args of [['invalid', 'tt9100004'], ['movie', 'bad'], ['series', 'tt9100004', 1, -1], ['series', 'tt9100004', 1.5, 1]]) {
    await renderPlayer(context, ...args);
    assert.match(context.view.textContent, /Página no encontrada/);
    assert.equal(context.view.querySelector('iframe'), null);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('modo compatible es voluntario y se reinicia al cambiar de proveedor', async t => {
  const browser = await setupWeb(t, '#/ver/movie/tt9100005');
  t.mock.method(globalThis, 'fetch', async url => ok(String(url).includes('/meta/')
    ? { meta: { id: 'tt9100005', name: 'Prueba', type: 'movie', moviedb_id: 1234 } }
    : { found: false, options: [] }));
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'movie', 'tt9100005');
  const view = context.view;
  assert.equal(view.querySelector('#player-gate').hidden, false);
  assert.equal(view.querySelector('#compatibility-options').hidden, true);
  assert.equal(view.querySelector('iframe'), null);
  view.querySelector('#load-provider').click();
  assert.equal(view.querySelector('#player-gate').hidden, true);
  assert.equal(view.querySelector('#compatibility-options').hidden, false);
  assert.doesNotMatch(view.querySelector('iframe').getAttribute('sandbox'), /allow-same-origin/);
  view.querySelector('#compatibility-mode').click();
  assert.match(view.querySelector('iframe').getAttribute('sandbox'), /allow-same-origin/);
  assert.equal(view.querySelector('iframe').getAttribute('referrerpolicy'), 'strict-origin');
  assert.equal(view.querySelector('#compatibility-mode').disabled, true);
  view.querySelector('[data-server="embedwave"]').click();
  assert.equal(view.querySelector('iframe'), null);
  assert.equal(view.querySelector('#player-gate').hidden, false);
  view.querySelector('#load-provider').click();
  assert.doesNotMatch(view.querySelector('iframe').getAttribute('sandbox'), /allow-same-origin/);
  assert.equal(view.querySelector('#compatibility-mode').disabled, false);
});

test('la respuesta tardía del bot no interrumpe un reproductor en marcha', async t => {
  const browser = await setupWeb(t, '#/ver/movie/tt9101001');
  let resolveBot;
  const pendingBot = new Promise(resolve => { resolveBot = resolve; });
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/api/bot/resolve')) return pendingBot;
    return ok({ meta: { id: 'tt9101001', name: 'Prueba', type: 'movie', moviedb_id: 1234 } });
  });
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'movie', 'tt9101001');
  const view = context.view;
  view.querySelector('#load-provider').click();
  const frame = view.querySelector('iframe');
  frame.dispatchEvent(new browser.Event('load'));
  resolveBot(ok({ found: true, options: [{ id: 'bot-0', name: 'Bot', embedUrl: 'https://player.example/video', language: 'Latino' }] }));
  await waitFor(() => view.querySelector('[data-server="bot-0"]'));
  assert.equal(view.querySelector('iframe'), frame, 'el iframe original no se reemplaza');
  assert.equal(view.querySelector('#player-status').dataset.state, 'loaded-unverified');
  assert.equal(view.querySelector('[data-server="playlatinsrc"]').getAttribute('aria-pressed'), 'true');
});

test('la búsqueda tardía respeta la selección manual incluso antes de cargar', async t => {
  const browser = await setupWeb(t, '#/ver/movie/tt9101002');
  let resolveBot;
  const pendingBot = new Promise(resolve => { resolveBot = resolve; });
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/api/bot/resolve')) return pendingBot;
    return ok({ meta: { id: 'tt9101002', name: 'Prueba', type: 'movie', moviedb_id: 1234 } });
  });
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'movie', 'tt9101002');
  const view = context.view;
  view.querySelector('[data-server="embedwave"]').click();
  resolveBot(ok({ found: true, options: [{ id: 'bot-0', name: 'Bot', embedUrl: 'https://player.example/video', language: 'Latino' }] }));
  await waitFor(() => view.querySelector('[data-server="bot-0"]'));
  assert.equal(view.querySelector('[data-server="embedwave"]').getAttribute('aria-pressed'), 'true');
  view.querySelector('#load-provider').click();
  assert.match(view.querySelector('iframe').src, /embedwave/);
});

test('un resultado solo HLS se ofrece y usa vídeo nativo cuando el navegador lo admite', async t => {
  const browser = await setupWeb(t, '#/ver/movie/spfx%3Apelicula%3Aprueba-hls');
  t.mock.method(browser.HTMLMediaElement.prototype, 'canPlayType', () => 'maybe');
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/api/bot/detail')) return ok({ item: { id: 'spfx:pelicula:prueba-hls', name: 'Prueba HLS', type: 'movie' } });
    if (String(url).includes('/api/bot/resolve')) return ok({ found: true, options: [{ id: 'bot-hls-0', name: 'HLS', mode: 'hls', hlsUrl: 'https://media.example/playlist.m3u8', language: 'Latino' }] });
    throw new Error('unexpected');
  });
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'movie', 'spfx:pelicula:prueba-hls');
  context.view.querySelector('#load-provider').click();
  assert.equal(context.view.querySelector('video').getAttribute('src'), 'https://media.example/playlist.m3u8');
  assert.equal(context.view.querySelector('#compatibility-options').hidden, true);
});

test('HLS sin soporte nativo explica el problema sin fingir reproducción', async t => {
  const browser = await setupWeb(t, '#/ver/movie/spfx%3Apelicula%3Aprueba-hls-incompatible');
  t.mock.method(browser.HTMLMediaElement.prototype, 'canPlayType', () => '');
  t.mock.method(globalThis, 'fetch', async url => String(url).includes('/api/bot/detail')
    ? ok({ item: { id: 'spfx:pelicula:prueba-hls-incompatible', name: 'HLS', type: 'movie' } })
    : ok({ found: true, options: [{ id: 'bot-hls-0', name: 'HLS', mode: 'hls', hlsUrl: 'https://media.example/playlist.m3u8' }] }));
  const context = routeContext(browser.document.querySelector('#view'));
  t.after(context.dispose);
  await renderPlayer(context, 'movie', 'spfx:pelicula:prueba-hls-incompatible');
  context.view.querySelector('#load-provider').click();
  assert.equal(context.view.querySelector('video').hasAttribute('src'), false);
  assert.equal(context.view.querySelector('#player-status').dataset.state, 'hls-unsupported');
  assert.match(context.view.querySelector('#player-status').textContent, /no admite HLS/);
});
