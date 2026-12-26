import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { budgetMs, defaultRequestBudgetMs, REQUEST_BUDGET_MS } from '../addon/errors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');

test('package.json declara un rango de Node que cubre los planes gratuitos', async () => {
  const pkg = JSON.parse(await read('package.json'));
  // Node 18 es el mínimo real de los hosts gratuitos; subirlo rompería algunos.
  assert.match(pkg.engines.node, /^>=18\.(1[7-9]|[2-9]\d)/);
  // undici 7 exige Node 20.18+ y no importa en 18: debe quedarse en la 6.x.
  assert.match(pkg.dependencies.undici, /^6\./);
  // Sin dependencias de producción más allá del transporte y la validación de IP.
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['ipaddr.js', 'undici']);
  // jsdom solo de desarrollo, y en una línea que acepte Node 18.
  assert.match(pkg.devDependencies.jsdom, /^\^26\./);
  // El linter se conserva sólo para pruebas del motor interno, no para desplegar la web.
  assert.match(pkg.devDependencies['stremio-addon-linter'], /^\^1\./);
  assert.equal(pkg.scripts.start, 'node server.js');
});

test('addon/compat.js rellena lo que falta en Node 18 y expone el transporte pinneado', async () => {
  const compat = await import('../addon/compat.js');
  assert.equal(typeof compat.runtimeFetch, 'function');
  assert.equal(typeof compat.isLiveFetcher, 'function');
  // El fetch global de Node 18/20 ignora el dispatcher: el transporte propio no.
  assert.notEqual(compat.runtimeFetch, globalThis.fetch);
  assert.ok(compat.isLiveFetcher(compat.runtimeFetch));
  assert.ok(compat.isLiveFetcher(globalThis.fetch));
  assert.equal(compat.isLiveFetcher(async () => new Response('')), false);
  // Los globals deben existir al importar, incluso en Node 18.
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

test('Beamup declara el proceso web sin credenciales de plataformas de apoyo', async () => {
  const procfile = await read('Procfile');
  assert.equal(procfile.trim(), 'web: node server.js');

  const app = JSON.parse(await read('app.json'));
  assert.equal(app.scripts.start, 'npm start');
  assert.doesNotMatch(Object.keys(app.env || {}).join(','), /kofi|discord|donation/i);
});

test('el repositorio sirve para el buildpack de Beamup (Dokku/Herokuish)', async () => {
  const { access } = await import('node:fs/promises');
  // Beamup sólo construye apps Herokuish: un Dockerfile en la raíz haría que
  // Dokku eligiera builder-dockerfile y el push no llegaría al swarm.
  await assert.rejects(access(path.join(ROOT, 'Dockerfile')), 'no debe haber Dockerfile en la raíz');

  const beamup = JSON.parse(await read('beamup.json'));
  assert.match(beamup.projectName, /^[a-z0-9-]+$/);

  const app = JSON.parse(await read('app.json'));
  assert.ok(app.healthchecks?.web?.some(check => check.type === 'startup' && check.path === '/health'),
    'Beamup necesita un healthcheck de arranque para el proceso web en /health');
  const http = await read('addon/web-http.js');
  assert.match(http, /url\.pathname === '\/health'/);

  const server = await read('server.js');
  // Beamup inyecta PORT y el proceso debe escuchar en todas las interfaces.
  assert.match(server, /process\.env\.PORT/);
  assert.match(server, /process\.env\.HOST \|\| '0\.0\.0\.0'/);
  assert.match(server, /server\.keepAliveTimeout\s*=\s*65_000/);
  assert.match(server, /server\.headersTimeout\s*=\s*66_000/);

  const checks = await read('CHECKS');
  assert.match(checks, /^\/health\s+"ok":true$/m);
  // Dokku ≥0.31 sólo aplica app.json: la ventana debe tolerar un host lento.
  const startup = app.healthchecks.web.find(check => check.type === 'startup' && check.path === '/health');
  assert.equal(startup.content, '"ok":true');
  assert.ok(startup.attempts * (startup.wait + startup.timeout) >= 60, 'ventana del healthcheck de arranque < 60 s');

  const check = await read('scripts/beamup-check.js');
  assert.match(check, /addon\/web-http\.js/);
  assert.doesNotMatch(check, /stremio-addon-linter|localBaseManifest/);
});

test('el host público de la web ignora los hosts locales del proxy', async () => {
  const { resolveRequestUrl } = await import('../addon/http.js');
  const url = headers => resolveRequestUrl({ url: '/api/status', headers });
  // Beamup/nginx puede entregar el Host interno: manda X-Forwarded-Host.
  assert.equal(url({ host: '127.0.0.1:8123', 'x-forwarded-host': 'abc-magnetar.baby-beamup.club', 'x-forwarded-proto': 'https' }).origin,
    'https://abc-magnetar.baby-beamup.club');
  // Un proxy que no reescribe Host: se usa el público, no el interno.
  assert.equal(url({ host: 'magnetar.baby-beamup.club', 'x-forwarded-host': '127.0.0.1:8123', 'x-forwarded-proto': 'https' }).host,
    'magnetar.baby-beamup.club');
  // Beamup puede omitir X-Forwarded-Proto: en producción la URL pública
  // debe seguir siendo HTTPS aunque el proxy omita la cabecera.
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(url({ host: 'magnetar.baby-beamup.club' }).origin, 'https://magnetar.baby-beamup.club');
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
  // Host con caracteres de inyección: se descarta y no rompe la URL.
  assert.equal(url({ host: 'evil\"><script>' }).origin, 'http://localhost');
});

test('Beamup no publica el nombre corto del contenedor como host público', async () => {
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
  // Un dominio personalizado público debe ganar al nombre interno de Beamup.
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'addon.example.com', 'x-forwarded-host': internal } }).host, 'addon.example.com');
  // No convertir nombres de contenedor ajenos a Beamup en dominios de Beamup.
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'my-container' } }).host, 'my-container');
  assert.doesNotThrow(() => resolveRequestUrl({ url: '/', headers: { host: 'example.org:99999' } }));
});
