import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AddonError, budgetMs, getRequestContext, getRequestSignal, remainingRequestMs,
  runWithRequestContext, runWithRequestSignal, withDeadline
} from '../addon/errors.js';
import { runSharedStreamTask, resolveRequestUrl } from '../addon/http.js';
import { assertCompleteResponse, fetchUpstream, isMissingTlsTransportError } from '../addon/request.js';
import { json } from '../addon/providers/support.js';
import {
  asciiSlug, comparableTitle, createRequestGate, impliesAnotherMovie, matches, parseCount,
  parseSize, safeBytes, safeSeeders, text, xmlLink, xmlText
} from '../addon/common.js';
import { feedItems } from '../addon/feed.js';
import { animeReleaseMatches, filterAnimeItems, parseAnimeToshoJson } from '../addon/providers/anime.js';
import { audioLanguageLabel, bracketLanguageTags, mergeLanguageTags } from '../addon/language-codes.js';
import { selectStreams } from '../addon/stream-results.js';
import { defaults } from '../addon/config.js';
import { queryRutrackerRu } from '../addon/rutracker-ru.js';
import { fetchTorznab, parseTorznabItems } from '../addon/providers/torznab.js';
import { parseBt4gRss, queryBt4g, parseTorrentDownloadRss, parseTorrentDownloadsRss } from '../addon/providers/rss.js';
import { parseNyaaRss } from '../addon/providers/nyaa.js';
import { parse1337xDetail } from '../addon/providers/extra-indexers.js';
import { getDiscoveryMediaStreams } from '../addon/discovery-media.js';
import { cleanDebridFilename, enhanceStreamsWithDebrid, resetDebridUsageLimiter, urlEmbedsCredential } from '../addon/debrid.js';
import { createUpstashStore } from '../addon/rate-limit.js';

const H1 = '0123456789abcdef0123456789abcdef01234567';
const H2 = '89abcdef0123456789abcdef0123456789abcdef';
const okJson = data => ({ ok: true, status: 200, json: async () => data });
const baseConfig = { ...defaults, qualities: ['2160p', '1080p', '720p', 'other'], languages: Object.keys(defaults.languages || {}).length ? defaults.languages : ['unknown', 'ingles', 'latino', 'castellano', 'espanol', 'portugues-br'], limit: 10 };

test('el presupuesto absoluto se comparte entre etapas y una señal anidada hereda el vencimiento', async () => {
  await withDeadline(async () => {
    const outerDeadline = getRequestContext().deadlineAt;
    assert.ok(Number.isFinite(outerDeadline));
    await new Promise(resolve => setTimeout(resolve, 25));
    await withDeadline(async () => {
      assert.equal(getRequestContext().deadlineAt, outerDeadline, 'withDeadline anidado más largo no amplía el padre');
      const remaining = remainingRequestMs();
      assert.ok(remaining > 0 && remaining <= 120);
      assert.ok(budgetMs(8000) <= Math.ceil(remaining));
      runWithRequestSignal(new AbortController().signal, () => {
        assert.equal(getRequestContext().deadlineAt, outerDeadline, 'señal suelta conserva deadlineAt');
        assert.ok(budgetMs(8000) <= Math.ceil(remaining));
      });
      runWithRequestSignal({ signal: getRequestSignal(), deadlineAt: Date.now() + 10_000 }, () => {
        assert.equal(getRequestContext().deadlineAt, outerDeadline, 'un ámbito hijo más largo se acota al padre');
      });
    }, 8000);
  }, 120);
});

