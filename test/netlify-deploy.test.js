import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DEPLOY_ORIGIN,
  injectDeployOrigin,
  injectDeployRevision,
  prepareNetlifyBuild,
  resolveBuildRevision,
  resolveDeployOrigin
} from '../scripts/netlify-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const SHA = 'a'.repeat(40);

test('el build de Netlify genera SHA, versión, metadata estático y marca HTML', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'magnetar-netlify-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(path.join(ROOT, 'public'), path.join(root, 'public'), { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  const previewOrigin = 'https://deploy-preview-113--torrent-pro.netlify.app';
  const metadata = await prepareNetlifyBuild({ rootDir: root, revision: SHA, context: 'deploy-preview', origin: previewOrigin });
  assert.deepEqual(metadata, { revision: SHA, version: '1.2.3', context: 'deploy-preview' });
  const generated = await readFile(path.join(root, 'netlify/functions/generated/deploy-meta.js'), 'utf8');
  assert.match(generated, new RegExp(SHA));
  assert.match(generated, /NETLIFY_DEPLOY_REVISION/);
  assert.match(generated, /MAGNETAR_WEB_VERSION/);
  assert.match(generated, /NETLIFY_CONTEXT = "deploy-preview"/);
  const publicMeta = JSON.parse(await readFile(path.join(root, 'dist/deploy-revision.json'), 'utf8'));
  assert.equal(publicMeta.ok, true);
  assert.equal(publicMeta.version, '1.2.3');
  assert.equal(publicMeta.revision, SHA);
  assert.equal(publicMeta.commit, SHA.slice(0, 7));
  const home = await readFile(path.join(root, 'dist/index.html'), 'utf8');
  assert.match(home, new RegExp(`<meta name="magnetar-deploy-revision" content="${SHA}">`));
  assert.match(home, new RegExp(`<meta property="og:url" content="${previewOrigin}/">`));
  assert.match(home, new RegExp(`<meta property="og:image" content="${previewOrigin}/images/magnetar-og.png">`));
  assert.match(home, new RegExp(`<meta name="twitter:image" content="${previewOrigin}/images/magnetar-og.png">`));
  assert.doesNotMatch(home, /baby-beamup\.club/);
  assert.equal((home.match(/magnetar-deploy-revision/g) || []).length, 1);
  assert.equal(injectDeployRevision(home, SHA).match(/magnetar-deploy-revision/g).length, 1, 'no duplica la marca al rehacer el build');
  await assert.rejects(() => prepareNetlifyBuild({ rootDir: root, revision: '', context: 'production' }), /No se pudo determinar el SHA/);
});

test('la revisión de build acepta COMMIT_REF y rechaza valores arbitrarios', () => {
  assert.equal(resolveBuildRevision({ COMMIT_REF: SHA.toUpperCase() }), SHA);
  assert.equal(resolveBuildRevision({ NETLIFY_DEPLOY_REVISION: SHA.slice(0, 7) }), SHA.slice(0, 7));
  assert.equal(resolveBuildRevision({ COMMIT_REF: 'not-a-sha', NETLIFY_DEPLOY_REVISION: '', GITHUB_SHA: '', GIT_REV: '' }, '/sin/repositorio'), '');
  assert.throws(() => injectDeployRevision('<html><body>sin head</body></html>', SHA), /<\/head>/);
});

test('el build usa el origen HTTPS del deploy en Open Graph y rechaza orígenes inseguros', () => {
  const preview = 'https://deploy-preview-113--torrent-pro.netlify.app';
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: preview, DEPLOY_URL: 'https://other.example.com' }), preview);
  assert.equal(resolveDeployOrigin({ DEPLOY_URL: `${preview}/ruta` }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'http://insecure.example.com' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'https://user:secret@example.com' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'invalid', DEPLOY_URL: preview }), preview);
  assert.equal(resolveDeployOrigin({ URL: 'https://arena' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({
    NETLIFY_LOCAL: 'true',
    DEPLOY_PRIME_URL: 'https://arena/branch--site-name.netlify.app',
    DEPLOY_URL: 'https://0--site-name.netlify.app'
  }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ NETLIFY_LOCAL: 'true', NETLIFY_URL: preview }), preview);
  assert.equal(resolveDeployOrigin({}), DEFAULT_DEPLOY_ORIGIN);
  const html = `<meta property="og:image" content="${DEFAULT_DEPLOY_ORIGIN}/images/magnetar-og.png">`;
  assert.equal(injectDeployOrigin(html, preview), `<meta property="og:image" content="${preview}/images/magnetar-og.png">`);
});

