import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, serverProviders } from '../addon/config.js';
import { STREMIO_ADDON_PROVIDERS, parseStremioStreams, queryStremioAddon } from '../addon/providers/stremio-addon.js';
import { selectStreams } from '../addon/stream-results.js';

test('todos los addons registrados se consultan como fuentes HTTPS internas y conservan su origen', async t => {
  const specs = Object.values(STREMIO_ADDON_PROVIDERS);
  assert.ok(specs.length >= 10, 'debe cubrirse todo el registro, no sólo Torrentio y FreeClaw');
  for (const [index, spec] of specs.entries()) {
    await t.test(spec.id, async () => {
      assert.ok(defaults.providers.includes(spec.id), `${spec.id} debe estar activo por defecto`);
      assert.ok(serverProviders({}).includes(spec.id), `${spec.id} debe estar en las fuentes del servidor`);
      const calls = [];
      const hash = (index + 1).toString(16).padStart(40, '0');
      const name = `Example.S02E03.1080p.Latino-${spec.id}`;
      const fetcher = async input => {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
        calls.push(url);
        return Response.json({ streams: [{
          name: `${spec.source}\n1080p`,
          title: `${name}\n💾 1.5 GB\n👤 20`,
          infoHash: hash,
          behaviorHints: { filename: name, videoSize: 1_500_000_000 + index, seeders: 20 },
          sources: ['tracker:udp://tracker.opentrackr.org:1337/announce']
        }] });
      };
      const rows = await queryStremioAddon(fetcher, spec, { type: 'series', imdb: 'tt0903747', season: 2, episode: 3 }, {});
      assert.equal(calls.length, 1, spec.id);
      assert.equal(calls[0].protocol, 'https:', spec.id);
      const basePath = new URL(spec.defaultBase).pathname.replace(/\/+$/, '');
      assert.equal(calls[0].pathname, `${basePath}/stream/series/tt0903747:2:3.json`, spec.id);
      assert.equal(calls[0].search, '', 'no se aceptan parámetros de configurador en la consulta pública');
      assert.equal(rows.length, 1, spec.id);
      assert.equal(rows[0].source, spec.source, spec.id);
      assert.equal(rows[0].hash, hash, spec.id);
      assert.match(rows[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${hash}`));
    });
  }
});

test('los addons descartan avisos y hashes inválidos antes del filtro ES estricto', async () => {
  const spec = STREMIO_ADDON_PROVIDERS.torrentio;
  const fetcher = async () => Response.json({ streams: [
    { name: 'Aviso', title: 'Configura el addon', externalUrl: 'https://example.com/configure' },
    { name: 'Torrentio', title: 'Hash inválido Latino', infoHash: 'xyz' },
    { name: 'Torrentio', title: 'Example.1080p.English', infoHash: 'a'.repeat(40), behaviorHints: { filename: 'Example.1080p.English' } }
  ] });
  const rows = await queryStremioAddon(fetcher, spec, { type: 'movie', imdb: 'tt0133093' }, {});
  assert.equal(rows.length, 1, 'el parser sólo conserva el hash válido; el filtro ES estricto se aplica después');
  assert.equal(rows[0].hash, 'a'.repeat(40));
});

test('StremThru Torz pasa por el filtro ES estricto y no confunde subtítulos con audio', () => {
  const rows = parseStremioStreams({ streams: [
    {
      name: '[P2P]\nTorz\n1080p',
      description: '🎙️ 🇲🇽 Latino\n📄 Example.2020.1080p.WEB-DL.Latino.mkv',
      infoHash: 'a'.repeat(40), fileIdx: 7,
      behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.Latino.mkv', videoSize: 1_500_000_000 }
    },
    {
      name: '[P2P]\nTorz\n1080p',
      description: '🌐 🇺🇸 English\n💬 🇪🇸 Español\n📄 Example.2020.1080p.WEB-DL.English.mkv',
      infoHash: 'b'.repeat(40), fileIdx: 2,
      behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.English.mkv', videoSize: 1_400_000_000 }
    },
    {
      name: '[P2P]\nTorz\n1080p',
      description: '📄 Example.2020.1080p.WEB-DL.mkv\n💬 🇪🇸 Español',
      infoHash: 'c'.repeat(40), fileIdx: 1
    }
  ] }, 'StremThru Torz');
  assert.equal(rows.length, 3);
  assert.doesNotMatch(rows[2].name, /Español/, 'el fallback tampoco copia subtítulos al nombre');
  assert.equal(rows[2].languages, undefined);
  const selected = selectStreams(rows, {
    meta: { name: 'Example', year: 2020 }, type: 'movie',
    config: { qualities: ['1080p'], languages: ['latino', 'castellano', 'espanol'], sort: 'seeders', limit: 10 }
  });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].infoHash, 'a'.repeat(40));
  assert.equal(selected[0].fileIdx, 7);
  assert.match(selected[0].title, /StremThru Torz/);
});
