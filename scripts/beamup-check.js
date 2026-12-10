/**
 * Comprobaciones antes de publicar en Beamup (baby-beamup.club).
 *
 * Beamup construye con el buildpack de Node de Dokku cuando la raíz del repo
 * NO tiene un `Dockerfile`, y después valida el addon desplegado con
 * `stremio-addon-linter`. Este script reproduce, en local y sin cuenta, las
 * dos causas de rechazo que no se ven en las pruebas normales:
 *
 *   1. La detección de buildpack: raíz sin `Dockerfile`, `package.json` con
 *      `start`, y ninguna referencia a un puerto fijo de escucha.
 *   2. El linter del manifiesto, con el `Host` que usará Beamup.
 *
 * El linter es opcional (dependencia de desarrollo del repo o `npx`): si no
 * está, se avisa y se valida sólo la forma del manifiesto.
 *
 * Uso:
 *   node scripts/beamup-check.js
 *   node scripts/beamup-check.js https://HASH-torrent-pro.baby-beamup.club
 */
import { readFile, access } from 'node:fs/promises';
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
// Un manifiesto con `no-store` (por ejemplo, por un fallo de TMDb) quedaría
// congelado ese tiempo en el borde; conviene no desplegar mientras ocurra.
const origin = process.argv[2] || '';
const target = origin ? new URL('/manifest.json', origin).href : null;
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
      else if (localOrigin) warn(`en local el manifiesto llega con "${cacheControl}" (falta TMDb); en producción debe ser cacheable`);
      else fail(`el manifiesto llega con "${cacheControl}": Beamup lo cachearía 2 h igualmente; revisa TMDb/Ko-fi antes de fijar la URL`);
      const logo = String(manifest?.logo || '');
      if (/^https:/.test(logo)) ok(`logo absoluto y HTTPS: ${logo}`);
      else if (localOrigin && /^http:\/\/(?:127\.0\.0\.1|localhost)/.test(logo)) warn(`en local el logo es ${logo}; en Beamup será HTTPS con el dominio público`);
      else fail(`logo no absoluto ni HTTPS: ${logo}`);
      let lintManifest = null;
      try { ({ lintManifest } = await import('stremio-addon-linter')); } catch { warn('instala stremio-addon-linter (npm i -D stremio-addon-linter) para el lint completo'); }
      if (lintManifest) {
        const { valid, errors = [] } = lintManifest(manifest);
        if (valid) ok('stremio-addon-linter: manifiesto válido (es lo que comprueba Beamup al desplegar)');
        else fail(`stremio-addon-linter rechaza el manifiesto: ${errors.map(e => e.message).join('; ')}`);
      }
    }
  } catch (error) {
    fail(`no se pudo leer ${target}: ${error?.cause?.code || error?.name || 'error'}`);
  }
}

console.log(failures ? `\n${failures} problema(s): Beamup rechazaría el despliegue o quedaría mal cacheado.` : '\nTodo listo para `beamup deploy`.');
process.exit(failures ? 1 : 0);
