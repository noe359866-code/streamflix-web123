import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');

test('el workflow de Beamup se dispara a mano y no despliega con un token vacío', async () => {
  const workflow = await read('.github/workflows/beamup-deploy.yml');
  // Sin `workflow_dispatch` no habría forma de lanzarlo desde la web.
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /push:\s*\n\s*branches: \[main\]/);
  // El token se pasa sólo por el entorno del job: interpolarlo en un `run:`
  // lo escribiría en los logs y permitiría comandos desde un fork.
  const secretUses = workflow.match(/secrets\.BEAMUP_GH_TOKEN/g) || [];
  assert.equal(secretUses.length, 1, 'el token debe aparecer una única vez, en el env del job');
  assert.match(workflow, /^\s{6}GH_TOKEN: \$\{\{ secrets\.BEAMUP_GH_TOKEN \}\}$/m);
  assert.doesNotMatch(workflow, /run:[^\n]*\$\{\{\s*secrets\./);
  // La clave efímera se revoca pase lo que pase y el aviso de secreto ausente aborta.
  assert.match(workflow, /Revocar la clave SSH efímera\s*\n\s*if: always\(\)/);
  assert.match(workflow, /Falta el secreto BEAMUP_GH_TOKEN/);
  // El remoto Dokku rechaza actualizaciones hechas desde el checkout shallow
  // predeterminado de actions/checkout.
  assert.match(workflow, /actions\/checkout@v5[\s\S]*?fetch-depth: 0/);
  // El aviso de error debe dirigir al stderr del push, no asumir que es SSH.
  assert.match(workflow, /stderr de git push/);
  assert.match(workflow, /shallow update not allowed/);
  // Se valida la web desplegada con el mismo script que en local, y en modo
  // estricto: después del push la app debe existir (antes del primero no) y
  // servir la versión de este commit, no la anterior.
  assert.match(workflow, /node scripts\/beamup-check\.js --strict "\$WEB_URL"/);
  assert.doesNotMatch(workflow, /ADDON_URL|stremio-addon-linter|not a valid Stremio addon/);
});

test('la sonda de producción es manual y el despliegue conserva su validación strict posterior', async () => {
  const workflow = await read('.github/workflows/fanpelis-latency.yml');
  const webJob = workflow.split('  web-contract:', 2)[1] || '';
  assert.ok(webJob, 'falta el job web-contract');
  assert.match(webJob, /if: github\.event_name == 'workflow_dispatch'/, 'no debe consultar producción antes de fusionar y desplegar el PR');
  assert.match(webJob, /Beamup repite este mismo --strict después de publicar en main/);
  assert.match(webJob, /WEB_URL:/);
  assert.match(webJob, /node scripts\/beamup-check\.js --strict "\$WEB_URL"/);
  assert.doesNotMatch(webJob, /manifest\.json|\/configure|\/stream\/|\/catalog\/|\/meta\//);
  const deploy = await read('.github/workflows/beamup-deploy.yml');
  assert.match(deploy, /Comprobar que la instancia sirve ESTE commit[\s\S]*node scripts\/beamup-check\.js --strict "\$WEB_URL"/);
});

test('el workflow sincroniza las claves en Beamup antes de empujar', async () => {
  const workflow = await read('.github/workflows/beamup-deploy.yml');
  const steps = workflow.split('\n      - name:');
  const names = steps.map(step => step.split('\n')[0].trim());
  const syncAt = names.findIndex(name => /Autorizar la clave en Beamup/.test(name));
  const pushAt = names.findIndex(name => /Empujar a Beamup/.test(name));
  const testAt = names.findIndex(name => /Ejecutar pruebas y smoke HTTP antes de desplegar/.test(name));
  assert.ok(testAt > 0, 'el despliegue automático en push debe pasar las pruebas primero');
  assert.ok(testAt < syncAt && testAt < pushAt, 'las pruebas deben pasar antes de tocar claves o desplegar');
  assert.match(workflow, /Ejecutar pruebas y smoke HTTP antes de desplegar\s*\n\s*run: \|\s*\n\s*npm test\s*\n\s*node scripts\/http-smoke\.js/);
  assert.ok(syncAt > 0, 'falta el paso de sync-github-keys');
  assert.ok(pushAt > syncAt, 'sync-github-keys debe ir antes del push');
  assert.match(workflow, /node scripts\/beamup-sync-keys\.js/);
  assert.match(workflow, /npm install -g beamup-cli/);
  // El push usa la clave efímera explícitamente y no depende de ~/.ssh/config.
  assert.match(workflow, /GIT_SSH_COMMAND: ssh -i ~\/\.ssh\/beamup_ci/);
  // Mensaje accionable si Beamup sigue rechazando.
  assert.match(workflow, /Permission denied \(publickey\)/);
});

test('scripts/beamup-sync-keys.js usa la clave de control y falla claro sin ella', async () => {
  const script = await read('scripts/beamup-sync-keys.js');
  // La clave de control se saca del paquete beamup-cli (o de BEAMUP_CONTROL_KEY_B64).
  assert.ok(script.includes("base64\\('"), 'debe extraer la clave de control del paquete beamup-cli');
  assert.match(script, /BEAMUP_CONTROL_KEY_B64/);
  assert.match(script, /sync-github-keys/);
  assert.match(script, /IdentitiesOnly=yes/);
  assert.match(script, /mode: 0o600/);
  // El PEM embebido en beamup-cli no termina en newline; OpenSSH/libcrypto lo requiere.
  assert.match(script, /key\.endsWith\('\\n'\).*\$\{key\}\\n/s);
  // Sin usuario, error explícito en vez de sincronizar "undefined".
  assert.match(script, /Falta el usuario de GitHub/);

  // Ejecutado sin usuario ni CLI, sale con error y no toca la red.
  const run = spawnSync(process.execPath, ['scripts/beamup-sync-keys.js'], {
    cwd: ROOT,
    env: { ...process.env, BEAMUP_GITHUB_USER: '', GITHUB_ACTOR: '', BEAMUP_CONTROL_KEY_B64: '' },
    encoding: 'utf8'
  });
  assert.equal(run.status, 1);
  assert.match(`${run.stderr}${run.stdout}`, /Falta el usuario de GitHub/);
});

test('scripts/beamup-deploy.js calcula el hash y el dominio como Beamup', async () => {
  const script = await read('scripts/beamup-deploy.js');
  // Hash del espacio de nombres: SHA-256 de "usuario\n" en minúsculas, 12 caracteres.
  const hash = spawnSync(process.execPath, ['-e', `
    import('node:crypto').then(({ createHash }) => {
      process.stdout.write(createHash('sha256').update('noe359866-code\\n').digest('hex').slice(0, 12));
    });
  `], { encoding: 'utf8' });
  assert.equal(hash.stdout, '7e2a912be9c9');
  assert.match(script, /createHash\('sha256'\)\.update\(`\$\{String\(user\)\.toLowerCase\(\)\}\\n`\)/);
  // El remoto de Dokku y la URL pública usan ese hash.
  assert.match(script, /dokku@\$\{HOST\}:\$\{beamupHash\(user\)\}\/\$\{project\}/);
  assert.match(script, /https:\/\/\$\{beamupHash\(user\)\}-\$\{project\}\.\$\{appDomain\(HOST\)\}/);
  // Sin token no se intenta nada.
  assert.match(script, /Falta el token/);
  // La URL puede ir después de una opción, y `--strict` cambia el exit code.
  const check = await read('scripts/beamup-check.js');
  assert.match(check, /process\.argv\.slice\(2\)\.find\(arg => !arg\.startsWith\('--'\)\)/);
  assert.ok(check.includes("'/manifest.json', '/configure', '/stream/movie/tt0133093.json'"));
  assert.doesNotMatch(check, /stremio-addon-linter|localBaseManifest/);
  assert.doesNotMatch(check, /TMDb\/Ko-fi/);
  assert.match(check, /'\/legal', '\/terms', '\/privacy', '\/cookies', '\/dmca'/);
  assert.match(check, /retiredSupport\.status !== 404/);
  assert.match(check, /process\.argv\.includes\('--strict'\)/);
  // Los modos son explícitos.
  assert.match(script, /MODE === 'register'/);
  assert.match(script, /MODE === 'revoke'/);
});

test('las instrucciones del token nombran el sitio donde se pega y el tipo válido', async () => {
  const [workflow, script, acciones, deploy, readme] = await Promise.all([
    read('.github/workflows/beamup-deploy.yml'),
    read('scripts/beamup-deploy.js'),
    read('docs/beamup-actions.md'),
    read('docs/deploy.md'),
    read('README.md')
  ]);
  // El token no se pega en un archivo: va como secreto del repositorio y con
  // ese nombre exacto (confundirlo con una Variable es el fallo más común).
  for (const text of [workflow, script, acciones, deploy, readme]) {
    assert.match(text, /BEAMUP_GH_TOKEN/);
    assert.match(text, /Secrets and variables|secreto del repositorio|secrets\/actions/i);
  }
  // Los dos tipos de token que funcionan para POST/DELETE /user/keys.
  for (const text of [workflow, script, acciones, deploy, readme]) {
    assert.match(text, /admin:public_key/);
    assert.match(text, /Git SSH\s+keys/);
  }
  // Un fine-grained de organización no puede tocar las claves de la cuenta.
  assert.match(acciones, /Resource owner/);
  assert.match(acciones, /fine-grained/i);
});

test('Beamup instala y comprueba los imports antes de crear credenciales o desplegar', async () => {
  const workflow = await read('.github/workflows/beamup-deploy.yml');
  const setupAt = workflow.indexOf('uses: actions/setup-node@v5');
  const installAt = workflow.indexOf('npm ci --include=dev --ignore-scripts --no-audit --no-fund');
  const importAt = workflow.indexOf("await import('./addon/web-http.js')");
  const keyAt = workflow.indexOf('run: node scripts/beamup-deploy.js register');
  assert.ok(setupAt > 0);
  assert.match(workflow, /node-version-file: '\.nvmrc'/);
  assert.ok(installAt > setupAt, 'instalar dependencias locales, no solo beamup-cli global');
  assert.ok(importAt > installAt, 'comprobar el grafo real de la web después de npm ci');
  assert.match(workflow, /await import\('\.\/server\.js'\)/);
  assert.ok(keyAt > importAt, 'fallar antes de crear claves SSH si faltan dependencias');

  const offlineCheck = spawnSync(process.execPath, ['scripts/beamup-check.js', '--offline'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  assert.equal(offlineCheck.status, 0, offlineCheck.stdout + offlineCheck.stderr);
  assert.match(offlineCheck.stdout, /versión web sincronizada \(0\.0\.11\)/);
  assert.match(offlineCheck.stdout, /server\.js monta solamente la entrada pública web/);
});
