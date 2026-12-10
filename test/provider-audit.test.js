import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, getStreams } from '../addon/index.js';
import { fetchTorznab } from '../addon/providers/torznab.js';
import { getDiscoveryMediaStreams } from '../addon/discovery-media.js';

// Cada fuente, en películas y series, con errores HTTP, de esquema y de red.
// Solo Cinemeta se resuelve localmente: ninguna prueba consulta Internet.
for (const mode of ['http', 'schema', 'network']) {
  for (const type of ['movie', 'series']) {
    for (const provider of defaults.providers) {
      test(`auditoría ${provider} (${type}, ${mode}): aísla y registra fallos`, async () => {
        const diagnostics = { errors: [] };
        let requests = 0;
        const fetcher = async raw => {
          if (new URL(raw).hostname === 'v3-cinemeta.strem.io') {
            return Response.json({ meta: { name: 'Sintel', year: 2010, genres: ['Animation'] } });
          }
          requests++;
          if (mode === 'network') throw new TypeError('fetch failed');
          return mode === 'http' ? new Response('Service unavailable', { status: 503 }) : Response.json({ unexpected: true });
        };
        const streams = await getStreams(type, type === 'movie' ? 'tt1727587' : 'tt1727587:1:1', fetcher, { providers: [provider] }, diagnostics);
        assert.deepEqual(streams, []);
        const notApplicable = diagnostics.skipped?.includes(provider)
          || (type === 'series' && ['archive', 'loc', 'nasa', 'europeana'].includes(provider))
          || (provider === 'europeana' && !process.env.EUROPEANA_API_KEY);
        if (notApplicable) {
          assert.equal(requests, 0);
          return;
        }
        assert.ok(requests > 0, `${provider}: no se ejercitó el adaptador`);
        assert.ok(diagnostics.errors.length > 0, `${provider}: ocultó una respuesta errónea como vacío válido`);
      });
    }
  }
}

for (const mode of ['http', 'schema', 'network']) {
  test(`Torznab configurado propaga fallos (${mode})`, async () => {
    const fetcher = async () => {
      if (mode === 'network') throw new TypeError('fetch failed');
      return mode === 'http' ? new Response('unavailable', { status: 503 }) : Response.json({ unexpected: true });
    };
    await assert.rejects(fetchTorznab(fetcher, 'movie', 'tt1727587', { name: 'Sintel', year: 2010 }, 0, 0, { TORZNAB_URL: 'https://indexer.example/api' }));
  });

  test(`Europeana configurado propaga fallos (${mode})`, async () => {
    const fetcher = async () => {
      if (mode === 'network') throw new TypeError('fetch failed');
      return mode === 'http' ? new Response('unavailable', { status: 503 }) : Response.json({ unexpected: true });
    };
    await assert.rejects(getDiscoveryMediaStreams(fetcher, 'movie', { name: 'Sintel', year: 2010 }, ['europeana'], { EUROPEANA_API_KEY: 'test' }));
  });
}

test('un proveedor caído no elimina los torrents válidos de otro', async () => {
  const diagnostics = { errors: [] };
  const fetcher = async raw => {
    const host = new URL(raw).hostname;
    if (host === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Sintel', year: 2010 } });
    if (host === 'apibay.org') return Response.json([{ name: 'Sintel 2010 1080p', info_hash: 'a'.repeat(40), seeders: 20 }]);
    return new Response('unavailable', { status: 503 });
  };
  const streams = await getStreams('movie', 'tt1727587', fetcher, { providers: ['knaben', 'apibay'] }, diagnostics);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].infoHash, 'a'.repeat(40));
  assert.ok(diagnostics.errors.some(error => error.source === 'knaben'));
});
