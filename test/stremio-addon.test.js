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
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.peerflix, {}), 'https://peerflix.mov');
});

test('LatinoBox: perfil P2P público por defecto y `LATINOBOX_BASE_URL` para cambiarlo u omitirlo', async () => {
  // La raíz de latinobox.daleplay.biz declara `configurationRequired: true` y su
  // `/stream` sin configurar devuelve solo un aviso sin infoHash (descartado por
  // el parser). Verificado en vivo el 26-dic-2026: el valor por defecto es el
  // perfil P2P público que genera su configurador (ruta `/c/<token>`, sin clave
  // de TorBox ni secretos), que sí devuelve torrents con infoHash.
  const perfil = '/c/eyJ1c2VyS2V5IjoidXNyX3AycF9jZDRjMTg0MzgyY2RlNTQxYzBhIiwidG9yYm94QXBpS2V5IjoiIiwicmVzb2x1dGlvbnMiOlsiMjE2MHAiLCIxMDgwcCIsIjcyMHAiLCI0ODBwIl0sIm1heFNpemVHQiI6MTIwLCJhbGxvd0NhbSI6ZmFsc2UsIm9ubHlDYWNoZWQiOmZhbHNlLCJsYW5nTW9kZSI6ImNhc2NhZGVfbGF0aW5vIn0';
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, {}), `https://latinobox.daleplay.biz${perfil}`);
  // Con la URL de instalación propia del configurador (ruta `/c/…` incluida, como Magnetio), se normaliza.
  const base = stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/c/perfil-propio/' });
  assert.equal(base, 'https://latinobox.daleplay.biz/c/perfil-propio');
  // Una URL con consulta no es válida (igual que el resto de orígenes).
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/latino?lang=es' }), null);
  const calls = [];
  const fetcher = async raw => { calls.push(new URL(raw)); return Response.json(sample); };
  const items = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type: 'movie', imdb: 'tt1234567' }, {});
  assert.equal(items.length, 2);
  assert.equal(calls[0].href, `https://latinobox.daleplay.biz${perfil}/stream/movie/tt1234567.json`);
  const itemsRuta = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type: 'movie', imdb: 'tt1234567' }, { LATINOBOX_BASE_URL: 'https://latinobox.daleplay.biz/c/perfil-propio' });
  assert.equal(itemsRuta.length, 2);
  assert.equal(calls[1].href, 'https://latinobox.daleplay.biz/c/perfil-propio/stream/movie/tt1234567.json');
  // El aviso de la raíz sin configurar (sin infoHash) no se convierte en torrent.
  assert.deepEqual(parseStremioStreams({ streams: [{ name: 'LatinoBox ⚙️ Configurar', title: '⚙️ Configura primero', externalUrl: 'https://latinobox.daleplay.biz/configure' }] }, 'LatinoBox'), []);
  // `off` desactiva cualquier addon (la URL no es válida y la fuente se omite).
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.latinobox, { LATINOBOX_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentio, { TORRENTIO_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.comet, { COMET_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.mediafusion, { MEDIAFUSION_BASE_URL: 'off' }), null);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.comet, {}), 'https://comet.elfhosted.com');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.mediafusion, {}), 'https://mediafusion.elfhosted.com');
});

test('queryStremioAddon pide /stream/{type}/{id}.json con temporada y episodio', async () => {
  const calls = [];
  const fetcher = async raw => {
    calls.push(new URL(raw));
    return Response.json(sample);
  };
  const movie = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tt1234567' }, {});
  assert.equal(movie.length, 2);
  assert.equal(calls[0].href, 'https://torrentio.strem.fun/stream/movie/tt1234567.json');
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.peerflix, { type: 'series', imdb: 'tt7654321', season: 2, episode: 5 }, {});
  assert.equal(calls[1].href, 'https://peerflix.mov/stream/series/tt7654321:2:5.json');
});

test('queryStremioAddon no consulta IDs que no sean IMDb válidos', async () => {
  let called = false;
  const fetcher = async () => { called = true; return Response.json(sample); };
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tmdb:123' }, {}), []);
  assert.deepEqual(await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'series', imdb: 'tt1', season: 0, episode: 1 }, {}), []);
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

