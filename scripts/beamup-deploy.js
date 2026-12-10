/**
 * Despliegue en Beamup desde GitHub Actions, pegando sólo un token.
 *
 * Beamup autentica por SSH: lee las claves públicas de `https://github.com/
 * <usuario>.keys` y autoriza el push `dokku@<host>:<hash>/<proyecto>`. Por eso
 * no basta un token de Beamup (no existe): hace falta una clave SSH asociada a
 * la cuenta de GitHub. Este script la crea efímera, la registra, deja los datos
 * del remoto en la salida del step y, al terminar (pase o falle), la revoca.
 *
 * Requiere Node 20+ (fetch global). Lo usa `.github/workflows/beamup-deploy.yml`;
 * localmente el camino es `beamup-cli`.
 *
 *   node scripts/beamup-deploy.js register   # crea clave + registra + salidas
 *   node scripts/beamup-deploy.js revoke     # borra la clave (BEAMUP_KEY_ID)
 *
 * Variables: GH_TOKEN (obligatorio), PUBLIC_HOST (defecto a.baby-beamup.club),
 * BEAMUP_GITHUB_USER (defecto: el dueño del token), BEAMUP_URL (opcional, se
 * salta el cálculo del hash), BEAMUP_KEY_ID (sólo en revoke).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'https://api.github.com';
const HOST = String(process.env.PUBLIC_HOST || 'a.baby-beamup.club').replace(/^https?:\/\//, '').replace(/\/$/, '');
const TOKEN = String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
const MODE = process.argv[2] || 'register';

const fail = message => {
  console.error(`\n::error::${message}`);
  process.exit(1);
};

if (!TOKEN) fail('Falta el token: pega el PAT en Settings → Secrets and variables → Actions → New repository secret, nombre BEAMUP_GH_TOKEN (no en Variables ni en un archivo). Vale un clásico con "admin:public_key" o un fine-grained con "Git SSH keys" en lectura y escritura.');

async function api(method, route, body) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* respuesta no JSON */ }
  if (!res.ok) {
    const error = new Error(data?.message || `HTTP ${res.status}`);
    error.status = res.status;
    error.details = data;
    throw error;
  }
  return data;
}

function githubUserFromToken() {
  if (process.env.GITHUB_ACTOR) return process.env.GITHUB_ACTOR;
  return api('GET', '/user').then(user => user.login);
}

/** Hash que usa Beamup para el espacio de nombres: sha256(usuario + "\\n")[:12]. */
function beamupHash(user) {
  return createHash('sha256').update(`${String(user).toLowerCase()}\n`).digest('hex').slice(0, 12);
}

/** `a.baby-beamup.club` -> `baby-beamup.club` (Beamup sirve las apps en el dominio padre). */
function appDomain(host) {
  const parts = host.split('.');
  return parts.slice(-2).join('.');
}

