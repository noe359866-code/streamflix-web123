import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deployRevisionFields, readDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';
import { WEB_VERSION } from '../addon/web-version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED = 'd45ac8c108b30eba6592cdfffa7aeb0e7712798f';
const OTHER = '408122f2992a1a74e0505c60b8c03d03369b8279';
const runScript = (args, env = {}) => new Promise(resolve => {
  const child = spawn(process.execPath, ['scripts/live-version.js', ...args], {
    cwd: ROOT,
    env: { ...process.env, EXPECTED_COMMIT: '', NETLIFY_URL: '', WEB_URL: '', ...env }
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  child.on('close', status => resolve({ status, stdout: output }));
});

async function mockNetlify(t, state = {}) {
  const current = {
    healthRevision: EXPECTED,
    statusRevision: EXPECTED,
    staticRevision: EXPECTED,
    homeRevision: EXPECTED,
    homeOrigin: '',
    homeExtra: '',
    version: WEB_VERSION,
    ...state
  };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://local').pathname;
    if (pathname === '/health') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, version: current.version, revision: current.healthRevision || null }));
      return;
    }
    if (pathname === '/api/status') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, version: current.version, revision: current.statusRevision || null, commit: current.statusRevision ? current.statusRevision.slice(0, 7) : null }));
      return;
    }
    if (pathname === '/deploy-revision.json') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, version: current.version, revision: current.staticRevision || null }));
      return;
    }
    if (pathname === '/') {
      res.setHeader('content-type', 'text/html');
      const socialImage = `${current.homeOrigin}/images/torrent-pro-og.png`;
      res.end(`<!doctype html><html><head><meta name="magnetar-deploy-revision" content="${current.homeRevision}"><meta property="og:url" content="${current.homeOrigin}/"><meta property="og:image" content="${socialImage}"><meta name="twitter:image" content="${socialImage}">${current.homeExtra}</head><body><form id="ts-form"></form><p>Filtros opcionales</p></body></html>`);
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  current.homeOrigin = origin;
  return { origin, state: current };
}

test('GIT_REV y la identidad generada por Netlify conservan SHA corto y completo', () => {
  assert.equal(readDeployRevision({ GIT_REV: EXPECTED, NETLIFY_DEPLOY_REVISION: OTHER }), EXPECTED);
  assert.equal(readDeployRevision({ NETLIFY_DEPLOY_REVISION: EXPECTED, COMMIT_REF: OTHER }), EXPECTED);
  assert.equal(readDeployRevision({ COMMIT_REF: EXPECTED }), EXPECTED);
  assert.deepEqual(deployRevisionFields({ NETLIFY_DEPLOY_REVISION: EXPECTED }), { commit: EXPECTED.slice(0, 7), revision: EXPECTED });
  assert.deepEqual(deployRevisionFields({ COMMIT_REF: 'no-es-un-sha' }), { commit: null, revision: null });
  assert.equal(sameDeployRevision(EXPECTED.slice(0, 7), EXPECTED), true);
  assert.equal(sameDeployRevision(OTHER, EXPECTED), false);
  assert.equal(sameDeployRevision('', EXPECTED), false);
});

test('live-version distingue al día, atrasada y sin dato', async t => {
  const { origin } = await mockNetlify(t);
  const alDia = await runScript([origin]);
  assert.equal(alDia.status, 0, alDia.stdout);
  assert.match(alDia.stdout, /behind=no/);
  const atrasada = await runScript([origin, '--expect', '0.0.1']);
  assert.equal(atrasada.status, 10, atrasada.stdout);
  assert.match(atrasada.stdout, /behind=sí/);
  const sinDato = await runScript(['http://127.0.0.1:1']);
  assert.equal(sinDato.status, 20, sinDato.stdout);
  assert.match(sinDato.stdout, /no se pudo leer \/health/);
  const silencioso = await runScript([origin, '--quiet']);
  assert.equal(silencioso.status, 0);
  assert.equal(silencioso.stdout.trim(), '');
});

