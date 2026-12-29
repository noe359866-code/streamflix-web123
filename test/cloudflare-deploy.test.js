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
  resolveBuildRevision,
  resolveDeployOrigin
} from '../scripts/netlify-build.js';
import { prepareCloudflareBuild } from '../scripts/cloudflare-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const SHA = 'a'.repeat(40);

test('el build de Cloudflare genera SHA, versión, metadata estático y marca HTML', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'magnetar-cf-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(path.join(ROOT, 'public'), path.join(root, 'public'), { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  const workerOrigin = 'https://www.torrent-pro.top';
  const metadata = await prepareCloudflareBuild({ rootDir: root, revision: SHA, origin: workerOrigin });
  assert.deepEqual(metadata, { revision: SHA, version: '1.2.3', origin: workerOrigin });
  const generated = await readFile(path.join(root, 'worker/generated/deploy-meta.js'), 'utf8');
  assert.match(generated, new RegExp(SHA));
  assert.match(generated, /CF_DEPLOY_REVISION/);
  assert.match(generated, /MAGNETAR_WEB_VERSION/);
  // deploy-revision.json y los HTML se sirven dinámicamente: el assets layer
  // reemplazaba sus cabeceras en las rutas que coincidían con un archivo.
  assert.equal(await readFile(path.join(root, 'dist/deploy-revision.json'), 'utf8').then(() => true, () => false), false, 'deploy-revision.json se sirve dinámicamente');
  assert.equal(await readFile(path.join(root, 'dist/index.html'), 'utf8').then(() => true, () => false), false, 'los HTML no se publican como assets');
  const pagesSource = await readFile(path.join(root, 'worker/generated/pages.js'), 'utf8');
  const pages = JSON.parse(pagesSource.match(/export const PAGES = (\{[\s\S]*\});/)[1]);
  const home = pages['/index.html'];
  assert.match(home, new RegExp(`<meta name="magnetar-deploy-revision" content="${SHA}">`));
  assert.match(home, new RegExp(`<meta property="og:url" content="${workerOrigin}/">`));
  assert.match(home, new RegExp(`<meta property="og:image" content="${workerOrigin}/images/torrent-pro-og.png">`));
  assert.match(home, new RegExp(`<meta name="twitter:image" content="${workerOrigin}/images/torrent-pro-og.png">`));
  assert.doesNotMatch(home, /baby-beamup\.club/);
  assert.equal((home.match(/magnetar-deploy-revision/g) || []).length, 1);
  assert.equal(injectDeployRevision(home, SHA).match(/magnetar-deploy-revision/g).length, 1, 'no duplica la marca al rehacer el build');
  const generatedModule = await readFile(path.join(root, 'worker/generated/deploy-meta.js'), 'utf8');
  assert.match(generatedModule, new RegExp(SHA));
  assert.match(generatedModule, /CF_DEPLOY_REVISION/);
  assert.match(generatedModule, /MAGNETAR_WEB_VERSION/);
  await assert.rejects(() => prepareCloudflareBuild({ rootDir: root, revision: '', origin: workerOrigin }), /No se pudo determinar el SHA/);
});

test('la revisión de build acepta COMMIT_REF y rechaza valores arbitrarios', () => {
  assert.equal(resolveBuildRevision({ COMMIT_REF: SHA.toUpperCase() }), SHA);
  assert.equal(resolveBuildRevision({ NETLIFY_DEPLOY_REVISION: SHA.slice(0, 7) }), SHA.slice(0, 7));
  assert.equal(resolveBuildRevision({ COMMIT_REF: 'not-a-sha', NETLIFY_DEPLOY_REVISION: '', GITHUB_SHA: '', GIT_REV: '' }, '/sin/repositorio'), '');
  assert.throws(() => injectDeployRevision('<html><body>sin head</body></html>', SHA), /<\/head>/);
});

test('el build usa el origen HTTPS del Worker en Open Graph y rechaza orígenes inseguros', () => {
  const workerOrigin = 'https://www.torrent-pro.top';
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: workerOrigin, DEPLOY_URL: 'https://other.example.com' }), workerOrigin);
  assert.equal(resolveDeployOrigin({ DEPLOY_URL: `${workerOrigin}/ruta` }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'http://insecure.example.com' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'https://user:secret@example.com' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({ DEPLOY_PRIME_URL: 'invalid', DEPLOY_URL: workerOrigin }), workerOrigin);
  assert.equal(resolveDeployOrigin({ URL: 'https://arena' }), DEFAULT_DEPLOY_ORIGIN);
  assert.equal(resolveDeployOrigin({}), DEFAULT_DEPLOY_ORIGIN);
  const html = `<meta property="og:image" content="${DEFAULT_DEPLOY_ORIGIN}/images/torrent-pro-og.png">`;
  assert.equal(injectDeployOrigin(html, workerOrigin), `<meta property="og:image" content="${workerOrigin}/images/torrent-pro-og.png">`);
});

