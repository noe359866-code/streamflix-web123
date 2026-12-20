import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

import { selectStreams } from '../addon/stream-results.js';
import { languagesOf } from '../addon/languages.js';
import { extractMediaSpecs, formatStreamPresentation } from '../addon/presentation.js';
import { createRequestGate } from '../addon/request-gate.js';
import { enhanceStreamsWithDebrid } from '../addon/debrid.js';
import { handleRequest } from '../server.js';

const H1 = '1'.repeat(40);
const H2 = '2'.repeat(40);
const H3 = '3'.repeat(40);
const H4 = '4'.repeat(40);

test('fusión por infoHash combina seeders, tamaño, audio y trackers entre indexadores sin inventar datos', () => {
  const candidates = [
    {
      name: 'Dune 2021 1080p WEB-DL',
      hash: H1,
      seeders: 185,
      size: 0,
      magnet: `magnet:?xt=urn:btih:${H1}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}`,
      source: 'Knaben'
    },
    {
      name: 'Dune (2021) [1080p][Latino]',
      hash: H1,
      seeders: undefined,
      size: 2_684_354_560,
      magnet: `magnet:?xt=urn:btih:${H1}&tr=${encodeURIComponent('udp://exodus.desync.com:6969/announce')}`,
      source: 'MejorTorrent'
    }
  ];
  const collected = [];
  const streams = selectStreams(candidates, {
    meta: { name: 'Dune', year: 2021 },
    type: 'movie',
    config: { qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 },
    collect: collected
  });

  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, H1);
  assert.match(streams[0].title, /🇲🇽 Latino/);
  assert.match(streams[0].title, /👤 185/);
  assert.match(streams[0].title, /2\.50 GB/);
  assert.equal(streams[0].behaviorHints.bingeGroup, 'magnetar-1080p-latino');
  assert.equal(streams[0].behaviorHints.videoSize, 2_684_354_560);
  assert.deepEqual(streams[0].sources, [
    'tracker:udp://tracker.opentrackr.org:1337/announce',
    'tracker:udp://exodus.desync.com:6969/announce'
  ]);
  assert.equal(collected[0].seeders, 185);
  assert.equal(collected[0].sizeBytes, 2_684_354_560);
  assert.deepEqual(collected[0].specs, ['WEB-DL']);
});

test('desempate por resolución y fuente no-CAM cuando los indexadores no informan seeders, y ventana extra de Debrid en una sola pasada', () => {
  const candidates = [
    { name: 'Pelicula 2024 720p Castellano', hash: H1, verified: true },
    { name: 'Pelicula 2024 1080p HDCAM Castellano', hash: H2, verified: true },
    { name: 'Pelicula 2024 1080p WEB-DL Castellano', hash: H3, verified: true },
    { name: 'Pelicula 2024 2160p BluRay REMUX Castellano', hash: H4, verified: true }
  ];
  const extraOut = [];
  const streams = selectStreams(candidates, {
    meta: { name: 'Pelicula', year: 2024 },
    type: 'movie',
    config: { qualities: ['2160p', '1080p', '720p'], languages: ['castellano'], sort: 'seeders', limit: 2 },
    extraLimit: 4,
    extraOut
  });

  assert.deepEqual(streams.map(s => s.infoHash), [H4, H3]);
  assert.deepEqual(extraOut.map(s => s.infoHash), [H4, H3, H2, H1]);
});

test('filtro global de spam adulto protege obras legítimas como xXx o Young Adult', () => {
  const xxxStreams = selectStreams([
    { name: 'xXx 2002 1080p BluRay x264', hash: H1, seeders: 40 },
    { name: 'xXx 2002 1080p Porn Parody XXX', hash: H2, seeders: 99 }
  ], {
    meta: { name: 'xXx', year: 2002 },
    type: 'movie',
    config: { qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 }
  });
  assert.deepEqual(xxxStreams.map(s => s.infoHash), [H1]);

  const youngAdultStreams = selectStreams([
    { name: 'Young Adult 2011 1080p WEB-DL', hash: H3, seeders: 18 },
    { name: 'Young Adult 2011 OnlyFans Leak 1080p', hash: H4, seeders: 80 }
  ], {
    meta: { name: 'Young Adult', year: 2011 },
    type: 'movie',
    config: { qualities: ['1080p'], languages: ['unknown'], sort: 'seeders', limit: 10 }
  });
  assert.deepEqual(youngAdultStreams.map(s => s.infoHash), [H3]);
});

