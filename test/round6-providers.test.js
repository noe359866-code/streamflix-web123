import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaults, LEGACY_PROVIDERS, DEFAULT_HLS_PROVIDERS, FANPELIS_MANIFEST_URL, parseConfig, getStreams,
  queryHdrTorrent, queryTorrent9,
  buildSeaDexFilter, parseSeaDexRecords, querySeaDex,
  parseZamundaLifeResults, queryZamundaLife,
  parseFileMoodHtml, queryFileMood,
  parseSkTorrentHtml, querySkTorrent,
  parseBigFanGroupSearchHtml, parseBigFanGroupDetailHtml, queryBigFanGroup,
  parseComandoSearchHtml, parseComandoDetailHtml, queryComando,
  encodeBt1LouKeyword, parseBt1LouSearchHtml, parseBt1LouThreadHtml, queryBt1Lou,
  encodeWindows1251Form, parseNnmClubSearchHtml, queryNnmClub
} from '../addon/index.js';
import { queryYgg } from '../addon/ygg.js';
import { decodeHtmlBytes, endpoints } from '../addon/providers/support.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

const H1 = '1111111111111111111111111111111111111111';
const H2 = '2222222222222222222222222222222222222222';
const H3 = '3333333333333333333333333333333333333333';

function encodeWin1251(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) bytes.push(code);
    else if (code === 0x0401) bytes.push(0xA8);
    else if (code === 0x0451) bytes.push(0xB8);
    else if (code >= 0x0410 && code <= 0x044F) bytes.push(code - 0x0410 + 0xC0);
    else bytes.push(0x3F);
  }
  return Uint8Array.from(bytes);
}

