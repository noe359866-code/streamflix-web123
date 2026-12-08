import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  audioLabel,
  clearSpinflixBotCache,
  getBotCatalog,
  getBotDetail,
  parseSpinoffInput,
  pickCandidates,
  resolveBotStreams,
  searchBot,
  verifyDetail
} from '../addon/spinflix-bot.js';
import { handleApiRequest } from '../addon/http.js';
import { classifyInboundRoute } from '../addon/rate-limit.js';
import { setupWeb, waitFor, routeContext } from './helpers/web-dom.js';
import { renderDetail } from '../public/js/views/detail.js';
import { renderPlayer } from '../public/js/views/player.js';
import { renderAnime, renderSearch } from '../public/js/views/catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsonRes = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
  text: async () => JSON.stringify(data)
});

function mockRes() {
  let statusCode = 200;
  let headers = {};
  let body;
  let ended = false;
  return {
    get headersSent() { return ended; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    end(chunk) {
      ended = true;
      if (chunk !== undefined) body = typeof chunk === 'string' ? chunk : String(chunk);
    },
    get status() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; },
    json() { return JSON.parse(body); }
  };
}

test('parseSpinoffInput y audioLabel normalizan enlaces e idiomas correctamente', () => {
  assert.deepEqual(parseSpinoffInput('https://spinoff.link/pelis/#/ver/serie/power-rangers-1993'), {
    kind: 'serie',
    slug: 'power-rangers-1993',
    season: null,
    episode: null
  });
  assert.deepEqual(parseSpinoffInput('spfx:anime:boruto-2017:1:5'), {
    kind: 'anime',
    slug: 'boruto-2017',
    season: 1,
    episode: 5
  });
  assert.equal(parseSpinoffInput('Matrix 1999'), null);
  assert.equal(audioLabel('Japonés - Subtítulos Latino'), 'Japonés + Subtitulado');
  assert.equal(audioLabel('Español Latino'), 'Latino');
  assert.equal(audioLabel('Castellano'), 'Castellano');
});

test('pickCandidates y verifyDetail coinciden por IMDb, título pegado y descartan años/tipos erróneos', () => {
  const candidates = pickCandidates([
    { url: '/serie/intensamente-2-la-serie', title: 'IntensaMente 2', year: 2024 },
    { url: '/pelicula/intensamente-2-2024', title: 'IntensaMente 2', year: 2024, tmdb_id: 1022789 },
    { url: '/pelicula/otra-cosa', title: 'Otra', year: 2024 }
  ], { mediaType: 'movie', tmdbId: 1022789, year: 2024 }, ['Intensa-Mente 2']);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].slug, 'intensamente-2-2024');
  assert.equal(verifyDetail({ url: '/pelicula/intensamente-2-2024', title: 'IntensaMente 2', year: 2024, tmdb_id: 1022789 }, 'pelicula', { mediaType: 'movie', tmdbId: 1022789, year: 2024 }, ['Intensa-Mente 2']), true);
  assert.equal(verifyDetail({ url: '/pelicula/intensamente-2-2024', title: 'IntensaMente 2', year: 2015 }, 'pelicula', { mediaType: 'movie', year: 2024 }, ['Intensa-Mente 2']), false);
});

