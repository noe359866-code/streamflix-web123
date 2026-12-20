import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { parseConfig } from '../addon/config.js';
import { handleApiRequest } from '../addon/http.js';
import { setRuntimeFetch } from '../addon/compat.js';
import {
  PUBLIC_AGGREGATOR_ORIGIN,
  buildRatingsMetaLinks,
  buildRatingsStreamCard,
  clearRatingsCache,
  enrichMetaWithRatings,
  formatRatingsLine,
  getTitleRatings,
  normalizeRatingsConfig,
  parsePublicAggregatorPayload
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
const jsonResponse = (payload, ok = true) => ({
  ok,
  status: ok ? 200 : 503,
  json: async () => payload,
  text: async () => typeof payload === 'string' ? payload : JSON.stringify(payload)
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

test('parser del agregador acepta el formato público real y normaliza escalas sin inventar fuentes', () => {
  const liveShape = {
    streams: [{
      name: '🎯 Ratings Aggregator',
      description: '───────────────\n👶 15+\n🎥 TMDb     : 8.7/10\n🍅 RT       : 89/100\n✅ Parent-Safe\n───────────────',
      externalUrl: 'https://user:pass@evil.example/not-trusted'
    }]
  };
  const parsed = parsePublicAggregatorPayload(liveShape, 'TT0111161');
  assert.equal(parsed.scores.tmdb.value, 8.7);
  assert.equal(parsed.scores.tmdb.scale, 10);
  assert.equal(parsed.scores.tomatoes.value, 89);
  assert.equal(parsed.scores.tomatoes.scale, 100);
  assert.equal(parsed.scores.imdb, undefined);
  assert.equal(parsed.scores.popcorn, undefined);
  assert.equal(parsed.scores.tmdb.url, 'https://www.imdb.com/title/tt0111161/');

  const compact = {
    streams: [{
      title: '⭐ IMDb 9.3 | 🎞️ TMDb 93 | Ⓜ️ MC 81 | MC Users 8.4 | 🍅 RT 94% | RT Users 87/100 | 📔 LB 4,2 | 🎯 Trakt 88 | FA 7,9 | MAL 8,8 | MDB 85 | Roger Ebert 3,5/4'
    }]
  };
  const extended = parsePublicAggregatorPayload(compact, 'tt0111161');
  assert.equal(extended.scores.imdb.value, 9.3);
  assert.equal(extended.scores.tmdb.value, 9.3, 'TMDb 93 sin sufijo se normaliza a /10');
  assert.equal(extended.scores.metacritic.value, 81);
  assert.equal(extended.scores.metacriticuser.value, 8.4);
  assert.equal(extended.scores.tomatoes.value, 94);
  assert.equal(extended.scores.popcorn.value, 87);
  assert.equal(extended.scores.letterboxd.value, 4.2);
  assert.equal(extended.scores.trakt.value, 88);
  assert.equal(extended.scores.filmaffinity.value, 7.9);
  assert.equal(extended.scores.mal.value, 8.8);
  assert.equal(extended.scores.mdblist.value, 85);
  assert.equal(extended.scores.rogerebert.value, 3.5);

  assert.equal(parsePublicAggregatorPayload({
    streams: [{ description: 'IMDb 11\nTMDb 0\nRT 101\nMC nope\nUnknown 8.8' }]
  }, 'tt0111161'), null);
  assert.equal(parsePublicAggregatorPayload(liveShape, 'not-an-imdb-id'), null);
  assert.equal(parsePublicAggregatorPayload({ streams: Array.from({ length: 17 }, () => ({})) }, 'tt0111161'), null);
  assert.equal(parsePublicAggregatorPayload({ streams: [{ description: 'x'.repeat(8193) }] }, 'tt0111161'), null);
  assert.equal(parsePublicAggregatorPayload({ streams: [] }, 'tt0111161'), null);
});

test('parseConfig acepta publicAggregator, rechaza tipos inválidos y conserva tokens heredados', () => {
  const legacy = parseConfig(encodeToken({
    ...baseConfig(), ratings: { includeMeta: true }
  }), {});
  assert.equal('publicAggregator' in legacy.ratings, false);

  const parsed = parseConfig(encodeToken({
    ...baseConfig(),
    ratings: { includeMeta: true, publicAggregator: true, sources: ['imdb', 'tmdb', 'tomatoes'] }
  }), {});
  assert.equal(parsed.ratings.publicAggregator, true);
  assert.deepEqual(parsed.ratings.sources, ['imdb', 'tmdb', 'tomatoes']);
  assert.equal(normalizeRatingsConfig({ publicAggregator: 'yes' }), null);
  assert.equal(normalizeRatingsConfig({ publicAggregator: true }).publicAggregator, true);
});

test('resolución sin claves fusiona fuentes, prioriza Cinemeta y oculta plataformas no seleccionadas', async () => {
  clearRatingsCache();
  const calls = [];
  const selectedSources = ['imdb', 'tmdb', 'tomatoes', 'metacritic'];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url.href);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: {
        id: 'tt0111161', type: 'movie', name: 'Demo Movie', imdbRating: '9.3',
        description: 'Descripción original', poster: 'https://images.example/original.jpg'
      } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      return jsonResponse({ streams: [{
        description: '⭐ IMDb 8.0\n🎥 TMDb     : 8.7/10\n🍅 RT       : 89/100\n🍿 Popcorn 85%\n📔 Letterboxd 4.4'
      }] });
    }
    if (url.hostname === 'query.wikidata.org') {
      return jsonResponse({ results: { bindings: [{ mc: { value: 'movie/demo-movie' } }] } });
    }
    if (url.hostname === 'www.metacritic.com') {
      return jsonResponse('<script type="application/ld+json">{"aggregateRating":{"ratingValue":86}}</script>');
    }
    return jsonResponse({}, false);
  };

  const ratings = await getTitleRatings({
    type: 'movie',
    id: 'tt0111161',
    config: { ratings: { includeMeta: true, publicAggregator: true, sources: selectedSources } },
    fetcher,
    env: {}
  });
  assert.equal(ratings.scores.imdb.value, 9.3, 'Cinemeta tiene prioridad sobre el IMDb del agregador');
  assert.equal(ratings.scores.tmdb.value, 8.7);
  assert.equal(ratings.scores.tomatoes.value, 89);
  assert.equal(ratings.scores.metacritic.value, 86, 'la búsqueda pública completa Metacritic');
  assert.equal(ratings.scores.popcorn, undefined, 'una fuente no seleccionada no se incorpora al resultado');
  assert.equal(ratings.scores.letterboxd, undefined);

  const aggregatorCall = calls.find(url => new URL(url).hostname === 'rating-aggregator.elfhosted.com');
  assert.equal(aggregatorCall, `${PUBLIC_AGGREGATOR_ORIGIN}/stream/movie/tt0111161.json`);
  assert.equal(new URL(aggregatorCall).search, '', 'no se envía ninguna clave ni consulta credencial');
  assert.equal(calls.some(url => ['api.mdblist.com', 'api.themoviedb.org'].includes(new URL(url).hostname)), false);

  const line = formatRatingsLine(ratings, selectedSources);
  assert.match(line, /IMDb 9\.3/);
  assert.match(line, /TMDb 8\.7/);
  assert.match(line, /RT 89%/);
  assert.match(line, /MC 86/);
  assert.doesNotMatch(line, /Popcorn|Letterboxd/);

  const links = buildRatingsMetaLinks(ratings, selectedSources, 'tt0111161');
  assert.equal(links.length, 4);
  assert.equal(links.some(link => /Popcorn|LB/.test(link.name)), false);
  const card = buildRatingsStreamCard({ ratings, type: 'movie', selectedSources });
  assert.doesNotMatch(card.title, /Popcorn|Letterboxd/);

  const meta = enrichMetaWithRatings(ratings.cinemetaMeta, ratings, {
    posterProvider: 'none', ratings: { sources: selectedSources }
  });
  assert.equal(meta.poster, 'https://images.example/original.jpg');
  assert.match(meta.description, /IMDb 9\.3.*TMDb 8\.7.*RT 89%.*MC 86/);
  assert.match(meta.description, /Descripción original/);
  assert.doesNotMatch(meta.description, /Popcorn|Letterboxd/);
  const ratingLinks = meta.links.filter(link => link.category === 'Ratings');
  assert.equal(ratingLinks.length, 4);
  assert.equal(ratingLinks.some(link => /Popcorn|LB/.test(link.name)), false);
});

