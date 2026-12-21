import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { parseConfig } from '../addon/config.js';
import { handleApiRequest } from '../addon/http.js';
import {
  buildRatingsStreamCard,
  clearRatingsCache,
  formatRatingsLine,
  getTitleRatings,
  normalizeLocalRatings
} from '../addon/ratings.js';

const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const baseConfig = () => ({
  region: 'NI',
  linkMode: 'hls',
  qualities: ['1080p'],
  languages: ['latino'],
  languageVersion: 2,
  sort: 'seeders',
  limit: 20,
  catalogs: { imdb: false, nuvio: false, tmdb: false }
});

function createMockRes() {
  const headers = {};
  return {
    status: 200,
    headers,
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status;
      this.headersSent = true;
      for (const [key, value] of Object.entries(extra)) headers[String(key).toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
      this.writableEnded = true;
    },
    json() { return JSON.parse(this.body); }
  };
}

test('modo local incrustado normaliza notas y episodios sin hacer ninguna petición externa', async () => {
  clearRatingsCache();
  let calls = 0;
  const fetcher = async () => { calls++; throw new Error('red bloqueada en la prueba'); };
  const config = {
    mdblistKey: 'mdb_free_key_2026',
    tmdbKey: '0123456789abcdef0123456789abcdef',
    ratings: {
      offline: true,
      enabled: true,
      includeMeta: true,
      episodes: true,
      publicLookup: true,
      sources: ['imdb', 'tomatoes', 'popcorn', 'letterboxd'],
      local: [{
        id: 'TT0944947',
        type: 'series',
        name: 'Demo local',
        description: 'Fixture de prueba',
        certification: 'TV-14',
        imdb: 9.24,
        tomatoes: 91.4,
        popcorn: 89,
        letterboxd: 4.26,
        seasons: {
          '01': [
            { episode: 2, rating: 7.44, votes: 4200 },
            { e: 1, r: 8.84, v: 5000 }
          ]
        }
      }]
    }
  };
  const ratings = await getTitleRatings({
    type: 'series',
    id: 'tt0944947:1:2',
    config,
    fetcher,
    env: {
      RATINGS_INDEX_URL: 'https://ratings.example.org',
      TMDB_API_KEY: '0123456789abcdef0123456789abcdef'
    }
  });
  assert.equal(calls, 0, 'ni Cinemeta, MDBList, TMDb, Wikidata ni el índice remoto deben consultarse');
  assert.equal(ratings.local, true);
  assert.equal(ratings.scores.imdb.value, 9.2);
  assert.equal(ratings.scores.tomatoes.value, 91);
  assert.equal(ratings.scores.popcorn.value, 89);
  assert.equal(ratings.scores.letterboxd.value, 4.26);
  assert.equal(ratings.cinemetaMeta, null);
  assert.equal(ratings.localMeta.name, 'Demo local');
  assert.equal(ratings.episodeData.current.episode, 2);
  assert.equal(ratings.episodeData.current.value, 7.4);
  assert.deepEqual(ratings.episodeData.episodes.map(entry => entry.episode), [1, 2]);
  assert.match(formatRatingsLine(ratings, config.ratings.sources), /IMDb 9\.2.*RT 91%.*Popcorn 89%.*LB 4\.3\/5/);
  const card = buildRatingsStreamCard({
    ratings,
    type: 'series',
    imdbId: ratings.imdbId,
    season: 1,
    episode: 2,
    selectedSources: config.ratings.sources,
    showEpisodes: true
  });
  assert.match(card.title, /Episodio S01E02: 7\.4\/10 \(IMDb\)/);
  assert.match(card.title, /E1 8\.8 · \[E2 7\.4\]/);

  const missing = await getTitleRatings({
    type: 'series', id: 'tt9999999:1:1', config, fetcher, env: {}
  });
  assert.equal(missing, null, 'no se inventa una nota para un título ausente');
  assert.equal(calls, 0);
});

