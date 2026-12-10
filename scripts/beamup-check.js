/**
 * Comprobaciones antes de publicar en Beamup (baby-beamup.club).
 *
 * Beamup construye con el buildpack de Node de Dokku cuando la raíz del repo
 * NO tiene un `Dockerfile`, y después valida el addon desplegado con
 * `stremio-addon-linter`. Este script reproduce, en local y sin cuenta, las
 * causas de rechazo que no se ven en las pruebas normales:
 *
 *   1. La detección de buildpack: raíz sin `Dockerfile`, `package.json` con
 *      `start`/`engines`, `Procfile` y escucha en `0.0.0.0:$PORT`.
 *   2. Con URL (o la calculada para tu cuenta): manifiesto en vivo, si es
 *      cacheable por el nginx de Beamup, logo absoluto HTTPS y el linter.
 *
 * El linter es opcional (dependencia de desarrollo del repo o `npx`): si no
 * está, se avisa y se valida sólo la forma del manifiesto.
 *
 * Si no se pasa URL, se calcula la que usará Beamup para tu cuenta
 * (BEAMUP_GITHUB_USER, o el usuario de `gh` si el CLI está autenticado),
 * de modo que el mismo comando sirve antes y después de desplegar.
 *
 * Uso:
 *   node scripts/beamup-check.js
 *   node scripts/beamup-check.js https://HASH-torrent-pro.baby-beamup.club
 *   node scripts/beamup-check.js --strict   # falla si el addon aún no existe
 */
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const exists = async file => { try { await access(path.join(ROOT, file)); return true; } catch { return false; } };

let failures = 0;
const ok = message => console.log(`ok   ${message}`);
const fail = message => { failures++; console.log(`FALLA ${message}`); };
const warn = message => console.log(`aviso ${message}`);

// 1. Buildpack: un `Dockerfile` en la raíz gana siempre a Herokuish en Dokku,
//    y Beamup sólo soporta ese build con un truco de nombre (incluir "docker").
if (await exists('Dockerfile')) {
  fail('hay un Dockerfile en la raíz: Beamup/Dokku lo elegiría en vez del buildpack (el de Fly está en deploy/fly/)');
} else {
  ok('sin Dockerfile en la raíz: Dokku usa el buildpack de Node');
}

const pkg = JSON.parse(await read('package.json'));
if (pkg.scripts?.start === 'node server.js') ok('package.json declara scripts.start');
else fail('package.json.scripts.start debe ser "node server.js"');
if (pkg.engines?.node) ok(`engines.node = ${pkg.engines.node} (Beamup elige la versión de Node con esto y .nvmrc)`);
else fail('package.json no declara engines.node');
if (!pkg.devDependencies?.['stremio-addon-linter']) warn('stremio-addon-linter no está en devDependencies: el linter local no se ejecutará');

const procfile = (await read('Procfile')).trim();
if (procfile === 'web: node server.js') ok('Procfile con el proceso web');
else fail(`Procfile inesperado: "${procfile}"`);

// Beamup inyecta PORT y el proceso debe escuchar en 0.0.0.0.
const server = await read('server.js');
if (/process\.env\.PORT/.test(server)) ok('server.js lee PORT del entorno');
else fail('server.js no lee PORT');
if (/process\.env\.HOST \|\| '0\.0\.0\.0'/.test(server)) ok("server.js escucha en 0.0.0.0 por defecto");
else fail('server.js debe escuchar en 0.0.0.0 (HOST)');

const beamupFile = JSON.parse(await read('beamup.json'));
const slug = String(beamupFile.projectName || '');
if (/^[a-z0-9-]+$/.test(slug)) ok(`beamup.json fija el proyecto "${slug}"`);
else fail('beamup.json.projectName sólo admite minúsculas, dígitos y guiones');

// nginx de Beamup cachea 200/302 durante 2 h sin mirar `Cache-Control`.
// El endpoint manifiesto usa `no-store` si falla Nuvio al cargar el listado
// de catálogos; esa respuesta degradada quedaría congelada en el borde.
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
  return `https://${beamupHash(user)}-${slug}.${domain}`;
}

