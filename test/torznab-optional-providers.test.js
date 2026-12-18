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
  ['jackett', 'JACKETT_URL', 'JACKETT_API_KEY', 'Jackett']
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