test('parseConfig acepta el modo local, exige tipo para TMDb y rechaza datos inválidos', async () => {
  const local = [{ id: 'tmdb:603', type: 'movie', name: 'Demo TMDb', tmdb: 8.26 }];
  const parsed = parseConfig(encodeToken({
    ...baseConfig(),
    ratings: { offline: true, enabled: true, local }
  }), {});
  assert.equal(parsed.ratings.offline, true);
  assert.equal(parsed.ratings.local[0].id, 'tmdb:603');
  assert.equal(parsed.ratings.local[0].tmdb, 8.3);

  let calls = 0;
  const ratings = await getTitleRatings({
    type: 'movie',
    id: 'tmdb:603',
    config: parsed,
    fetcher: async () => { calls++; throw new Error('red bloqueada'); },
    env: {}
  });
  assert.equal(calls, 0);
  assert.equal(ratings.tmdbId, 603);
  assert.equal(ratings.scores.tmdb.value, 8.3);
  assert.equal(ratings.localMeta.id, 'tmdb:603');

  assert.equal(parseConfig(encodeToken({
    ...baseConfig(), ratings: { offline: 'yes' }
  }), {}), null);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig(), ratings: { offline: true, local: [{ id: 'tmdb:603', tmdb: 8.2 }] }
  }), {}), null, 'TMDb requiere movie/series para evitar colisiones');
  assert.equal(parseConfig(encodeToken({
    ...baseConfig(), ratings: { offline: true, local: [{ id: 'tt0133093', imdb: 11 }] }
  }), {}), null);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig(), ratings: { offline: true, local: [{ id: 'tt0133093', imdb: 8.7, extra: true }] }
  }), {}), null);
  assert.equal(parseConfig(encodeToken({
    ...baseConfig(),
    ratings: {
      offline: true,
      local: [{ id: 'tt0133093', imdb: 8.7, urls: { imdb: 'https://user:pass@www.imdb.com/title/tt0133093/' } }]
    }
  }), {}), null, 'las URLs locales no admiten credenciales incrustadas');
  assert.equal(normalizeLocalRatings(Array.from({ length: 25 }, (_, index) => ({
    id: `tt${String(index + 1).padStart(7, '0')}`, imdb: 8
  }))), null);
});

test('RATINGS_LOCAL_FILE funciona sin red y los datos del enlace tienen prioridad', async t => {
  clearRatingsCache();
  const directory = await mkdtemp(path.join(tmpdir(), 'magnetar-ratings-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'ratings.json');
  await writeFile(filePath, JSON.stringify({
    titles: [{ id: 'tt0133093', type: 'movie', name: 'Demo archivo', imdb: 8.7, filmaffinity: 7.9 }]
  }));
  let calls = 0;
  const fetcher = async () => { calls++; throw new Error('red bloqueada'); };
  const config = {
    ratings: { offline: true, enabled: true, sources: ['imdb', 'filmaffinity'] }
  };
  const fromFile = await getTitleRatings({
    type: 'movie',
    id: 'tt0133093',
    config,
    fetcher,
    env: { RATINGS_LOCAL_FILE: filePath, RATINGS_INDEX_URL: 'https://ratings.example.org' }
  });
  assert.equal(fromFile.localMeta.name, 'Demo archivo');
  assert.equal(fromFile.scores.imdb.value, 8.7);
  assert.equal(fromFile.scores.filmaffinity.value, 7.9);
  assert.equal(calls, 0);

  const fromToken = await getTitleRatings({
    type: 'movie',
    id: 'tt0133093',
    config: { ratings: { ...config.ratings, local: [{ id: 'tt0133093', imdb: 6.5 }] } },
    fetcher,
    env: { RATINGS_LOCAL_FILE: filePath }
  });
  assert.equal(fromToken.scores.imdb.value, 6.5, 'el JSON incrustado sustituye la entrada del archivo');
  assert.equal(fromToken.scores.filmaffinity, undefined);
  assert.equal(calls, 0);
});

test('HTTP sirve tarjeta y meta exclusivamente locales; solo la fuente HLS usa red', async () => {
  clearRatingsCache();
  const token = encodeToken({
    ...baseConfig(),
    mdblistKey: 'mdb_free_key_2026',
    tmdbKey: '0123456789abcdef0123456789abcdef',
    ratings: {
      enabled: true,
      includeMeta: true,
      episodes: true,
      publicLookup: true,
      offline: true,
      sources: ['imdb', 'tomatoes', 'popcorn'],
      local: [{
        id: 'tt0944947',
        type: 'series',
        name: 'Demo HTTP local',
        imdb: 9.2,
        tomatoes: 91,
        popcorn: 89,
        seasons: { '1': [{ e: 1, r: 8.8 }, { e: 2, r: 7.4 }] }
      }]
    }
  });
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url.href);
    if (url.hostname.includes('fanpelis')) {
      return { ok: true, json: async () => ({ streams: [{ name: 'FanPelis · HLS', url: 'https://cdn.example/master.m3u8' }] }) };
    }
    return { ok: false, json: async () => ({}), text: async () => '' };
  };
  const request = async url => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url, headers: { host: 'example.test' } }, res, fetcher);
    return res;
  };

  const manifest = await request(`/${token}/manifest.json`);
  assert.equal(manifest.status, 200);
  assert.deepEqual(manifest.json().resources, ['stream', 'meta']);
  assert.equal(calls.length, 0);

  const meta = await request(`/${token}/meta/series/tt0944947.json`);
  assert.equal(meta.status, 200);
  assert.equal(meta.json().meta.name, 'Demo HTTP local');
  assert.equal(meta.json().meta.imdbRating, '9.2');
  assert.match(meta.json().meta.description, /RT 91%/);
  assert.equal(calls.length, 0, 'la ficha meta local no consulta Cinemeta');

  const stream = await request(`/${token}/stream/series/tt0944947:1:2.json`);
  assert.equal(stream.status, 200);
  const streams = stream.json().streams;
  assert.equal(streams[0].name, 'Magnetar');
  assert.equal(streams[1].name, 'Puntuaciones');
  assert.match(streams[1].title, /IMDb 9\.2/);
  assert.match(streams[1].title, /RT 91%/);
  assert.match(streams[1].title, /Episodio S01E02: 7\.4\/10/);
  assert.ok(calls.length > 0);
  assert.ok(calls.every(url => new URL(url).hostname.includes('fanpelis')), 'las únicas llamadas son para obtener el stream HLS simulado');
});