test('configuración: 90 fuentes directas más la excepción HLS explícita de FanPelis', () => {
  assert.equal(defaults.providers.length, 90);
  const torrents = defaults.providers.filter(id => !['archive', 'loc', 'nasa', 'europeana'].includes(id));
  assert.equal(torrents.length, 86);
  assert.ok(defaults.providers.includes('extto'), 'EXT.to debe estar activo por defecto');
  assert.ok(defaults.providers.includes('trk'), 'TRK debe estar activo por defecto');
  assert.ok(defaults.providers.includes('dhtso'), 'DHT.so debe estar activo por defecto');
  assert.ok(defaults.providers.includes('0mag'), 'ØMagnet debe estar activo por defecto');
  assert.ok(defaults.providers.includes('torrentquest'), 'TorrentQuest debe estar activo por defecto');
  assert.ok(defaults.providers.includes('damag'), 'DaMagNet (web) debe estar activo por defecto');
  assert.ok(defaults.providers.includes('1337x'));
  assert.ok(defaults.providers.includes('tpbrun'));
  assert.equal(defaults.providers.includes('tpb'), false, 'TPB requiere una URL compatible configurada');
  assert.deepEqual(DEFAULT_HLS_PROVIDERS, ['fanpelis']);
  assert.equal(FANPELIS_MANIFEST_URL, 'https://7e2a912be9c9-fanpelis-stremio.baby-beamup.club/manifest.json');
  for (const retired of LEGACY_PROVIDERS) {
    assert.equal(defaults.providers.includes(retired), false, `${retired} no debe quedar activo por defecto`);
  }
  // Las APIs de torrents siguen siendo directas; FanPelis es la única excepción HLS autorizada.
  // Doce addons de Stremio con `/stream/{type}/{imdb}.json` están activos por decisión
  // expresa del dueño; los demás addons anidados siguen excluidos. `stremthru` es el
  // ID del nuevo StremThru Torz y no reactiva el proveedor legado `torz`.
  const nestedAddonIds = ['torz', 'pipe', 'knightcrawler', 'jackettio', 'annatar', 'aiostreams'];
  for (const nested of nestedAddonIds) {
    assert.equal(defaults.providers.includes(nested), false, `no debe anidarse el addon ${nested}`);
    assert.equal(nested in endpoints, false, `no debe existir endpoint hacia el addon ${nested}`);
  }
  assert.ok(defaults.providers.includes('torrentio'), 'Torrentio debe estar activo por defecto');
  assert.ok(defaults.providers.includes('peerflix'), 'Peerflix debe estar activo por defecto');
  assert.ok(defaults.providers.includes('torrentsdb'), 'TorrentsDB debe estar activo por defecto');
  assert.ok(defaults.providers.includes('freeclaw'), 'FreeClaw debe estar activo por defecto');
  assert.ok(defaults.providers.includes('magnetio'), 'Magnetio debe estar activo por defecto');
  assert.ok(defaults.providers.includes('comet'), 'Comet debe estar activo por defecto (por decisión del propietario, 26-dic-2026)');
  assert.ok(defaults.providers.includes('mediafusion'), 'MediaFusion debe estar activo por defecto (por decisión del propietario, 26-dic-2026)');
  assert.ok(defaults.providers.includes('latinobox'), 'LatinoBox debe estar activo por defecto (por decisión del propietario, 26-dic-2026)');
  assert.ok(defaults.providers.includes('torrentclaw'), 'TorrentClaw debe estar activo por defecto (endpoint público sin cuenta, verificado en vivo el 26-dic-2026)');
  assert.ok(defaults.providers.includes('meteor'), 'Meteor debe estar activo por defecto (perfil facilitado por el propietario, verificado en vivo el 26-dic-2026)');
  assert.ok(defaults.providers.includes('spanishstreams'), 'Spanish Streams debe estar activo por defecto (torrents solo en español, verificado en vivo el 26-dic-2026)');
  assert.ok(defaults.providers.includes('stremthru'), 'StremThru Torz debe estar activo por defecto con el perfil P2P facilitado por el propietario');
  assert.equal(defaults.providers.includes('torz'), false, 'el ID legado torz no debe reactivarse al integrar StremThru');
  // El registro `endpoints` contiene únicamente APIs directas; FanPelis se integra por su adaptador HLS separado.
  const allEndpointUrls = Object.values(endpoints).flatMap(v => Array.isArray(v) ? v : [v]);
  for (const url of allEndpointUrls) {
    assert.doesNotMatch(String(url), /\/stream\/(?:movie|series)\/|\/manifest\.json$|peerflix\.mov|stremthru|boringways\.workers\.dev|comet\.feels\.legal|torrentsdb\.com/i);
  }
  assert.ok(defaults.providers.includes('youplex'), 'Youplex debe mantenerse como API JSON directa');

  const legacyToken = Buffer.from(JSON.stringify({
    providers: [...LEGACY_PROVIDERS, 'knaben'],
    qualities: ['1080p'],
    languages: ['latino', 'ingles', 'unknown'],
    limit: 15,
    languageVersion: 2
  })).toString('base64url');
  const parsed = parseConfig(legacyToken, {});
  assert.ok(parsed, 'los tokens antiguos con proveedores retirados no deben devolver 400');
  assert.deepEqual(parsed.providers, defaults.providers);
  assert.equal(parsed.linkMode, 'both', 'los tokens anteriores deben conservar torrents y HLS');
});

test('decodeHtmlBytes decodifica UTF-8 válido y cae a windows-1251 automáticamente en bytes cirílicos', () => {
  const utf8Bytes = new TextEncoder().encode('<html>Матрица / Matrix</html>');
  assert.equal(decodeHtmlBytes(utf8Bytes, 'text/html'), '<html>Матрица / Matrix</html>');

  const cp1251Bytes = encodeWin1251('<html>Хэш релиза Матрица</html>');
  assert.equal(decodeHtmlBytes(cp1251Bytes, 'text/html'), '<html>Хэш релиза Матрица</html>');
  assert.equal(decodeHtmlBytes(cp1251Bytes, 'text/html; charset=windows-1251'), '<html>Хэш релиза Матрица</html>');
});