// El primer argumento que no sea una opción es la URL.
const explicitUrl = process.argv.slice(2).find(arg => !arg.startsWith('--')) || '';
const origin = explicitUrl || predictedUrl();
const target = origin ? new URL('/manifest.json', origin).href : null;
if (target && !explicitUrl) console.log(`aviso sin URL: se comprueba ${origin} (la que calcula Beamup para tu cuenta)`);
// Contra un servidor local (prueba del propio script) el origen es HTTP y sin
// credenciales TMDb el manifiesto sale `no-store`: eso no es un fallo real.
const localOrigin = Boolean(target) && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(new URL(target).origin);

if (!target) {
  warn('sin URL pública: pasa la URL de Beamup para comprobar el manifiesto en vivo');
} else {
  try {
    const res = await fetch(target, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    const cacheControl = res.headers.get('cache-control') || '';
    if (!res.ok) fail(`${target} respondió HTTP ${res.status}`);
    else {
      const manifest = await res.json();
      if (manifest?.id && manifest?.version) ok(`manifiesto en vivo: ${manifest.id} ${manifest.version}`);
      else fail('la respuesta no parece un manifiesto de Stremio');
      const cacheable = !/no-store/.test(cacheControl);
      if (cacheable) ok(`el manifiesto se puede cachear en Beamup ("${cacheControl || 'sin cabecera'}")`);
      else if (localOrigin) warn(`en local el manifiesto llega con "${cacheControl}" (Nuvio no respondió o devolvió un formato inválido); en producción debe ser cacheable`);
      else fail(`el manifiesto llega con "${cacheControl}": falló la consulta al manifiesto de Nuvio (error HTTP/red o respuesta inválida); Beamup lo cachearía 2 h igualmente. Comprueba https://catalog.nuvio.tv/manifest.json antes de fijar la URL`);
      const logo = String(manifest?.logo || '');
      let publicLogo = false;
      try {
        const parsedLogo = new URL(logo);
        publicLogo = parsedLogo.protocol === 'https:' && !parsedLogo.username && !parsedLogo.password
          && parsedLogo.hostname.includes('.') && !/^(?:localhost|127\.|0\.)/i.test(parsedLogo.hostname);
      } catch { /* URL inválida */ }
      if (publicLogo) ok(`logo absoluto y HTTPS con dominio público: ${logo}`);
      else if (localOrigin && /^http:\/\/(?:127\.0\.0\.1|localhost)/.test(logo)) warn(`en local el logo es ${logo}; en Beamup será HTTPS con el dominio público`);
      else fail(`logo sin URL HTTPS y dominio público válido (posible nombre interno del proxy): ${logo}`);
      let lintManifest = null;
      try { ({ lintManifest } = await import('stremio-addon-linter')); } catch { warn('instala stremio-addon-linter (npm i -D stremio-addon-linter) para el lint completo'); }
      if (lintManifest) {
        const { valid, errors = [] } = lintManifest(manifest);
        if (valid) ok('stremio-addon-linter: manifiesto válido (es lo que comprueba Beamup al desplegar)');
        else fail(`stremio-addon-linter rechaza el manifiesto: ${errors.map(e => e.message).join('; ')}`);
      }
    }
  } catch (error) {
    const code = error?.cause?.code || error?.name || 'error';
    // Antes del primer despliegue el dominio aún no existe: no es un fallo.
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      // Estado esperado antes del primer despliegue: se avisa y el exit sigue
      // en 0 para que el comando sirva de preflight. Con --strict (lo usa el
      // workflow tras el push) se falla: ahí la app ya debería existir.
      const message = `el addon aún no existe en ${target}: falta el primer despliegue en Beamup`;
      if (process.argv.includes('--strict')) fail(message); else warn(message);
    }
    else fail(`no se pudo leer ${target}: ${code}`);
  }
}

console.log(failures
  ? `\n${failures} problema(s): Beamup rechazaría el despliegue o quedaría mal cacheado.`
  : '\nSin problemas bloqueantes: listo para `beamup deploy` (o para el workflow de GitHub).');
process.exit(failures ? 1 : 0);
