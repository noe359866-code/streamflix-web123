import assert from 'node:assert/strict';
import test from 'node:test';
import { lintManifest } from 'stremio-addon-linter';
import { handleApiRequest } from '../addon/http.js';
import { fitManifestToStremio, manifestByteLength } from '../addon/manifest.js';
import { clearNuvioCatalogCache } from '../addon/nuvio-catalogs.js';

const MAX_MANIFEST_BYTES = 8192;

function createExchange(url = '/manifest.json') {
  const headers = {};
  const req = { method: 'GET', url, headers: { host: 'example.test' }, aborted: false };
  const res = {
    status: 200,
    body: '',
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status;
      this.headersSent = true;
      for (const [name, value] of Object.entries(extra)) headers[String(name).toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
      this.writableEnded = true;
    },
    json() { return JSON.parse(this.body); }
  };
  return { req, res, headers };
}

const jsonResponse = value => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'Content-Type': 'application/json' }
});

async function requestManifest(fetcher) {
  const exchange = createExchange();
  await handleApiRequest(exchange.req, exchange.res, fetcher, {
    nuvioManifestWaitMs: 1000,
    audit: () => {}
  });
  return exchange;
}

test('el límite cuenta bytes UTF-8, acepta el borde exacto y nunca muta la entrada', () => {
  const input = {
    id: 'app.magnetar.stremio', version: '0.0.11', name: 'Magnetar 🎬',
    description: 'Películas y series', resources: ['stream', 'catalog'],
    types: ['movie', 'series'], catalogs: [{
      type: 'movie', id: 'catalogo', name: 'Catálogo',
      extra: [{ name: 'genre', isRequired: false, options: ['Acción', 'Drama'], optionsLimit: 1 }]
    }]
  };
  const original = JSON.stringify(input);
  const exactBytes = manifestByteLength(input);
  const exact = fitManifestToStremio(input, exactBytes);
  assert.equal(exact.fits, true);
  assert.equal(exact.changed, false);
  assert.equal(exact.manifest, input);
  assert.equal(manifestByteLength(input), Buffer.byteLength(JSON.stringify(input)));

  const compacted = fitManifestToStremio(input, exactBytes - 1);
  assert.equal(compacted.fits, true);
  assert.ok(compacted.bytes <= exactBytes - 1);
  assert.ok(compacted.compactedOptions > 0);
  assert.equal(compacted.omittedCatalogs, 0, 'compacta opciones antes de sacrificar catálogos');
  assert.equal(JSON.stringify(input), original);
});

test('si ni siquiera la base cabe, informa fits false sin mutar ni inventar catálogos', () => {
  const input = { id: 'x', name: 'Magnetar' };
  const original = JSON.stringify(input);
  const result = fitManifestToStremio(input, 1);
  assert.equal(result.fits, false);
  assert.equal(result.changed, true);
  assert.deepEqual(result.manifest, input);
  assert.equal('catalogs' in result.manifest, false);
  assert.equal(JSON.stringify(input), original);
});

test('si ninguna lista cabe, elimina el recurso catalog y conserva los demás recursos', () => {
  const input = {
    id: 'app.magnetar.stremio', version: '0.0.11', name: 'Magnetar', description: 'x',
    resources: ['stream', 'catalog', { name: 'meta' }], types: ['movie'],
    logo: 'https://example.test/' + 'l'.repeat(5000), background: 'https://example.test/' + 'b'.repeat(5000),
    catalogs: [{ type: 'movie', id: 'required', name: 'x'.repeat(500), extra: [{ name: 'genre', isRequired: true, options: ['x'.repeat(500)] }] }]
  };
  const original = JSON.stringify(input);
  const result = fitManifestToStremio(input, 4000);
  assert.equal(result.fits, true);
  assert.equal(result.manifest.catalogs.length, 0);
  assert.deepEqual(result.manifest.resources, ['stream', { name: 'meta' }]);
  assert.equal('logo' in result.manifest, false);
  assert.equal('background' in result.manifest, false);
  assert.equal(JSON.stringify(input), original);
});

test('el manifiesto grande se ajusta al límite de Stremio sin mutar Nuvio ni perder las listas base', async t => {
  clearNuvioCatalogCache();
  t.after(clearNuvioCatalogCache);
  const sourceCatalogs = Array.from({ length: 60 }, (_, index) => ({
    type: index % 2 ? 'series' : 'movie',
    id: `catalogo-${index}`,
    name: `Catálogo ${index} ${'N'.repeat(30)}`,
    extra: [
      { name: 'skip', isRequired: false },
      {
        name: 'genre', isRequired: false, optionsLimit: 1,
        options: Array.from({ length: 40 }, (_, option) => `Género ${option} ${'x'.repeat(30)}`)
      }
    ]
  }));
  const originalOptions = sourceCatalogs[0].extra[1].options;
  const fetcher = async input => {
    const url = new URL(input);
    if (url.hostname === 'catalog.nuvio.tv' && url.pathname === '/manifest.json') {
      return jsonResponse({ catalogs: sourceCatalogs });
    }
    throw new Error(`Origen inesperado: ${url.hostname}`);
  };

  const { res, headers } = await requestManifest(fetcher);
  assert.equal(res.status, 200);
  const bytes = Buffer.byteLength(res.body);
  t.diagnostic(`manifiesto dinámico ajustado: ${bytes} bytes`);
  assert.ok(bytes <= MAX_MANIFEST_BYTES, `manifiesto de ${bytes} bytes; Stremio rechazoaría la instalación`);
  const body = res.json();
  assert.equal(lintManifest(body).valid, true);
  assert.ok(body.catalogs.some(catalog => catalog.id === 'cm_top'), 'conserva las listas Cinemeta');
  assert.ok(body.catalogs.length > 6, 'conserva catálogos dinámicos cuando caben');
  assert.equal(headers['cache-control'], 'no-store', 'no congela una versión compactada en el borde');
  assert.equal(headers['x-magnetar-manifest-compacted'], '1', 'el preflight distingue la compactación de una caída de Nuvio');
  assert.equal(sourceCatalogs[0].extra[1].options, originalOptions, 'no muta la respuesta/cache de Nuvio');
  assert.equal(sourceCatalogs[0].extra[1].options.length, 40);
  const requiredYear = body.catalogs.find(catalog => catalog.id === 'cm_year');
  assert.ok(requiredYear?.extra.find(extra => extra.name === 'genre' && extra.isRequired)?.options.length > 0,
    'los filtros obligatorios conservan sus opciones');
});

test('un manifiesto que ya cabe conserva sus catálogos y opciones sin degradarlo', async t => {
  clearNuvioCatalogCache();
  t.after(clearNuvioCatalogCache);
  const fetcher = async () => jsonResponse({ catalogs: [{
    type: 'movie', id: 'trending', name: 'Nuvio pequeño',
    extra: [{ name: 'genre', isRequired: false, options: ['Action', 'Drama'], optionsLimit: 1 }]
  }] });
  const { res, headers } = await requestManifest(fetcher);
  assert.equal(res.status, 200);
  assert.ok(Buffer.byteLength(res.body) <= MAX_MANIFEST_BYTES);
  const body = res.json();
  const nuvio = body.catalogs.find(catalog => catalog.name === 'Nuvio pequeño');
  assert.deepEqual(nuvio.extra.find(extra => extra.name === 'genre').options, ['Action', 'Drama']);
  assert.equal(nuvio.extra.find(extra => extra.name === 'genre').optionsLimit, 1);
  assert.notEqual(headers['cache-control'], 'no-store');
  assert.equal(headers['x-magnetar-manifest-compacted'], undefined);
});