test('la Function Netlify sirve salud con SHA y mantiene las rutas addon en 404', async t => {
  const previousRevision = process.env.NETLIFY_DEPLOY_REVISION;
  const previousVersion = process.env.MAGNETAR_WEB_VERSION;
  process.env.NETLIFY_DEPLOY_REVISION = SHA;
  process.env.MAGNETAR_WEB_VERSION = '0.0.11';
  t.after(() => {
    if (previousRevision === undefined) delete process.env.NETLIFY_DEPLOY_REVISION;
    else process.env.NETLIFY_DEPLOY_REVISION = previousRevision;
    if (previousVersion === undefined) delete process.env.MAGNETAR_WEB_VERSION;
    else process.env.MAGNETAR_WEB_VERSION = previousVersion;
  });
  const { handler } = await import('../netlify/functions/server.js');
  const invoke = async (pathname, method = 'GET') => handler({
    path: pathname,
    httpMethod: method,
    headers: { host: 'torrent-pro.netlify.app', 'x-forwarded-proto': 'https' },
    queryStringParameters: null,
    body: null,
    isBase64Encoded: false
  }, {});
  const health = await invoke('/health');
  assert.equal(health.statusCode, 200);
  const healthBody = JSON.parse(health.body);
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.revision, SHA);
  assert.equal(healthBody.commit, SHA.slice(0, 7));
  assert.equal(health.headers['cache-control'], 'no-store');
  const status = await invoke('/api/status');
  assert.equal(status.statusCode, 200);
  assert.equal(JSON.parse(status.body).revision, SHA);
  for (const pathname of ['/manifest.json', '/configure', '/stream/movie/tt0133093.json', '/api/platforms']) {
    const response = await invoke(pathname);
    assert.equal(response.statusCode, 404, pathname);
    assert.equal(JSON.parse(response.body).code, 'NOT_FOUND', pathname);
    assert.equal(response.headers['cache-control'], 'no-store', pathname);
  }
  const head = await invoke('/manifest.json', 'HEAD');
  assert.equal(head.statusCode, 404);
  assert.equal(head.body, '');
});

test('el workflow verifica Netlify sin volver a desplegar ni reintentar Beamup', async () => {
  const workflow = await read('.github/workflows/netlify-verify.yml');
  assert.match(workflow, /push:\s*\n\s*branches: \[main\]/);
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /node scripts\/live-version\.js "\$WEB_URL"/);
  assert.match(workflow, /node scripts\/deploy-check\.js --strict "\$WEB_URL"/);
  assert.match(workflow, /EXPECTED_COMMIT:/);
  assert.match(workflow, /deploy-preview-/);
  assert.doesNotMatch(workflow, /gh workflow run|git push|BEAMUP|beamup-retry|NETLIFY_AUTH_TOKEN/);
  for (const retired of ['.github/workflows/beamup-deploy.yml', '.github/workflows/beamup-retry.yml']) {
    await assert.rejects(() => read(retired), `${retired} no debe seguir activo`);
  }
  const fanpelis = await read('.github/workflows/fanpelis-latency.yml');
  assert.match(fanpelis, /node scripts\/deploy-check\.js --strict/);
  assert.match(fanpelis, /torrent-pro\.netlify\.app/);
});

test('el preflight offline de Netlify pasa con el artefacto generado', () => {
  const result = spawnSync(process.execPath, ['scripts/deploy-check.js', '--offline'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /web lista para Netlify/);
  assert.match(result.stdout, /la Function monta solamente la entrada pública web/);
});
