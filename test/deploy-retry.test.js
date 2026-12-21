import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleRequest } from '../server.js';
import { manifest as baseManifest } from '../addon/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
// `spawn` async, no `spawnSync`: el servidor de prueba vive en este proceso y
// un spawn bloqueante dejaría al hijo sin respuesta (espera circular).
const runNodeScript = (script, args, env = {}) => new Promise(resolve => {
  const child = spawn(process.execPath, [script, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env }
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  child.on('close', status => resolve({ status, stdout: output }));
});
const runScript = (args, env = {}) => runNodeScript('scripts/beamup-live-version.js', args, env);

test('beamup-live-version distingue "al día", "atrasada" y "sin dato"', async t => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  // La instancia local sirve la versión del repositorio: nada pendiente.
  const alDia = await runScript([origin]);
  assert.equal(alDia.status, 0, alDia.stdout + alDia.stderr);
  assert.match(alDia.stdout, /behind=no/);

  // Simula la instancia que se quedó en una versión anterior: eso es 10, no un error.
  const atrasada = await runScript([origin, '--expect', '0.0.1']);
  assert.equal(atrasada.status, 10, atrasada.stdout + atrasada.stderr);
  assert.match(atrasada.stdout, /behind=sí/);
  assert.match(atrasada.stdout, /en vivo=\d+\.\d+\.\d+ esperada=0\.0\.1/);

  // Sin poder leer /health (host caído) el estado es desconocido: 20, nunca "atrasada".
  const sinDato = await runScript(['http://127.0.0.1:1']);
  assert.equal(sinDato.status, 20, sinDato.stdout + sinDato.stderr);
  assert.match(sinDato.stdout, /no se pudo leer \/health/);

  // --quiet sólo deja el código de salida para los scripts de CI.
  const silencioso = await runScript([origin, '--quiet']);
  assert.equal(silencioso.status, 0);
  assert.equal(silencioso.stdout.trim(), '');
});

test('el despliegue comprueba la versión servida y guarda la salida del push', async () => {
  const workflow = await read('.github/workflows/beamup-deploy.yml');

  // Espera a que /health informe de la versión del commit antes de dar el push por bueno.
  assert.match(workflow, /node scripts\/beamup-live-version\.js "\$ADDON_URL"/);
  assert.match(workflow, /for intento in \$\(seq 1 30\)/);
  assert.match(workflow, /node scripts\/beamup-check\.js --strict "\$ADDON_URL"/);
  assert.match(workflow, /no sirve la versión de este commit tras 5 minutos/);

  // Un rechazo posterior al build no se reintenta con otro build completo.
  assert.match(workflow, /pre-receive hook declined\|ENOSPC\|no space left on device\|beamup-sync-swarm/);
  assert.match(workflow, /no se reintenta, el resultado sería el mismo/);

  // El propio despliegue pide el reintento si falla: no depende de que GitHub
  // entregue el evento `workflow_run` (que se saltó el primer intento real).
  assert.match(workflow, /actions: write/);
  assert.match(workflow, /- name: Pedir el reintento automático\s*\n\s*if: failure\(\)/);
  assert.match(workflow, /gh workflow run beamup-retry\.yml --ref main/);

  // La salida del push queda como artefacto del run para poder diagnosticar.
  assert.match(workflow, /uses: actions\/upload-artifact@v4/);
  assert.match(workflow, /beamup-push-\$\{\{ github\.run_id \}\}/);
  assert.match(workflow, /tail -n 80 "\$ultimo"/);
});

