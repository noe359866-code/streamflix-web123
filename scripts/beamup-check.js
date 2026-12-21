/**
 * Comprobaciones antes y después de publicar en Beamup (baby-beamup.club).
 *
 * Beamup construye con el buildpack de Node de Dokku cuando la raíz del repo
 * NO tiene un `Dockerfile`, comprueba `/health` con `app.json` → healthchecks antes de conmutar
 * tráfico y después valida el addon desplegado con `stremio-addon-linter`.
 * Este script reproduce en local (y contra el despliegue en vivo) las causas
 * de rechazo que no se ven en las pruebas ordinarias:
 *
 *   1. Contrato local de buildpack/runtime: raíz sin `Dockerfile`, `.nvmrc`,
 *      `package.json` sincronizado con `package-lock.json` y `addon/config.js`,
 *      `Procfile` (ejecutado por Herokuish como `/start web`), `CHECKS`,
 *      `app.json`, `server.js` (`0.0.0.0:$PORT` + keep-alive detrás de nginx)
 *      y lint offline del manifiesto base.
 *   2. Con URL (salvo `--offline`): `/health` sin caché, manifiesto en vivo,
 *      coherencia de versión frente a una posible respuesta cacheada por el
 *      borde, logo absoluto HTTPS con respuesta `image/png`, `/configure` y
 *      linter.
 *
 * Uso:
 *   node scripts/beamup-check.js
 *   node scripts/beamup-check.js --offline
 *   node scripts/beamup-check.js https://HASH-magnetar.baby-beamup.club
 *   node scripts/beamup-check.js --strict   # falla si el addon aún no existe
 */
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifest as localBaseManifest } from '../addon/config.js';
import { STREMIO_MANIFEST_MAX_BYTES, manifestByteLength } from '../addon/manifest.js';
import { beamupEdgeCachePolicy } from './beamup-cache-policy.js';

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
  fail('hay un Dockerfile en la raíz: Beamup/Dokku lo elegiría en vez del buildpack');
} else {
  ok('sin Dockerfile en la raíz: Dokku usa el buildpack de Node');
}

const pkg = JSON.parse(await read('package.json'));
if (pkg.scripts?.start === 'node server.js') ok('package.json declara scripts.start');
else fail('package.json.scripts.start debe ser "node server.js"');
if (pkg.engines?.node) ok(`engines.node = ${pkg.engines.node} (lo lee el buildpack de Node; .nvmrc fija el runner local/CI)`);
else fail('package.json no declara engines.node');
if (!pkg.devDependencies?.['stremio-addon-linter']) warn('stremio-addon-linter no está en devDependencies: el linter local no se ejecutará');

if (await exists('.nvmrc')) {
  const nvmrc = (await read('.nvmrc')).trim();
  if (/^\d+(?:\.\d+){0,2}$/.test(nvmrc) && Number(nvmrc.split('.')[0]) >= 18) ok(`.nvmrc fija Node ${nvmrc}`);
  else fail(`.nvmrc inválido: "${nvmrc}"`);
} else {
  warn('falta .nvmrc: el runner local/CI usará package.json.engines.node; el buildpack también lo lee');
}

if (await exists('package-lock.json')) {
  const lock = JSON.parse(await read('package-lock.json'));
  if (pkg.version === localBaseManifest.version && lock.version === localBaseManifest.version && lock.packages?.['']?.version === localBaseManifest.version) {
    ok(`versión sincronizada (${localBaseManifest.version}) en addon/config.js, package.json y package-lock.json`);
  } else {
    fail(`versiones desincronizadas: config=${localBaseManifest.version}, package=${pkg.version}, lock=${lock.version}`);
  }
}

const procfile = (await read('Procfile')).trim();
if (procfile === 'web: node server.js') ok('Procfile web: node server.js (Herokuish /start web lo ejecuta)');
else fail(`Procfile inesperado: "${procfile}"`);

// Dokku ≥0.31 (Beamup usa 0.34) sólo lee los healthchecks de app.json; el
// archivo CHECKS se conserva por compatibilidad pero el servidor lo ignora.
{
  let appJson = null;
  try { appJson = JSON.parse(await read('app.json')); } catch { /* se informa abajo */ }
  const webChecks = Array.isArray(appJson?.healthchecks?.web) ? appJson.healthchecks.web : [];
  const startup = webChecks.find(check => check?.type === 'startup' && check?.path === '/health');
  if (!appJson) fail('app.json ausente o inválido: Dokku no tendría healthcheck de arranque');
  else if (!startup) fail('app.json debe declarar healthchecks.web con un check "startup" sobre /health');
  else {
    const attempts = Number(startup.attempts) || 3;
    const wait = Number(startup.wait) || 5;
    const timeout = Number(startup.timeout) || 5;
    const windowS = attempts * (wait + timeout);
    if (windowS < 60) warn(`healthcheck de arranque muy ajustado (${windowS} s): un host lento rechazaría el push aunque la app esté bien`);
    else ok(`app.json healthchecks.web: /health con ${attempts} intentos (ventana ≈ ${windowS} s) para despliegues sin corte`);
    if (startup.content && !/"ok":true/.test(startup.content)) warn('healthcheck.content no coincide con la respuesta de /health ("ok":true)');
  }
  if (await exists('CHECKS')) ok('CHECKS presente (sólo lo leían Dokku < 0.31; en Beamup manda app.json)');
}

