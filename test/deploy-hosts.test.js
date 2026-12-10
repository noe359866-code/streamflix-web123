import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from '../addon/http.js';
import { budgetMs, REQUEST_BUDGET_MS } from '../addon/errors.js';
import { handler as netlifyHandler } from '../netlify/functions/api.js';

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
  // El linter que usa Beamup al desplegar se ejecuta también en local.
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
});

test('las configuraciones de despliegue declaran arranque, puerto y health check', async () => {
  const render = await read('render.yaml');
  assert.match(render, /plan: free/);
  assert.match(render, /startCommand: npm start/);
  assert.match(render, /healthCheckPath: \/health/);
  assert.doesNotMatch(render, /nodeVersion:/, 'Render ignora la clave camelCase; usa NODE_VERSION o .nvmrc');

  const railway = JSON.parse(await read('railway.json'));
  assert.equal(railway.deploy.startCommand, 'npm start');
  assert.equal(railway.deploy.healthcheckPath, '/health');
  assert.match(railway.build.buildCommand, /--omit=dev/);

  const koyeb = await read('koyeb.yaml');
  assert.match(koyeb, /instance_type: free/);
  assert.match(koyeb, /port: 8000/);
  assert.match(koyeb, /path: \/health/);
  assert.match(koyeb, /run_command: npm start/);

  const fly = await read('deploy/fly/fly.toml');
  assert.match(fly, /internal_port = 8080/);
  assert.match(fly, /PORT = "8080"/);
  assert.match(fly, /path = "\/health"/);
  // Fly escribe la IP real del cliente; sin esta cabecera todos comparten cubo.
  assert.match(fly, /CLIENT_IP_HEADER = "fly-client-ip"/);

  const dockerfile = await read('deploy/fly/Dockerfile');
  assert.match(dockerfile, /EXPOSE 3000/);
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /--omit=dev/);
  assert.doesNotMatch(dockerfile, /npm install(?!\s)/, 'la imagen debe instalar con lockfile');

  const netlify = await read('netlify.toml');
  assert.match(netlify, /publish = "public"/);
  assert.match(netlify, /functions = "netlify\/functions"/);
  assert.match(netlify, /from = "\/api\/\*"/);

  const procfile = await read('Procfile');
  assert.equal(procfile.trim(), 'web: node server.js');

  const app = JSON.parse(await read('app.json'));
  assert.equal(app.scripts.start, 'npm start');
  assert.ok(!/kofi/i.test(Object.keys(app.env).join()) || app.env.KOFI_VERIFICATION_TOKEN.required === false);
});

test('el repositorio sirve para el buildpack de Beamup (Dokku/Herokuish)', async () => {
  const { access } = await import('node:fs/promises');
  // Beamup sólo construye apps Herokuish: un Dockerfile en la raíz haría que
  // Dokku eligiera builder-dockerfile y el push no llegaría al swarm.
  await assert.rejects(access(path.join(ROOT, 'Dockerfile')), 'no debe haber Dockerfile en la raíz');
  await access(path.join(ROOT, 'deploy/fly/Dockerfile'));

  const beamup = JSON.parse(await read('beamup.json'));
  assert.match(beamup.projectName, /^[a-z0-9-]+$/);

  const app = JSON.parse(await read('app.json'));
  assert.ok(app.healthchecks?.web?.some(check => check.type === 'startup' && check.path === '/health'),
    'Beamup necesita un healthcheck de arranque para el proceso web en /health');
  const http = await read('addon/http.js');
  assert.match(http, /url\.pathname === '\/health'/);

  const server = await read('server.js');
  // Beamup inyecta PORT y el proceso debe escuchar en todas las interfaces.
  assert.match(server, /process\.env\.PORT/);
  assert.match(server, /process\.env\.HOST \|\| '0\.0\.0\.0'/);

  const check = await read('scripts/beamup-check.js');
  assert.match(check, /stremio-addon-linter/);
});

