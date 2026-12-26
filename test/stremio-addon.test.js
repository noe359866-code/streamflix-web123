import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStremioStreams, queryStremioAddon, stremioBase, validStremioBase, STREMIO_ADDON_PROVIDERS } from '../addon/providers/stremio-addon.js';

const HASH = 'a'.repeat(40);
const HASH2 = 'b'.repeat(40);
const sample = {
  streams: [
    {
      name: 'Torrentio\n4K',
      title: 'Example.2020.2160p.WEB-DL.DV.HDR\n👤 42 💾 18.5 GB ⚙️ 1337x',
      infoHash: HASH,
      sources: ['tracker:udp://tracker.example.org:1337/announce', 'dht:' + HASH],
      behaviorHints: { filename: 'Example.2020.2160p.WEB-DL.mkv' }
    },
    { name: 'sin hash', title: 'Solo URL', url: 'https://example.org/file.mp4' },
    { name: 'duplicado', title: 'Example 720p\n👤 1', infoHash: HASH },
    { name: 'otro', title: 'Example.2020.1080p.x265\n👤 7,123 💾 2.1 GB', infoHash: HASH2.toUpperCase() }
  ]
};

test('parseStremioStreams convierte streams con info-hash en magnets saneados', () => {
  const items = parseStremioStreams(sample, 'Torrentio');
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'Torrentio');
  assert.equal(items[0].hash, HASH);
  assert.equal(items[0].name, 'Example.2020.2160p.WEB-DL.mkv');
  assert.equal(items[0].seeders, 42);
  assert.equal(items[0].size, 18.5 * 1024 ** 3);
  assert.match(items[0].magnet, /^magnet:\?xt=urn:btih:a{40}&dn=/);
  assert.match(items[0].magnet, /tracker\.example\.org/);
  assert.equal(items[1].hash, HASH2);
  assert.equal(items[1].seeders, 7123);
});

test('parseStremioStreams rechaza formatos inválidos', () => {
  assert.throws(() => parseStremioStreams({ foo: 1 }, 'Torrentio'), SyntaxError);
});

test('las URLs base solo aceptan HTTPS sin credenciales ni consulta', () => {
  assert.equal(validStremioBase('http://torrentio.strem.fun'), null);
  assert.equal(validStremioBase('https://user:pw@torrentio.strem.fun'), null);
  assert.equal(validStremioBase('https://torrentio.strem.fun/?x=1'), null);
  assert.equal(validStremioBase('https://torrentio.strem.fun/'), 'https://torrentio.strem.fun');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentio, { TORRENTIO_BASE_URL: 'http://evil.example' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.peerflix, {}), null);
});

test('LatinoBox: origen por defecto (URL pública P2P del configurador) y `LATINOBOX_BASE_URL` para cambiarlo u omitirlo', async () => {
  // Por defecto (decisión del propietario, 26-dic-2026): la URL pública "Modo P2P" del
  // configurador latinobox.daleplay.biz/configure (org.latinobox.torbox v1.3.1, cascade_latino).
  const CONFIG = 'eyJ1c2VyS2V5IjoidXNyX3AycF8wOTJlMzAwOWM3MjdkZWE2NTViIiwidG9yYm94QXBpS2V5IjoiIiwicmVzb2x1dGlvbnMiOlsiMjE2MHAiLCIxMDgwcCIsIjcyMHAiLCI0ODBwIl0sIm1heFNpemVHQiI6MTIwLCJhbGxvd0NhbSI6ZmFsc2UsIm9ubHlDYWNoZWQiOmZhbHNlLCJsYW5nTW9kZSI6ImNhc2NhZGVfbGF0aW5vIn0';
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, {}), `https://latinobox.daleplay.biz/c/${CONFIG}`);
  // Con la URL generada en el configurador (ruta de configuración incluida, como Magnetio), se normaliza.
  const base = stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/latino-castellano-1080p/' });
  assert.equal(base, 'https://latinobox.daleplay.biz/latino-castellano-1080p');
  // Una URL con consulta no es válida (igual que el resto de orígenes).
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/latino?lang=es' }), null);
  const calls = [];
  const fetcher = async raw => { calls.push(new URL(raw)); return Response.json(sample); };
  const items = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type: 'movie', imdb: 'tt1234567' }, {});
  assert.equal(items.length, 2);
  assert.equal(calls[0].href, `https://latinobox.daleplay.biz/c/${CONFIG}/stream/movie/tt1234567.json`);
  const itemsRuta = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type: 'movie', imdb: 'tt1234567' }, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/latino-castellano-1080p' });
  assert.equal(itemsRuta.length, 2);
  assert.equal(calls[1].href, 'https://latinobox.daleplay.biz/latino-castellano-1080p/stream/movie/tt1234567.json');
  // `off` desactiva cualquier addon (la URL no es válida y la fuente se omite).
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentio, { TORRENTIO_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.comet, { COMET_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.mediafusion, { MEDIAFUSION_BASE_URL: 'off' }), null);
  // Torrentio, Peerflix, Comet y MediaFusion: inactivos por defecto (sin variables
  // del repositorio) desde el 26-dic-2026; con una `*_BASE_URL` HTTPS válida se reactivan.
  for (const [spec, envName] of [[STREMIO_ADDON_PROVIDERS.torrentio, 'TORRENTIO_BASE_URL'], [STREMIO_ADDON_PROVIDERS.peerflix, 'PEERFLIX_BASE_URL'], [STREMIO_ADDON_PROVIDERS.comet, 'COMET_BASE_URL'], [STREMIO_ADDON_PROVIDERS.mediafusion, 'MEDIAFUSION_BASE_URL']]) {
    assert.equal(stremioBase(spec, {}), null, spec.id);
    assert.equal(stremioBase(spec, { [envName]: 'off' }), null, spec.id);
    assert.match(String(stremioBase(spec, { [envName]: 'https://ejemplo.invalid/addon' })), /^https:\/\/ejemplo\.invalid\/addon$/, spec.id);
  }
});

