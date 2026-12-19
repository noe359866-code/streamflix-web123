import test from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, serverProviders } from '../addon/index.js';

const HASH = 'a'.repeat(40);
const xml = `<?xml version="1.0"?><rss><channel><item>
  <title>Example 2020 1080p</title>
  <link>magnet:?xt=urn:btih:${HASH}</link>
  <size>1073741824</size>
  <torznab:attr name="seeders" value="12"/>
  <torznab:attr name="language" value="English"/>
</item></channel></rss>`;

function restoreEnv(t, names) {
  const previous = new Map(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

for (const [provider, urlEnv, keyEnv, label] of [
  ['prowlarr', 'PROWLARR_URL', 'PROWLARR_API_KEY', 'Prowlarr'],
  ['jackett', 'JACKETT_URL', 'JACKETT_API_KEY', 'Jackett'],
  ['damagnet', 'DAMAGNET_URL', 'DAMAGNET_API_KEY', 'DaMagNet'],
  ['magnetdownload', 'MAGNETDOWNLOAD_URL', 'MAGNETDOWNLOAD_API_KEY', 'MagnetDownload'],
  ['megapeer', 'MEGAPEER_URL', 'MEGAPEER_API_KEY', 'MegaPeer'],
  ['newstudio', 'NEWSTUDIO_URL', 'NEWSTUDIO_API_KEY', 'NewStudio'],
  ['magnetissimo', 'MAGNETISSIMO_URL', 'MAGNETISSIMO_API_KEY', 'Magnetissimo'],
  ['torrentindexer', 'TORRENT_INDEXER_URL', 'TORRENT_INDEXER_API_KEY', 'Torrent Indexer'],
  ['bitmagnet', 'BITMAGNET_URL', 'BITMAGNET_API_KEY', 'Bitmagnet']
]) {
  test(`${provider} consulta Torznab con su propia configuración y filtro de idioma`, async t => {
    restoreEnv(t, [urlEnv, keyEnv]);
    process.env[urlEnv] = `https://${provider}.example/api`;
    process.env[keyEnv] = 'server-only-test-key';
    const calls = [];
    const fetcher = async raw => {
      const url = new URL(String(raw));
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Example', year: 2020 } });
      calls.push(url);
      return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
    };
    const config = { providers: [provider], languages: ['ingles'], qualities: ['1080p'], sort: 'seeders', limit: 10 };
    if (provider === 'newstudio') {
      assert.deepEqual(await getStreams('movie', 'tt123', fetcher, config), []);
      assert.equal(calls.length, 0);
      const { fetchTorznab } = await import('../addon/providers/torznab.js');
      const items = await fetchTorznab(fetcher, 'series', 'tt123', { name: 'Example' }, 1, 2, process.env, provider);
      assert.equal(items[0].source, label);
      assert.equal(calls[0].searchParams.get('t'), 'tvsearch');
      assert.equal(calls[0].searchParams.get('ep'), '2');
      return;
    }
    const streams = await getStreams('movie', 'tt123', fetcher, config);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].origin, `https://${provider}.example`);
    assert.equal(calls[0].searchParams.get('t'), 'movie');
    assert.equal(calls[0].searchParams.get('imdbid'), 'tt123');
    assert.equal(calls[0].searchParams.get('apikey'), 'server-only-test-key');
    assert.deepEqual(streams.map(stream => stream.infoHash), [HASH]);
    assert.match(streams[0].title, /🇬🇧 Inglés/);
    assert.match(streams[0].title, new RegExp(label));
    assert.equal(JSON.stringify(streams).includes('server-only-test-key'), false);
    assert.ok(serverProviders({ [urlEnv]: `https://${provider}.example/api` }).includes(provider));
  });

  test(`${provider} no consulta nada si no está configurado`, async t => {
    restoreEnv(t, [urlEnv, keyEnv]);
    delete process.env[urlEnv];
    delete process.env[keyEnv];
    let calls = 0;
    const diagnostics = { errors: [] };
    const streams = await getStreams('movie', 'tt123', async raw => {
      calls++;
      if (String(raw).includes('cinemeta')) return Response.json({ meta: { name: 'Example', year: 2020 } });
      throw new Error('no debe consultar un indexador sin configurar');
    }, { providers: [provider] }, diagnostics);
    assert.deepEqual(streams, []);
    assert.equal(calls, 1, 'sólo se consultan los metadatos');
    assert.ok(diagnostics.skipped.includes(provider));
    assert.equal(serverProviders({}).includes(provider), false);
  });
}

test('MegaPeer resuelve .torrent solo en el mismo índice y sin seguir redirecciones', async () => {
  const { fetchTorznab } = await import('../addon/providers/torznab.js');
  const base = 'https://index.example/7';
  const links = ['https://other.example/7/download', 'https://index.example/8/download', `${base}/download`];
  const calls = [];
  const items = await fetchTorznab(async (raw, options) => {
    calls.push(String(raw));
    if (calls.length === 1) return new Response(`<rss><channel>${links.map(link =>
      `<item><title>Example</title><link>${link}?link=opaque</link></item>`).join('')}</channel></rss>`);
    assert.equal(options.redirect, 'error');
    return new Response('d4:infod6:lengthi123e4:name7:foo.mp4ee');
  }, 'movie', 'tt123', { name: 'Example' }, null, null, { MEGAPEER_URL: `${base}/api` }, 'megapeer');
  assert.deepEqual(calls.slice(1), [`${base}/download?link=opaque`]);
  assert.equal(items.length, 1);
  assert.match(items[0].hash, /^[a-f0-9]{40}$/);
  assert.equal(items[0].size, 123);
});
