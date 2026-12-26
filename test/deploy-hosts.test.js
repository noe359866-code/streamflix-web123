import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { budgetMs, defaultRequestBudgetMs, REQUEST_BUDGET_MS } from '../addon/errors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');

test('package.json mantiene Node compatible y declara el adaptador de Netlify', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.match(pkg.engines.node, /^>=18\.(1[7-9]|[2-9]\d)/);
  assert.match(pkg.dependencies.undici, /^6\./);
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['ipaddr.js', 'serverless-http', 'undici']);
  assert.match(pkg.dependencies['serverless-http'], /^\^4\./);
  assert.match(pkg.devDependencies.jsdom, /^\^26\./);
  assert.match(pkg.devDependencies['stremio-addon-linter'], /^\^1\./);
  assert.equal(pkg.devDependencies['netlify-cli'], undefined, 'el CLI no debe imponer Node 22 a la matriz de pruebas');
  assert.match(pkg.scripts['netlify:build'], /npx --yes netlify-cli@27\.33\.0 build --offline/);
  assert.equal(pkg.scripts.start, 'node server.js');
  assert.match(pkg.scripts.build, /netlify-build\.js/);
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

test('Netlify declara build, Function y verificación sin credenciales en el repo', async () => {
  const netlify = await read('netlify.toml');
  assert.match(netlify, /command\s*=\s*"npm run build"/);
  assert.match(netlify, /publish\s*=\s*"dist"/);
  assert.match(netlify, /directory\s*=\s*"netlify\/functions"/);
  assert.match(netlify, /from\s*=\s*"\/health"/);
  assert.match(netlify, /from\s*=\s*"\/api\/\*"/);
  assert.doesNotMatch(netlify, /NETLIFY_AUTH_TOKEN|BEAMUP_GH_TOKEN/);
  const fn = await read('netlify/functions/server.js');
  assert.match(fn, /serverless-http/);
  assert.match(fn, /handleWebApiRequest/);
  assert.doesNotMatch(fn, /legacy-http|handleApiRequest/);
  const http = await read('addon/web-http.js');
  assert.match(http, /url\.pathname === '\/health'/);
  const server = await read('server.js');
  assert.match(server, /process\.env\.PORT/);
  assert.match(server, /process\.env\.HOST \|\| '0\.0\.0\.0'/);
  const check = await read('scripts/deploy-check.js');
  assert.match(check, /addon\/web-http\.js/);
  assert.doesNotMatch(check, /stremio-addon-linter|localBaseManifest/);
  for (const retired of ['Procfile', 'CHECKS', 'app.json', 'beamup.json']) {
    await assert.rejects(() => access(path.join(ROOT, retired)), `${retired} es configuración del antiguo host`);
  }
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

test('el motor interno conserva la compatibilidad de hosts Beamup sin montarlos en Netlify', async () => {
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