test('live-version exige SHA en Function, metadata estático y portada aunque la versión coincida', async t => {
  const { origin, state } = await mockNetlify(t);
  const run = () => runScript([origin, '--expect-commit', EXPECTED]);
  const alDia = await run();
  assert.equal(alDia.status, 0, alDia.stdout);
  assert.match(alDia.stdout, /estática=d45ac8c108b30eba6592cdfffa7aeb0e7712798f/);
  assert.match(alDia.stdout, /portada=d45ac8c108b30eba6592cdfffa7aeb0e7712798f/);

  state.healthRevision = OTHER;
  state.statusRevision = OTHER;
  const distinta = await run();
  assert.equal(distinta.status, 10, distinta.stdout);
  assert.match(distinta.stdout, /behind=sí/);

  state.healthRevision = EXPECTED;
  state.statusRevision = EXPECTED;
  state.staticRevision = OTHER;
  const estáticaVieja = await run();
  assert.equal(estáticaVieja.status, 10, estáticaVieja.stdout);

  state.staticRevision = EXPECTED;
  state.homeRevision = OTHER;
  const portadaVieja = await run();
  assert.equal(portadaVieja.status, 10, portadaVieja.stdout);

  state.homeRevision = EXPECTED;
  state.homeExtra = '<meta property="og:image" content="https://old-magnetar.baby-beamup.club/images/torrent-pro-og.png">';
  const hostAntiguo = await run();
  assert.equal(hostAntiguo.status, 10, hostAntiguo.stdout);
  assert.match(hostAntiguo.stdout, /antiguo host Beamup/);
  state.homeExtra = '';

  state.homeOrigin = 'https://otro-origen.example.com';
  const originIncorrecto = await run();
  assert.equal(originIncorrecto.status, 10, originIncorrecto.stdout);
  assert.match(originIncorrecto.stdout, /Open Graph\/Twitter/);
  state.homeOrigin = origin;

  state.healthRevision = '';
  state.statusRevision = EXPECTED.slice(0, 7);
  const respaldoCorto = await run();
  assert.equal(respaldoCorto.status, 0, respaldoCorto.stdout);

  state.statusRevision = '';
  const sinIdentidad = await run();
  assert.equal(sinIdentidad.status, 10, sinIdentidad.stdout);
  assert.match(sinIdentidad.stdout, /commit=desconocido/);

  const porEntorno = await runScript([origin], { EXPECTED_COMMIT: EXPECTED });
  assert.equal(porEntorno.status, 10, 'sin SHA en health/status no se acepta por variable de entorno');
  const invalido = await runScript([origin, '--expect-commit', 'no-es-sha']);
  assert.equal(invalido.status, 20, invalido.stdout);
});

test('el validador estricto comprueba metadata, HTML y DMCA además de health', async () => {
  const { readFile } = await import('node:fs/promises');
  const check = await readFile(path.join(ROOT, 'scripts/deploy-check.js'), 'utf8');
  assert.match(check, /deploy-revision\.json/);
  assert.match(check, /magnetar-deploy-revision/);
  assert.match(check, /No almacenamos archivos de vídeo, torrents ni contenido multimedia/);
  assert.match(check, /sameDeployRevision/);
  assert.match(check, /baby-beamup\\\.club/);
  assert.match(check, /--strict/);
  // Anti-deriva: el marcador que live-version exige en la portada debe ser
  // el texto actual de public/index.html. Con el texto viejo («Filtro de
  // idioma fijo y estricto») la sonda rechazaba cada despliegue correcto
  // y el job de verificación quedaba siempre en rojo tras 15 minutos.
  const liveVersion = await readFile(path.join(ROOT, 'scripts/live-version.js'), 'utf8');
  const homeSource = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.ok(homeSource.includes('Filtros opcionales'), 'la portada real anuncia los filtros opcionales');
  assert.ok(liveVersion.includes('Filtros opcionales'), 'live-version espera el texto actual de la portada');
  assert.doesNotMatch(liveVersion, /Filtro de idioma fijo y estricto/);
  assert.doesNotMatch(check, /beamup-live-version|BEAMUP_GH_TOKEN|git push/);
});