test('endurecimiento de proveedores existentes: HDRTorrent failover, Torrent9 failover e Yggtorrent size/seeders', async () => {
  const yggItems = await queryYgg(async raw => {
    const url = new URL(String(raw));
    if (url.pathname.startsWith('/recherche/')) {
      return new Response(`<html><body><table><tbody>
        <tr>
          <td><a href="/category/films">Films</a></td>
          <td><a href="/detail/11">The.Matrix.1999.720p.FRENCH.BluRay</a></td>
          <td>NFO</td><td>2j</td><td>950 Mo</td><td>3</td><td>12</td><td>1</td>
        </tr>
        <tr>
          <td><a href="/category/films">Films</a></td>
          <td><a href="/detail/10">The.Matrix.1999.1080p.MULTi.BluRay</a></td>
          <td>NFO</td><td>1j</td><td>2.45 Go</td><td>9</td><td>84</td><td>2</td>
        </tr>
      </tbody></table></body></html>`);
    }
    if (url.pathname === '/detail/10') return new Response(`<a href="magnet:?xt=urn:btih:${H1}&amp;dn=The.Matrix.1999.1080p">M</a>`);
    return new Response(`<a href="magnet:?xt=urn:btih:${H2}&amp;dn=The.Matrix.1999.720p">M</a>`);
  }, 'movie', { name: 'The Matrix', year: 1999 }, 0, 0);
  assert.equal(yggItems.length, 2);
  assert.equal(yggItems[0].hash, H1, 'ordena primero la fila con más seeders');
  assert.equal(yggItems[0].seeders, 84);
  assert.equal(yggItems[0].size, Math.round(2.45 * 1024 ** 3));
  assert.equal(yggItems[1].seeders, 12);
  assert.equal(yggItems[1].size, Math.round(950 * 1024 ** 2));

  // HDRTorrent failover hacia apachetorrents.com y slug sin -torrent-download/
  const hdrHosts = [];
  const hdrItems = await queryHdrTorrent(async raw => {
    const url = new URL(String(raw));
    hdrHosts.push(url.hostname);
    if (url.hostname === 'hdrtorrents.net') return new Response('503', { status: 503 });
    if (url.pathname === '/index.php') {
      return new Response('<html><body><a href="https://apachetorrents.com/the-matrix-1999-bluray-1080p-dublado/">The Matrix (1999) Dual Áudio</a></body></html>');
    }
    return new Response(`<html><body><h1>The Matrix (1999)</h1><p>IMDb tt0133093</p><p>DUAL ÁUDIO 1080P <a href="magnet:?xt=urn:btih:${H1}&amp;dn=The.Matrix.1999.1080p.DUAL">Magnet</a></p></body></html>`);
  }, 'movie', 'tt0133093', { name: 'The Matrix', year: 1999 }, 0, 0, 'The Matrix', false);
  assert.deepEqual(hdrHosts, ['hdrtorrents.net', 'apachetorrents.com', 'apachetorrents.com']);
  assert.equal(hdrItems.length, 1);
  assert.equal(hdrItems[0].hash, H1);

  // Torrent9 failover hacia torrent9.app
  const t9Hosts = [];
  const t9Items = await queryTorrent9(async raw => {
    const url = new URL(String(raw));
    t9Hosts.push(url.hostname);
    if (url.hostname === 'www7.torrent9.to') return new Response('503', { status: 503 });
    if (url.pathname.startsWith('/search_torrent/')) {
      return new Response('<html><table><tr><td><a href="/torrent/55/the-matrix-1999-french-1080p" title="The Matrix 1999 FRENCH 1080p">The Matrix 1999 FRENCH 1080p</a></td><td>2.1 Go</td><td>33</td><td>2</td></tr></table></html>');
    }
    return new Response(`<a href="magnet:?xt=urn:btih:${H2}&amp;dn=The.Matrix.1999.FRENCH.1080p">Magnet</a>`);
  }, 'The Matrix 1999', { type: 'movie', meta: { name: 'The Matrix', year: 1999 } }, false);
  assert.deepEqual(t9Hosts, ['www7.torrent9.to', 'torrent9.app', 'torrent9.app']);
  assert.equal(t9Items.length, 1);
  assert.equal(t9Items[0].hash, H2);
});

