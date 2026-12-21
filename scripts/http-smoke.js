import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.env.HTTP_SMOKE_PORT || 18983);
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1' };
for (const key of ['TMDB_API_KEY', 'TMDB_READ_ACCESS_TOKEN', 'TMDB_ACCESS_TOKEN', 'PUBLIC_ORIGIN', 'REQUEST_BUDGET_MS', 'TORZNAB_URL', 'TORZNAB_API_KEY', 'TPB_API_URL', 'CPASBIEN_BASE_URL', 'TORRENT_INDEXER_URL', 'TORRENT_INDEXER_API_KEY', 'X1337X_BASE_URL', 'TPBRUN_BASE_URL', 'PROWLARR_URL', 'PROWLARR_API_KEY', 'JACKETT_URL', 'JACKETT_API_KEY', 'EUROPEANA_API_KEY']) delete env[key];
const child = spawn(process.execPath, ['--import', './scripts/http-smoke-upstreams.mjs', 'server.js'], { env, stdio: 'inherit' });
let exited = null;
child.once('exit', (code, signal) => { exited = { code, signal }; });
const origin = `http://127.0.0.1:${port}`;
const production = process.env.NODE_ENV === 'production';
const expectedLogo = production
  ? 'https://localhost/images/magnetar-icon.png'
  : `${origin}/images/magnetar-icon.png`;
const expectedProxiedLogo = production
  ? expectedLogo
  : `https://127.0.0.1:${port}/images/magnetar-icon.png`;
