import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM, VirtualConsole } from 'jsdom';
import { parseTorrent } from '../addon/torrent-file.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

async function withLocalScripts(html) {
  for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js']) {
    const source = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
    html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${source}</script>`);
  }
  return html;
}

const mejorMovieHash = parseTorrent(makeTorrent({ name: 'Ejemplo (2020) [BluRay 1080p][Latino]', length: 2 * 1024 ** 3 })).infoHash;
const divxMovieHash = parseTorrent(makeTorrent({ name: 'Ejemplo (2020) [Castellano].mkv', length: 1500 * 1024 ** 2 })).infoHash;
const pasateaMovieHash = parseTorrent(makeTorrent({ name: 'Ejemplo (2020) [1080p][Castellano].mp4', length: 1800 * 1024 ** 2 })).infoHash;
const aniRenaHash = parseTorrent(makeTorrent({ name: '[Erai-raws] Example 2020 1080p [MultiSub].mkv', length: 512 * 1024 ** 2 })).infoHash;
const acgRipHash = parseTorrent(makeTorrent({ name: '[LoliHouse] Example 2020 1080p [简繁内封字幕].mkv', length: 480 * 1024 ** 2 })).infoHash;
const mejorSeriesHash = parseTorrent(makeTorrent({
  name: 'Ejemplo - 1 Temporada [1080p][Castellano][Latino]',
  files: [
    { path: 'Ejemplo S01E01 1080p.mkv', length: 900 * 1024 ** 2 },
    { path: 'Ejemplo S01E02 1080p.mkv', length: 1100 * 1024 ** 2 }
  ]
})).infoHash;

test('configuración sin proveedores visibles: todas las fuentes activas, filtros y reapertura', async () => {
  const port = 18984, origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', TORZNAB_URL: 'https://torznab.mock/api', TORZNAB_API_KEY: 'server-secret' };
  const child = spawn(process.execPath, ['--import', './scripts/mock-upstreams.mjs', 'server.js'], { env, stdio: 'ignore' });
  let dom, restored, legacy, debridDom;
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${origin}/health`)).ok) { ready = true; break; } } catch {} await delay(100); }
    assert.ok(ready);
    const html = await (await fetch(`${origin}/configure`)).text();
    const errors = [];
    const console = new VirtualConsole(); console.on('jsdomError', err => errors.push(err));
    dom = new JSDOM(await withLocalScripts(html), { url: `${origin}/configure`, runScripts: 'dangerously', virtualConsole: console });
    const { document, Event } = dom.window;
    const change = (selector, prop, value) => { const el = document.querySelector(selector); el[prop] = value; el.dispatchEvent(new Event('change', { bubbles: true })); };

    // Ningún proveedor se muestra ni se puede elegir; el enlace es válido desde el primer render.
    assert.equal(document.querySelectorAll('[name="providers"], [name="direct"], [name="formats"]').length, 0);
    assert.doesNotMatch(html, /knaben|black hole|torrents-csv|apibay|yts|solidtorrents|eztv|therarbg|1337x|tpbrun|tpb\.run|torrentgalaxy|extratorrent|hdrtorrent|hdrtorrents|tamilmv|1tamilmv|torrenttip|bangumimoe|bangumi\.moe|anilibria|aniliberty|anibt|shanaproject|seadex|seadex\.moe|releases\.moe|torrentsdb|zamundalife|zamunda\.life|filemood|sktorrent|btdirectory|btmulu|bigfangroup|freebfg|comando1|bt1lou|1lou\.me|nnmclub|bt4g|btdig|trovesearch|trove|kickass|btsow|torrentkitty|mikan|torrentdownload|limetorrents|yourbittorrent|torrentfunk|torrentela|rutor|nyaa|nekobt|animetosho|subsplease|tokyotosho|anirena|acgrip|acgnx|animegarden|tsukihime|frozenlayer|torrentby|torrent9|uindex|rutrackerru|torlock|rargb|torznab|mejortorrent|divxtotal|elitetorrent|hacktorrent|pelispanda|pasateatorrent|cinecalidad/i);
    assert.doesNotMatch(html, /name="formats"|Formatos de vídeo directo/i);
    assert.match(html, /Torrents \+ enlaces directos/);
    assert.doesNotMatch(html, /Telegram|Youplex|PencariMovie|RATINGS_LOCAL_FILE|TMDB_API_KEY|TORZNAB_URL|server-secret|torznab\.mock/i);
    assert.equal(document.querySelectorAll('[name="linkMode"]').length, 3);
    assert.equal(document.querySelector('[name="linkMode"][value="both"]').checked, true);
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.equal(document.querySelector('#region').value, 'NI');
    assert.equal(document.querySelectorAll('#region option').length, 249);
    assert.ok(document.querySelector('#install').getAttribute('href').startsWith('stremio://'));
    const initialUrl = document.querySelector('#url').textContent;
    const initialToken = new URL(initialUrl).pathname.split('/')[1];
    const initialConfig = JSON.parse(Buffer.from(initialToken, 'base64url').toString());
    assert.equal('providers' in initialConfig, false);
    assert.equal('direct' in initialConfig, false);
    assert.equal('formats' in initialConfig, false);
    assert.equal('debrid' in initialConfig, false);
    assert.equal(initialConfig.linkMode, 'both');
    assert.equal(document.querySelector('#summary-link-mode').textContent, 'Torrents + enlaces directos');
    for (const mode of ['torrents', 'hls', 'both']) {
      change(`[name="linkMode"][value="${mode}"]`, 'checked', true);
      const modeToken = new URL(document.querySelector('#url').textContent).pathname.split('/')[1];
      assert.equal(JSON.parse(Buffer.from(modeToken, 'base64url').toString()).linkMode, mode);
    }
    assert.equal(document.querySelector('[name="linkMode"][value="both"]').checked, true);
    assert.equal(document.querySelectorAll('[name="debrid-enabled"]').length, 12);
    assert.match(document.querySelector('#debrid-section').textContent, /Intelligent Debrid Search \(IDS\)/);
    assert.equal(document.querySelector('#summary-debrid').textContent, 'Ninguno');
    assert.equal(initialConfig.languageVersion, 2);
    assert.equal(initialConfig.region, 'NI');

    for (const language of ['frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino', 'tamil', 'hindi']) {
      assert.ok(document.querySelector(`[name="languages"][value="${language}"]`), `falta la opción ${language}`);
      assert.ok([...document.querySelector('#language-preset').options].some(option => option.value === language), `falta el filtro rápido ${language}`);
    }

    // Sin tocar proveedores, la instalación por defecto consulta todas las fuentes públicas directas, de anime, españolas y Torznab.
    let res = await fetch(initialUrl.replace('/manifest.json', '/stream/movie/tt123.json'));
    let data = await res.json();
    assert.deepEqual(data.streams[0], {
      name: 'Magnetar',
      title: '💬 Únete a nuestro Discord\nhttps://discord.gg/t9CV2jXRVN',
      externalUrl: 'https://discord.gg/t9CV2jXRVN'
    });
    assert.doesNotMatch(JSON.stringify(data.streams), /ko-fi\.com|\bVPS\b/i);
    const hashes = new Set(data.streams.filter(s => s.infoHash).map(s => s.infoHash));
    assert.ok(data.streams.some(stream => stream.name === 'FanPelis · HLS'), 'el modo predeterminado combinado incluye HLS de FanPelis');
    for (const expected of [
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', // Knaben
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', // Nyaa
      'cccccccccccccccccccccccccccccccccccccccc', // HackTorrent
      'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd', // Pelispanda
      'abababababababababababababababababababab', // EliteTorrent
      'dddddddddddddddddddddddddddddddddddddddd', // TheRARBG
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', // nekoBT
      '1111111111111111111111111111111111111111', // YTS
      '2222222222222222222222222222222222222222', // SolidTorrents
      '3333333333333333333333333333333333333333', // BT4G
      '4444444444444444444444444444444444444444', // TorrentDownload
      '5555555555555555555555555555555555555555', // TorrentDownloads
      '6666666666666666666666666666666666666666', // LimeTorrents
      'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', // YourBittorrent
      'b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1', // TorrentFunk
      'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1', // Torrentela
      '7777777777777777777777777777777777777777', // RuTor
      '8888888888888888888888888888888888888888', // AnimeTosho
      '6383139c533b515314c7bb5a6933ccc4899f0825', // TokyoTosho
      aniRenaHash, // AniRena (hash calculado del .torrent)
      acgRipHash, // ACG.RIP (hash calculado del .torrent)
      'ffffffffffffffffffffffffffffffffffffffff', // Torznab automático
      mejorMovieHash, // MejorTorrent (título traducido vía AKA IMDb)
      divxMovieHash, // DivxTotal (.torrent decodificado)
      pasateaMovieHash, // PasateaTorrent (.torrent con dominio heredado reescrito)
      'd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1', // TorrentGalaxy RSS
      'e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1', // ExtraTorrent HTML
      'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', // CineCalidad WP REST + protect
      'e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3', // HDRTorrent PT-BR Dual
      'e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5', // Zamunda.life JSON
      'e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6', // FileMood HTML
      'e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7', // SkTorrent HTML
      'e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8e8'  // BT Directory HTML
    ]) assert.ok(hashes.has(expected), `falta el stream ${expected}`);
    assert.ok(data.streams.every(s => !JSON.stringify(s).includes('server-secret')));

    // Packs de temporada en español y episodios anime: se fija el fileIdx real del episodio dentro del .torrent y se consultan EZTV y SubsPlease.
    res = await fetch(`${origin}/stream/series/tt123:1:2.json`);
    data = await res.json();
    const packed = data.streams.find(s => s.infoHash === mejorSeriesHash);
    assert.ok(packed, 'debe resolver el episodio dentro del pack de MejorTorrent');
    assert.equal(packed.fileIdx, 1);
    assert.match(packed.title, /1\.07 GB \(pack 1\.95 GB\)/);
    assert.match(packed.title, /🇲🇽 Latino/);
    assert.match(packed.title, /🇪🇸 Castellano/);
    assert.ok(data.streams.some(s => s.infoHash === '1212121212121212121212121212121212121212'), 'debe incluir EZTV en series');
    assert.ok(data.streams.some(s => s.infoHash === '9999999999999999999999999999999999999999'), 'debe incluir SubsPlease en series');

    change('#language-preset', 'value', 'frances');
    assert.equal(document.querySelector('[name="languages"][value="frances"]').checked, true);
    assert.equal(document.querySelector('[name="languages"][value="ingles"]').checked, false);
    const frenchManifestUrl = document.querySelector('#url').textContent;
    res = await fetch(frenchManifestUrl.replace('/manifest.json', '/stream/movie/tt123.json'));
    assert.equal((await res.json()).streams.filter(stream => stream.infoHash).length, 0);

    change('#language-preset', 'value', 'latino');
    change('#limit', 'value', '20');
    const manifestUrl = document.querySelector('#url').textContent;
    assert.ok(manifestUrl.startsWith(origin));
    const configToken = new URL(manifestUrl).pathname.split('/')[1];
    const encodedConfig = JSON.parse(Buffer.from(configToken, 'base64url').toString());
    assert.deepEqual(encodedConfig.languages, ['latino']);
    assert.equal('formats' in encodedConfig, false);
    assert.equal(encodedConfig.languageVersion, 2);
    assert.equal('providers' in encodedConfig, false);
    assert.equal(document.querySelector('#install').getAttribute('href'), manifestUrl.replace(/^http:/, 'stremio:'));

    res = await fetch(manifestUrl); assert.equal(res.status, 200);
    assert.equal((await res.json()).name, 'Magnetar');
    res = await fetch(manifestUrl.replace('/manifest.json', '/stream/movie/tt123.json'));
    data = await res.json();
    const latinoHashes = new Set(data.streams.filter(s => s.infoHash).map(s => s.infoHash));
    assert.ok(latinoHashes.has('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    assert.ok(latinoHashes.has('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'));
    assert.ok(latinoHashes.has('cccccccccccccccccccccccccccccccccccccccc'));
    assert.ok(latinoHashes.has('cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd'));
    assert.ok(latinoHashes.has('dddddddddddddddddddddddddddddddddddddddd'));
    assert.ok(latinoHashes.has('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'));
    assert.ok(latinoHashes.has('2222222222222222222222222222222222222222'));
    assert.ok(latinoHashes.has('6383139c533b515314c7bb5a6933ccc4899f0825'));
    assert.ok(latinoHashes.has(mejorMovieHash));
    assert.equal(latinoHashes.has(divxMovieHash), false, 'el doblaje solo castellano no debe pasar el filtro latino');
    assert.equal(latinoHashes.has(pasateaMovieHash), false, 'PasateaTorrent solo castellano no debe pasar el filtro latino');
    assert.equal(latinoHashes.has('abababababababababababababababababababab'), false, 'EliteTorrent solo castellano no debe pasar el filtro latino');
    assert.equal(latinoHashes.has('1111111111111111111111111111111111111111'), false, 'YTS en inglés no debe pasar el filtro latino');
    assert.equal(latinoHashes.has('7777777777777777777777777777777777777777'), false, 'RuTor ruso/inglés no debe pasar el filtro latino');

    const configureUrl = manifestUrl.replace('/manifest.json', '/configure');
    restored = new JSDOM(await withLocalScripts(await (await fetch(configureUrl)).text()), { url: configureUrl, runScripts: 'dangerously', virtualConsole: console });
    assert.equal(restored.window.document.querySelector('[name="languages"][value="latino"]').checked, true);
    assert.equal(restored.window.document.querySelector('[name="languages"][value="ingles"]').checked, false);
    assert.equal(restored.window.document.querySelector('#limit').value, '20');
    assert.equal(restored.window.document.querySelector('[name="linkMode"][value="both"]').checked, true);
    assert.equal(restored.window.document.querySelector('#url').textContent, manifestUrl);

    // Un token antiguo con providers: ['blackhole'] ya no limita fuentes; otro token previo a v2 migra portugués de Brasil en la UI.
    const legacyConfig = { providers: ['blackhole'], direct: [], qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 20, languageVersion: 2 };
    const legacyToken = Buffer.from(JSON.stringify(legacyConfig)).toString('base64url');
    const legacyPtToken = Buffer.from(JSON.stringify({ ...legacyConfig, languages: ['portugues'], languageVersion: undefined })).toString('base64url');
    const legacyUrl = `${origin}/${legacyPtToken}/configure`;
    legacy = new JSDOM(await withLocalScripts(await (await fetch(legacyUrl)).text()), { url: legacyUrl, runScripts: 'dangerously', virtualConsole: console });
    assert.equal(legacy.window.document.querySelector('[name="languages"][value="portugues"]').checked, true);
    assert.equal(legacy.window.document.querySelector('[name="languages"][value="portugues-br"]').checked, true);
    const migratedToken = new URL(legacy.window.document.querySelector('#url').textContent).pathname.split('/')[1];
    const migratedConfig = JSON.parse(Buffer.from(migratedToken, 'base64url').toString());
    assert.deepEqual(migratedConfig.languages, ['portugues', 'portugues-br']);
    assert.equal(migratedConfig.linkMode, 'both', 'los tokens anteriores sin modo conservan torrents y HLS');
    assert.equal('providers' in migratedConfig, false);
    const legacyStreams = await (await fetch(`${origin}/${legacyToken}/stream/movie/tt123.json`)).json();
    // Sin `linkMode`, el token viejo conserva la combinación de torrents y FanPelis HLS.
    assert.ok(legacyStreams.streams.some(s => s.infoHash === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    assert.ok(legacyStreams.streams.some(s => s.name === 'FanPelis · HLS'));

    // Debrid opcional: marcar un servicio y escribir su clave la codifica en el token y se refleja en el resumen.
    const tbEnable = document.querySelector('[name="debrid-enabled"][value="torbox"]');
    const tbKey = document.querySelector('[name="debrid-key"][data-service="torbox"]');
    assert.ok(tbEnable && tbKey);
    tbEnable.checked = true;
    tbKey.value = 'clave-ui-torbox';
    tbKey.dispatchEvent(new Event('input', { bubbles: true }));
    const debridToken = new URL(document.querySelector('#url').textContent).pathname.split('/')[1];
    const debridConfig = JSON.parse(Buffer.from(debridToken, 'base64url').toString());
    assert.deepEqual(debridConfig.debrid, [{ s: 'torbox', k: 'clave-ui-torbox' }]);
    assert.match(document.querySelector('#summary-debrid').textContent, /TorBox/);

    // Al reabrir la configuración desde ese enlace, el servicio y su clave se restauran.
    const debridConfigureUrl = document.querySelector('#url').textContent.replace('/manifest.json', '/configure');
    debridDom = new JSDOM(await withLocalScripts(await (await fetch(debridConfigureUrl)).text()), { url: debridConfigureUrl, runScripts: 'dangerously', virtualConsole: console });
    assert.equal(debridDom.window.document.querySelector('[name="debrid-enabled"][value="torbox"]').checked, true);
    assert.equal(debridDom.window.document.querySelector('[name="debrid-key"][data-service="torbox"]').value, 'clave-ui-torbox');
    assert.equal(debridDom.window.document.querySelector('#url').textContent, document.querySelector('#url').textContent);
    // Con claves debrid, el token sale de la barra de direcciones tras restaurarlo.
    assert.equal(debridDom.window.location.pathname, '/configure');
    debridDom.window.close(); debridDom = null;

    // Claves con caracteres fuera de Latin-1 (ñ, €, 漢): Base64URL sobre UTF-8 sin InvalidCharacterError,
    // decodificable por Node/servidor y restauración idempotente byte a byte.
    tbKey.value = '  cláve-ñ-€-漢  ';
    tbKey.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, false);
    const utf8Url = document.querySelector('#url').textContent;
    const utf8Token = new URL(utf8Url).pathname.split('/')[1];
    assert.deepEqual(JSON.parse(Buffer.from(utf8Token, 'base64url').toString('utf8')).debrid, [{ s: 'torbox', k: 'cláve-ñ-€-漢' }]);
    assert.equal((await fetch(utf8Url)).status, 200);
    debridDom = new JSDOM(await withLocalScripts(await (await fetch(utf8Url.replace('/manifest.json', '/configure'))).text()), { url: utf8Url.replace('/manifest.json', '/configure'), runScripts: 'dangerously', virtualConsole: console });
    assert.equal(debridDom.window.document.querySelector('[name="debrid-key"][data-service="torbox"]').value, 'cláve-ñ-€-漢');
    assert.equal(debridDom.window.document.querySelector('#url').textContent, utf8Url);
    assert.equal(debridDom.window.location.pathname, '/configure');
    debridDom.window.close(); debridDom = null;

    // Seedr/PikPak exigen usuario:contraseña (la contraseña puede llevar más «:») y sin espacios internos.
    const seedrEnable = document.querySelector('[name="debrid-enabled"][value="seedr"]');
    const seedrKey = document.querySelector('[name="debrid-key"][data-service="seedr"]');
    seedrEnable.checked = true;
    for (const bad of ['sin-dos-puntos', ':secreto', 'correo@example.com:', 'correo@example.com:con espacio']) {
      seedrKey.value = bad;
      seedrKey.dispatchEvent(new Event('input', { bubbles: true }));
      assert.equal(document.querySelector('#copy').disabled, true, `debe rechazar ${bad}`);
      assert.match(document.querySelector('#status').textContent, /usuario:contraseña/);
    }
    seedrKey.value = 'correo@example.com:se:cre:to';
    seedrKey.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, false);
    seedrEnable.checked = false;
    seedrEnable.dispatchEvent(new Event('change', { bubbles: true }));
    tbKey.value = 'clave-ui-torbox';
    tbKey.dispatchEvent(new Event('input', { bubbles: true }));

    // Copia sin Clipboard API: usa execCommand cuando existe y, si tampoco hay, deja el enlace seleccionado.
    let copied = '';
    document.execCommand = command => {
      if (command !== 'copy') return false;
      // legacyCopy añade su textarea temporal al final; el editor JSON local es permanente.
      const fields = [...document.querySelectorAll('textarea')];
      copied = fields[fields.length - 1]?.value || '';
      return true;
    };
    document.querySelector('#copy').dispatchEvent(new Event('click', { bubbles: true }));
    await delay(5);
    assert.equal(copied, document.querySelector('#url').textContent);
    assert.match(document.querySelector('#status').textContent, /Enlace copiado/);
    delete document.execCommand;
    document.querySelector('#copy').dispatchEvent(new Event('click', { bubbles: true }));
    await delay(5);
    assert.match(document.querySelector('#status').textContent, /cópialo manualmente/);

    // Restauración desde bfcache recalcula sin perder el enlace.
    const beforePageshow = document.querySelector('#url').textContent;
    const pageshow = new Event('pageshow');
    Object.defineProperty(pageshow, 'persisted', { value: true });
    dom.window.dispatchEvent(pageshow);
    assert.equal(document.querySelector('#url').textContent, beforePageshow);

    // Máximo 3 servicios: con 4 activos el enlace se bloquea hasta quitar uno.
    for (const id of ['premiumize', 'alldebrid', 'offcloud']) {
      document.querySelector(`[name="debrid-enabled"][value="${id}"]`).checked = true;
      const input = document.querySelector(`[name="debrid-key"][data-service="${id}"]`);
      input.value = `clave-${id}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.match(document.querySelector('#status').textContent, /máximo 3/);
    const ocEnable = document.querySelector('[name="debrid-enabled"][value="offcloud"]');
    ocEnable.checked = false;
    ocEnable.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, false);
    for (const id of ['premiumize', 'alldebrid']) {
      document.querySelector(`[name="debrid-enabled"][value="${id}"]`).checked = false;
      document.querySelector(`[name="debrid-enabled"][value="${id}"]`).dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Validación de filtros: sin idiomas no se genera enlace; basta restaurar el preset para reactivarlo.
    for (const input of document.querySelectorAll('[name="languages"]')) { input.checked = false; }
    document.querySelector('[name="languages"][value="latino"]').dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.equal(document.querySelector('#install').hasAttribute('href'), false);
    assert.match(document.querySelector('#status').textContent, /Elige al menos/);
    change('#language-preset', 'value', 'all');
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.deepEqual(errors, []);
  } finally { dom?.window.close(); restored?.window.close(); legacy?.window.close(); debridDom?.window.close(); child.kill(); }
});
