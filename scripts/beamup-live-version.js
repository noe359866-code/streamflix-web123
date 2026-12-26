/**
 * ¿La instancia de Beamup sirve la versión y el commit esperados?
 *
 * Un `git push` a Beamup puede terminar con "pre-receive hook declined" después
 * de construir la imagen: Dokku no conmuta el contenedor y la web sigue
 * respondiendo con la versión anterior. El run de despliegue falla, pero nada
 * en la web avisa de que se quedó viejo. Este script compara `/health` (sin
 * caché) con el repositorio y, cuando se indica `EXPECTED_COMMIT`, también
 * comprueba el SHA publicado por la instancia.
 *
 * Uso:
 *   node scripts/beamup-live-version.js                        # URL calculada
 *   node scripts/beamup-live-version.js https://hash-magnetar.baby-beamup.club
 *   node scripts/beamup-live-version.js --expect 0.0.6         # versión a comparar
 *   node scripts/beamup-live-version.js --expect-commit SHA    # commit a comparar
 *   node scripts/beamup-live-version.js --quiet                # sólo el código de salida
 *
 * Códigos de salida:
 *   0   la instancia acredita la versión y, si se pidió, el commit esperados
 *   10  responde, pero no coincide o no puede acreditar el commit esperado
 *   20  no se pudo averiguar (sin URL, host inaccesible, respuesta inválida)
 *
 * El código 20 existe para distinguir "no lo sé" de "está atrasada": un fallo
 * de red transitorio no debe convertirse en un despliegue lanzado a ciegas.
 * Una respuesta HTTP válida sin commit sí es 10 cuando se exige un SHA: no se
 * debe interpretar una versión igual como prueba de que el contenido es actual.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { WEB_VERSION } from '../addon/web-version.js';
import { normalizeDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const optionValue = name => {
  const index = args.indexOf(name);
  if (index === -1) return '';
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : '';
};
const expected = optionValue('--expect') || WEB_VERSION;
const rawExpectedRevision = optionValue('--expect-commit') || String(process.env.EXPECTED_COMMIT || '').trim();
const expectedRevision = normalizeDeployRevision(rawExpectedRevision);
const optionValues = new Set([optionValue('--expect'), optionValue('--expect-commit')]);
const explicitUrl = args.find(arg => !arg.startsWith('--') && !optionValues.has(arg)) || '';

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

if (rawExpectedRevision && !expectedRevision) {
  finish(20, 'EXPECTED_COMMIT debe ser un SHA hexadecimal de 7 a 40 caracteres');
}

const origin = explicitUrl || String(process.env.BEAMUP_URL || '').trim() || predictedUrl();
if (!origin) finish(20, 'sin URL: define BEAMUP_URL o BEAMUP_GITHUB_USER, o pasa la URL como argumento');

async function readJson(pathname, label) {
  try {
    const url = new URL(`${pathname}?_=${Date.now()}`, origin).href;
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) finish(20, `no se pudo leer ${label} en ${origin}: HTTP ${res.status}`);
    const body = await res.json();
    if (body?.ok !== true) finish(20, `no se pudo leer ${label} en ${origin}: respuesta sin {"ok":true}`);
    return body;
  } catch (error) {
    const code = error?.cause?.code || error?.name || 'error';
    finish(20, `no se pudo leer ${label} en ${origin}: ${code}`);
  }
}

const health = await readJson('/health', '/health');
const live = String(health.version || '');
if (!live) finish(20, `${origin} no informa de versión en /health`);

let liveRevision = normalizeDeployRevision(health.revision) || normalizeDeployRevision(health.commit);
if (expectedRevision && !liveRevision) {
  // Las instancias anteriores sólo exponían el SHA en /api/status.
  const status = await readJson('/api/status', '/api/status');
  liveRevision = liveRevision || normalizeDeployRevision(status.revision) || normalizeDeployRevision(status.commit);
}

const sameVersion = live === expected;
const sameRevision = !expectedRevision || sameDeployRevision(liveRevision, expectedRevision);
const same = sameVersion && sameRevision;
if (expectedRevision) {
  const revisionLabel = liveRevision || 'desconocido';
  const reason = liveRevision ? '' : ' (la instancia no publica un commit válido)';
  log(`en vivo=${live} commit=${revisionLabel} esperada=${expected} commit=${expectedRevision} behind=${same ? 'no' : 'sí'}${same ? '' : ` (${origin})${reason}`}`);
} else {
  log(`en vivo=${live} esperada=${expected} behind=${same ? 'no' : 'sí'}${same ? '' : ` (${origin})`}`);
}
finish(same ? 0 : 10);
