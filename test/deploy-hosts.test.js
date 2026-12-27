import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { budgetMs, defaultRequestBudgetMs, REQUEST_BUDGET_MS } from '../addon/errors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');

test('package.json mantiene Node compatible y declara el adaptador de Cloudflare', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.match(pkg.engines.node, /^>=18\.(1[7-9]|[2-9]\d)/);
  assert.match(pkg.dependencies.undici, /^6\./);
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['ipaddr.js', 'undici'], 'el Worker usa el fetch de la plataforma: sin adaptadores HTTP de Node');
  assert.equal(pkg.dependencies['serverless-http'], undefined, 'serverless-http era del adaptador Netlify, retirado');
  assert.match(pkg.devDependencies.jsdom, /^\^26\./);
  assert.match(pkg.devDependencies['stremio-addon-linter'], /^\^1\./);
  assert.equal(pkg.devDependencies['netlify-cli'], undefined, 'el CLI no debe imponer Node 22 a la matriz de pruebas');
  assert.match(pkg.scripts['cf:build'], /cloudflare-build\.js/);
  assert.match(pkg.scripts['cf:deploy'], /npx wrangler deploy/);
  assert.match(pkg.devDependencies.wrangler, /^\d+\.\d+\.\d+$/, 'wrangler fijado exacto: Workers Builds usa la versión de package.json');
  assert.equal(pkg.scripts.start, 'node server.js');
  assert.match(pkg.scripts.build, /cloudflare-build\.js/, 'build genera el artefacto del Worker, seguro ante el Build command del dashboard');
  assert.match(pkg.scripts['build:full'], /netlify-build\.js/, 'build:full conserva la pipeline completa');
});

test('addon/compat.js rellena lo que falta en Node 18 y expone el transporte pinneado', async () => {
  const compat = await import('../addon/compat.js');
  assert.equal(typeof compat.runtimeFetch, 'function');
  assert.equal(typeof compat.isLiveFetcher, 'function');
  assert.notEqual(compat.runtimeFetch, globalThis.fetch);
  assert.ok(compat.isLiveFetcher(compat.runtimeFetch));
  assert.ok(compat.isLiveFetcher(globalThis.fetch));
  assert.equal(compat.isLiveFetcher(async () => new Response('')), false);
  assert.equal(typeof globalThis.File, 'function');
  assert.equal(typeof AbortSignal.any, 'function');
  const signals = AbortSignal.any([new AbortController().signal]);
  assert.equal(signals.aborted, false);
  const aborted = new AbortController();
  aborted.abort(new Error('x'));
  assert.equal(AbortSignal.any([aborted.signal]).aborted, true);
  assert.equal(compat.runtime.hasFile, true);
  assert.equal(compat.runtime.hasAbortSignalAny, true);
});

test('el presupuesto por petición acota los deadlines internos', () => {
  assert.ok(REQUEST_BUDGET_MS >= 1_000 && REQUEST_BUDGET_MS <= 120_000);
  assert.equal(budgetMs(40_000), Math.min(40_000, REQUEST_BUDGET_MS));
  assert.equal(budgetMs(500), Math.min(500, REQUEST_BUDGET_MS));
  assert.equal(budgetMs(undefined), REQUEST_BUDGET_MS);
  assert.equal(defaultRequestBudgetMs({}), 24_000);
  assert.equal(defaultRequestBudgetMs({ REQUEST_BUDGET_MS: '9000' }), 9_000);
  assert.equal(defaultRequestBudgetMs({ REQUEST_BUDGET_MS: 'invalid' }), 24_000);
  assert.equal(defaultRequestBudgetMs({ REQUEST_BUDGET_MS: '' }), 24_000);
  assert.equal(defaultRequestBudgetMs({ REQUEST_BUDGET_MS: '50' }), 1_000);
  assert.equal(defaultRequestBudgetMs({ REQUEST_BUDGET_MS: '999999' }), 120_000);
});