test('TorrentClaw: base pública, nombre en filename y stats en las líneas del título', async () => {
  // Formato real verificado en vivo el 26-dic-2026: el título trae la puntuación
  // y las stats («👤 seeders», «💾 tamaño»), y el nombre del release va en
  // `behaviorHints.filename` (a veces sin extensión). Sin cuenta ni clave.
  const data = {
    streams: [{
      name: '🌐 1080p · Bluray',
      title: '🟢 80/100 · 👤 923\n✅ TrueSpec Verified\n🎞️ x264\n🔊 aac · 5.1 · 🇺🇸\n💾 2.9 GB\n🏷️ YTS',
      infoHash: '1018e90e7b2151782170f366048431452c157b3c',
      sources: ['tracker:udp://tracker.opentrackr.org:1337/announce'],
      behaviorHints: { filename: 'Dune (2021) [1080p] [BluRay]', videoSize: 3070901616 }
    }]
  };
  const items = parseStremioStreams(data, 'TorrentClaw');
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'TorrentClaw');
  assert.equal(items[0].name, 'Dune (2021) [1080p] [BluRay]');
  assert.equal(items[0].seeders, 923);
  assert.equal(items[0].size, Math.round(2.9 * 1024 ** 3));
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentclaw, {}), 'https://torrentclaw.com/api/stremio');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.torrentclaw, { TORRENTCLAW_BASE_URL: 'off' }), null);
  const calls = [];
  const fetcher = async raw => { calls.push(new URL(raw)); return Response.json(data); };
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentclaw, { type: 'series', imdb: 'tt0903747', season: 1, episode: 1 }, {});
  assert.equal(calls[0].href, 'https://torrentclaw.com/api/stremio/stream/series/tt0903747:1:1.json');
});

test('Meteor: stats en description, seeders en behaviorHints.seeders y aviso de donación descartado', async () => {
  // Formato real verificado en vivo el 26-dic-2026 (película y serie): sin
  // `title` (las stats van en `description` con 📄/📁), seeders numéricos en
  // behaviorHints.seeders y un primer stream de donación sin infoHash.
  const data = {
    streams: [
      { name: 'Donate to Meteor', description: 'Meteor is free and runs on donations.', externalUrl: 'https://meteorfortheweebs.midnightignite.me/support', behaviorHints: { filename: 'Donate to Meteor' } },
      {
        name: '[P2P] Meteor\n1080p',
        description: '📄 Breaking.Bad.S01E01.2008.WEB-DL.1080p-Dual-Lat.mkv\n📺 1080p | webdl | h264\n💾 2.69 GiB\n🔊 eac3 5.1',
        infoHash: 'eaa8f4e0cb57417d767372790e881646b321f4cc',
        sources: ['dht:eaa8f4e0cb57417d767372790e881646b321f4cc', 'tracker:udp://tracker.opentrackr.org:1337/announce'],
        behaviorHints: { filename: 'Breaking.Bad.S01E01.2008.WEB-DL.1080p-Dual-Lat.mkv', videoSize: 2885470145, seeders: 6 }
      },
      {
        name: '[P2P] Meteor\n2160p',
        description: '📁 Breaking Bad - S01E01_Pilotní díl.mkv\n💾 1.29 GiB / 6.10 GiB',
        infoHash: 'E81E125021B52D5ECD34249A356574EAE14B23ED',
        behaviorHints: { videoSize: 1389385078, seeders: 15 }
      }
    ]
  };
  const items = parseStremioStreams(data, 'Meteor');
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'Meteor');
  assert.equal(items[0].name, 'Breaking.Bad.S01E01.2008.WEB-DL.1080p-Dual-Lat.mkv');
  assert.equal(items[0].seeders, 6);
  // Manda el tamaño declarado en la description («💾 2.69 GiB») sobre videoSize.
  assert.equal(items[0].size, 2888365507);
  // Sin filename, el nombre sale de la primera línea de description sin el 📁.
  assert.equal(items[1].name, 'Breaking Bad - S01E01_Pilotní díl.mkv');
  assert.equal(items[1].seeders, 15);
  // La base por defecto lleva el perfil `/v2/<token>` facilitado por el propietario.
  const base = stremioBase(STREMIO_ADDON_PROVIDERS.meteor, {});
  assert.match(base, /^https:\/\/meteorfortheweebs\.midnightignite\.me\/v2\.[A-Za-z0-9_-]+$/);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.meteor, { METEOR_BASE_URL: 'off' }), null);
  const calls = [];
  const fetcher = async raw => { calls.push(new URL(raw)); return Response.json(data); };
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.meteor, { type: 'series', imdb: 'tt0903747', season: 1, episode: 1 }, {});
  assert.match(calls[0].href, /^https:\/\/meteorfortheweebs\.midnightignite\.me\/v2\.[A-Za-z0-9_-]+\/stream\/series\/tt0903747:1:1\.json$/);
});

