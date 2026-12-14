/**
 * Autoriza en Beamup las claves SSH de la cuenta de GitHub.
 *
 * Por qué hace falta este paso (y por qué el push da `Permission denied`):
 *
 * Beamup no consulta GitHub en cada conexión. Sólo autoriza las claves que ya
 * están en su `authorized_keys`, y las escribe cuando alguien ejecuta
 * `ssh dokku@<host> sync-github-keys <usuario>`. Ese comando está restringido
 * por clave: únicamente la acepta la **clave de control** pública del CLI
 * (`beamup-cli`), que el propio proyecto publica y usa para esto.
 *
 * `beamup-cli` hace las dos cosas juntas: registra la clave en GitHub
 * (`syncGithubKeys`) y luego pide a Beamup que sincronice. Un despliegue que
 * sólo registra la clave en GitHub obtiene exactamente
 * `dokku@a.baby-beamup.club: Permission denied (publickey)`.
 *
 * Uso:
 *   node scripts/beamup-sync-keys.js            # usuario de BEAMUP_GITHUB_USER o GITHUB_ACTOR
 *   node scripts/beamup-sync-keys.js <usuario>
 *
 * Requiere `beamup-cli` instalado (npm i -g beamup-cli) o, si no está, la
 * variable BEAMUP_CONTROL_KEY_B64 con la clave de control codificada.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HOST = String(process.env.PUBLIC_HOST || 'a.baby-beamup.club').replace(/^https?:\/\//, '').replace(/\/$/, '');
const USER = String(process.argv[2] || process.env.BEAMUP_GITHUB_USER || process.env.GITHUB_ACTOR || '').trim().toLowerCase();

if (!USER) {
  console.error('::error::Falta el usuario de GitHub (argumento o BEAMUP_GITHUB_USER).');
  process.exit(1);
}

const BASE64_RE = /utils\.base64\('([A-Za-z0-9+/=]+)'\)/;

/** Localiza la clave de control: la del paquete `beamup-cli` o la del entorno. */
function controlKey() {
  if (process.env.BEAMUP_CONTROL_KEY_B64) return Buffer.from(process.env.BEAMUP_CONTROL_KEY_B64, 'base64').toString('binary');
  let npmRoot = '';
  try { npmRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* npm ausente */ }
  const candidates = [
    npmRoot && path.join(npmRoot, 'beamup-cli/lib/ssh.js'),
    path.join(process.cwd(), 'node_modules/beamup-cli/lib/ssh.js')
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      const match = readFileSync(file, 'utf8').match(BASE64_RE);
      if (match) return Buffer.from(match[1], 'base64').toString('binary');
    } catch { /* se prueba el siguiente */ }
  }
  return '';
}

const key = controlKey();
if (!key) {
  console.error('::error::No encontré la clave de control de Beamup. Instala el CLI (npm i -g beamup-cli) o define BEAMUP_CONTROL_KEY_B64.');
  process.exit(1);
}

const dir = path.join(tmpdir(), `beamup-control-${process.pid}`);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const keyPath = path.join(dir, 'control');
// beamup-cli's embedded PEM has no final newline. OpenSSH's libcrypto rejects
// that otherwise-valid OpenSSH private key unless the file ends in `\n`.
writeFileSync(keyPath, key.endsWith('\n') ? key : `${key}\n`, { mode: 0o600 });

const sshOptions = [
  '-T',
  '-i', keyPath,
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'IdentitiesOnly=yes',
  '-o', 'ConnectTimeout=20',
  '-o', 'ServerAliveInterval=10',
  '-o', 'ServerAliveCountMax=2'
];

const run = args => execFileSync('ssh', [...sshOptions, `dokku@${HOST}`, ...args], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  timeout: 45_000
});

try {
  // 1. Comprobar quién soy para la clave de control (diagnóstico legible).
  let banner = '';
  try {
    banner = execFileSync('ssh', [...sshOptions, `dokku@${HOST}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000
    });
  } catch (error) {
    banner = `${error.stdout || ''}${error.stderr || ''}`;
  }
  const hello = String(banner).split('\n').find(line => /successfully authenticated/i.test(line));
  console.log(hello ? `ok   ${hello.trim()}` : 'aviso no se pudo leer el saludo de Beamup (no es bloqueante)');

  // 2. Pedir a Beamup que reescriba su authorized_keys con las claves de GitHub.
  //    Es idempotente: el script del servidor borra las anteriores de ese usuario.
  const output = run(['sync-github-keys', USER]);
  console.log(String(output).trim() || `ok   claves de ${USER} sincronizadas en ${HOST}`);
  console.log(`ok   Beamup aceptará ahora las claves públicas de https://github.com/${USER}.keys`);
} catch (error) {
  const detail = `${error.stdout || ''}${error.stderr || ''}`.trim();
  console.error('::error::Beamup no aceptó la sincronización de claves.');
  if (detail) console.error(detail.split('\n').slice(-4).join('\n'));
  console.error('Comprueba que el host es correcto (PUBLIC_HOST) y que https://github.com/' + USER + '.keys tiene al menos una clave.');
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