try {
  let ready = false;
  for (let i = 0; i < 50 && !exited; i++) {
    try { const res = await fetch(`${origin}/health`); if (res.ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, `El servidor no arrancó en ${origin}${exited ? ` (salió con código ${exited.code ?? exited.signal}; ¿puerto ocupado?)` : ''}`);
  const config = { qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10, languageVersion: 2 };
  const token = Buffer.from(JSON.stringify(config)).toString('base64url');
  const forbidden = /knaben|black hole|torrents-csv|apibay|yts|solidtorrents|eztv|therarbg|1337x|tpbrun|tpb\.run|torrentgalaxy|extratorrent|hdrtorrent|hdrtorrents|tamilmv|1tamilmv|torrenttip|bangumimoe|bangumi\.moe|anilibria|aniliberty|anibt|shanaproject|seadex|seadex\.moe|releases\.moe|torrentsdb|zamundalife|zamunda\.life|filemood|sktorrent|btdirectory|btmulu|bigfangroup|freebfg|comando1|bt1lou|1lou\.me|nnmclub|bt4g|btdig|trovesearch|trove|kickass|btsow|torrentkitty|mikan|torrentdownload|limetorrents|yourbittorrent|torrentfunk|torrentela|rutor|nyaa|nekobt|animetosho|subsplease|tokyotosho|anirena|acgrip|acgnx|animegarden|tsukihime|frozenlayer|torrentby|torrent9|uindex|rutrackerru|torlock|rargb|showrss|showrss\.info|dontorrent|dontorrent\.(?:bargains|meme|gs)|torznab|mejortorrent|divxtotal|elitetorrent|hacktorrent|pelispanda|pasateatorrent|cinecalidad|name="providers"|name="direct"|name="formats"/i;
  for (const route of ['/configure', `/${token}/configure`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.doesNotMatch(html, /Formatos de vídeo directo|name="formats"|\bVPS\b/i);
    assert.match(html, /Torrents \+ enlaces directos/);
    assert.doesNotMatch(html, /Telegram|Youplex|PencariMovie|RATINGS_LOCAL_FILE|TMDB_API_KEY|TORZNAB_URL/i);
    assert.match(html, /Solo torrents/);
    assert.match(html, /Solo enlaces directos/);
    assert.match(html, /name="linkMode"/);
    assert.match(html, /Magnetar/);
    assert.match(html, /https:\/\/ko-fi\.com\/magnetar1/);
    assert.match(html, /Português brasileiro/);
    assert.match(html, /Todas las fuentes activas se consultan automáticamente/);
    assert.doesNotMatch(html, forbidden, 'La página de configuración no debe mostrar ni permitir elegir proveedores');
  }
  for (const route of ['/manifest.json', `/${token}/manifest.json`]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200); assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const manifest = await res.json(); assert.equal(manifest.logo, expectedLogo);
    // En producción el fallback es localhost y no hay TLS local: se descarga
    // el mismo asset por el origen HTTP del smoke, sin ocultar la URL generada.
    const logoUrl = production ? `${origin}/images/magnetar-icon.png` : manifest.logo;
    assert.equal((await fetch(logoUrl)).headers.get('content-type'), 'image/png'); assert.equal(manifest.name, 'Magnetar'); assert.equal(manifest.version, '0.0.10'); assert.ok(manifest.resources.includes('stream')); assert.ok(manifest.behaviorHints.configurable);
  }
  const baseManifest = await (await fetch(`${origin}/manifest.json`)).json();
  assert.deepEqual(baseManifest.catalogs.map(catalog => [catalog.type, catalog.id]), [
    ['movie', 'cm_top'], ['series', 'cm_top'], ['movie', 'cm_year'], ['series', 'cm_year'],
    ['movie', 'cm_featured'], ['series', 'cm_featured']
  ]);
  const catalogRes = await fetch(`${origin}/catalog/movie/cm_top.json?skip=0`);
  assert.equal(catalogRes.status, 200); assert.equal(catalogRes.headers.get('access-control-allow-origin'), '*');
  const catalog = await catalogRes.json(); assert.ok(Array.isArray(catalog.metas));
  assert.ok(catalog.metas.every(meta => /^tt\d+$/.test(meta.id) && meta.type === 'movie' && meta.name));
  // Stremio solicita bloques de 100 en la ruta, con o sin filtro de género.
  assert.equal(catalog.metas.length, 100);
  for (const route of ['/catalog/movie/cm_top/skip=100.json', '/catalog/movie/cm_top/genre=Drama&skip=100.json']) {
    const pageRes = await fetch(origin + route);
    assert.equal(pageRes.status, 200);
    assert.match(pageRes.headers.get('content-type'), /application\/json/);
    const page = await pageRes.json();
    assert.equal(page.metas.length, 100);
    assert.equal(page.metas[0].id, 'tt1000100');
  }
  // Sin credenciales TMDb el fallo no se guarda como un catálogo vacío exitoso.
  const platformRes = await fetch(`${origin}/catalog/movie/watch_movie_8/skip=100.json`);
  assert.equal(platformRes.status, 503);
  assert.equal(platformRes.headers.get('cache-control'), 'no-store');
  const yearCatalog = await fetch(`${origin}/catalog/series/cm_year.json?genre=1999&skip=0`);
  assert.equal(yearCatalog.status, 200); assert.ok(Array.isArray((await yearCatalog.json()).metas));
  const emptyCatalog = await fetch(`${origin}/catalog/movie/unknown_catalog.json`);
  assert.equal(emptyCatalog.status, 200); assert.deepEqual(await emptyCatalog.json(), { metas: [] });
  const proxiedManifest = await (await fetch(`${origin}/manifest.json`, { headers: { 'x-forwarded-proto': 'https' } })).json();
  assert.equal(proxiedManifest.logo, expectedProxiedLogo);
  const legacyToken = Buffer.from(JSON.stringify({ providers: ['knaben'], direct: [], formats: [], limit: 10 })).toString('base64url');
  assert.equal((await fetch(`${origin}/${legacyToken}/manifest.json`)).status, 200);
  let res = await fetch(`${origin}/invalid/manifest.json`); assert.equal(res.status, 400);
  res = await fetch(`${origin}/${token}/stream/movie/invalid.json`);
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const invalidStream = await res.json();
  assert.deepEqual(invalidStream.streams, []);
  assert.equal(invalidStream.code, 'INVALID_ID');
  res = await fetch(`${origin}/${token}/stream/movie/tt123.json`, { method: 'OPTIONS' }); assert.equal(res.status, 204);

  // Portada y apoyo web: Ko-fi visible solo en la web y sello Discord al pedir streams, sin menciones a VPS.
  const homeRes = await fetch(origin + '/');
  assert.equal(homeRes.status, 200);
  assert.doesNotMatch(homeRes.headers.get('content-security-policy').match(/script-src [^;]+/)[0], /'unsafe-inline'/);
  const homeHtml = await homeRes.text();
  for (const id of ['id="ts-form"', 'id="ts-name"', 'id="ts-tmdb"', 'id="ts-imdb"', 'id="server-uptime"', 'id="donation-card"']) assert.ok(homeHtml.includes(id), id);
  assert.match(homeHtml, /https:\/\/ko-fi\.com\/magnetar1/);
  assert.doesNotMatch(homeHtml, /\bVPS\b/i);

  const donationRes = await fetch(origin + '/donation');
  assert.equal(donationRes.status, 200);
  const donationHtml = await donationRes.text();
  assert.match(donationHtml, /https:\/\/ko-fi\.com\/magnetar1/);
  assert.doesNotMatch(donationHtml, /\bVPS\b/i);

  const streamRes = await fetch(`${origin}/stream/movie/tt0133093.json`);
  assert.equal(streamRes.status, 200);
  const streamJson = await streamRes.json();
  assert.equal(streamJson.streams[0]?.name, 'Magnetar');
  assert.equal(streamJson.streams[0]?.externalUrl, 'https://discord.gg/t9CV2jXRVN');
  assert.ok(streamJson.streams.some(stream => stream?.name === 'FanPelis · HLS'), 'el modo por defecto combina torrents y FanPelis HLS');
  assert.doesNotMatch(JSON.stringify(streamJson), /ko-fi\.com|\bVPS\b/i);

  // Modo both: la nota verificada de Cinemeta debe llegar al catálogo, la ficha y
  // la tarjeta, mientras el póster conserva los parámetros de badges. Todo se
  // sirve por HTTP local con upstreams simulados; no se descarga la imagen real.
  const bothToken = Buffer.from(JSON.stringify({
    ...config,
    region: 'NI',
    linkMode: 'hls',
    catalogs: { imdb: true, nuvio: false, tmdb: false },
    displayMode: 'both',
    posterProvider: 'openposterdb',
    ratings: { enabled: true, includeMeta: true, sources: ['imdb'] }
  })).toString('base64url');
  const bothRequest = async path => {
    const response = await fetch(`${origin}/${bothToken}${path}`);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const bothManifest = await bothRequest('/manifest.json');
  assert.ok(bothManifest.resources.includes('meta'));
  const bothCatalog = await bothRequest('/catalog/movie/cm_top.json');
  assert.equal(bothCatalog.metas[0].imdbRating, '8.7');
  const bothPoster = new URL(bothCatalog.metas[0].poster);
  assert.equal(bothPoster.hostname, 'openposterdb.com');
  assert.equal(bothPoster.searchParams.get('ratings_order'), 'imdb');
  assert.equal(bothPoster.searchParams.get('ratings_limit'), '4');
  const bothMeta = await bothRequest('/meta/movie/tt0133093.json');
  assert.equal(bothMeta.meta.imdbRating, '8.7');
  assert.match(bothMeta.meta.description, /IMDb 8\.7/);
  assert.ok(bothMeta.meta.links.some(link => link.category === 'Ratings' && /IMDb 8\.7/.test(link.name)));
  const bothStreams = await bothRequest('/stream/movie/tt0133093.json');
  assert.ok(bothStreams.streams.some(stream => stream.name === 'Puntuaciones' && /IMDb 8\.7/.test(stream.title)));
  const emptyStreamsPath = '/stream/movie/tt0133094.json';
  const emptyStreamsResponse = await fetch(`${origin}/${bothToken}${emptyStreamsPath}`);
  assert.equal(emptyStreamsResponse.status, 200, emptyStreamsPath);
  assert.match(emptyStreamsResponse.headers.get('cache-control') || '', /s-maxage=60/);
  const emptyStreams = await emptyStreamsResponse.json();
  assert.deepEqual(emptyStreams.streams.map(stream => stream.name), ['Puntuaciones']);
  assert.match(emptyStreams.streams[0].title, /IMDb 8\.7/);

  // La segunda respuesta debe salir de la caché con la misma tarjeta, no con el
  // vacío que producía la implementación anterior ni con una tarjeta perdida.
  const emptyStreamsCached = await bothRequest(emptyStreamsPath);
  assert.deepEqual(emptyStreamsCached, emptyStreams);

  for (const [asset, mime] of [['/css/torrent-search.css', /text\/css/], ['/js/torrent-search.js', /javascript/]]) {
    const assetRes = await fetch(origin + asset);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.headers.get('content-type'), mime);
  }
  const titlesRes = await fetch(`${origin}/api/torrent-search/titles?q=Matrix&type=movie`);
  assert.equal(titlesRes.status, 200);
  const titles = await titlesRes.json();
  assert.equal(titles.titles[0].imdbId, 'tt0133093');

  // Resultado parcial real: Knaben responde y el resto del fixture da 503 → 200, no-store, magnet saneado y seeders reales.
  const webRes = await fetch(`${origin}/api/torrent-search?name=The%20Matrix&tmdb=603&imdb=tt0133093`);
  assert.equal(webRes.status, 200);
  assert.equal(webRes.headers.get('cache-control'), 'no-store');
  const webBody = await webRes.json();
  assert.equal(webBody.work.imdbId, 'tt0133093');
  assert.equal(webBody.work.tmdbId, 603);
  assert.equal(webBody.tmdbLookup, false);
  assert.equal(webBody.stats.degraded, true);
  const hit = webBody.torrents.find(t => t.infoHash === '0123456789abcdef0123456789abcdef01234567');
  assert.ok(hit && hit.seeders === 25);
  const xHit = webBody.torrents.find(t => t.infoHash === '9'.repeat(40));
  assert.ok(xHit && xHit.seeders === 19, 'el fixture de 1337x debe llegar hasta la respuesta web');
  const tHit = webBody.torrents.find(t => t.infoHash === '8'.repeat(40));
  assert.ok(tHit && tHit.seeders === 23, 'el fixture de TPB.run debe llegar hasta la respuesta web');
  const hitTrackers = new URL(hit.magnet).searchParams.getAll('tr');
  assert.ok(hitTrackers.includes('udp://tracker.opentrackr.org:1337/announce'));
  assert.ok(hitTrackers.every(tr => !/127\.0\.0\.1|secret/.test(tr)));
  assert.doesNotMatch(JSON.stringify(webBody), /api_key|read_access_token|secret/i);

  const conflictRes = await fetch(`${origin}/api/torrent-search?tmdb=999999&imdb=tt0133093`);
  assert.equal(conflictRes.status, 409);
  const badWebRes = await fetch(`${origin}/api/torrent-search?imdb=no-es-un-id`);
  assert.equal(badWebRes.status, 400);
  assert.equal((await badWebRes.json()).code, 'INVALID_IMDB_ID');
  console.log('Rutas HTTP, buscador web Nombre/TMDb/IMDb, configuración sin selector de proveedores, manifest, validación y CORS: OK');
} finally {
  if (!exited) {
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(2000).then(() => child.kill('SIGKILL'))]);
  }
}