test('Spanish Streams: con filename manda el filename; sin él se conservan audio y calidad', async () => {
  // Formato real verificado en vivo el 26-dic-2026 (película y serie): streams
  // solo en español, con stats «👤 seeders 💾 GB» y senderos 🔊 de idioma.
  // Algunos streams no traen filename: el nombre cae a la primera línea del
  // título, a la que se le añaden la línea de audio y la calidad del `name`.
  const data = {
    streams: [
      {
        name: 'Spanish Streams\nREMUX 4K HDR x265',
        title: 'DUNE\n🔊 🇪🇸 Castellano\n👤 46  💾 68.65 GB',
        infoHash: 'b7f1efd0509327df2fdc91d49747f7ca044df297',
        behaviorHints: { bingeGroup: 'spanishstreams|castellano|4K HDR' }
      },
      {
        name: 'Spanish Streams\n1080p',
        title: 'Dune (2021)\n🔊 🇲🇽 Latino\n👤 162  💾 2.31 GB',
        infoHash: '15de050c56abe419e22e7976ae6706d17eafc8cc',
        behaviorHints: { bingeGroup: 'spanishstreams|latino|1080p', filename: 'Dune (2021).1080p.dual-lat.cinecalidad.com.mx.mp4' },
        fileIdx: 0
      }
    ]
  };
  const items = parseStremioStreams(data, 'Spanish Streams');
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'Spanish Streams');
  assert.equal(items[0].name, 'DUNE 🔊 🇪🇸 Castellano REMUX 4K HDR x265');
  assert.equal(items[0].seeders, 46);
  assert.equal(items[0].size, Math.round(68.65 * 1024 ** 3));
  assert.equal(items[1].name, 'Dune (2021).1080p.dual-lat.cinecalidad.com.mx.mp4');
  assert.equal(items[1].seeders, 162);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.spanishstreams, {}), 'https://965d83ef8484-stremio-latino.baby-beamup.club');
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.spanishstreams, { SPANISHSTREAMS_BASE_URL: 'off' }), null);
  const calls = [];
  const fetcher = async raw => { calls.push(new URL(raw)); return Response.json(data); };
  await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.spanishstreams, { type: 'movie', imdb: 'tt1160419' }, {});
  assert.equal(calls[0].href, 'https://965d83ef8484-stremio-latino.baby-beamup.club/stream/movie/tt1160419.json');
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
  // Perfil por defecto verificado en vivo el 26-dic-2026: acotado a 4K/1080p y español en el servidor.
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.magnetio, {}), 'https://magnetio.peterdsp.dev/sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|qualities=4k,1080p|languages=es|subtitleLanguages=es');
});