test('withDeadline corta por vencimiento acumulado aunque cada etapa pida 80 ms de un total de 100 ms', async () => {
  const started = Date.now();
  await assert.rejects(withDeadline(async () => {
    await withDeadline(() => new Promise(resolve => setTimeout(resolve, 70)), 80);
    // Quedan ~30 ms, no otros 80 ms: la segunda etapa debe expirar cerca de los 100 ms totales.
    await withDeadline(() => new Promise(resolve => setTimeout(resolve, 80)), 80);
  }, 100), { code: 'UPSTREAM_TIMEOUT', status: 504 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 145, `no debe reiniciar el presupuesto (${elapsed} ms)`);
});

test('la tarea compartida tiene su propio techo y no hereda el vencimiento corto de un solo cliente', async () => {
  await withDeadline(async () => {
    await runSharedStreamTask(() => {
      assert.ok(remainingRequestMs() > 500, 'no hereda los ~30 ms del cliente');
      assert.equal(getRequestSignal().aborted, false);
    }, 1000);
  }, 60);
  await assert.rejects(runSharedStreamTask(async () => {
    const signal = getRequestSignal();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 200);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
    getRequestSignal().throwIfAborted();
  }, 25));
});

test('gate con minIntervalMs falla rápido si la espera excede el presupuesto y libera inflight', async () => {
  const gate = createRequestGate({ minIntervalMs: 500, ttlMs: 0, emptyTtlMs: 0 });
  let runs = 0;
  await gate('k', async () => { runs++; return ['ok']; });
  const started = Date.now();
  await assert.rejects(
    withDeadline(() => gate('k', async () => { runs++; return ['ok']; }), 80),
    { code: 'UPSTREAM_TIMEOUT' }
  );
  assert.ok(Date.now() - started < 60, 'no debe dormir más que el presupuesto restante');
  // Fuera del ámbito agotado la entrada inflight se liberó y puede ejecutarse de nuevo.
  const again = await gate('k', async () => { runs++; return ['ok']; });
  assert.deepEqual(again, ['ok']);
  assert.equal(runs, 2);
});

test('text() y json() rechazan 202 provisional y errores HTTP', async () => {
  const provisional = { ok: true, status: 202, text: async () => 'pending', json: async () => ({}) };
  await assert.rejects(text(async () => provisional, 'https://example.org/a'), { code: 'UPSTREAM_UNAVAILABLE', status: 503 });
  await assert.rejects(json(async () => provisional, 'https://example.org/a'), { code: 'UPSTREAM_UNAVAILABLE', status: 503 });
  await assert.rejects(text(async () => ({ ok: false, status: 429, text: async () => '' }), 'https://example.org/a'), /HTTP 429/);
  assert.equal(assertCompleteResponse({ ok: true, status: 200 }).status, 200);
});

test('fetchUpstream falla rápido sin presupuesto y bloquea secretos ampliados en redirección cruzada', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return { ok: true, status: 200, text: async () => 'ok' }; };
  await assert.rejects(
    runWithRequestContext({ signal: null, deadlineAt: Date.now() - 1 }, () => fetchUpstream(fetcher, 'https://example.org/')),
    { code: 'UPSTREAM_TIMEOUT', status: 504 }
  );
  assert.equal(calls, 0);

  for (const [init, location] of [
    [{ headers: { 'X-Auth-Token': 'secret' } }, 'https://other.example/'],
    [{ headers: { 'Private-Token': 'secret' } }, 'https://other.example/'],
    [{}, 'https://other.example/']
  ]) {
    const url = location.includes('other') && !Object.keys(init.headers || {}).length
      ? 'https://example.org/?wskey=secret&auth_token=secret2'
      : 'https://example.org/plain';
    await assert.rejects(fetchUpstream(async () => ({
      ok: false, status: 302, headers: new Headers({ location }), body: { cancel: async () => {} }
    }), url, init), { code: 'INVALID_RESPONSE' });
  }
});