test('SeaDex: PocketBase JSON, selección fileIdx en packs, dualAudio y failover a releases.moe', async () => {
  assert.match(buildSeaDexFilter("Frieren's Journey"), /files ~ "Frieren"/);
  const payload = {
    page: 1,
    perPage: 50,
    items: [
      {
        infoHash: H1,
        releaseGroup: ' Beatrice-Raws ',
        dualAudio: true,
        isBest: true,
        files: [
          { name: 'Sousou no Frieren [BD]/Sousou no Frieren - 01 [1080p].mkv', length: 1_200_000_000 },
          { name: 'Sousou no Frieren [BD]/Sousou no Frieren - 02 [1080p].mkv', length: 1_350_000_000 }
        ]
      },
      {
        infoHash: '<redacted>',
        dualAudio: false,
        files: [{ name: 'Sousou no Frieren - 02 [1080p].mkv', length: 500_000_000 }]
      }
    ]
  };
  const parsed = parseSeaDexRecords(payload, { type: 'series', meta: { name: 'Sousou no Frieren', genres: ['Animation'] }, season: 1, episode: 2, query: 'Sousou no Frieren' });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].hash, H1);
  assert.equal(parsed[0].fileIdx, 1);
  assert.equal(parsed[0].size, 1_350_000_000);
  assert.equal(parsed[0].source, 'SeaDex');
  assert.match(parsed[0].languages, /\[Japanese\].*\[English\]/);

  const hosts = [];
  const items = await querySeaDex(async raw => {
    const url = new URL(String(raw));
    hosts.push(url.hostname);
    if (url.hostname === 'seadex.moe') return new Response('502', { status: 502 });
    return Response.json(payload);
  }, 'series', { name: 'Sousou no Frieren', genres: ['Animation'] }, 1, 2, 'Sousou no Frieren', false);
  assert.deepEqual(hosts, ['seadex.moe', 'releases.moe']);
  assert.equal(items.length, 1);
  assert.equal(items[0].fileIdx, 1);
});

test('Zamunda.life: API JSON directa con magnet, filtrado de categorías de vídeo e idiomas', async () => {
  const zamundaItems = parseZamundaLifeResults([
    { id: 1, title: 'The.Matrix.1999.1080p.BluRay.DUAL.ENG', category: 'Филми/HD', size: '8.50 GB', link: `magnet:?xt=urn:btih:${H2}&dn=The.Matrix` },
    { id: 2, title: 'The.Matrix.1999.720p.BGSUB', category: 'Филми/HD', size: '2.10 GB', link: `magnet:?xt=urn:btih:${H3}&dn=The.Matrix.Sub` },
    { id: 3, title: 'The.Matrix.Game.ISO', category: 'Игри/PC ISO', size: '4.00 GB', link: `magnet:?xt=urn:btih:${H1}` }
  ], 'movie');
  assert.equal(zamundaItems.length, 2);
  assert.match(zamundaItems[0].languages, /\[English\]/);
  assert.equal(zamundaItems[1].languages, '[Sub Bulgarian]');

  const zamundaQueried = await queryZamundaLife(async raw => {
    assert.equal(new URL(String(raw)).searchParams.get('q'), 'The Matrix 1999');
    return Response.json([
      { id: 1, title: 'The.Matrix.1999.1080p.BluRay.BGAUDIO', category: 'Филми/HD', size: '8.50 GB', link: `magnet:?xt=urn:btih:${H2}&dn=The.Matrix` }
    ]);
  }, 'movie', 'The Matrix 1999', false);
  assert.equal(zamundaQueried.length, 1);
});

