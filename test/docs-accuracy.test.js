import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaults, DEFAULT_HLS_PROVIDERS, DEFAULT_LINK_MODE, LINK_MODES, OPEN_MEDIA_PROVIDERS } from '../addon/config.js';
import { FANPELIS_MANIFEST_CONTRACT } from '../addon/fanpelis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const exists = async file => { try { await access(path.join(ROOT, file)); return true; } catch { return false; } };

const DOCS = ['README.md', 'docs/architecture.md', 'docs/deploy.md', 'docs/operations.md', 'docs/reliability.md', 'docs/debrid.md', 'docs/background-music.md', 'docs/beamup-actions.md', 'docs/provider-history.md', 'docs/torrent-provider-audit.md'];

test('la documentación no describe módulos del frontend que no existen', async () => {
  // El README los nombra una vez para decir que NO están; esa frase es la
  // única excepción permitida.
  const ALLOWED_MENTION = /^.*Alcance real del repositorio web.*$/m;
  // reliability.md documenta la corrección: nombra los módulos para decir que
  // no existen. Se permite sólo en esa sección fechada.
  const ALLOWED_SECTION = /^## Revisión de documentación[\s\S]*?(?=^## )/m;
  // La SPA antigua se documentó durante mucho tiempo: si alguien la vuelve a
  // citar como si estuviera en el árbol, esta prueba lo detecta.
  const phantom = [
    'public/js/app.js', 'public/js/router.js', 'public/js/store.js',
    'public/js/providers.js', 'public/js/views/', 'public/js/dialogs.js',
    'public/js/catalog-client.js', 'public/js/embed-controller.js',
    'public/js/ui.js', 'public/js/cinema.js', 'public/js/navigation.js'
  ];
  for (const file of DOCS) {
    const raw = await read(file);
    const text = raw.replace(ALLOWED_MENTION, '').replace(ALLOWED_SECTION, '');
    for (const phantomPath of phantom) {
      assert.equal(text.includes(phantomPath), false, `${file} cita ${phantomPath}, que no existe en public/js`);
    }
  }
  // Y lo que sí existe está descrito.
  const publicJs = (await readdir(path.join(ROOT, 'public/js'))).sort();
  const architecture = await read('docs/architecture.md');
  for (const file of publicJs) {
    // config-*.js se describen agrupados; el resto, por nombre.
    const described = file.startsWith('config-') && file !== 'config-*.js'
      ? /config-\*\.js|js\/config-/
      : new RegExp(file.replace('.', '\\.'));
    assert.match(architecture, described instanceof RegExp ? described : new RegExp(file), `architecture.md no describe public/js/${file}`);
  }
});

test('los enlaces relativos de la documentación apuntan a archivos reales', async () => {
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

test('las cifras y el alcance de la documentación coinciden con el código', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const manifest = await import('../addon/index.js');
  const torrents = defaults.providers.filter(id => !['archive', 'loc', 'nasa', 'europeana'].includes(id)).length;

  // Conteo de proveedores: 83 fuentes directas (incluye Torrentio, Peerflix, TorrentsDB, FreeClaw, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor y Spanish Streams); FanPelis HLS es una excepción separada.
  assert.equal(torrents, 79);
  assert.equal(defaults.providers.length, 83);
  assert.deepEqual(DEFAULT_HLS_PROVIDERS, ['fanpelis']);
  assert.equal(DEFAULT_LINK_MODE, 'both');
  assert.deepEqual(LINK_MODES, ['both', 'torrents', 'hls']);
  assert.deepEqual(OPEN_MEDIA_PROVIDERS, ['archive', 'loc', 'nasa', 'europeana']);
  const readme = await read('README.md');
  assert.match(readme, /79 adaptadores/);
  assert.match(readme, /83 fuentes/);
  assert.match(readme, /FanPelis[^\n]*HLS/i);
  assert.match(readme, /tokens anteriores sin `linkMode` se leen como `both`/);
  for (const docFile of DOCS) {
    assert.doesNotMatch(await read(docFile), /\bVPS\b/i, `${docFile} no debe mencionar VPS`);
  }

  // Versión del manifiesto citada en README y en el smoke HTTP.
  const smoke = await read('scripts/http-smoke.js');
  assert.ok(smoke.includes(`manifest.version, '${manifest.manifest.version}'`), 'el smoke debe comprobar la versión del manifiesto');
  assert.match(readme, new RegExp(`manifiesto \`${manifest.manifest.version.replace(/\./g, '\\.')}\``));

  // Versión del paquete y del lock alineadas con el manifiesto de Stremio.
  assert.equal(pkg.version, manifest.manifest.version);
  const lock = JSON.parse(await read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);

  // El paquete no debe describirse como una web de catálogo con reproductores.
  assert.doesNotMatch(pkg.description, /reproductores externos/i);
});

test('la documentación refleja el contrato verificado de FanPelis y la excepción HLS acotada', async () => {
  const [readme, architecture, history] = await Promise.all([
    read('README.md'), read('docs/architecture.md'), read('docs/provider-history.md')
  ]);
  assert.deepEqual(FANPELIS_MANIFEST_CONTRACT, {
    resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:']
  });
  assert.match(readme, /manifiesto real consultado el 16 de diciembre de 2026/);
  assert.match(readme, /prefijos `tt` y `tmdb:`/);
  assert.match(readme, /MP4\/DASH/);
  assert.match(architecture, /contrato verificado.*`tt`\/`tmdb:`/);
  assert.match(history, /La comprobación en vivo del 16 de diciembre de 2026 confirmó/);
  assert.doesNotMatch(history, /disponibilidad real del manifest no se comprobó/);
});

test('el alcance del repositorio está declarado en el README', async () => {
  const readme = await read('README.md');
  assert.match(readme, /Alcance real del repositorio web/);
  // Negación explícita para no volver a prometer una web que no está.
  assert.match(readme, /no incluye la SPA de catálogo/);
});