test('PUBLIC_ORIGIN manda, XFH privada no desplaza al Host público y hosts inyectados se descartan', t => {
  const old = process.env.PUBLIC_ORIGIN;
  t.after(() => { if (old === undefined) delete process.env.PUBLIC_ORIGIN; else process.env.PUBLIC_ORIGIN = old; });
  process.env.PUBLIC_ORIGIN = 'https://addon.example/';
  assert.equal(resolveRequestUrl({ url: '/manifest.json', headers: { host: 'internal:3000', 'x-forwarded-host': 'evil.test' } }).origin, 'https://addon.example');
  process.env.PUBLIC_ORIGIN = 'https://addon.example/path';
  const url = resolveRequestUrl({ url: '/manifest.json', headers: { host: 'addon.example', 'x-forwarded-host': '10.0.0.2, proxy.internal', 'x-forwarded-proto': 'https' } });
  assert.equal(url.origin, 'https://addon.example');
  delete process.env.PUBLIC_ORIGIN;
  const bad = resolveRequestUrl({ url: '/manifest.json', headers: { host: 'bad host/evil', 'x-forwarded-host': 'evil.test/path' } });
  assert.equal(bad.hostname, 'localhost');
});

test('xmlText con namespace, xmlLink RSS/Atom y feed Atom acotado', () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title>Obra - 02</title><link rel="self" href="https://example.org/self"/><link rel="alternate" type="text/html" href="https://example.org/t/42?a=1&amp;b=2"/><nyaa:size xmlns:nyaa="urn:nyaa">1.2 GiB</nyaa:size></entry>
  </feed>`;
  const [entry] = feedItems(atom, { allowFeed: true });
  assert.equal(xmlText(entry, 'title'), 'Obra - 02');
  assert.equal(xmlLink(entry), 'https://example.org/t/42?a=1&b=2');
  assert.equal(xmlText(entry, 'size'), '1.2 GiB');
  assert.equal(xmlLink('<item><link>https://example.org/rss?a=1&amp;b=2</link></item>'), 'https://example.org/rss?a=1&b=2');
  assert.throws(() => feedItems(atom), SyntaxError, 'sin allowFeed Atom no se acepta por accidente');
});

test('tamaños y contadores no producen Infinity GB, negativos ni ceros inventados', () => {
  assert.equal(parseSize('1,234 GB'), Math.round(1.234 * 1024 ** 3));
  assert.equal(parseSize('1.234 GB'), Math.round(1.234 * 1024 ** 3));
  assert.equal(parseSize('Infinity GB'), 0);
  assert.equal(parseSize('-3 GB'), 0);
  assert.equal(parseCount('1,234'), 1234);
  assert.equal(parseCount('1 234'), 1234);
  for (const bad of [Infinity, -Infinity, -3, true, false, null, undefined, '', '   ', 'NaN']) {
    assert.equal(safeSeeders(bad), undefined, String(bad));
  }
  assert.equal(safeSeeders('0'), 0);
  assert.equal(safeSeeders(12), 12);
  for (const bad of [Infinity, -5, true, null, '', '12.5']) assert.equal(safeBytes(bad), 0, String(bad));

  const [td] = queryTorrentDownloadRssFixture();
  assert.equal(td.seeders, undefined, 'RSS sin Seeds no inventa 0');
  const tds = parseTorrentDownloadsRss(`<rss><channel><item><title>Example 2020</title><link>magnet:?xt=urn:btih:${H1}</link><size>2147483648</size><seeders></seeders></item></channel></rss>`);
  assert.equal(tds[0].seeders, undefined);
  assert.equal('seeders' in tds[0], false);
  const nyaa = parseNyaaRss(`<rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel><item><title>Example S01E02</title><nyaa:infoHash>${H1}</nyaa:infoHash><nyaa:seeders>-3</nyaa:seeders><nyaa:size>Infinity GiB</nyaa:size><nyaa:categoryId>1_2</nyaa:categoryId></item></channel></rss>`);
  assert.equal(nyaa[0].seeders, undefined);
  assert.equal(nyaa[0].size, 0);
  const bt4g = parseBt4gRss(`<rss><channel><item><title>Example 2020</title><link>magnet:?xt=urn:btih:${H1}</link><description>Movies<br>Size: 1.5 GB</description></item></channel></rss>`);
  assert.equal(bt4g[0].seeders, undefined);
  const selected = selectStreams([
    { source: 'X', name: 'Example 2020 1080p', hash: H1, magnet: `magnet:?xt=urn:btih:${H1}`, size: Infinity, seeders: -3 }
  ], { meta: { name: 'Example', year: 2020 }, type: 'movie', config: { ...baseConfig, languages: ['unknown'] } });
  assert.equal(selected.length, 1);
  assert.doesNotMatch(selected[0].title, /Infinity|👤 -3/);
});

function queryTorrentDownloadRssFixture() {
  return [
    ...parseTorrentDownloadRss(`<rss><channel><item><title>Example 2020 1080p</title><link>https://www.torrentdownload.info/${H1}</link><description>Size: 1.2 GB</description></item></channel></rss>`)
  ];
}