test('MDBList conserva prioridad sobre el agregador público', async () => {
  clearRatingsCache();
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: { id: 'tt0111161', type: 'movie', name: 'Demo', imdbRating: '9.3' } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      return jsonResponse({ streams: [{ description: 'IMDb 8.0\nTMDb 8.7/10\nRT 89/100' }] });
    }
    if (url.hostname === 'api.mdblist.com') {
      return jsonResponse({ ratings: [
        { source: 'imdb', value: 9.1 },
        { source: 'tmdb', value: 92 },
        { source: 'tomatoes', value: 95 }
      ] });
    }
    if (url.hostname === 'query.wikidata.org') return jsonResponse({ results: { bindings: [] } });
    return jsonResponse({}, false);
  };
  const ratings = await getTitleRatings({
    type: 'movie', id: 'tt0111161',
    config: {
      mdblistKey: 'mdb_free_key_2026',
      ratings: { publicAggregator: true, sources: ['imdb', 'tmdb', 'tomatoes'] }
    },
    fetcher,
    env: {}
  });
  assert.equal(ratings.scores.imdb.value, 9.1);
  assert.equal(ratings.scores.tmdb.value, 9.2);
  assert.equal(ratings.scores.tomatoes.value, 95);
});

test('un fallo del agregador no elimina IMDb ni activa llamadas cuando la opción está apagada', async () => {
  clearRatingsCache();
  let aggregatorCalls = 0;
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      aggregatorCalls++;
      throw new Error('servicio no disponible');
    }
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: { id: 'tt0111161', type: 'movie', name: 'Demo', imdbRating: '9.3' } });
    }
    return jsonResponse({}, false);
  };
  const config = { ratings: { publicAggregator: true, sources: ['imdb', 'tmdb'] } };
  const degraded = await getTitleRatings({ type: 'movie', id: 'tt0111161', config, fetcher, env: {} });
  assert.equal(degraded.scores.imdb.value, 9.3);
  assert.equal(degraded.scores.tmdb, undefined);
  assert.equal(aggregatorCalls, 1);

  const disabled = await getTitleRatings({
    type: 'movie', id: 'tt0111161',
    config: { ratings: { publicAggregator: false, sources: ['imdb', 'tmdb'] } },
    fetcher,
    env: {}
  });
  assert.equal(disabled.scores.imdb.value, 9.3);
  assert.equal(aggregatorCalls, 1, 'la opción apagada no contacta al agregador');
});