test('StremThru Torz: perfil P2P, description, audio y fileIdx se conservan sin validar subtítulos como audio', () => {
  const token = 'eyJpbmRleGVycyI6bnVsbCwic3RvcmVzIjpbeyJjIjoicDJwIiwidCI6IiJ9XX0=';
  const base = `https://stremthru.13377001.xyz/stremio/torz/${token}`;
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.stremthru, {}), base);
  assert.equal(stremioBase(STREMIO_ADDON_PROVIDERS.stremthru, { STREMTHRU_BASE_URL: 'off' }), null);
  assert.deepEqual(JSON.parse(Buffer.from(token, 'base64').toString('utf8')), { indexers: null, stores: [{ c: 'p2p', t: '' }] });

  const items = parseStremioStreams({ streams: [
    {
      name: '[P2P]\nTorz\n1080p',
      description: '💿 BluRay 🎞️ x264\n🎙️ 🇲🇽 Latino\n💾 1.5 GB 📦 2 GB 👤 20\n📄 Example.S02E03.1080p.WEB-DL.Latino.mkv',
      infoHash: HASH,
      fileIdx: 3,
      behaviorHints: { filename: 'Example.S02E03.1080p.WEB-DL.Latino.mkv', videoSize: 1_500_000_000 }
    },
    {
      name: '[P2P]\nTorz\n1080p',
      description: '💿 BluRay 🎞️ x264\n🌐 🇺🇸 English\n💬 🇪🇸 Español\n📄 Example.2020.1080p.WEB-DL.English.mkv',
      infoHash: HASH2,
      fileIdx: 0,
      behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.English.mkv', videoSize: 900_000_000 }
    },
    {
      name: '[P2P]\nTorz\n1080p',
      description: '📄 Example.S02E04.1080p.WEB-DL.Castellano.mkv\n🔊 🇪🇸 Castellano',
      infoHash: HASH,
      fileIdx: 4,
      behaviorHints: { filename: 'Example.S02E04.1080p.WEB-DL.Castellano.mkv' }
    }
  ] }, 'StremThru Torz');

  assert.equal(items.length, 3, 'el mismo hash con otro fileIdx no es un duplicado exacto');
  assert.equal(items[0].source, 'StremThru Torz');
  assert.equal(items[0].fileIdx, 3);
  assert.equal(items[0].size, Math.round(1.5 * 1024 ** 3), '💾 conserva la prioridad documentada sobre videoSize');
  assert.match(items[0].languages, /Latino/);
  assert.equal(items[1].fileIdx, 0);
  assert.doesNotMatch(items[1].languages || '', /Español/, '💬 solo declara subtítulos, no audio');
  assert.equal(items[2].fileIdx, 4, 'se conservan archivos distintos del mismo torrent');
  assert.match(items[2].languages, /Castellano/);
});

test('un addon sin perfil no es una búsqueda vacía: se detecta y se marca como no configurado', async () => {
  const { avisoDeInstancia } = await import('../addon/providers/stremio-addon.js');
  const suspendida = { streams: [{ name: 'LatinoBox ⛔ Cuenta Suspendida', title: '⛔ Tu usuario @P2P_5 ha sido bloqueado por el administrador.\n💬 Toca aquí para escribirnos en Comunidad.', externalUrl: 'https://latinobox.daleplay.biz/comunidad' }] };
  const meteor = { streams: [{ name: 'Meteor - Not configured', description: "No debrid service is configured for this install.\nThis install's configuration could not be read.", externalUrl: 'https://meteorfortheweebs.midnightignite.me/status/video/unconfigured.mp4', behaviorHints: { notWebReady: true } }] };
  assert.match(avisoDeInstancia(suspendida), /bloqueado/);
  assert.match(avisoDeInstancia(meteor), /not configured|configuration could not be read/i);
  assert.equal(avisoDeInstancia({ streams: [] }), null, 'una búsqueda vacía normal no es un aviso');
  assert.equal(avisoDeInstancia(sample), null, 'con torrents no hay aviso que mirar');

  const fetcher = async raw => Response.json(String(raw).includes('latinobox') ? suspendida : meteor);
  const error = await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type: 'movie', imdb: 'tt1234567' }, {})
    .then(() => null, err => err);
  assert.equal(error?.code, 'UPSTREAM_UNCONFIGURED');
  assert.match(error.message, /LatinoBox/);
  // Una fuente que responde sin torrents pero sin aviso sigue siendo «sin resultados», no un fallo.
  const vacio = async () => Response.json({ streams: [] });
  assert.deepEqual(await queryStremioAddon(vacio, STREMIO_ADDON_PROVIDERS.torrentio, { type: 'movie', imdb: 'tt1234567' }, {}), []);
});