test('secuelas sin año, romanas y episodios anime sin cero inicial', () => {
  assert.equal(matches('Heat', 'Heat 2 1080p BluRay', 'movie', undefined, undefined, undefined), false);
  assert.equal(matches('Dune', 'Dune Part Two 1080p', 'movie', undefined, undefined, undefined), false);
  assert.equal(matches('Obra', 'Obra II 1080p', 'movie', undefined, undefined, undefined), false);
  assert.equal(impliesAnotherMovie('Obra III - 11', 'obra'), true);
  assert.equal(comparableTitle('Fast & Furious'), 'fast furious');
  assert.equal(animeReleaseMatches('Obra', '[Group] Obra - 2 [1080p]', 'series', 1, 2), true, 'episodio 2 sin cero inicial no es secuela');
  assert.equal(animeReleaseMatches('Obra', '[Group] Obra - 02 [1080p]', 'series', 1, 3), false);
  assert.equal(animeReleaseMatches('Obra', '[Group] Obra II - 02 [1080p]', 'series', 1, 2), false);
  assert.equal(animeReleaseMatches('Obra', '[Group] Obra 2 - 05 [1080p]', 'series', 1, 5), false);
  assert.equal(animeReleaseMatches('Obra & Co', '[Group] Obra and Co - 02 [1080p]', 'series', 1, 2), true);
  assert.equal(animeReleaseMatches('Obra', '[Group] Obra S01E02 [1080p]', 'movie'), false);
  const filtered = filterAnimeItems([
    { source: 'AcgnX', name: '[Group] Obra - 02 [1080p]', hash: H1 },
    { source: 'AcgnX', name: '[Group] Obra II - 02 [1080p]', hash: H2 }
  ], { type: 'series', meta: { name: 'Obra', genres: ['Animation'] }, season: 1, episode: 2 });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].verified, true);
  const streams = selectStreams(filtered, { meta: { name: 'Obra', genres: ['Animation'] }, type: 'series', season: 1, episode: 2, config: { ...baseConfig, languages: ['unknown'] } });
  assert.deepEqual(streams.map(s => s.infoHash), [H1]);
});

test('AnimeTosho descarta multiarchivo sin fileIdx y valores no finitos', () => {
  const items = parseAnimeToshoJson([
    { title: '[Group] Obra - 02 [1080p].mkv', info_hash: H1, magnet_uri: `magnet:?xt=urn:btih:${H1}`, num_files: 2, total_size: 1000, seeders: 5 },
    { title: '[Group] Obra - 02 [1080p].mkv', info_hash: H2, magnet_uri: `magnet:?xt=urn:btih:${H2}`, num_files: 1, total_size: Infinity, seeders: null }
  ]);
  assert.deepEqual(items.map(i => i.hash), [H2]);
  assert.equal(items[0].seeders, undefined);
});

