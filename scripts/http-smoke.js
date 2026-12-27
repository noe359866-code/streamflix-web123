import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { WEB_VERSION } from '../addon/web-version.js';

const port = Number(process.env.HTTP_SMOKE_PORT || 18983);
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1' };
for (const key of [
  'TMDB_API_KEY', 'TMDB_READ_ACCESS_TOKEN', 'TMDB_ACCESS_TOKEN', 'PUBLIC_ORIGIN',
  'REQUEST_BUDGET_MS', 'TORZNAB_URL', 'TORZNAB_API_KEY', 'TPB_API_URL',
  'CPASBIEN_BASE_URL', 'TORRENT_INDEXER_URL', 'TORRENT_INDEXER_API_KEY',
  'X1337X_BASE_URL', 'TPBRUN_BASE_URL', 'PROWLARR_URL', 'PROWLARR_API_KEY',
  'JACKETT_URL', 'JACKETT_API_KEY', 'EUROPEANA_API_KEY', 'METRICS_TOKEN'
]) delete env[key];

const child = spawn(process.execPath, ['--import', './scripts/http-smoke-upstreams.mjs', 'server.js'], {
  env,
  stdio: 'inherit'
});
let exited = null;
child.once('exit', (code, signal) => { exited = { code, signal }; });
const origin = `http://127.0.0.1:${port}`;

const H_LATINO = '1'.repeat(40);
const H_CASTELLANO = '2'.repeat(40);
const H_ESPANOL = '3'.repeat(40);
const H_DUAL = 'a'.repeat(40);
const H_INGLES = '4'.repeat(40);
const H_UNKNOWN = '5'.repeat(40);
const H_TORRENTIO = '6'.repeat(40);
const H_FREECLAW = '7'.repeat(40);
const H_PEERFLIX = '8'.repeat(40);
const H_ADDON_INGLES = '9'.repeat(40);
const H_FUSED = 'b'.repeat(40);
const H_STREMTHRU = 'c'.repeat(40);