test('series y episodios consultan la ficha de la serie sin propagar temporada/episodio', async () => {
  clearRatingsCache();
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url.href);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: { id: 'tt0944947', type: 'series', name: 'Demo Series', imdbRating: '9.2' } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      return jsonResponse({ streams: [{ description: '🎥 TMDb     : 8.5/10' }] });
    }
    return jsonResponse({}, false);
  };
  const ratings = await getTitleRatings({
    type: 'series', id: 'tt0944947:1:2',
    config: { ratings: { publicAggregator: true, sources: ['tmdb'] } },
    fetcher,
    env: {}
  });
  assert.equal(ratings.season, 1);
  assert.equal(ratings.episode, 2);
  assert.equal(ratings.scores.tmdb.value, 8.5);
  assert.ok(calls.includes(`${PUBLIC_AGGREGATOR_ORIGIN}/stream/series/tt0944947.json`));
  assert.equal(calls.some(url => url.includes('tt0944947%3A1%3A2') || url.includes('tt0944947:1:2')), false);
  assert.equal(calls.some(url => new URL(url).hostname === 'query.wikidata.org'), false,
    'TMDb solo no provoca una consulta Wikidata que no puede resolverla');
});

test('caché del agregador y del respaldo reutiliza respuestas y separa selecciones', async () => {
  clearRatingsCache();
  const calls = [];
  const restore = setRuntimeFetch(async input => {
    const url = new URL(input);
    calls.push(url.href);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: { id: 'tt0111161', type: 'movie', name: 'Cache Demo', imdbRating: '9.3' } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      return jsonResponse({ streams: [{ description: 'TMDb 8.7/10\nRT 89/100' }] });
    }
    if (url.hostname === 'query.wikidata.org') {
      return jsonResponse({ results: { bindings: [{
        mc: { value: 'movie/cache-demo' }, rt: { value: 'm/cache-demo' }
      }] } });
    }
    if (url.hostname === 'www.metacritic.com') {
      return jsonResponse('<script type="application/ld+json">{"aggregateRating":{"ratingValue":86}}</script>');
    }
    if (url.hostname === 'www.rottentomatoes.com') {
      return jsonResponse('<script id="media-scorecard-json" type="application/json">' + JSON.stringify({
        criticsScore: { score: 89 }, audienceScore: { score: 87 }
      }) + '</script>');
    }
    return jsonResponse({}, false);
  });
  const count = hostname => calls.filter(url => new URL(url).hostname === hostname).length;
  try {
    const config = { ratings: { publicAggregator: true, sources: ['tmdb', 'metacritic'] } };
    const first = await getTitleRatings({ type: 'movie', id: 'tt0111161', config, env: {} });
    const second = await getTitleRatings({ type: 'movie', id: 'tt0111161', config, env: {} });
    assert.equal(first.scores.metacritic.value, 86);
    assert.equal(second.scores.tmdb.value, 8.7);
    assert.equal(count('rating-aggregator.elfhosted.com'), 1);
    assert.equal(count('query.wikidata.org'), 1);
    assert.equal(count('www.metacritic.com'), 1);
    assert.equal(count('v3-cinemeta.strem.io'), 1);

    const rtSelected = await getTitleRatings({
      type: 'movie', id: 'tt0111161',
      config: { ratings: { publicAggregator: true, sources: ['tmdb', 'tomatoes'] } }, env: {}
    });
    assert.equal(rtSelected.scores.tomatoes.value, 89);
    assert.equal(rtSelected.scores.metacritic, undefined);
    assert.equal(count('rating-aggregator.elfhosted.com'), 1, 'el agregador se cachea por título, no por selección');
    assert.equal(count('query.wikidata.org'), 2, 'el respaldo no reutiliza la caché de otra selección');
    assert.equal(count('www.rottentomatoes.com'), 1);

    const tmdbOnly = await getTitleRatings({
      type: 'movie', id: 'tt0111161',
      config: { ratings: { publicAggregator: true, sources: ['tmdb'] } }, env: {}
    });
    assert.equal(tmdbOnly.scores.tmdb.value, 8.7);
    assert.equal(tmdbOnly.scores.metacritic, undefined);
    assert.equal(count('query.wikidata.org'), 2, 'una selección sin fuentes de respaldo no consulta Wikidata');
  } finally {
    restore();
    clearRatingsCache();
  }
});