test('etiquetas de idioma compartidas deduplican alias y reconocen nombres de indexador', () => {
  assert.equal(audioLanguageLabel('pt_br'), 'Brazilian Portuguese');
  assert.equal(audioLanguageLabel('Portuguese (Brazil)'), 'Brazilian Portuguese');
  assert.equal(audioLanguageLabel('es-419'), 'Latin Spanish');
  assert.equal(mergeLanguageTags('[Latin Spanish] [Latino]', '[Spanish]', '[Español]', '[Sub French]', '[sub french]'), '[Latin Spanish] [Spanish] [Sub French]');
  assert.equal(bracketLanguageTags('Example [ES-419] [es-ES] [PT-BR] [1080p]'), '[Latin Spanish] [Castilian Spanish] [Brazilian Portuguese]');
  const [item] = parseTorznabItems(`<rss><channel><item><title>Example 2020</title><link>magnet:?xt=urn:btih:${H1}</link><size>not-a-number</size><torznab:attr name="seeders" value=""/><torznab:attr name="language" value="Portuguese (Brazil)"/></item></channel></rss>`);
  assert.equal(item.languages, '[Brazilian Portuguese]');
  assert.equal('seeders' in item, false);
  assert.equal('size' in item, false);
});

test('Torznab omite imdbid no IMDb y no envía year en tvsearch', async () => {
  const seen = [];
  const fetcher = async raw => {
    const url = new URL(String(raw)); seen.push(url);
    return { ok: true, status: 200, text: async () => '<rss><channel></channel></rss>' };
  };
  await fetchTorznab(fetcher, 'series', 'undefined', { name: 'Example', year: 2020 }, 2, 3, { TORZNAB_URL: 'https://indexer.example/api', TORZNAB_API_KEY: 'k' });
  assert.equal(seen[0].searchParams.get('imdbid'), null);
  assert.equal(seen[0].searchParams.get('year'), null);
  assert.equal(seen[0].searchParams.get('season'), '2');
  assert.equal(seen[0].searchParams.get('ep'), '3');
  await fetchTorznab(fetcher, 'movie', 'TT123', { name: 'Example', year: 2020 }, undefined, undefined, { TORZNAB_URL: 'https://indexer.example/api' });
  assert.equal(seen[1].searchParams.get('imdbid'), 'tt123');
  assert.equal(seen[1].searchParams.get('year'), '2020');
});