test('el reintento automático sólo relanza cuando la instancia está atrasada', async () => {
  const retry = await read('.github/workflows/beamup-retry.yml');
  // Tres disparadores: reacción al fallo del despliegue, red de seguridad por
  // tiempo (los `schedule` de GitHub se retrasan con carga) y manual.
  assert.match(retry, /workflow_run:\s*\n\s*workflows: \['Desplegar en Beamup'\]/);
  assert.match(retry, /cron: '\*\/30 \* \* \* \*'/);
  assert.match(retry, /workflow_dispatch/);
  // Un despliegue correcto no dispara nada; uno fallido sí. La condición no
  // puede ser un bloque `|`: GitHub la evaluó como falsa y el job salió skipped.
  assert.doesNotMatch(retry, /if: \|\s*\n\s*vars\.BEAMUP_AUTO_RETRY/);
  assert.match(retry, /github\.event_name != 'workflow_run' \|\| github\.event\.workflow_run\.conclusion == 'failure'/);
  // Se puede desactivar sin borrar el archivo.
  // Con la variable sin definir, `vars.X != '0'` se evalúa como `0 != 0`
  // (falso) y el job salía «skipped»: hace falta el valor por defecto explícito.
  assert.match(retry, /\(vars\.BEAMUP_AUTO_RETRY \|\| '1'\) != '0'/);
  // No lanza nada si no pudo leer la versión en vivo.
  assert.match(retry, /behind=unknown/);
  assert.match(retry, /steps\.live\.outputs\.behind == 'yes'/);
  // Ni si ya hay un despliegue en curso (dos pushes simultáneos se pisan).
  assert.match(retry, /gh run list --workflow=beamup-deploy\.yml/);
  assert.match(retry, /steps\.busy\.outputs\.activos == '0'/);
  // Ni si ya se gastaron los intentos de la hora: 4 despliegues como máximo.
  assert.match(retry, /MAX_INTENTOS_HORA: '4'/);
  assert.match(retry, /steps\.budget\.outputs\.intentos < env\.MAX_INTENTOS_HORA/);
  assert.match(retry, /fromdateiso8601/);
  // Un despliegue correcto no gasta presupuesto: sólo cuentan los que fallaron.
  assert.match(retry, /select\(\.conclusion != \\"success\\"\)/);
  assert.match(retry, /gh workflow run beamup-deploy\.yml --ref main/);
  // Usa la misma comprobación que el despliegue, sobre las dependencias reales.
  assert.match(retry, /node scripts\/beamup-live-version\.js/);
  assert.match(retry, /npm ci --omit=dev --ignore-scripts/);
  assert.match(retry, /actions: write/);
});

test('beamup-check --strict falla si la instancia quedó en otra versión', async () => {
  const check = await read('scripts/beamup-check.js');
  assert.match(check, /la instancia en vivo sigue en \$\{liveVersion\} y este commit publica \$\{localBaseManifest\.version\}/);
  assert.match(check, /if \(process\.argv\.includes\('--strict'\)\) fail\(message\); else warn\(message\);/);
  assert.match(check, /versión en vivo \$\{liveVersion\} coincide con la del repositorio/);
});

test('beamup-check acepta no-store compactado y rechaza un manifiesto canónico antiguo', async t => {
  let manifestVersion = baseManifest.version;
  let origin = '';
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, version: baseManifest.version }));
      return;
    }
    if (pathname === '/manifest.json') {
      const body = { ...baseManifest, version: manifestVersion, logo: `${origin}/images/magnetar-icon.png` };
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Accel-Expires': '0',
        'X-Magnetar-Manifest-Compacted': '1'
      });
      res.end(JSON.stringify(body));
      return;
    }
    if (pathname === '/images/magnetar-icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      return;
    }
    if (pathname === '/configure') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><title>Magnetar</title>');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  origin = `http://127.0.0.1:${server.address().port}`;

  const current = await runNodeScript('scripts/beamup-check.js', ['--strict', origin]);
  assert.equal(current.status, 0, current.stdout);
  assert.match(current.stdout, /manifiesto compacto con no-store intencionado/);

  manifestVersion = '0.0.1';
  const stale = await runNodeScript('scripts/beamup-check.js', ['--strict', origin]);
  assert.equal(stale.status, 1, stale.stdout);
  assert.match(stale.stdout, /la instancia en vivo sigue en 0\.0\.1/);
});