test('FileMood y SkTorrent: índices HTML de una sola petición con BTIH de 40 hex, tamaño y seeders reales', async () => {
  const fmHtml = `<html><title>FileMood</title><body><table>
    <tr>
      <td class="dn-title">Sintel.2010.1080p.BluRay.x264</td>
      <td class="dn-size">1.45 GB</td>
      <td class="dn-status">27/4</td>
      <td><a href="/download?h=${H1}&amp;f=Sintel">DL</a></td>
    </tr>
    <tr>
      <td class="dn-title">JAV Sintel 2010 Uncensored</td>
      <td class="dn-size">2.00 GB</td>
      <td class="dn-status">99/1</td>
      <td><a href="/download?h=${H2}">DL</a></td>
    </tr>
  </table></body></html>`;
  const fmItems = parseFileMoodHtml(fmHtml);
  assert.equal(fmItems.length, 1);
  assert.equal(fmItems[0].hash, H1);
  assert.equal(fmItems[0].seeders, 27);

  let fmQueryParam = '';
  const fmQueried = await queryFileMood(async (raw, options) => {
    fmQueryParam = new URL(String(raw)).searchParams.get('q');
    assert.equal(new Headers(options.headers).get('referer'), 'https://filemood.com/');
    return new Response(fmHtml);
  }, 'Sintel 2010', false);
  assert.equal(fmQueryParam, 'Sintel 2010 in:title');
  assert.equal(fmQueried.length, 1);

  const skHtml = `<html><title>SkTorrent.eu</title><body><table>
    <tr><td>
      <a href="torrents_v2.php?category=19">Filmy</a>
      <a href="details.php?name=Matrix&amp;id=${H2}">Matrix / The Matrix (1999) 1080p CZ DABING</a>
      <div>Velkost 4.2 GB | Pridany 13/12/2026<br>Odosielaju : 34<br>Stahuju : 3</div>
    </td></tr>
    <tr><td>
      <a href="torrents_v2.php?category=23">Hudba</a>
      <a href="details.php?name=MatrixOST&amp;id=${H3}">Matrix OST FLAC</a>
      <div>Velkost 400 MB | Pridany 13/12/2026<br>Odosielaju : 10</div>
    </td></tr>
  </table></body></html>`;
  const skItems = parseSkTorrentHtml(skHtml, 'movie');
  assert.equal(skItems.length, 1);
  assert.equal(skItems[0].hash, H2);
  assert.equal(skItems[0].seeders, 34);
  assert.match(skItems[0].languages, /\[Czech\]/);

  const skQueried = await querySkTorrent(async () => new Response(skHtml), 'movie', 'The Matrix 1999', false);
  assert.equal(skQueried.length, 1);
});

test('BigFANGroup: decodifica windows-1251, verifica IMDb tt..., extrae Хэш релиза y bloquea fichas externas', async () => {
  const searchCp1251 = encodeWin1251(`<html><body><table>
    <tr>
      <td><a href="browse.php?cat=24"><img alt="Фильмы"></a></td>
      <td><a href="details.php?id=382042"><b>Матрица / The Matrix (1999) BDRip 1080p | D</b></a> <a href="https://www.imdb.com/title/tt0133093/">IMDb</a></td>
      <td>2.18 GB</td>
      <td><span class="seeders">18</span></td>
    </tr>
    <tr>
      <td><a href="browse.php?cat=24"><img alt="Фильмы"></a></td>
      <td><a href="https://evil.example/details.php?id=999"><b>The Matrix (1999) 1080p</b></a></td>
      <td>2.00 GB</td>
      <td>99</td>
    </tr>
  </table></body></html>`);
  const detailCp1251 = encodeWin1251(`<html><body>
    <h1>Матрица / The Matrix (1999) BDRip 1080p | D</h1>
    <table><tr><td>Хэш релиза</td><td>${H1.toUpperCase()}</td></tr><tr><td>Размер</td><td>2.18 GB</td></tr></table>
  </body></html>`);

  const rows = parseBigFanGroupSearchHtml(decodeHtmlBytes(searchCp1251, 'text/html'), 'https://bigfangroup.org', 'movie');
  assert.equal(rows.length, 1, 'descarta enlaces fuera del origen del espejo');
  assert.equal(rows[0].imdb, 'tt0133093');
  assert.equal(rows[0].seeders, 18);

  const detail = parseBigFanGroupDetailHtml(decodeHtmlBytes(detailCp1251, 'text/html'));
  assert.equal(detail.hash, H1);

  const items = await queryBigFanGroup(async raw => {
    const url = new URL(String(raw));
    if (url.pathname === '/browse.php') return new Response(searchCp1251, { headers: { 'Content-Type': 'text/html' } });
    if (url.pathname === '/details.php') return new Response(detailCp1251, { headers: { 'Content-Type': 'text/html' } });
    throw new Error(`URL inesperada: ${url}`);
  }, 'movie', 'tt0133093', 'The Matrix 1999', { meta: { name: 'The Matrix', year: 1999 } }, false);
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, H1);
  assert.match(items[0].languages, /\[Russian\]/);
});