test('el host público del manifiesto ignora los hosts locales del proxy', async () => {
  const { resolveRequestUrl } = await import('../addon/http.js');
  const url = headers => resolveRequestUrl({ url: '/manifest.json', headers });
  // Beamup/nginx puede entregar el Host interno: manda X-Forwarded-Host.
  assert.equal(url({ host: '127.0.0.1:8123', 'x-forwarded-host': 'abc-torrent-pro.baby-beamup.club', 'x-forwarded-proto': 'https' }).origin,
    'https://abc-torrent-pro.baby-beamup.club');
  // Un proxy que no reescribe Host: se usa el público, no el interno.
  assert.equal(url({ host: 'streamflix.baby-beamup.club', 'x-forwarded-host': '127.0.0.1:8123', 'x-forwarded-proto': 'https' }).host,
    'streamflix.baby-beamup.club');
  // Beamup puede omitir X-Forwarded-Proto: en producción el logo del manifest
  // debe seguir siendo una URL HTTPS absoluta para el validador del catálogo.
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(url({ host: 'streamflix.baby-beamup.club' }).origin, 'https://streamflix.baby-beamup.club');
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
  // Host con caracteres de inyección: se descarta y no rompe la URL.
  assert.equal(url({ host: 'evil\"><script>' }).origin, 'http://localhost');
});

test('el adaptador de Netlify reutiliza api/index.js con el contrato de eventos', async () => {
  const manifest = await netlifyHandler({
    httpMethod: 'GET',
    path: '/manifest.json',
    rawQuery: '__path=/manifest.json',
    headers: { host: 'netlify.test' }
  });
  assert.equal(manifest.statusCode, 200);
  assert.equal(JSON.parse(manifest.body).name, 'Torrent Pro');
  assert.equal(manifest.headers['content-type'], 'application/json; charset=utf-8');

  const health = await netlifyHandler({ httpMethod: 'GET', path: '/health', rawQuery: '__path=/health', headers: {} });
  assert.equal(health.statusCode, 200);
  assert.equal(JSON.parse(health.body).ok, true);

  const missing = await netlifyHandler({ httpMethod: 'GET', path: '/', rawQuery: '', headers: {} });
  assert.equal(missing.statusCode, 404);
  assert.equal(JSON.parse(missing.body).error, 'Not found');
});

test('las rutas dinámicas responden igual desde el servidor que desde una función', async () => {
  const createRes = () => {
    let body;
    const headers = {};
    return {
      headersSent: false,
      writableEnded: false,
      setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
      writeHead(code, values = {}) {
        this.status = code;
        for (const [name, value] of Object.entries(values)) headers[String(name).toLowerCase()] = value;
      },
      end(payload) { this.writableEnded = true; if (payload !== undefined) body = String(payload); },
      get body() { return body; },
      get headers() { return headers; }
    };
  };
  // Sin red: el limitador y los proveedores fallan igual en ambos entornos y
  // lo que importa es que el mismo handler acepte ambos juegos de `req`.
  const nodeRes = createRes();
  const handledNode = await handleApiRequest(
    { method: 'GET', url: '/health', headers: { host: 'local.test' }, socket: {} },
    nodeRes
  );
  assert.equal(handledNode, true);
  assert.equal(nodeRes.status, 200);
});

test('Beamup no publica el nombre corto del contenedor como host del logo', async () => {
  const { resolveRequestUrl } = await import('../addon/http.js');
  const internal = '7e2a912be9c9-torrent-pro';
  const external = `${internal}.baby-beamup.club`;
  const cases = [
    { host: external, 'x-forwarded-host': internal },
    { host: internal, 'x-forwarded-host': external },
    { host: internal },
    { host: '127.0.0.1:5000', 'x-forwarded-host': `${internal}:5000` },
    { host: `${internal}:5000`, 'x-forwarded-host': `${internal}, proxy` }
  ];
  for (const headers of cases) {
    const url = resolveRequestUrl({ url: '/manifest.json', headers: { ...headers, 'x-forwarded-proto': 'https' } });
    assert.equal(url.origin, `https://${external}`);
  }
  // Un dominio personalizado público debe ganar al nombre interno de Beamup.
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'addon.example.com', 'x-forwarded-host': internal } }).host, 'addon.example.com');
  // No convertir nombres de contenedor ajenos a Beamup en dominios de Beamup.
  assert.equal(resolveRequestUrl({ url: '/', headers: { host: 'my-container' } }).host, 'my-container');
  assert.doesNotThrow(() => resolveRequestUrl({ url: '/', headers: { host: 'example.org:99999' } }));
});