function writeOutputs(values) {
  const lines = Object.entries(values).map(([key, value]) => `${key}=${String(value).replace(/\r?\n/g, ' ')}`);
  if (process.env.GITHUB_OUTPUT) {
    // Se usa `>>` para no pisar salidas de otros steps; formato clave=valor.
    execFileSync('bash', ['-c', `printf '%s\\n' ${lines.map(line => JSON.stringify(line)).join(' ')} >> "$GITHUB_OUTPUT"`]);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = Object.entries(values).map(([key, value]) => `| \`${key}\` | \`${value}\` |`).join('\n');
    execFileSync('bash', ['-c', 'cat >> "$GITHUB_STEP_SUMMARY"'], {
      input: `\n| Salida | Valor |\n| --- | --- |\n${rows}\n`
    });
  }
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${value}`);
}

async function register() {
  const user = String(process.env.BEAMUP_GITHUB_USER || await githubUserFromToken()).toLowerCase();
  const project = String(process.env.BEAMUP_PROJECT || JSON.parse(readFileSync('beamup.json', 'utf8')).projectName || '').trim();
  if (!/^[a-z0-9-]+$/.test(project)) fail(`beamup.json no fija un projectName válido (recibido: "${project}").`);

  const dir = mkdtempSync(path.join(tmpdir(), 'beamup-key-'));
  const keyPath = path.join(dir, 'beamup_ci');
  let keyId = null;
  try {
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'beamup-ci', '-f', keyPath], { stdio: 'inherit' });
    const publicKey = readFileSync(`${keyPath}.pub`, 'utf8').trim();
    // Título identificable y corto: GitHub limita a 80 caracteres.
    const stamp = (process.env.GITHUB_RUN_ID ? `run ${process.env.GITHUB_RUN_ID}` : new Date().toISOString().slice(0, 16));
    const title = `beamup-ci ${stamp}`.slice(0, 80);

    const created = await api('POST', '/user/keys', { title, key: publicKey });
    keyId = created.id;

    // La clave privada sólo vive en este runner y en ~/.ssh del propio job.
    const sshDir = path.join(process.env.HOME || tmpdir(), '.ssh');
    execFileSync('bash', ['-c', 'mkdir -p "$1" && chmod 700 "$1" && cp "$2" "$3" && chmod 600 "$3"', 'bash', sshDir, keyPath, path.join(sshDir, 'beamup_ci')]);
    rmSync(keyPath, { force: true });

    const url = process.env.BEAMUP_URL || `https://${beamupHash(user)}-${project}.${appDomain(HOST)}`;
    const remoteUrl = `dokku@${HOST}:${beamupHash(user)}/${project}`;

    writeOutputs({ url, remote_url: remoteUrl, key_id: String(keyId), key_title: title, commit: process.env.GITHUB_SHA || '' });
    console.log(`\nClave "${title}" registrada en la cuenta ${user}.`);
    console.log(`Remoto: ${remoteUrl}`);
    console.log(`URL esperada: ${url}`);
    console.log('\nLa clave se borra al final del job (aunque falle el despliegue).');
  } catch (error) {
    // Sin revocar aquí: el step de limpieza también corre con `always()`.
    if (error.status === 422 && /already in use/i.test(String(error.message))) {
      fail('La clave SSH ya existe en tu cuenta de GitHub. Borra la que se llame "beamup-ci ..." en Settings → SSH and GPG keys y vuelve a ejecutar el workflow.');
    }
    if (error.status === 403) {
      fail('El token no puede gestionar claves SSH. Usa un clásico con "admin:public_key", o un fine-grained con Resource owner = tu usuario y permiso de cuenta "Git SSH keys → Read and write" (los fine-grained de una organización no sirven). Después actualiza el secreto BEAMUP_GH_TOKEN.');
    }
    if (error.status === 401) fail('Token inválido o caducado (401). Genera uno nuevo y actualiza el secreto BEAMUP_GH_TOKEN.');
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function revoke() {
  const keyId = String(process.env.BEAMUP_KEY_ID || '').trim();
  if (!keyId) {
    console.log('Sin BEAMUP_KEY_ID: no hay clave que borrar.');
    return;
  }
  try {
    await api('DELETE', `/user/keys/${keyId}`);
    console.log(`Clave ${keyId} eliminada de la cuenta de GitHub.`);
  } catch (error) {
    if (error.status === 404) {
      console.log(`La clave ${keyId} ya no existe.`);
      return;
    }
    // No se hace fallar el job por esto: el despliegue ya terminó y un fallo
    // aquí sólo dejaría una clave pública inerte (la privada se borró).
    console.log(`::warning::No se pudo borrar la clave ${keyId}: ${error.message}. Bórrala a mano en Settings → SSH and GPG keys.`);
  }
}

if (MODE === 'register') await register();
else if (MODE === 'revoke') await revoke();
else fail(`Modo desconocido: ${MODE} (usa "register" o "revoke").`);