test('Comando Torrents: cruza IMDb tt... y distingue Portugués BR Dublado/Dual de Legendado', async () => {
  const searchHtml = `<html><title>Comando Torrents</title><body>
    <article class="post">
      <h2 class="entry-title"><a href="https://comando1.com/matrix-1999-torrent-dublado-e-legendado/">Matrix (1999) Torrent Dublado e Legendado</a></h2>
      <div class="entry-content">IMDb: tt0133093</div>
    </article>
    <article class="post">
      <h2 class="entry-title"><a href="https://comando1.com/outra-obra/">Matrix Reloaded (2003)</a></h2>
      <div class="entry-content">IMDb: tt0234215</div>
    </article>
  </body></html>`;
  const detailHtml = `<html><body>
    <h1 class="entry-title">Matrix (1999) Torrent Dublado e Legendado</h1>
    <div class="entry-content">
      <p>Título Original: The Matrix</p>
      <p>Lançamento: 1999</p>
      <p><a href="https://www.imdb.com/title/tt0133093/">IMDb</a></p>
      <p><strong>WEB-DL 1080p Dual Áudio 5.1 (2.45 GB)</strong> <a href="magnet:?xt=urn:btih:${H1}&amp;dn=The.Matrix.1999.1080p.WEB-DL.DUAL">MAGNET</a></p>
      <p><strong>BluRay 1080p Legendado (2.10 GB)</strong> <a href="magnet:?xt=urn:btih:${H2}&amp;dn=The.Matrix.1999.1080p.BluRay">MAGNET</a></p>
    </div>
  </body></html>`;

  const rows = parseComandoSearchHtml(searchHtml, 'https://comando1.com');
  assert.equal(rows.length, 2);
  const items = parseComandoDetailHtml(detailHtml, { imdb: 'tt0133093' });
  assert.equal(items.length, 2);
  assert.match(items[0].languages, /\[Português Brasileiro\]/);
  assert.match(items[1].languages, /\[Sub Portuguese\]/);
  assert.doesNotMatch(items[1].languages, /\[Português Brasileiro\]/);

  const streams = await getStreams('movie', 'tt0133093', async raw => {
    const url = new URL(String(raw));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'The Matrix', year: 1999 } });
    if (url.pathname === '/') return new Response(searchHtml);
    if (url.pathname === '/matrix-1999-torrent-dublado-e-legendado/') return new Response(detailHtml);
    throw new Error(`URL inesperada: ${url}`);
  }, { providers: ['comando'], languages: ['portugues-br'], qualities: ['1080p'], limit: 10 });
  assert.equal(streams.length, 1, 'descarta el artículo con otro tt... y el enlace solo Legendado');
  assert.equal(streams[0].infoHash, H1);
});