test('queryStremioAddon pide /stream/{type}/{id}.json con temporada y episodio', async () => {
  const calls = [];
  const fetcher = async raw => {
    calls.push(new URL(raw));
    return Response.json(sample);
  };
  // Los cuatro inactivos por defecto se reactivan solo con una `*_BASE_URL` HTTPS.
  const movie = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tt1234567' }, { TORRENTIO_BASE_URL: 'https://torrentio.strem.fun' });
  assert.equal(movie.length, 2);
  assert.equal(calls[0].href, 'https://torrentio.strem.fun/stream/movie/tt1234567.json');
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.peerflix, { type: 'series', imdb: 'tt7654321', season: 2, episode: 5 }, { PEERFLIX_BASE_URL: 'https://peerflix.mov' });
  assert.equal(calls[1].href, 'https://peerflix.mov/stream/series/tt7654321:2:5.json');
});

test('las fuentes inactivas por defecto no consultan sin `*_BASE_URL`', async () => {
  let called = false;
  const fetcher = async () => { called = true; return Response.json(sample); };
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tt1234567' }, {}), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.peerflix, { type: 'movie', imdb: 'tt1234567' }, {}), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.comet, { type: 'movie', imdb: 'tt1234567' }, {}), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.mediafusion, { type: 'movie', imdb: 'tt1234567' }, {}), []);
  assert.equal(called, false);
});

test('queryStremioAddon no consulta IDs que no sean IMDb válidos', async () => {
  let called = false;
  const fetcher = async () => { called = true; return Response.json(sample); };
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tmdb:123' }, { TORRENTIO_BASE_URL: 'https://torrentio.strem.fun' }), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'series', imdb: 'tt1', season: 0, episode: 1 }, { TORRENTIO_BASE_URL: 'https://torrentio.strem.fun' }), []);
  assert.equal(called, false);
});

test('TorrentsDB: trackers con caracteres de ancho cero se limpian y los hashes en mayúsculas se deduplican', () => {
  const data = {
    streams: [
      {
        title: 'The.Shawshank.Redemption.1994.2160p\n👤 93 💾 57.98 GB ⚙️ rargb',
        infoHash: 'F59295CAC3294014F6F2C60FFE2606FD1DDC0459',
        sources: ['tracker:udp://opentracker.io:6969/announ\u200bce', 'dht:f59295cac3294014f6f2c60ffe2606fd1ddc0459']
      },
      { title: 'Duplicado 720p', infoHash: 'f59295cac3294014f6f2c60ffe2606fd1ddc0459' }
    ]
  };
  const items = parseStremioStreams(data, 'TorrentsDB');
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, 'f59295cac3294014f6f2c60ffe2606fd1ddc0459');
  assert.equal(items[0].seeders, 93);
  assert.doesNotMatch(items[0].magnet, /\u200b/);
  assert.match(items[0].magnet, /tr=udp%3A%2F%2Fopentracker\.io%3A6969%2Fannounce/);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentsdb, {}), 'https://torrentsdb.com');
});

test('FreeClaw: el formato de seeders y tamaño con texto extra se lee bien', () => {
  const items = parseStremioStreams({
    streams: [{
      title: 'The.Shawshank.Redemption.1994.2160p.Remux\n🏆 91/100 · 👤 3 seeders · 💾 50.03 GB · 📡 TorrentGalaxy\n🇬🇧 ⭐',
      infoHash: 'c3da9a3dc2ce14d0d4fc0e87d1b2023502f8dcd6',
      behaviorHints: { filename: 'The.Shawshank.Redemption.1994.2160p.Remux.mp4' }
    }]
  }, 'FreeClaw');
  assert.equal(items.length, 1);
  assert.equal(items[0].seeders, 3);
  assert.equal(items[0].size, Math.round(50.03 * 1024 ** 3));
  assert.equal(items[0].name, 'The.Shawshank.Redemption.1994.2160p.Remux.mp4');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.freeclaw, {}), 'https://freeclaw.duckbuck812.workers.dev');
});

test('Magnetio: lee seeders con 👥 y usa videoSize si el título no trae tamaño', () => {
  const items = parseStremioStreams({
    streams: [{
      title: 'The Shawshank Redemption 1994 Spanish [BDRip] 480p FTW\nBluRay\n👥 0 ⚙️ LimeTorrents',
      infoHash: '93b1adc7bf8795e62c51e6f0bc18359962911f67',
      behaviorHints: { filename: 'The Shawshank Redemption 1994 (Spanish) [BDRip] [480p] FTW', videoSize: 792230625 }
    }]
  }, 'Magnetio');
  assert.equal(items.length, 1);
  assert.equal(items[0].seeders, 0);
  assert.equal(items[0].size, 792230625);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.magnetio, {}), 'https://magnetio.peterdsp.dev/sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|languages=es|subtitleLanguages=es');
});