test('el timeout del agregador se cancela y conserva la nota primaria de IMDb', async () => {
  clearRatingsCache();
  let aggregatorSignal;
  let abortReason;
  const restore = setRuntimeFetch(async (input, init) => {
    const url = new URL(input);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: { id: 'tt0111161', type: 'movie', name: 'Timeout Demo', imdbRating: '9.3' } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      aggregatorSignal = init.signal;
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          abortReason = init.signal.reason;
          reject(init.signal.reason);
        }, { once: true });
      });
    }
    return jsonResponse({}, false);
  });
  // AbortSignal.timeout usa un temporizador unref'd; el runner necesita otra tarea activa.
  const keepAlive = setTimeout(() => {}, 3000);
  try {
    const ratings = await getTitleRatings({
      type: 'movie', id: 'tt0111161',
      config: { ratings: { publicAggregator: true, sources: ['imdb', 'tmdb'] } }, env: {}
    });
    assert.equal(ratings.scores.imdb.value, 9.3);
    assert.equal(ratings.scores.tmdb, undefined);
    assert.equal(aggregatorSignal.aborted, true);
    assert.equal(abortReason.name, 'TimeoutError');
  } finally {
    clearTimeout(keepAlive);
    restore();
    clearRatingsCache();
  }
});

test('HTTP anuncia y sirve la ficha meta enriquecida sin claves y sin cambiar el póster', async () => {
  clearRatingsCache();
  const token = encodeToken({
    ...baseConfig(),
    posterProvider: 'none',
    ratings: { includeMeta: true, publicAggregator: true, sources: ['imdb', 'tmdb', 'tomatoes'] }
  });
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      return jsonResponse({ meta: {
        id: 'tt0111161', type: 'movie', name: 'Demo HTTP', imdbRating: '9.3',
        description: 'Original', poster: 'https://images.example/original.jpg'
      } });
    }
    if (url.hostname === 'rating-aggregator.elfhosted.com') {
      return jsonResponse({ streams: [{ description: 'IMDb 8.0\nTMDb 8.7/10\nRT 89/100' }] });
    }
    if (url.hostname === 'query.wikidata.org') return jsonResponse({ results: { bindings: [] } });
    return jsonResponse({}, false);
  };
  const request = async path => {
    const res = createMockRes();
    await handleApiRequest({ method: 'GET', url: path, headers: { host: 'example.test' } }, res, fetcher);
    return res;
  };

  const manifest = await request(`/${token}/manifest.json`);
  assert.equal(manifest.status, 200);
  assert.deepEqual(manifest.json().resources, ['stream', 'meta']);
  const response = await request(`/${token}/meta/movie/tt0111161.json`);
  assert.equal(response.status, 200);
  const meta = response.json().meta;
  assert.equal(meta.name, 'Demo HTTP');
  assert.equal(meta.poster, 'https://images.example/original.jpg');
  assert.equal(meta.imdbRating, '9.3');
  assert.match(meta.description, /IMDb 9\.3.*TMDb 8\.7.*RT 89%/);
  assert.deepEqual(meta.links.filter(link => link.category === 'Ratings').map(link => link.name), [
    'IMDb 9.3', 'TMDb 8.7', 'RT 89%'
  ]);
});