test('BT之家 1LOU y NNM-Club: decodifican .torrent reales con SHA-1 exacto y fileIdx en packs de serie', async () => {
  assert.equal(encodeBt1LouKeyword('Matrix 1999'), '_Matrix_201999');

  const packTorrent = makeTorrent({
    name: 'Severance.S01.1080p.WEB-DL',
    files: [
      { path: 'Severance.S01E01.1080p.WEB-DL.mkv', length: 900_000_000 },
      { path: 'Severance.S01E02.1080p.WEB-DL.mkv', length: 950_000_000 }
    ]
  });

  // 1LOU
  const louSearchHtml = `<html><title>BT之家 1LOU</title><body><ul class="threadlist">
    <li class="media thread"><div class="subject"><a href="thread-946888.htm">[美剧][人生切割术 第一季 Severance S01][1080p][中英字幕][tt11280740]</a></div></li>
  </ul></body></html>`;
  const louThreadHtml = `<html><body>
    <h4>[美剧][人生切割术 第一季 Severance S01][1080p][中英字幕]</h4>
    <p>IMDb链接: tt11280740</p>
    <a href="attach-download-2915241.htm">Severance.S01.1080p.torrent</a>
    <a href="https://127.0.0.1/attach-download-999.htm">SSRF.torrent</a>
  </body></html>`;
  const parsedThread = parseBt1LouThreadHtml(louThreadHtml, 'https://www.1lou.me');
  assert.deepEqual(parsedThread.attachments, [{ url: 'https://www.1lou.me/attach-download-2915241.htm', label: 'Severance.S01.1080p.torrent' }]);
  assert.equal(parseBt1LouSearchHtml(louSearchHtml, 'https://www.1lou.me').length, 1);

  const louItems = await queryBt1Lou(async raw => {
    const url = new URL(String(raw));
    if (url.pathname.startsWith('/search-')) return new Response(louSearchHtml);
    if (url.pathname === '/thread-946888.htm') return new Response(louThreadHtml);
    if (url.pathname === '/attach-download-2915241.htm') return new Response(packTorrent);
    throw new Error(`URL inesperada: ${url}`);
  }, 'series', 'tt11280740', { name: 'Severance', year: 2022 }, 1, 2, 'Severance', false);
  assert.equal(louItems.length, 1);
  assert.equal(louItems[0].fileIdx, 1);
  assert.equal(louItems[0].size, 950_000_000);
  assert.equal(louItems[0].languages, '[Sub Chinese]');

  // NNM-Club (windows-1251 form + HTML + .torrent)
  assert.equal(encodeWindows1251Form('Матрица 1999'), '%CC%E0%F2%F0%E8%F6%E0+1999');
  const nnmCp1251 = encodeWin1251(`<html><title>NNM-Club :: Трекер</title><body><table class="tablesorter">
    <tr class="prow1">
      <td><a class="gen" href="tracker.php?f=768">Зарубежные сериалы</a></td>
      <td><a class="genmed topictitle" href="viewtopic.php?t=1500"><b>Разделение / Severance (Сезон 1) [2022, WEB-DL 1080p] MVO</b></a></td>
      <td><a href="download.php?id=1442743">DL</a></td>
      <td><u>1850000000</u> 1.72 GB</td>
      <td class="seedmed"><b>64</b></td>
      <td class="leechmed"><b>5</b></td>
    </tr>
  </table></body></html>`);
  const nnmRows = parseNnmClubSearchHtml(decodeHtmlBytes(nnmCp1251, 'text/html'), 'https://nnmclub.to');
  assert.equal(nnmRows.length, 1);
  assert.equal(nnmRows[0].seeders, 64);

  const nnmItems = await queryNnmClub(async raw => {
    const url = new URL(String(raw));
    if (url.pathname === '/forum/tracker.php') return new Response(nnmCp1251, { headers: { 'Content-Type': 'text/html' } });
    if (url.pathname === '/forum/download.php') return new Response(packTorrent);
    throw new Error(`URL inesperada: ${url}`);
  }, 'series', { name: 'Severance', year: 2022 }, 1, 2, 'Severance', false);
  assert.equal(nnmItems.length, 1);
  assert.equal(nnmItems[0].fileIdx, 1);
  assert.equal(nnmItems[0].seeders, 64);
  assert.match(nnmItems[0].languages, /\[Russian\]/);
});