try {
  let ready = false;
  for (let i = 0; i < 50 && !exited; i++) {
    try {
      const res = await fetch(`${origin}/health`);
      if (res.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `El servidor no arrancó en ${origin}${exited ? ` (salió con código ${exited.code ?? exited.signal}; ¿puerto ocupado?)` : ''}`);

  const healthRes = await fetch(`${origin}/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.service, 'torrent-pro');
  assert.equal(health.version, WEB_VERSION);

  const statusRes = await fetch(`${origin}/api/status`);
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.equal(status.ok, true);
  assert.equal(status.version, WEB_VERSION);
  assert.ok(Number.isFinite(status.startedAtMs));
  assert.ok(Number.isFinite(status.nowMs));

  const homeRes = await fetch(origin + '/');
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.headers.get('content-type'), /text\/html/);
  const csp = homeRes.headers.get('content-security-policy') || '';
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp.match(/script-src [^;]+/)[0], /'unsafe-inline'/);
  assert.doesNotMatch(csp, /strem\.io/i);
  const homeHtml = await homeRes.text();
  for (const id of ['id="ts-form"', 'id="ts-name"', 'id="ts-tmdb"', 'id="ts-imdb"', 'id="ts-filter-source"', 'id="server-uptime"']) {
    assert.ok(homeHtml.includes(id), id);
  }
  assert.match(homeHtml, /Filtro de idioma fijo y estricto/);
  assert.match(homeHtml, /Torrentio/);
  assert.match(homeHtml, /FreeClaw/);
  assert.match(homeHtml, /StremThru Torz/);
  assert.doesNotMatch(homeHtml, /Stremio|stremio:|href="\/configure"|\bVPS\b|discord|ko-fi|kofi|donation|donaci[oó]n|cripto|crypto/i);

  for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
    const legalRes = await fetch(origin + route);
    assert.equal(legalRes.status, 200, route);
    assert.match(legalRes.headers.get('content-type') || '', /text\/html/, route);
    const legalHtml = await legalRes.text();
    assert.match(legalHtml, /class="site-footer"/, route);
    assert.match(legalHtml, /href="\/dmca"/, route);
    assert.doesNotMatch(legalHtml, /discord|ko-fi|kofi|donation-card|crypto-wallet/i, route);
    if (route === '/dmca') assert.match(legalHtml, /No almacenamos archivos de vídeo, torrents ni contenido multimedia/);
  }
  for (const route of ['/donation', '/donation/', '/donation.html']) {
    const donationRes = await fetch(origin + route);
    assert.equal(donationRes.status, 404, route);
    assert.equal(await donationRes.text(), 'Not found', route);
  }

  for (const [asset, mime] of [
    ['/css/site.css', /text\/css/],
    ['/css/torrent-search.css', /text\/css/],
    ['/css/legal.css', /text\/css/],
    ['/js/torrent-search.js', /javascript/],
    ['/js/server-status.js', /javascript/],
    ['/images/torrent-pro-icon.png', /image\/png/],
    ['/images/torrent-pro-logo.png', /image\/png/],
    ['/images/torrent-pro-mark.png', /image\/png/],
    ['/images/torrent-pro-og.png', /image\/png/]
  ]) {
    const res = await fetch(origin + asset);
    assert.equal(res.status, 200, asset);
    assert.match(res.headers.get('content-type'), mime, asset);
  }

  const token = Buffer.from(JSON.stringify({ languages: ['ingles'], providers: ['knaben'] })).toString('base64url');
  for (const route of [
    '/manifest.json', `/${token}/manifest.json`,
    '/stream/movie/tt0133093.json', `/${token}/stream/series/tt0133093:1:1.json`,
    '/catalog/movie/cm_top.json', `/${token}/catalog/series/cm_top.json`,
    '/meta/movie/tt0133093.json', '/configure', `/${token}/configure`,
    '/addon.html', '/js/config-main.js', '/css/config.css',
    '/api/platforms', '/api/bot/search?q=Matrix',
    '/api/cinemeta/catalog/movie/top.json', '/api/direct-sources', '/api/ruta-inexistente'
  ]) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 404, route);
    assert.equal(res.headers.get('cache-control'), 'no-store', route);
    assert.equal(res.headers.get('access-control-allow-origin'), null, route);
    const body = await res.json();
    assert.equal(body.ok, false, route);
    assert.equal(body.code, 'NOT_FOUND', route);
  }
  const missing = await fetch(`${origin}/esta-ruta-no-existe`);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');

  const titlesRes = await fetch(`${origin}/api/torrent-search/titles?q=Matrix&type=movie`);
  assert.equal(titlesRes.status, 200);
  const titles = await titlesRes.json();
  assert.equal(titles.titles[0].imdbId, 'tt0133093');

  // Los parámetros intencionadamente hostiles no pueden cambiar idioma, fuentes
  // ni debrid. El fixture degrada otras fuentes: 200 parcial y no-store.
  const webRes = await fetch(`${origin}/api/torrent-search?name=The%20Matrix&tmdb=603&imdb=tt0133093&languages=ingles&providers=knaben&debrid=secret&token=secret`);
  assert.equal(webRes.status, 200);
  assert.equal(webRes.headers.get('cache-control'), 'no-store');
  const webBody = await webRes.json();
  assert.equal(webBody.ok, true);
  assert.equal(webBody.work.imdbId, 'tt0133093');
  assert.equal(webBody.work.tmdbId, 603);
  assert.equal(webBody.tmdbLookup, false);
  assert.equal(webBody.stats.degraded, true);
  assert.equal(webBody.stats.audioFilter, 'spanish-strict');
  assert.deepEqual(
    new Set(webBody.torrents.map(t => t.infoHash)),
    new Set([H_LATINO, H_CASTELLANO, H_ESPANOL, H_DUAL, H_TORRENTIO, H_FREECLAW, H_PEERFLIX, H_STREMTHRU, H_FUSED])
  );
  assert.equal(webBody.torrents.some(t => t.infoHash === H_INGLES), false);
  assert.equal(webBody.torrents.some(t => t.infoHash === H_UNKNOWN), false);
  assert.equal(webBody.torrents.some(t => t.infoHash === H_ADDON_INGLES), false);
  for (const [hash, source] of [[H_TORRENTIO, 'Torrentio'], [H_FREECLAW, 'FreeClaw'], [H_PEERFLIX, 'Peerflix'], [H_STREMTHRU, 'StremThru Torz']]) {
    const torrent = webBody.torrents.find(t => t.infoHash === hash);
    assert.ok(torrent, `falta el resultado de ${source}`);
    assert.ok(torrent.sources.includes(source), `${source} debe conservar su origen`);
  }
  assert.equal(webBody.torrents.find(t => t.infoHash === H_STREMTHRU)?.fileIdx, 4, 'Torz conserva el archivo P2P seleccionado');
  const fused = webBody.torrents.find(t => t.infoHash === H_FUSED);
  assert.ok(fused, 'falta el resultado fusionado');
  assert.deepEqual(new Set(fused.sources), new Set(['Torrentio', 'FreeClaw']));
  assert.match(fused.source, /Torrentio|FreeClaw/);
  const dual = webBody.torrents.find(t => t.infoHash === H_DUAL);
  assert.ok(dual.languages.some(l => l.id === 'latino'));
  assert.ok(dual.languages.some(l => l.id === 'ingles'), 'un release dual sigue siendo elegible');
  for (const torrent of webBody.torrents) {
    assert.ok(torrent.languages.some(l => ['latino', 'castellano', 'espanol', 'spa'].includes(l.id)));
    const trackers = new URL(torrent.magnet).searchParams.getAll('tr');
    assert.ok(trackers.every(tr => !/127\.0\.0\.1|secret|user:/i.test(tr)));
  }
  assert.doesNotMatch(JSON.stringify(webBody), /api_key|read_access_token|secret/i);

  const nameRes = await fetch(`${origin}/api/torrent-search?name=The%20Matrix%201999&type=movie`);
  assert.equal(nameRes.status, 200);
  assert.equal((await nameRes.json()).work.imdbId, 'tt0133093');

  const conflictRes = await fetch(`${origin}/api/torrent-search?tmdb=999999&imdb=tt0133093`);
  assert.equal(conflictRes.status, 409);
  const badWebRes = await fetch(`${origin}/api/torrent-search?imdb=no-es-un-id`);
  assert.equal(badWebRes.status, 400);
  assert.equal((await badWebRes.json()).code, 'INVALID_IMDB_ID');

  console.log('Smoke web-only: portada, fuentes, páginas legales, salud, estado, Nombre/TMDb/IMDb, audio ES estricto y rutas addon/apoyo retiradas: OK');
} finally {
  if (!exited) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      delay(2000).then(() => child.kill('SIGKILL'))
    ]);
  }
}