test('detección ampliada de francés (TRUEFRENCH/VFF/VFQ vs VOSTFR) y especificaciones técnicas verificadas', () => {
  assert.deepEqual(languagesOf('Film.2025.1080p.TRUEFRENCH.WEB-DL', 'Film'), ['frances']);
  assert.deepEqual(languagesOf('Film.2025.1080p.VFF.BluRay', 'Film'), ['frances']);
  assert.deepEqual(languagesOf('Film.2025.1080p.VFQ.WEB', 'Film'), ['frances']);
  assert.deepEqual(languagesOf('Film.2025.1080p.VOSTFR.WEBRip', 'Film'), ['unknown']);
  assert.deepEqual(languagesOf('Pelicula.2025.1080p.Latinoamericano', 'Pelicula'), ['latino']);

  const collected = [];
  selectStreams([{
    name: 'Dune.Part.Two.2024.IMAX.2160p.UHD.BluRay.REMUX.DV.HDR10+.HEVC.TrueHD.Atmos.VOSTFR',
    hash: H1,
    verified: true
  }], {
    meta: { name: 'Dune Part Two', year: 2024 },
    type: 'movie',
    config: { qualities: ['2160p'], languages: ['unknown'], sort: 'quality', limit: 5 },
    collect: collected
  });

  assert.deepEqual(collected[0].specs, ['REMUX', 'IMAX', 'Dolby Vision', 'HDR10+', 'HEVC', 'Atmos', 'TrueHD']);
  assert.deepEqual(collected[0].subtitles, [{ id: 'sub-frances', label: 'Sub 🇫🇷 Francés' }]);
  assert.deepEqual(extractMediaSpecs('Simple Title 2020 1080p'), []);

  const camCard = formatStreamPresentation(
    { name: 'Estreno 2026 1080p HDCAM x264', size: 1_500_000_000, seeders: 12, source: 'Demo' },
    { style: 'comet', resolution: '1080p', audio: ['🇲🇽 Latino'] }
  );
  assert.match(camCard.title, /💿 CAM/);
});

