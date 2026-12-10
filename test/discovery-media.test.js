import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDiscoveryMediaStreams } from '../addon/discovery-media.js';

const meta = { name: 'Apollo Film', year: 1969 };
const ok = data => ({ ok: true, json: async () => data });

test('NASA devuelve video MP4 solo tras título/año coincidentes y excluye material con derechos de terceros', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(raw); calls.push(url);
    if (url.hostname === 'images-api.nasa.gov') return ok({ collection: { items: [
      { data: [{ title: 'Apollo Film', date_created: '1969-07-20', media_type: 'video', description: 'NASA public information' }], href: 'https://images-assets.nasa.gov/video/nasa-1/manifest.json' },
      { data: [{ title: 'Apollo Film', date_created: '1969-07-20', media_type: 'video', description: 'Third-party footage used with permission' }], href: 'https://images-assets.nasa.gov/video/nasa-2/manifest.json' },
      { data: [{ title: 'Other Film', date_created: '1969-07-20', media_type: 'video', description: 'NASA' }], href: 'https://images-assets.nasa.gov/video/nasa-3/manifest.json' }
    ] } });
    return ok(['https://images-assets.nasa.gov/video/nasa-1/ApolloFilm.mp4', 'https://images-assets.nasa.gov/video/nasa-1/ApolloFilm.vtt']);
  };
  const streams = await getDiscoveryMediaStreams(fetcher, 'movie', meta, ['nasa'], {});
  assert.equal(streams.length, 1);
  assert.match(streams[0].url, /ApolloFilm\.mp4$/);
  assert.equal(calls.length, 2);
});

test('NASA y Europeana requieren película; Europeana devuelve solo formatos y licencias abiertas', async () => {
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.hostname === 'images-api.nasa.gov') return ok({ collection: { items: [] } });
    return ok({ items: [
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['https://media.example.org/apollo.mp4'] },
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://rightsstatements.org/vocab/InC/1.0/'], edmIsShownBy: ['https://media.example.org/restricted.mp4'] },
      { title: ['Apollo Film'], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['https://media.example.org/page.html'] }
    ] });
  };
  assert.deepEqual(await getDiscoveryMediaStreams(fetcher, 'series', meta, ['nasa', 'europeana'], { EUROPEANA_API_KEY: 'test-secret' }), []);
  const streams = await getDiscoveryMediaStreams(fetcher, 'movie', meta, ['europeana'], { EUROPEANA_API_KEY: 'test-secret' });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://media.example.org/apollo.mp4');
});

test('Europeana no hace solicitudes sin clave y NASA no consulta series', async () => {
  const fetcher = async () => { throw new Error('unexpected request'); };
  assert.deepEqual(await getDiscoveryMediaStreams(fetcher, 'movie', meta, ['europeana'], {}), []);
  assert.deepEqual(await getDiscoveryMediaStreams(fetcher, 'series', meta, ['nasa'], {}), []);
});

test('NASA conserva resultados parciales pero no oculta el fallo de todas las fichas', async () => {
  const fetcher = failAll => async raw => {
    const url = new URL(raw);
    if (url.hostname === 'images-api.nasa.gov') return ok({ collection: { items: [1, 2].map(id => ({
      data: [{ title: meta.name, date_created: '1969-07-20', media_type: 'video' }],
      href: `https://images-assets.nasa.gov/video/${id}/manifest.json`
    })) } });
    if (failAll || url.pathname.includes('/1/')) return new Response('unavailable', { status: 503 });
    return ok(['https://images-assets.nasa.gov/video/2/movie.mp4']);
  };
  await assert.rejects(getDiscoveryMediaStreams(fetcher(true), 'movie', meta, ['nasa'], {}));
  assert.equal((await getDiscoveryMediaStreams(fetcher(false), 'movie', meta, ['nasa'], {})).length, 1);
});

test('un fallo NASA no descarta un resultado válido de Europeana', async () => {
  const fetcher = async raw => new URL(raw).hostname === 'images-api.nasa.gov'
    ? new Response('unavailable', { status: 503 })
    : ok({ items: [{ title: [meta.name], year: ['1969'], rights: ['https://creativecommons.org/licenses/by/4.0/'], edmIsShownBy: ['https://media.example.org/apollo.mp4'] }] });
  const streams = await getDiscoveryMediaStreams(fetcher, 'movie', meta, ['nasa', 'europeana'], { EUROPEANA_API_KEY: 'test' });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Europeana');
});