test('resolveBotStreams resuelve película por IMDb con embeds, HLS y MP4 directo validando URLs', async () => {
  clearSpinflixBotCache();
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'lamoviebot.tvymas.workers.dev' && url.pathname === '/search') {
      return jsonRes({
        results: [{
          url: '/pelicula/the-matrix-1999',
          title: 'The Matrix',
          year: 1999,
          imdb_id: 'tt0133093',
          tmdb_id: 603
        }]
      });
    }
    if (url.hostname === 'lamoviebot.tvymas.workers.dev' && url.pathname === '/pelicula/the-matrix-1999') {
      return jsonRes({
        url: '/pelicula/the-matrix-1999',
        title: 'The Matrix',
        year: 1999,
        imdb_id: 'tt0133093',
        tmdb_id: 603,
        post_id: 991,
        embeds: {
          video: [
            { language: 'Latino', quality: '1080p', link: 'https://vimeos.net/embed-matrix-lat.html' },
            { language: 'Inglés - Subtítulos Español', quality: '720p', link: 'https://vimeos.net/embed-matrix-sub.html' },
            { language: 'Inseguro', quality: 'HD', link: 'javascript:alert(1)' }
          ]
        }
      });
    }
    if (url.hostname === 'lamoviebot.tvymas.workers.dev' && url.pathname === '/streamurl') {
      return jsonRes({ videos: { hls: ['https://cdn.vimeos.net/hls/matrix/master.m3u8'] } });
    }
    if (url.hostname === 'lamovie.org' && url.pathname === '/wp-api/v1/player') {
      return jsonRes({
        data: {
          downloads: [{ url: 'https://files.lamovie.org/matrix-1080p.mp4', language: 'Latino', quality: '1080p' }]
        }
      });
    }
    return jsonRes({}, 404);
  };

  const resolved = await resolveBotStreams({
    type: 'movie',
    id: 'tt0133093',
    title: 'The Matrix',
    year: '1999',
    tmdbId: 603
  }, fetcher);

  assert.equal(resolved.found, true);
  assert.equal(resolved.match.slug, 'the-matrix-1999');
  assert.equal(resolved.match.spinoffUrl, 'https://spinoff.link/pelis/#/ver/pelicula/the-matrix-1999');
  assert.equal(resolved.options.length, 3);
  assert.equal(resolved.options[0].mode, 'mp4');
  assert.equal(resolved.options[0].mp4Url, 'https://files.lamovie.org/matrix-1080p.mp4');
  assert.equal(resolved.options[1].embedUrl, 'https://vimeos.net/embed-matrix-lat.html');
  assert.equal(resolved.options[1].hlsUrl, 'https://cdn.vimeos.net/hls/matrix/master.m3u8');
  assert.equal(resolved.options[2].language, 'Inglés + Subtitulado');
  assert.ok(resolved.options.every(o => !o.embedUrl.startsWith('javascript:')));
});

test('resolveBotStreams resuelve episodio de serie/anime por spfx ID y descarta episodio incorrecto', async () => {
  clearSpinflixBotCache();
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname === '/anime/boruto-2017/1/5') {
      return jsonRes({
        title: 'Boruto: Episode 5',
        season_number: 1,
        episode_number: 5,
        embeds: { video: [{ language: 'Japonés - Subtítulos Latino', quality: '1080p', link: 'https://vimeos.net/embed-b5.html' }] }
      });
    }
    return jsonRes({}, 404);
  };

  const ok = await resolveBotStreams({ type: 'series', id: 'spfx:anime:boruto-2017', season: 1, episode: 5 }, fetcher);
  assert.equal(ok.found, true);
  assert.equal(ok.options[0].language, 'Japonés + Subtitulado');
  assert.equal(ok.options[0].embedUrl, 'https://vimeos.net/embed-b5.html');
});

test('getBotCatalog, searchBot (con enlace de spinoff.link) y getBotDetail normalizan fichas', async () => {
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname === '/animes') {
      return jsonRes({
        animes: [{ url: '/anime/naruto-2002', title: 'Naruto', year: 2002, poster_tmdb: 'https://image.tmdb.org/t/p/w500/naruto.jpg' }]
      });
    }
    if (url.pathname === '/serie/power-rangers-1993') {
      return jsonRes({
        url: '/serie/power-rangers-1993',
        title: 'Mighty Morphin Power Rangers',
        year: 1993,
        temporadas: [
          { season_number: 2, episodios: [{ episode_number: 1, name: 'The Mutiny' }] },
          { season_number: 1, episodios: [{ episode_number: 2, name: 'High Five' }, { episode_number: 1, name: 'Day of the Dumpster' }] }
        ]
      });
    }
    return jsonRes({ results: [] });
  };

  const cat = await getBotCatalog('animes', 1, fetcher);
  assert.equal(cat.items[0].id, 'spfx:anime:naruto-2002');
  assert.equal(cat.items[0].type, 'series');

  const direct = await searchBot('https://spinoff.link/pelis/#/ver/serie/power-rangers-1993', 1, fetcher);
  assert.equal(direct.items.length, 1);
  assert.equal(direct.items[0].spfxId, 'spfx:serie:power-rangers-1993');

  const detail = await getBotDetail('serie', 'power-rangers-1993', fetcher);
  assert.deepEqual(detail.videos.map(v => `${v.season}:${v.episode}`), ['1:1', '1:2', '2:1']);
});