test('Debrid añade bingeGroup y tamaño legible conservando filename y videoSize', async () => {
  const fetcher = async raw => {
    const url = String(raw);
    if (url.includes('cache/check')) {
      return new Response(JSON.stringify({ status: 'success', response: [true] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('transfer/directdl')) {
      return new Response(JSON.stringify({
        status: 'success',
        content: [{ path: 'Series.S01E01.2160p.WEB-DL.mkv', size: 3_221_225_472, link: 'https://cdn.premiumize.example/ep1.mkv' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const out = await enhanceStreamsWithDebrid({
    streams: [{ name: 'Magnetar', title: 'Series S01E01 2160p', infoHash: H1 }],
    candidates: [{ hash: H1, name: 'Series.S01E01.2160p.WEB-DL.mkv', size: 3_221_225_472 }],
    debrid: [{ service: 'premiumize', apiKey: 'pm-test-token-12345' }],
    fetcher
  });
  assert.equal(out[0].behaviorHints.bingeGroup, 'magnetar-premiumize-2160p');
  assert.equal(out[0].behaviorHints.videoSize, 3_221_225_472);
  assert.match(out[0].title, /3\.00 GB/);
});

test('createRequestGate aplica LRU real al acertar en caché y limpia expiradas antes de expulsar activas', async () => {
  let runs = 0;
  const gate = createRequestGate({ ttlMs: 500, maxEntries: 2 });
  await gate('a', async () => [`v${++runs}`]);
  await gate('b', async () => [`v${++runs}`]);
  // Tocar «a» convierte a «b» en la entrada menos usada recientemente.
  await gate('a', async () => ['no-ejecutar']);
  await gate('c', async () => [`v${++runs}`]);
  assert.deepEqual(await gate('a', async () => ['recalculado']), ['v1']);
  assert.deepEqual(await gate('b', async () => [`v${++runs}`]), ['v4']);

  const shortGate = createRequestGate({ ttlMs: 15, maxEntries: 2 });
  let shortRuns = 0;
  await shortGate('exp', async () => [`s${++shortRuns}`]);
  await delay(25);
  await shortGate('live1', async () => [`s${++shortRuns}`]);
  await shortGate('live2', async () => [`s${++shortRuns}`]);
  assert.deepEqual(await shortGate('live1', async () => ['miss']), ['s2']);
});

test('servidor HTTP soporta ETag/304, compresión gzip negociada y peticiones Range 206/416 en audio', async t => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  // Estático comprimible: ETag + gzip + 304 Not Modified
  const homeRes = await fetch(`${origin}/`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(homeRes.status, 200);
  const etag = homeRes.headers.get('etag');
  assert.ok(etag && etag.startsWith('W/"'));
  assert.equal(homeRes.headers.get('content-encoding'), 'gzip');
  assert.match(await homeRes.text(), /Buscador de torrents/);

  const cachedRes = await fetch(`${origin}/`, { headers: { 'If-None-Match': etag } });
  assert.equal(cachedRes.status, 304);
  assert.equal(await cachedRes.text(), '');

  // Sin Accept-Encoding (o con gzip;q=0) no se comprime
  const plainRes = await fetch(`${origin}/`, { headers: { 'Accept-Encoding': 'gzip;q=0' } });
  assert.equal(plainRes.status, 200);
  assert.equal(plainRes.headers.get('content-encoding'), null);

  // Audio con soporte HTTP Range (Safari/WebKit loop)
  const rangeRes = await fetch(`${origin}/audio/background-demo.wav`, { headers: { Range: 'bytes=0-31' } });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
  assert.match(rangeRes.headers.get('content-range') || '', /^bytes 0-31\/\d+$/);
  assert.equal((await rangeRes.arrayBuffer()).byteLength, 32);

  const badRangeRes = await fetch(`${origin}/audio/background-demo.wav`, { headers: { Range: 'bytes=999999999-999999999' } });
  assert.equal(badRangeRes.status, 416);

  // Los recursos binarios no deben confundirse con una respuesta de error del API.
  for (const [asset, mime] of [
    ['/images/magnetar-icon.png', 'image/png'],
    ['/images/magnetar-animado.svg', 'image/svg+xml'],
    ['/images/orbit.jpg', 'image/jpeg'],
    ['/audio/background-demo.wav', 'audio/wav']
  ]) {
    const assetRes = await fetch(origin + asset);
    assert.equal(assetRes.status, 200, asset);
    assert.equal(assetRes.headers.get('content-type'), mime, asset);
    const expected = await readFile(new URL(`../public${asset}`, import.meta.url));
    assert.deepEqual(Buffer.from(await assetRes.arrayBuffer()), expected, asset);
  }
});

test('UI de portada (/): renderiza etiquetas specs, filtra por texto/tamaño ascendente y navega episodios sin peticiones extra al filtrar', async t => {
  const [html, script] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  let apiCalls = 0;
  dom.window.fetch = async raw => {
    apiCalls++;
    const u = new URL(String(raw), 'https://app.example');
    const ep = Number(u.searchParams.get('episode') || 1);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        ok: true,
        status: 'results',
        work: { type: 'series', name: 'Severance', year: 2022, imdbId: 'tt11280740', tmdbId: 95396, season: 1, episode: ep },
        torrents: [
          {
            infoHash: H1,
            name: `Severance.S01E0${ep}.2160p.WEB-DL.DV.Atmos.HEVC`,
            magnet: `magnet:?xt=urn:btih:${H1}&dn=Severance`,
            quality: '2160p',
            specs: ['WEB-DL', 'Dolby Vision', 'HEVC', 'Atmos'],
            sizeBytes: 4_000_000_000,
            seeders: 50,
            languages: [{ id: 'ingles', label: '🇬🇧 Inglés' }],
            subtitles: []
          },
          {
            infoHash: H2,
            name: `Severance.S01E0${ep}.1080p.WEBRip.AV1`,
            magnet: `magnet:?xt=urn:btih:${H2}&dn=Severance`,
            quality: '1080p',
            specs: ['WEBRip', 'AV1'],
            sizeBytes: 900_000_000,
            seeders: 20,
            languages: [{ id: 'latino', label: '🇲🇽 Latino' }],
            subtitles: []
          }
        ],
        stats: { succeeded: 10, failed: 0, degraded: false }
      })
    };
  };
  dom.window.eval(script);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });

  const doc = dom.window.document;
  doc.querySelector('input[name="ts-type"][value="series"]').checked = true;
  doc.querySelector('input[name="ts-type"][value="series"]').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  doc.getElementById('ts-imdb').value = 'tt11280740';
  doc.getElementById('ts-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  for (let i = 0; i < 50 && !doc.querySelectorAll('.ts-torrent').length; i++) await delay(10);
  assert.equal(apiCalls, 1);
  assert.match(doc.querySelector('.ts-badge--spec')?.textContent || '', /WEB-DL/);

  // Filtro rápido por texto («atmos») y orden por menor tamaño sin llamadas de red adicionales
  const textFilter = doc.getElementById('ts-filter-text');
  textFilter.value = 'atmos';
  textFilter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(doc.querySelectorAll('.ts-torrent').length, 1);
  assert.equal(doc.querySelector('.ts-torrent').dataset.infohash, H1);

  textFilter.value = '';
  textFilter.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  const sortSel = doc.getElementById('ts-sort');
  sortSel.value = 'size-asc';
  sortSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelector('.ts-torrent').dataset.infohash, H2);
  assert.equal(apiCalls, 1);

  // Botón de episodio siguiente actualiza S/E y lanza la consulta del Ep. 2
  const nextEpBtn = [...doc.querySelectorAll('#ts-work-ids button')].find(b => b.textContent.includes('Ep. 2'));
  assert.ok(nextEpBtn, 'debe mostrar salto rápido al siguiente episodio');
  nextEpBtn.click();
  for (let i = 0; i < 50 && apiCalls < 2; i++) await delay(10);
  assert.equal(doc.getElementById('ts-episode').value, '2');
});

test('UI de configuración (/configure): atajo Español + Inglés, mostrar/ocultar clave debrid, importar enlace y restablecer', async () => {
  let html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
  for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js']) {
    const code = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
    html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${code}</script>`);
  }
  const dom = new JSDOM(html, { url: 'https://example.com/configure', runScripts: 'dangerously' });
  try {
    const { document, Event } = dom.window;
    if (document.readyState === 'loading') {
      await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    } else {
      await delay(0);
    }

    // 1) Atajo bilingüe Español + Inglés
    document.querySelector('[data-audio-preset="es-en"]').click();
    const checkedLangs = [...document.querySelectorAll('[name="languages"]:checked')].map(el => el.value);
    assert.deepEqual(checkedLangs, ['latino', 'castellano', 'espanol', 'ingles']);
    assert.equal(document.querySelector('#language-preset').value, 'es-en');

    // 2) Alternar visibilidad de clave Debrid
    const tbInput = document.querySelector('[name="debrid-key"][data-service="torbox"]');
    const toggleBtn = tbInput.parentElement.querySelector('.debrid-visibility-toggle');
    assert.equal(tbInput.type, 'password');
    toggleBtn.click();
    assert.equal(tbInput.type, 'text');
    assert.equal(toggleBtn.textContent, 'Ocultar');

    // 3) Importar un enlace stremio://…/manifest.json existente y limpiar el campo de entrada
    const importedConfig = {
      region: 'ES',
      streamStyle: 'comet',
      qualities: ['2160p', '1080p'],
      languages: ['castellano'],
      languageVersion: 2,
      sort: 'quality',
      limit: 25,
      debrid: [{ s: 'torbox', k: 'tb-secret-import' }]
    };
    const token = Buffer.from(JSON.stringify(importedConfig)).toString('base64url');
    const importInput = document.querySelector('#import-url-input');
    importInput.value = `stremio://example.com/${token}/manifest.json`;
    document.querySelector('#import-url-apply').click();

    assert.equal(importInput.value, '', 'limpia el campo tras importar para no dejar secretos en claro');
    assert.equal(document.querySelector('#region').value, 'ES');
    assert.equal(document.querySelector('#stream-style').value, 'comet');
    assert.equal(document.querySelector('#sort').value, 'quality');
    assert.equal(document.querySelector('#limit').value, '25');
    assert.equal(tbInput.value, 'tb-secret-import');
    assert.equal(tbInput.type, 'password');

    // 4) Traducción al inglés y restablecimiento
    const pageLang = document.querySelector('#page-language');
    pageLang.value = 'en';
    pageLang.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#reset-config').textContent, 'Reset defaults');

    document.querySelector('#reset-config').click();
    assert.equal(document.querySelector('#region').value, 'NI');
    assert.equal(document.querySelector('#stream-style').value, 'classic');
    assert.equal(tbInput.value, '');
    assert.equal(document.querySelector('#status').textContent, 'Defaults restored.');
  } finally {
    dom.window.close();
  }
});