test('BT4G consulta categoría TV en series y descarta libros/audio en la respuesta', async () => {
  let requested;
  await queryBt4g(async raw => {
    requested = new URL(String(raw));
    return { ok: true, status: 200, text: async () => '<rss><channel></channel></rss>' };
  }, 'Example S01E02', 'series');
  assert.equal(requested.searchParams.get('category'), 'tv');
  const mixed = parseBt4gRss(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Example 2020</title><link rel="alternate" href="magnet:?xt=urn:btih:${H1}"/><description>Ebooks<br>Size: 2 MB</description></entry><entry><title>Example 2020</title><link rel="alternate" href="magnet:?xt=urn:btih:${H2}"/><description>Movies<br>Size: 2 GB</description></entry></feed>`);
  assert.deepEqual(mixed.map(i => i.hash), [H2]);
});

test('slugs ASCII eliminan diacríticos y no fabrican rutas vacías con títulos solo no latinos', () => {
  assert.equal(asciiSlug("Amélie: l'histoire — édition"), 'amelie-lhistoire-edition');
  assert.equal(asciiSlug('Наруто'), '');
  assert.equal(asciiSlug('進撃の巨人'), '');
  assert.equal(asciiSlug(`${'a'.repeat(90)} palabra final`, { maxLength: 20 }).length <= 20, true);
});

test('ficha 1337x encuentra el magnet aunque vaya tras más de 200 enlaces de navegación', () => {
  const nav = Array.from({ length: 240 }, (_, i) => `<a href="https://1337x.to/cat/${i}">Nav ${i}</a>`).join('');
  const html = `<div class="box-info-heading"><h1>Example 2020 1080p</h1></div>${nav}<a href="magnet:?xt=urn:btih:${H1}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce">Magnet</a>`;
  assert.equal(parse1337xDetail(html).hash, H1);
});

test('RuTracker nunca degrada a HTTP por 403, reto o certificado; solo por ausencia de TLS con opción explícita', async () => {
  for (const failing of [
    async () => ({ ok: false, status: 403, text: async () => 'Forbidden' }),
    async () => ({ ok: true, status: 200, text: async () => '<title>Just a moment...</title>rutracker.ru' }),
    async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) }); }
  ]) {
    const protocols = [];
    await assert.rejects(queryRutrackerRu(async raw => { protocols.push(new URL(raw).protocol); return failing(raw); }, 'Example', { RUTRACKER_RU_REQUIRE_HTTPS: '0' }));
    assert.deepEqual(protocols, ['https:'], 'no debe reintentar en claro');
  }
  assert.equal(isMissingTlsTransportError(new AddonError('UPSTREAM_UNAVAILABLE', 'x')), false);
  const protocols = [];
  const items = await queryRutrackerRu(async raw => {
    const url = new URL(raw); protocols.push(url.protocol);
    if (url.protocol === 'https:') throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('wrong version number'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }) });
    return { ok: true, status: 200, text: async () => '<html><title>Tracker :: RuTracker.RU</title></html>' };
  }, 'Example', { RUTRACKER_RU_REQUIRE_HTTPS: '0' });
  assert.deepEqual(protocols, ['https:', 'http:']);
  assert.deepEqual(items, []);
});

test('Europeana exige HTTPS público, escapa comillas y no bloquea NASA sin clave Europeana', async () => {
  const urls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw)); urls.push(url);
    if (url.hostname === 'images-api.nasa.gov') return okJson({ collection: { items: [] } });
    return okJson({ totalResults: 4, items: [
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by-nc/4.0/'], edmIsShownBy: ['https://media.example.org/nc.mp4'] },
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['https://127.0.0.1/loop.mp4'] },
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['http://media.example.org/plain.mp4'] },
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['https://10.1.2.3/private.mp4'] }
    ] });
  };
  const streams = await getDiscoveryMediaStreams(fetcher, 'movie', { name: 'Apollo "Film"', year: 1969 }, ['nasa', 'europeana'], { EUROPEANA_API_KEY: 'secret' });
  assert.deepEqual(streams, []);
  const eu = urls.find(u => u.hostname === 'api.europeana.eu');
  assert.equal(eu.searchParams.get('query'), 'title:"Apollo \\"Film\\""');
  const hosts = [];
  await getDiscoveryMediaStreams(async raw => { hosts.push(new URL(raw).hostname); return okJson({ collection: { items: [] } }); }, 'movie', { name: 'Apollo Film', year: 1969 }, ['nasa', 'europeana'], {});
  assert.deepEqual(hosts, ['images-api.nasa.gov']);
});

test('debrid detecta clave completa, partes usuario:clave y Base64, y rechaza URLs internas o con saltos en filename', async t => {
  t.after(() => resetDebridUsageLimiter());
  resetDebridUsageLimiter();
  const secret = 'usuario-putio:Clave.Secreta-987';
  const b64 = Buffer.from(secret).toString('base64');
  const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(urlEmbedsCredential(`https://cdn.example.org/f.mkv?token=${encodeURIComponent(secret)}`, secret), true);
  assert.equal(urlEmbedsCredential('https://cdn.example.org/f.mkv?pass=Clave.Secreta-987', secret), true);
  assert.equal(urlEmbedsCredential(`https://cdn.example.org/${b64}/f.mkv`, secret), true);
  assert.equal(urlEmbedsCredential(`https://cdn.example.org/f.mkv?sig=${b64url}`, secret), true);
  assert.equal(urlEmbedsCredential('https://cdn.example.org/f.mkv?other=1', secret), false);
  assert.equal(cleanDebridFilename('C:\\temp\\Obra\r\nInyectada.mkv'), 'Obra Inyectada.mkv');

  for (const badUrl of [
    'http://127.0.0.1/movie.mkv',
    'https://10.0.0.8/movie.mkv',
    'http://192.168.1.20:8080/movie.mkv',
    'https://localhost/movie.mkv',
    `https://cdn.example.org/movie.mkv?tok=${Buffer.from('clave-de-prueba-putio-123').toString('base64url')}`
  ]) {
    const fetcher = async raw => {
      const url = String(raw);
      if (url.includes('/transfers/add')) return okJson({ transfer: { id: 3, status: 'COMPLETED' } });
      if (url.includes('/files/list')) return okJson({ files: [{ id: 9, name: 'C:\\x\\Obra\r\n2020.mkv', size: 2000, hash: H1, stream_url: badUrl }] });
      throw new Error(`Ruta inesperada: ${url}`);
    };
    const out = await enhanceStreamsWithDebrid({
      streams: [{ name: 'Torrent', title: 'Obra 2020', infoHash: H1 }],
      candidates: [{ hash: H1, name: 'Obra 2020 1080p.mkv', size: 2000 }],
      debrid: [{ service: 'putio', apiKey: 'clave-de-prueba-putio-123' }],
      fetcher
    });
    assert.equal(out.length, 1, badUrl);
    assert.equal(out[0].url, undefined, badUrl);
    assert.doesNotMatch(out[0].title, /\[PU\+\]/);
    resetDebridUsageLimiter();
  }
});

test('resolveRequestUrl reensambla extras de catálogo de Vercel sin tragar query ni segmentos inseguros', () => {
  const host = { host: 'addon.example' };
  const split = resolveRequestUrl({ url: '/api/index?__path=/cfg/catalog/movie/cm_top/genre=Drama&skip=20.json&lang=es', headers: host });
  assert.equal(split.pathname, '/cfg/catalog/movie/cm_top/genre=Drama&skip=20.json');
  assert.equal(split.searchParams.get('lang'), 'es');
  assert.equal(split.searchParams.has('skip'), false);

  const encoded = resolveRequestUrl({ url: '/api/index?__path=%2Fcatalog%2Fmovie%2Fcm_top%2Fgenre%3DDrama%26skip%3D20.json', headers: host });
  assert.equal(encoded.pathname, '/catalog/movie/cm_top/genre=Drama&skip=20.json');

  // Sin .json final el parámetro NO se absorbe en la ruta; con / o & extra tampoco.
  const query = resolveRequestUrl({ url: '/api/index?__path=/catalog/movie/cm_top/genre=Drama&format=json', headers: host });
  assert.equal(query.pathname, '/catalog/movie/cm_top/genre=Drama');
  assert.equal(query.searchParams.get('format'), 'json');
  const unsafe = resolveRequestUrl({ url: '/api/index?__path=/catalog/movie/cm_top/genre=Drama&x=https://evil.example/a.json', headers: host });
  assert.equal(unsafe.pathname, '/catalog/movie/cm_top/genre=Drama');
  assert.equal(unsafe.searchParams.get('x'), 'https://evil.example/a.json');
});

test('Upstash rate-limit hereda la cancelación de la petición y acota su timeout al presupuesto', async () => {
  const controller = new AbortController();
  let seenSignal;
  const store = createUpstashStore({
    url: 'https://upstash.example', token: 'secret', timeoutMs: 5000,
    fetcher: async (_url, init) => {
      seenSignal = init.signal;
      if (init.signal.aborted) throw init.signal.reason;
      return Response.json([{ result: 1 }, { result: '0' }]);
    }
  });
  const result = await runWithRequestContext(
    { signal: controller.signal, deadlineAt: Date.now() + 40 },
    async () => {
      const promise = store.incrementWindow('cur', 'prev', 60_000);
      assert.equal(seenSignal.aborted, false);
      controller.abort(new Error('cliente desconectado'));
      await assert.rejects(store.incrementWindow('cur2', 'prev2', 60_000), /cliente desconectado/);
      return promise;
    }
  );
  assert.deepEqual(result, { current: 1, previous: 0 });
});