test('rutas HTTP /api/bot/*, rate-limit, vercel.json y aislamiento del addon Stremio', async () => {
  assert.equal(classifyInboundRoute('/api/bot/catalog'), 'catalog');
  assert.equal(classifyInboundRoute('/api/bot/resolve'), 'catalog');

  const vercel = JSON.parse(await readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.ok(vercel.rewrites.some(r => r.source === '/api/bot/(.*)' && r.destination === '/api/index?__path=/api/bot/$1'));

  const calls = [];
  const fetcher = async raw => {
    calls.push(String(raw));
    const url = new URL(raw);
    if (url.pathname === '/peliculas') return jsonRes({ movies: [{ url: '/pelicula/demo-2025', title: 'Demo', year: 2025, imdb_id: 'tt5555555' }] });
    return jsonRes({ metas: [] });
  };

  const badRes = mockRes();
  await handleApiRequest({ method: 'GET', url: '/api/bot/catalog?kind=invalid', headers: { host: 'app.test' } }, badRes, fetcher);
  assert.equal(badRes.status, 400);

  const okRes = mockRes();
  await handleApiRequest({ method: 'GET', url: '/api/index?__path=/api/bot/catalog&kind=peliculas&page=1', headers: { host: 'app.test' } }, okRes, fetcher);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json().items[0].id, 'tt5555555');

  // El addon de Stremio (/manifest.json) no debe llamar a lamoviebot
  calls.length = 0;
  const manifestRes = mockRes();
  await handleApiRequest({ method: 'GET', url: '/manifest.json', headers: { host: 'app.test' } }, manifestRes, fetcher);
  assert.equal(manifestRes.status, 200);
  assert.equal(calls.some(u => u.includes('lamoviebot')), false);
});