test('el Worker sirve salud con SHA y mantiene las rutas addon en 404', async t => {
  const previousRevision = process.env.CF_DEPLOY_REVISION;
  const previousVersion = process.env.MAGNETAR_WEB_VERSION;
  process.env.CF_DEPLOY_REVISION = SHA;
  process.env.MAGNETAR_WEB_VERSION = '0.0.11';
  t.after(() => {
    if (previousRevision === undefined) delete process.env.CF_DEPLOY_REVISION;
    else process.env.CF_DEPLOY_REVISION = previousRevision;
    if (previousVersion === undefined) delete process.env.MAGNETAR_WEB_VERSION;
    else process.env.MAGNETAR_WEB_VERSION = previousVersion;
  });
  const { createCloudflareHandler } = await import('../worker/index.js');
  // Assets simulados: nada del sitio existe, así que solo las rutas dinámicas
  // (API, retiradas, 404) se gestionan aquí.
  const assetsFetch = async () => new Response('Not found', { status: 404 });
  const handler = createCloudflareHandler({ assetsFetch });
  const invoke = async (pathname, method = 'GET') => handler(new Request(new URL(pathname, 'https://www.torrent-pro.top'), { method }), {});
  const health = await invoke('/health');
  assert.equal(health.status, 200);
  const healthBody = JSON.parse(await health.text());
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.version, '0.0.11');
  assert.equal(healthBody.revision, SHA);
  assert.equal(healthBody.commit, SHA.slice(0, 7));
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.ok(health.headers.get('x-request-id'), 'la respuesta lleva un X-Request-Id');
  assert.match(health.headers.get('content-security-policy'), /connect-src 'self'/);
  const status = await invoke('/api/status');
  assert.equal(status.status, 200);
  const statusBody = JSON.parse(await status.text());
  assert.equal(statusBody.revision, SHA);
  // El nombre del servicio es el mismo en /api/status y en deploy-revision.json.
  assert.equal(statusBody.service, 'torrent-pro');
  const metadata = await invoke('/deploy-revision.json');
  assert.equal(JSON.parse(await metadata.text()).service, 'torrent-pro');
  // El arranque se lee en la primera petición: en Workers el ámbito global
  // devolvía 0 y /api/status publicaba 1970-01-01 con uptime imposible.
  assert.ok(statusBody.startedAtMs > Date.UTC(2024, 0, 1), `startedAtMs real: ${statusBody.startedAtMs}`);
  assert.equal(statusBody.uptimeSeconds, Math.floor((statusBody.nowMs - statusBody.startedAtMs) / 1000));
  assert.ok(statusBody.uptimeSeconds < 86400, 'la antigüedad no puede ser de años');
  for (const pathname of ['/manifest.json', '/configure', '/stream/movie/tt0133093.json', '/api/platforms']) {
    const response = await invoke(pathname);
    assert.equal(response.status, 404, pathname);
    assert.equal(JSON.parse(await response.text()).code, 'NOT_FOUND', pathname);
    assert.equal(response.headers.get('cache-control'), 'no-store', pathname);
  }
  const head = await invoke('/manifest.json', 'HEAD');
  assert.equal(head.status, 404);
  assert.equal(await head.text(), '');
  // Ruta desconocida de la web: 404 real, nunca la portada con 200.
  const missing = await invoke('/esta-ruta-no-existe');
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');
});

test('el workflow verifica Cloudflare sin volver a desplegar ni reintentar Beamup', async () => {
  const workflow = await read('.github/workflows/cloudflare-verify.yml');
  assert.match(workflow, /push:\s*\n\s*branches: \[main\]/);
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /node scripts\/live-version\.js "\$WEB_URL"/);
  assert.match(workflow, /node scripts\/deploy-check\.js --strict "\$WEB_URL"/);
  assert.match(workflow, /EXPECTED_COMMIT:/);
  // En PRs no se espera ninguna preview: se construye el artefacto y se
  // simula el despliegue. La URL de preview real la publica Cloudflare.
  assert.match(workflow, /build-check:/);
  assert.match(workflow, /npm run cf:build/);
  assert.match(workflow, /npx wrangler deploy --dry-run/);
  assert.doesNotMatch(workflow, /format\('https:\/\/deploy-preview-/, 'el patrón deploy-preview-…workers.dev es de Pages y aquí no existe');
  assert.doesNotMatch(workflow, /CLOUDFLARE_ACCOUNT_ID/);
  assert.doesNotMatch(workflow, /gh workflow run|git push|BEAMUP|beamup-retry|NETLIFY_AUTH_TOKEN|CLOUDFLARE_API_TOKEN/);
  for (const retired of ['.github/workflows/beamup-deploy.yml', '.github/workflows/beamup-retry.yml', '.github/workflows/netlify-verify.yml']) {
    await assert.rejects(() => read(retired), `${retired} no debe seguir activo`);
  }
  const fanpelis = await read('.github/workflows/fanpelis-latency.yml');
  assert.match(fanpelis, /node scripts\/deploy-check\.js --strict/);
  assert.match(fanpelis, /torrent-pro\.top/);
});

test('el preflight offline de Cloudflare pasa con el artefacto generado', () => {
  const result = spawnSync(process.execPath, ['scripts/deploy-check.js', '--offline'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /web lista para Cloudflare Workers/);
  assert.match(result.stdout, /el Worker monta solamente la entrada pública web/);
});