// Beamup inyecta PORT y el proceso debe escuchar en 0.0.0.0.
const server = await read('server.js');
if (/process\.env\.PORT/.test(server)) ok('server.js lee PORT del entorno');
else fail('server.js no lee PORT');
if (/process\.env\.HOST \|\| '0\.0\.0\.0'/.test(server)) ok('server.js escucha en 0.0.0.0 por defecto');
else fail('server.js debe escuchar en 0.0.0.0 (HOST)');
if (/server\.keepAliveTimeout\s*=\s*65_000/.test(server) && /server\.headersTimeout\s*=\s*66_000/.test(server)) {
  ok('server.js fija keepAliveTimeout/headersTimeout en 65/66 s; el keepalive_timeout efectivo del proxy no está verificado');
} else {
  warn('server.js no fija keepAliveTimeout/headersTimeout en 65/66 s; revisa el keep-alive detrás de nginx');
}

const beamupFile = JSON.parse(await read('beamup.json'));
const slug = String(beamupFile.projectName || '');
if (/^[a-z0-9-]+$/.test(slug)) ok(`beamup.json fija el proyecto "${slug}"`);
else fail('beamup.json.projectName sólo admite minúsculas, dígitos y guiones');

let lintManifest = null;
try { ({ lintManifest } = await import('stremio-addon-linter')); } catch { warn('instala stremio-addon-linter (npm i -D stremio-addon-linter) para el lint completo'); }
if (lintManifest) {
  const sampleManifest = {
    ...localBaseManifest,
    logo: `https://000000000000-${slug || 'magnetar'}.baby-beamup.club/images/magnetar-icon.png`
  };
  const { valid, errors = [] } = lintManifest(sampleManifest);
  if (valid) ok(`stremio-addon-linter (offline): manifiesto local ${localBaseManifest.version} válido`);
  else fail(`stremio-addon-linter (offline) rechaza el manifiesto local: ${errors.map(e => e.message).join('; ')}`);
  const localBytes = manifestByteLength(sampleManifest);
  if (localBytes > STREMIO_MANIFEST_MAX_BYTES) fail(`manifiesto local de ${localBytes} bytes: supera el límite de ${STREMIO_MANIFEST_MAX_BYTES} de Stremio`);
  else ok(`tamaño del manifiesto local: ${localBytes}/${STREMIO_MANIFEST_MAX_BYTES} bytes`);
}

// La plantilla de Beamup declara `proxy_cache_valid 200 302 2h`, pero no
// incluye `proxy_ignore_headers`: Cache-Control y X-Accel-Expires tienen
// prioridad. No se verifica aquí el nginx efectivo de la instancia. El endpoint
// manifiesto usa `no-store` si falla Nuvio al cargar el listado de catálogos;
// esa respuesta degradada no debe quedar congelada en el borde.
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

const offlineOnly = process.argv.includes('--offline');
// El primer argumento que no sea una opción es la URL.
const explicitUrl = process.argv.slice(2).find(arg => !arg.startsWith('--')) || '';
const origin = offlineOnly ? '' : (explicitUrl || predictedUrl());
const target = origin ? new URL('/manifest.json', origin).href : null;
if (target && !explicitUrl) console.log(`aviso sin URL: se comprueba ${origin} (la que calcula Beamup para tu cuenta)`);
const localOrigin = Boolean(target) && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(new URL(target).origin);

