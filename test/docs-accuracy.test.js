import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_VERSION } from '../addon/web-version.js';
import { defaults, manifest as internalManifest } from '../addon/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const CURRENT_DOCS = ['README.md', 'docs/architecture.md', 'docs/deploy.md', 'docs/operations.md', 'docs/cloudflare-actions.md'];

test('la documentación actual no describe frontend público eliminado', async () => {
  const phantom = [
    'public/js/app.js', 'public/js/router.js', 'public/js/store.js',
    'public/js/providers.js', 'public/js/views/', 'public/js/dialogs.js',
    'public/js/catalog-client.js', 'public/js/embed-controller.js',
    'public/js/ui.js', 'public/js/cinema.js', 'public/js/navigation.js',
    'public/addon.html', 'public/js/config-main.js', 'public/js/config-theme.js'
  ];
  for (const file of CURRENT_DOCS) {
    const text = await read(file);
    for (const phantomPath of phantom) {
      assert.equal(text.includes(phantomPath), false, `${file} cita ${phantomPath}`);
    }
  }

  const publicJs = (await readdir(path.join(ROOT, 'public/js'))).sort();
  const architecture = await read('docs/architecture.md');
  for (const file of publicJs) {
    assert.match(architecture, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `architecture.md no describe public/js/${file}`);
  }
});

test('los enlaces relativos de toda la documentación apuntan a archivos reales', async () => {
  const docs = ['README.md', ...(await readdir(path.join(ROOT, 'docs'))).filter(f => f.endsWith('.md')).map(f => `docs/${f}`)];
  for (const file of docs) {
    const text = await read(file);
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1];
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      const target = path.join(path.dirname(file), link.split('#')[0]);
      assert.ok(await access(target).then(() => true, () => false), `${file} enlaza ${link}, que no existe`);
    }
  }
});

test('README y arquitectura declaran el alcance web-only y strict', async () => {
  const [readme, architecture, operations] = await Promise.all([
    read('README.md'), read('docs/architecture.md'), read('docs/operations.md')
  ]);
  assert.match(readme, /Alcance real del repositorio web/);
  assert.match(readme, /no incluye la SPA de catálogo/i);
  assert.match(readme, /latino.*castellano.*espanol/i);
  assert.match(readme, /unknown/);
  assert.match(readme, /release dual/i);
  assert.match(readme, /404/);
  assert.match(readme, /paquete web/i);
  assert.match(architecture, /allowlist pública/i);
  assert.match(architecture, /strictSpanish/);
  assert.match(architecture, /spanish-strict/);
  assert.match(architecture, /Umbra[\s\S]*unknown/);
  assert.match(architecture, /addon\/web-http\.js/);
  assert.match(architecture, /addon\/legacy-http\.js/);
  assert.match(operations, /spanish-strict/);
  assert.match(operations, /REQUEST_BUDGET_MS/);
  assert.match(operations, /UPSTREAM_TIMEOUT/);
  assert.match(readme, /Cloudflare/);
  assert.match(architecture, /Cloudflare Workers/);
  assert.match(await read('docs/deploy.md'), /COMMIT_REF/);
  assert.match(await read('docs/cloudflare-actions.md'), /cloudflare-verify\.yml/);
  for (const file of ['README.md', ...CURRENT_DOCS.slice(1), 'docs/reliability.md', 'docs/debrid.md', 'docs/background-music.md', 'docs/provider-history.md', 'docs/torrent-provider-audit.md']) {
    assert.doesNotMatch(await read(file), /\bVPS\b/i, `${file} no debe mencionar VPS`);
  }
});

test('la versión pública y el lock pertenecen al paquete web, no al manifiesto interno', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  const source = await read('addon/web-version.js');
  const server = await read('server.js');
  const smoke = await read('scripts/http-smoke.js');
  assert.equal(pkg.version, WEB_VERSION);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(source, /package\.json/);
  assert.doesNotMatch(source, /addon\/config\.js|internalManifest/);
  assert.match(server, /addon\/web-http\.js/);
  assert.doesNotMatch(server, /handleApiRequest|addon\/legacy-http\.js/);
  assert.ok(smoke.includes('WEB_VERSION'));
  assert.ok(smoke.includes('H_DUAL'));
  assert.ok(smoke.includes('filtros opcionales'));
  assert.doesNotMatch(pkg.description, /addon de Stremio|reproductores externos/i);
});

test('el motor interno sigue disponible sin volver a montar sus rutas públicas', async () => {
  const internal = await import('../addon/index.js');
  const facade = await read('addon/http.js');
  const server = await read('server.js');
  assert.equal(typeof internal.getStreams, 'function');
  assert.ok(Array.isArray(defaults.providers) && defaults.providers.length > 0);
  assert.equal(typeof internalManifest.version, 'string');
  assert.match(facade, /legacy-http\.js/);
  assert.doesNotMatch(server, /legacy-http\.js|handleApiRequest/);
  const architecture = await read('docs/architecture.md');
  assert.match(architecture, /motor interno/i);
  assert.match(architecture, /no tiene rutas públicas/i);
});