test('modo local sigue sin red aunque publicAggregator y publicLookup estén activos en el token', async () => {
  clearRatingsCache();
  const parsed = parseConfig(encodeToken({
    ...baseConfig(),
    ratings: {
      offline: true,
      includeMeta: true,
      publicAggregator: true,
      publicLookup: true,
      sources: ['imdb', 'tmdb'],
      local: [{ id: 'tt0111161', type: 'movie', name: 'Solo local', imdb: 7.7, tmdb: 7.1 }]
    }
  }), {});
  assert.equal(parsed.ratings.publicAggregator, true);
  let calls = 0;
  const ratings = await getTitleRatings({
    type: 'movie', id: 'tt0111161', config: parsed,
    fetcher: async () => { calls++; throw new Error('red bloqueada'); },
    env: { RATINGS_INDEX_URL: 'https://ratings.example.org' }
  });
  assert.equal(calls, 0);
  assert.equal(ratings.local, true);
  assert.equal(ratings.localMeta.name, 'Solo local');
  assert.equal(ratings.scores.imdb.value, 7.7);
  assert.equal(ratings.scores.tmdb.value, 7.1);
});

test('UI activa la ficha automáticamente, genera/restaura el ajuste y lo aísla del modo local', async () => {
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
    const { document, Event } = dom.window;
    const aggregator = document.querySelector('#ratings-public-aggregator');
    const includeMeta = document.querySelector('#ratings-include-meta');
    const hint = document.querySelector('#ratings-aggregator-hint');
    assert.equal(aggregator.checked, false);
    assert.equal(includeMeta.checked, false);
    assert.equal(hint.hidden, true);

    aggregator.checked = true;
    aggregator.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(includeMeta.checked, true, 'la resolución automática muestra el resultado en la información');
    assert.equal(hint.hidden, false);
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.match(document.querySelector('#summary-ratings').textContent, /agregador/);

    const readConfig = () => {
      const value = document.querySelector('#url').textContent;
      assert.ok(value);
      const token = new URL(value).pathname.split('/')[1];
      return JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    };
    const generated = readConfig();
    assert.equal(generated.ratings.publicAggregator, true);
    assert.equal(generated.ratings.includeMeta, true);
    assert.equal(generated.ratings.publicLookup, false);
    assert.equal('mdblistKey' in generated, false);
    assert.equal('tmdbKey' in generated, false);
    assert.equal('rpdbKey' in generated, false);

    for (const [locale, label, hintFragment] of [
      ['en', 'Automatic resolution · no keys', 'not every source is guaranteed'],
      ['pt', 'Resolução automática · sem chaves', 'O RPDB apenas altera pôsteres'],
      ['fr', 'Résolution automatique · sans clés', 'RPDB modifie seulement les affiches']
    ]) {
      document.querySelector('#page-language').value = locale;
      document.querySelector('#page-language').dispatchEvent(new Event('change', { bubbles: true }));
      assert.equal(aggregator.closest('label').querySelector('strong').textContent, label);
      assert.ok(hint.textContent.includes(hintFragment), `ayuda traducida en ${locale}`);
    }

    const cfgUrl = document.querySelector('#url').textContent;
    restored = new JSDOM(html, { url: cfgUrl.replace('/manifest.json', '/configure'), runScripts: 'dangerously' });
    await new Promise(resolve => restored.window.setTimeout(resolve, 30));
    assert.equal(restored.window.document.querySelector('#ratings-public-aggregator').checked, true);
    assert.equal(restored.window.document.querySelector('#ratings-include-meta').checked, true);

    const offline = document.querySelector('#ratings-offline');
    offline.checked = true;
    offline.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(aggregator.disabled, true);
    assert.equal(hint.hidden, true);
    const localConfig = readConfig();
    assert.equal(localConfig.ratings.offline, true);
    assert.equal(localConfig.ratings.publicAggregator, false);
    assert.equal(localConfig.ratings.publicLookup, false);

    document.querySelector('#reset-config').click();
    assert.equal(aggregator.checked, false);
    assert.equal(aggregator.disabled, false);
    assert.equal(includeMeta.checked, false);
    assert.equal(hint.hidden, true);
  } finally {
    restored?.window.close();
    dom.window.close();
  }
});