if (offlineOnly) {
  ok('modo --offline: comprobaciones de red omitidas');
} else if (!target) {
  warn('sin URL pública: pasa la URL de Beamup para comprobar el manifiesto en vivo');
} else {
  try {
    let liveHealthVersion = '';
    try {
      const healthUrl = new URL(`/health?_=${Date.now()}`, origin).href;
      const healthRes = await fetch(healthUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (healthRes.ok) {
        const health = await healthRes.json();
        if (health?.ok === true) {
          liveHealthVersion = String(health.version || '');
          ok(`/health activo${liveHealthVersion ? ` (v${liveHealthVersion})` : ''}`);
        } else {
          fail('/health respondió 200 sin {"ok":true}');
        }
      } else {
        fail(`/health respondió HTTP ${healthRes.status}`);
      }
    } catch {
      // Si el dominio aún no existe lo captura la petición principal a /manifest.json abajo.
    }

    const res = await fetch(target, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    const cacheControl = res.headers.get('cache-control') || '';
    if (!res.ok) fail(`${target} respondió HTTP ${res.status}`);
    else {
      const manifest = await res.json();
      if (manifest?.id && manifest?.version) ok(`manifiesto en vivo: ${manifest.id} ${manifest.version}`);
      else fail('la respuesta no parece un manifiesto de Stremio');
      const liveBytes = manifestByteLength(manifest);
      if (liveBytes > STREMIO_MANIFEST_MAX_BYTES) fail(`manifiesto en vivo de ${liveBytes} bytes: supera el límite de ${STREMIO_MANIFEST_MAX_BYTES} de Stremio; la instalación puede fallar aunque el JSON sea válido`);
      else ok(`tamaño del manifiesto en vivo: ${liveBytes}/${STREMIO_MANIFEST_MAX_BYTES} bytes`);
      if (liveHealthVersion && manifest?.version && manifest.version !== liveHealthVersion) {
        warn(`/manifest.json devuelve ${manifest.version} mientras /health ya corre ${liveHealthVersion} (posible respuesta cacheada por el borde)`);
      }
      // Un push rechazado por Beamup deja la instancia anterior en línea y el
      // addon "parece" sano: responde /health y sirve un manifiesto válido, sólo
      // que de la versión vieja. Comparar con la del repositorio es lo único que
      // distingue "desplegado" de "no se actualizó nada".
      // No basta con que /health sea nuevo: el borde puede seguir sirviendo
      // el manifiesto anterior. En strict, cualquiera de las dos versiones
      // distinta del commit debe bloquear el despliegue.
      const manifestVersion = String(manifest?.version || '');
      const reportedLiveVersion = liveHealthVersion || manifestVersion;
      const liveVersion = [liveHealthVersion, manifestVersion]
        .find(version => version && version !== localBaseManifest.version) || reportedLiveVersion;
      if (liveVersion && liveVersion !== localBaseManifest.version) {
        const message = `la instancia en vivo sigue en ${liveVersion} y este commit publica ${localBaseManifest.version}: el despliegue no conmutó (Beamup rechazó el push o el borde sirve una copia anterior)`;
        if (process.argv.includes('--strict')) fail(message); else warn(message);
      } else if (liveVersion) {
        ok(`versión en vivo ${liveVersion} coincide con la del repositorio`);
      }
      const cachePolicy = beamupEdgeCachePolicy(res.headers, res.status);
      const intentionallyCompacted = res.headers.get('x-magnetar-manifest-compacted') === '1';
      if (cachePolicy.cacheable) ok(`según la plantilla, el manifiesto puede cachearse en Beamup (${cachePolicy.reason}; TTL ${cachePolicy.ttlSeconds} s; Cache-Control: ${cacheControl || 'sin cabecera'})`);
      else if (intentionallyCompacted) ok(`manifiesto compacto con no-store intencionado (${cachePolicy.reason}); no se congela la variante degradada en el borde`);
      else if (localOrigin) warn(`en local el manifiesto llega sin caché (${cachePolicy.reason}; Cache-Control: ${cacheControl || 'sin cabecera'}); Nuvio no respondió o devolvió un formato inválido, o la respuesta tiene otra política no cacheable`);
      else fail(`el manifiesto no se cacheará en Beamup por defecto (${cachePolicy.reason}): falló la consulta al manifiesto de Nuvio (error HTTP/red o respuesta inválida) o la respuesta incluye una cabecera que desactiva el caché. Comprueba https://catalog.nuvio.tv/manifest.json antes de fijar la URL`);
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

      if (logo && (publicLogo || localOrigin)) {
        try {
          const logoRes = await fetch(logo, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
          const logoType = logoRes.headers.get('content-type') || '';
          if (logoRes.ok && /^image\//i.test(logoType)) ok(`logo accesible (${logoType})`);
          else fail(`logo inaccesible o con Content-Type inesperado (${logoRes.status} ${logoType})`);
        } catch (logoErr) {
          fail(`no se pudo descargar el logo ${logo}: ${logoErr?.cause?.code || logoErr?.name || 'error'}`);
        }
      }

      try {
        const cfgUrl = new URL('/configure', origin).href;
        const cfgRes = await fetch(cfgUrl, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
        if (cfgRes.ok) ok('/configure responde HTTP 200');
        else fail(`/configure respondió HTTP ${cfgRes.status}`);
      } catch {
        warn('no se pudo verificar /configure');
      }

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