test('Cloudflare Workers declara handler, assets y verificación sin credenciales en el repo', async () => {
  const wrangler = await read('wrangler.toml');
  assert.match(wrangler, /main\s*=\s*"worker\/index\.js"/);
  assert.match(wrangler, /directory\s*=\s*"\.\/dist"/);
  assert.match(wrangler, /binding\s*=\s*"ASSETS"/);
  assert.match(wrangler, /run_worker_first\s*=\s*true/, 'sin esto los assets se sirven sin Worker y sin sus cabeceras');
  assert.match(wrangler, /keep_vars\s*=\s*true/, 'los deploys de Git no deben borrar las variables del dashboard');
  assert.match(wrangler, /\[build\][\s\S]*?command\s*=\s*"npm run cf:build"/);
  assert.doesNotMatch(wrangler, /CLOUDFLARE_API_TOKEN|NETLIFY_AUTH_TOKEN|BEAMUP_GH_TOKEN/);
  const worker = await read('worker/index.js');
  assert.match(worker, /createCloudflareHandler/);
  assert.match(worker, /handleWebApiRequest/);
  assert.match(worker, /ASSETS/);
  assert.match(worker, /node-shim\.js/);
  const shim = await read('worker/node-shim.js');
  assert.match(shim, /cf-connecting-ip/i);
  const http = await read('addon/web-http.js');
  assert.match(http, /url\.pathname === '\/health'/);
  const server = await read('server.js');
  assert.match(server, /process\.env\.PORT/);
  assert.match(server, /process\.env\.HOST \|\| '0\.0\.0\.0'/);
  const check = await read('scripts/deploy-check.js');
  assert.match(check, /addon\/web-http\.js/);
  assert.doesNotMatch(check, /stremio-addon-linter|localBaseManifest/);
  for (const retired of ['Procfile', 'CHECKS', 'app.json', 'beamup.json', 'netlify.toml']) {
    await assert.rejects(() => access(path.join(ROOT, retired)), `${retired} es configuración del antiguo host Netlify`);
  }
  await assert.rejects(() => access(path.join(ROOT, 'netlify/functions/server.js')), 'la Function de Netlify fue reemplazado por el Worker');
});

test('el host público de la web ignora los hosts locales del proxy', async () => {
  const { resolveRequestUrl } = await import('../addon/http.js');
  const url = headers => resolveRequestUrl({ url: '/api/status', headers });
  assert.equal(url({ host: '127.0.0.1:8123', 'x-forwarded-host': 'abc-magnetar.baby-beamup.club', 'x-forwarded-proto': 'https' }).origin,
    'https://abc-magnetar.baby-beamup.club');
  assert.equal(url({ host: 'magnetar.baby-beamup.club', 'x-forwarded-host': '127.0.0.1:8123', 'x-forwarded-proto': 'https' }).host,
    'magnetar.baby-beamup.club');
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(url({ host: 'magnetar.baby-beamup.club' }).origin, 'https://magnetar.baby-beamup.club');
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
  assert.equal(url({ host: 'evil\"><script>' }).origin, 'http://localhost');
});

test('el motor interno conserva la compatibilidad de hosts Beamup sin montarlos en la entrada pública', async () => {
  const { resolveRequestUrl } = await import('../addon/http.js');
  const internal = '7e2a912be9c9-magnetar';
  const external = `${internal}.baby-beamup.club`;
  const cases = [
    { host: external, 'x-forwarded-host': internal },
    { host: internal, 'x-forwarded-host': external },
    { host: internal },
    { host: '127.0.0.1:5000', 'x-forwarded-host': `${internal}:5000` },
    { host: `${internal}:5000`, 'x-forwarded-host': `${internal}, proxy` }
  ];
  for (const headers of cases) {
    const url = resolveRequestUrl({ url: '/api/status', headers: { ...headers, 'x-forwarded-proto': 'https' } });
    assert.equal(url.origin, `https://${external}`);
  }
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'addon.example.com', 'x-forwarded-host': internal } }).host, 'addon.example.com');
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'my-container' } }).host, 'my-container');
  assert.doesNotThrow(() => resolveRequestUrl({ url: '/', headers: { host: 'example.org:99999' } }));
});