test('UI web: ficha, reproductor (MP4 directo + embed), búsqueda combinada y anime con SpinFlix Bot', async t => {
  const browser = await setupWeb(t, '#/pelicula/tt9200001');
  t.mock.method(globalThis, 'fetch', async input => {
    const url = String(input);
    if (url.includes('/meta/movie/tt9200001.json')) {
      return jsonRes({ meta: { id: 'tt9200001', type: 'movie', name: 'Matrix Prueba', year: '1999', moviedb_id: 603 } });
    }
    if (url.startsWith('/api/bot/resolve')) {
      return jsonRes({
        found: true,
        match: {
          kind: 'pelicula',
          slug: 'matrix-prueba-1999',
          spfxId: 'spfx:pelicula:matrix-prueba-1999',
          title: 'Matrix Prueba',
          spinoffUrl: 'https://spinoff.link/pelis/#/ver/pelicula/matrix-prueba-1999'
        },
        options: [
          { id: 'bot-mp4-0', name: 'SpinFlix Bot · MP4 (Latino)', language: 'Latino', quality: '1080p', mode: 'mp4', mp4Url: 'https://files.example.org/matrix.mp4', embedUrl: '' },
          { id: 'bot-0', name: 'SpinFlix Bot · Latino', language: 'Latino', quality: '1080p', mode: 'embed', mp4Url: '', embedUrl: 'https://vimeos.net/embed-matrix.html' }
        ]
      });
    }
    if (url.startsWith('/api/bot/detail')) {
      return jsonRes({
        meta: {
          id: 'spfx:anime:naruto-2002',
          spfxId: 'spfx:anime:naruto-2002',
          spfxKind: 'anime',
          spfxSlug: 'naruto-2002',
          type: 'series',
          name: 'Naruto',
          videos: [{ season: 1, episode: 1, name: 'Entra Naruto Uzumaki' }]
        }
      });
    }
    if (url.startsWith('/api/bot/catalog?kind=animes')) {
      return jsonRes({
        kind: 'animes',
        page: 1,
        hasMore: false,
        items: [{ id: 'spfx:anime:naruto-2002', spfxId: 'spfx:anime:naruto-2002', type: 'series', name: 'Naruto', genres: ['Anime'] }]
      });
    }
    if (url.startsWith('/api/bot/search')) {
      return jsonRes({
        page: 1,
        hasMore: false,
        items: [{ id: 'spfx:pelicula:solo-bot', spfxId: 'spfx:pelicula:solo-bot', type: 'movie', name: 'Solo en Bot' }]
      });
    }
    return jsonRes({ metas: [] });
  });

  // 1. Ficha muestra disponibilidad en SpinFlix Bot
  const detailCtx = routeContext(browser.document.querySelector('#view'));
  await renderDetail(detailCtx, 'movie', 'tt9200001');
  await waitFor(() => detailCtx.view.querySelector('#bot-availability:not([hidden])'));
  assert.match(detailCtx.view.querySelector('#bot-availability').textContent, /SpinFlix Bot/);
  detailCtx.dispose();

  // 2. Reproductor auto-selecciona SpinFlix Bot MP4 directo tras consentimiento y permite cambiar a embed
  const playerCtx = routeContext(browser.document.querySelector('#view'));
  await renderPlayer(playerCtx, 'movie', 'tt9200001');
  await waitFor(() => playerCtx.view.querySelector('[data-server="bot-mp4-0"]'));
  assert.equal(playerCtx.view.querySelector('#open-spinoff').getAttribute('href'), 'https://spinoff.link/pelis/#/ver/pelicula/matrix-prueba-1999');
  playerCtx.view.querySelector('#load-provider').click();
  await waitFor(() => playerCtx.view.querySelector('#player-video'));
  assert.equal(playerCtx.view.querySelector('#player-video').getAttribute('src'), 'https://files.example.org/matrix.mp4');
  playerCtx.view.querySelector('[data-server="bot-0"]').click();
  assert.equal(playerCtx.view.querySelector('#player-video'), null);
  playerCtx.view.querySelector('#load-provider').click();
  await waitFor(() => playerCtx.view.querySelector('#player-iframe'));
  assert.equal(playerCtx.view.querySelector('#player-iframe').getAttribute('src'), 'https://vimeos.net/embed-matrix.html');
  playerCtx.dispose();

  // 3. Ficha y reproductor para ID nativo spfx:anime:... sin IMDb
  const animeDetailCtx = routeContext(browser.document.querySelector('#view'));
  await renderDetail(animeDetailCtx, 'series', 'spfx:anime:naruto-2002');
  assert.equal(animeDetailCtx.view.querySelector('h1').textContent, 'Naruto');
  assert.match(animeDetailCtx.view.textContent, /Entra Naruto Uzumaki/);
  animeDetailCtx.dispose();

  // 4. Buscador fusiona resultados de SpinFlix Bot y vista Anime carga el catálogo del bot
  const searchCtx = routeContext(browser.document.querySelector('#view'));
  await renderSearch(searchCtx, 'naruto');
  assert.match(searchCtx.view.textContent, /Solo en Bot/);
  searchCtx.dispose();

  const animeCtx = routeContext(browser.document.querySelector('#view'));
  await renderAnime(animeCtx);
  assert.match(animeCtx.view.textContent, /Naruto/);
  animeCtx.dispose();
});

test('no expone como HLS una URL que el extractor marca como bloqueada', async () => {
  const blocked = 'https://media.example/blocked.m3u8';
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname === '/pelicula/fixture-hls') return jsonRes({
      title: 'Fixture HLS', embeds: { video: [{ link: 'https://media.example/embed', language: 'Latino' }] }
    });
    if (url.pathname === '/streamurl') return jsonRes({ videos: { hls: [blocked], hls_status: [{ url: blocked, status: '403 bloqueado' }] } });
    return jsonRes({}, 404);
  };
  const result = await resolveBotStreams({ type: 'movie', id: 'spfx:pelicula:fixture-hls' }, fetcher, { SPINFLIX_SKIP_LAMOVIE: '1' });
  assert.equal(result.found, true);
  assert.equal(result.options[0].embedUrl, 'https://media.example/embed');
  assert.equal(result.options[0].hlsUrl, '');
});
