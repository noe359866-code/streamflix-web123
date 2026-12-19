/**
 * ¿La instancia de Beamup sirve la versión de este commit?
 *
 * Un `git push` a Beamup puede terminar con "pre-receive hook declined" después
 * de construir la imagen: Dokku no conmuta el contenedor y el addon sigue
 * respondiendo con la versión anterior. El run de despliegue falla, pero nada
 * en el addon avisa de que se quedó viejo. Este script compara la versión que
 * publica `/health` (sin caché) con la del repositorio.
 *
 * Uso:
 *   node scripts/beamup-live-version.js                        # URL calculada
 *   node scripts/beamup-live-version.js https://hash-magnetar.baby-beamup.club
 *   node scripts/beamup-live-version.js --expect 0.0.6         # versión a comparar
 *   node scripts/beamup-live-version.js --quiet                # sólo el código de salida
 *
 * Códigos de salida:
 *   0   la instancia sirve la versión esperada
 *   10  la instancia responde, pero con otra versión (despliegue no conmutado
 *       o borde sirviendo una copia anterior)
 *   20  no se pudo averiguar (sin URL, host inaccesible, respuesta inválida)
 *
 * El código 20 existe para distinguir "no lo sé" de "está atrasada": un fallo
 * de red transitorio no debe convertirse en un despliegue lanzado a ciegas.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { manifest as localBaseManifest } from '../addon/config.js';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const optionValue = name => {
  const index = args.indexOf(name);
  if (index === -1) return '';
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : '';
};
const expected = optionValue('--expect') || localBaseManifest.version;
const explicitUrl = args.find(arg => !arg.startsWith('--') && arg !== optionValue('--expect')) || '';

/** Hash del espacio de nombres que usa Beamup: sha256(usuario + "\n")[:12]. */
const beamupHash = user => createHash('sha256').update(`${String(user).toLowerCase()}\n`).digest('hex').slice(0, 12);

function predictedUrl() {
  const user = String(process.env.BEAMUP_GITHUB_USER || '').trim()
    || (() => {
      try { return execFileSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
    })();
  if (!user) return '';
  const host = String(process.env.BEAMUP_PUBLIC_HOST || 'a.baby-beamup.club').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const domain = host.split('.').slice(-2).join('.');
  const project = String(process.env.BEAMUP_PROJECT || '').trim() || 'magnetar';
  return `https://${beamupHash(user)}-${project}.${domain}`;
}

const log = message => { if (!quiet) console.log(message); };
const finish = (code, message) => {
  if (message) console.log(message);
  process.exit(code);
};

const origin = explicitUrl || String(process.env.BEAMUP_URL || '').trim() || predictedUrl();
if (!origin) finish(20, 'sin URL: define BEAMUP_URL o BEAMUP_GITHUB_USER, o pasa la URL como argumento');

let live = '';
try {
  const healthUrl = new URL(`/health?_=${Date.now()}`, origin).href;
  const res = await fetch(healthUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) finish(20, `no se pudo leer /health en ${origin}: HTTP ${res.status}`);
  const body = await res.json();
  if (body?.ok !== true) finish(20, `no se pudo leer /health en ${origin}: respuesta sin {"ok":true}`);
  live = String(body.version || '');
} catch (error) {
  const code = error?.cause?.code || error?.name || 'error';
  finish(20, `no se pudo leer /health en ${origin}: ${code}`);
}

if (!live) finish(20, `${origin} no informa de versión en /health`);
const same = live === expected;
log(`en vivo=${live} esperada=${expected} behind=${same ? 'no' : 'sí'}${same ? '' : ` (${origin})`}`);
finish(same ? 0 : 10);