test('UI importa, valida, genera y restaura puntuaciones locales sin APIs', async () => {
  const scripts = {};
  for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js']) {
    scripts[file] = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
  }
  let html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
  for (const [file, source] of Object.entries(scripts)) {
    html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${source}</script>`);
  }
  const dom = new JSDOM(html, { url: 'https://example.com/configure', runScripts: 'dangerously' });
  let restored;
  try {
    await new Promise(resolve => dom.window.setTimeout(resolve, 30));
    const { document, Event, File } = dom.window;
    const offline = document.querySelector('#ratings-offline');
    const localData = document.querySelector('#ratings-local-data');
    const mdb = document.querySelector('#mdblist-key');
    mdb.value = 'mdb_free_key_2026';
    mdb.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#ratings-enabled').checked = true;
    document.querySelector('#ratings-include-meta').checked = true;
    document.querySelector('#ratings-episodes').checked = true;
    document.querySelector('#ratings-public-lookup').checked = true;
    offline.checked = true;
    offline.dispatchEvent(new Event('change', { bubbles: true }));
    localData.value = JSON.stringify([{
      id: 'tt0944947', type: 'series', name: 'Demo UI', imdb: 9.2,
      seasons: { '1': [{ e: 1, r: 8.8 }] }
    }]);
    localData.dispatchEvent(new Event('input', { bubbles: true }));

    assert.equal(document.querySelector('#ratings-local-wrap').hidden, false);
    assert.equal(document.querySelector('#ratings-public-lookup').disabled, true);
    assert.equal(mdb.disabled, true);
    assert.equal(document.querySelector('#mdblist-key-row').hidden, true);
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.equal(document.querySelector('#ratings-local-status').textContent, '1 título local');

    const cfgUrl = document.querySelector('#url').textContent;
    const token = new URL(cfgUrl).pathname.split('/')[1];
    const cfg = JSON.parse(Buffer.from(token, 'base64url').toString());
    assert.equal(cfg.ratings.offline, true);
    assert.equal(cfg.ratings.publicLookup, false);
    assert.equal(cfg.ratings.local[0].name, 'Demo UI');
    assert.equal('mdblistKey' in cfg, false, 'MDBList no viaja ni se usa en modo local');
    assert.equal(parseConfig(token, {}).ratings.local[0].imdb, 9.2);

    restored = new JSDOM(html, { url: cfgUrl.replace('/manifest.json', '/configure'), runScripts: 'dangerously' });
    await new Promise(resolve => restored.window.setTimeout(resolve, 30));
    assert.equal(restored.window.document.querySelector('#ratings-offline').checked, true);
    assert.equal(restored.window.document.querySelector('#ratings-enabled').checked, true);
    assert.equal(JSON.parse(restored.window.document.querySelector('#ratings-local-data').value)[0].name, 'Demo UI');

    localData.value = '{bad json';
    localData.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.match(document.querySelector('#status').textContent, /sintaxis/);
    assert.equal(document.querySelector('#url').textContent, '');

    localData.value = JSON.stringify([{ id: 'tt0133093', imdb: 11 }]);
    localData.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.match(document.querySelector('#status').textContent, /escalas/);

    localData.value = JSON.stringify([{
      id: 'tt0133093', imdb: 8.7,
      urls: { imdb: 'https://user:pass@www.imdb.com/title/tt0133093/' }
    }]);
    localData.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.match(document.querySelector('#status').textContent, /enlaces/);

    document.querySelector('#ratings-local-clear').click();
    assert.equal(localData.value, '');
    assert.equal(offline.checked, true, 'vaciar el editor permite usar el archivo del servidor');
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.equal(document.querySelector('#ratings-local-status').textContent, 'Sin datos en el enlace');

    document.querySelector('#reset-config').click();
    assert.equal(offline.checked, false);
    assert.equal(document.querySelector('#ratings-local-wrap').hidden, true);
    assert.equal(document.querySelector('#ratings-public-lookup').disabled, false);
    assert.equal(mdb.disabled, false);

    // El límite del JSON no debe permitir superar el máximo total del token.
    document.querySelectorAll('[name="languages"], [name="qualities"]').forEach(input => { input.checked = true; });
    offline.checked = true;
    offline.dispatchEvent(new Event('change', { bubbles: true }));
    const manyTitles = Array.from({ length: 24 }, (_, index) => ({
      id: `tt${String(index + 1).padStart(7, '0')}`,
      name: 'T',
      imdb: 8,
      ...(index < 2 ? { description: '' } : {})
    }));
    const bytesWithoutDescription = Buffer.byteLength(JSON.stringify(manyTitles));
    const descriptionBytes = 4000 - bytesWithoutDescription;
    manyTitles[0].description = 'x'.repeat(Math.ceil(descriptionBytes / 2));
    manyTitles[1].description = 'x'.repeat(Math.floor(descriptionBytes / 2));
    assert.equal(Buffer.byteLength(JSON.stringify(manyTitles)), 4000);
    localData.value = JSON.stringify(manyTitles);
    localData.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, false, document.querySelector('#status').textContent);
    const boundaryToken = new URL(document.querySelector('#url').textContent).pathname.split('/')[1];
    assert.ok(parseConfig(boundaryToken, {}), 'el servidor acepta el JSON fronterizo de 4 KB');
    for (const service of ['torbox', 'premiumize', 'alldebrid']) {
      document.querySelector(`[name="debrid-enabled"][value="${service}"]`).checked = true;
      const input = document.querySelector(`[name="debrid-key"][data-service="${service}"]`);
      input.value = 'k'.repeat(512);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.match(document.querySelector('#status').textContent, /8192/);
    assert.equal(document.querySelector('#url').textContent, '');
    document.querySelector('#reset-config').click();

    const fileInput = document.querySelector('#ratings-local-file');
    const file = new File([JSON.stringify([{ id: 'tt0133093', name: 'Demo archivo UI', imdb: 8.7 }])], 'ratings.json', { type: 'application/json' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => dom.window.setTimeout(resolve, 50));
    assert.equal(offline.checked, true);
    assert.equal(JSON.parse(localData.value)[0].name, 'Demo archivo UI');

    document.querySelector('#page-language').value = 'en';
    document.querySelector('#page-language').dispatchEvent(new Event('change', { bubbles: true }));
    assert.match(document.querySelector('#ratings-offline').parentElement.textContent, /Local mode · no APIs/);
  } finally {
    restored?.window.close();
    dom.window.close();
  }
});
