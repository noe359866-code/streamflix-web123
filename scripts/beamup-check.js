/**
 * Comprobaciones locales y en vivo para el despliegue web en Beamup/Dokku.
 *
 *   node scripts/beamup-check.js --offline
 *   node scripts/beamup-check.js https://HASH-magnetar.baby-beamup.club
 *   node scripts/beamup-check.js --strict URL   # exige que la web ya exista
 *
 * No valida ni publica un manifiesto de Stremio. La superficie esperada es la
 * portada, páginas legales, /health, /api/status y la búsqueda; las rutas addon
 * y la antigua página de apoyo deben dar 404.
 */
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_VERSION } from '../addon/web-version.js';
import { normalizeDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';
import '../addon/web-http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const exists = async file => { try { await access(path.join(ROOT, file)); return true; } catch { return false; } };

let failures = 0;
const ok = message => console.log(`ok   ${message}`);
const fail = message => { failures++; console.log(`FALLA ${message}`); };
const warn = message => console.log(`aviso ${message}`);

if (await exists('Dockerfile')) fail('hay un Dockerfile en la raíz: Beamup/Dokku lo elegiría en vez del buildpack');
else ok('sin Dockerfile en la raíz: Dokku usa el buildpack de Node');
ok('grafo de la entrada pública addon/web-http.js importado correctamente');

const pkg = JSON.parse(await read('package.json'));
if (pkg.scripts?.start === 'node server.js') ok('package.json declara scripts.start');
else fail('package.json.scripts.start debe ser "node server.js"');
if (pkg.engines?.node) ok(`engines.node = ${pkg.engines.node}`);
else fail('package.json no declara engines.node');
if (pkg.version !== WEB_VERSION) fail(`web-version.js no coincide con package.json (${WEB_VERSION} != ${pkg.version})`);

if (await exists('.nvmrc')) {
  const nvmrc = (await read('.nvmrc')).trim();
  if (/^\d+(?:\.\d+){0,2}$/.test(nvmrc) && Number(nvmrc.split('.')[0]) >= 18) ok(`.nvmrc fija Node ${nvmrc}`);
  else fail(`.nvmrc inválido: "${nvmrc}"`);
} else {
  warn('falta .nvmrc: se usará package.json.engines.node');
}

if (await exists('package-lock.json')) {
  const lock = JSON.parse(await read('package-lock.json'));
  if (pkg.version === WEB_VERSION && lock.version === WEB_VERSION && lock.packages?.['']?.version === WEB_VERSION) {
    ok(`versión web sincronizada (${WEB_VERSION}) en package.json y package-lock.json`);
  } else {
    fail(`versiones desincronizadas: web=${WEB_VERSION}, package=${pkg.version}, lock=${lock.version}`);
  }
} else {
  fail('falta package-lock.json');
}

const procfile = (await read('Procfile')).trim();
if (procfile === 'web: node server.js') ok('Procfile web: node server.js');
else fail(`Procfile inesperado: "${procfile}"`);

{
  let appJson = null;
  try { appJson = JSON.parse(await read('app.json')); } catch {}
  const webChecks = Array.isArray(appJson?.healthchecks?.web) ? appJson.healthchecks.web : [];
  const startup = webChecks.find(check => check?.type === 'startup' && check?.path === '/health');
  if (!appJson) fail('app.json ausente o inválido');
  else if (!startup) fail('app.json debe declarar un healthcheck startup sobre /health');
  else {
    const attempts = Number(startup.attempts) || 3;
    const wait = Number(startup.wait) || 5;
    const timeout = Number(startup.timeout) || 5;
    const windowS = attempts * (wait + timeout);
    if (windowS < 60) warn(`healthcheck de arranque muy ajustado (${windowS} s)`);
    else ok(`app.json healthchecks.web: /health con ventana ≈ ${windowS} s`);
    if (startup.content && !/"ok":true/.test(startup.content)) warn('healthcheck.content no coincide con /health');
  }
  if (await exists('CHECKS')) ok('CHECKS presente por compatibilidad; en Beamup manda app.json');
}

const server = await read('server.js');
if (/process\.env\.PORT/.test(server)) ok('server.js lee PORT del entorno');
else fail('server.js no lee PORT');
if (/process\.env\.HOST \|\| '0\.0\.0\.0'/.test(server)) ok('server.js escucha en 0.0.0.0 por defecto');
else fail('server.js debe escuchar en 0.0.0.0 (HOST)');
if (/server\.keepAliveTimeout\s*=\s*65_000/.test(server) && /server\.headersTimeout\s*=\s*66_000/.test(server)) {
  ok('server.js fija keepAliveTimeout/headersTimeout en 65/66 s');
} else {
  warn('server.js no fija keepAliveTimeout/headersTimeout en 65/66 s');
}
if (/from '\.\/addon\/web-http\.js'/.test(server) && !/handleApiRequest/.test(server)) {
  ok('server.js monta solamente la entrada pública web');
} else {
  fail('server.js debe importar handleWebApiRequest desde addon/web-http.js, nunca el router histórico');
}

for (const file of ['public/addon.html', 'public/js/config-main.js', 'public/css/config.css']) {
  if (await exists(file)) fail(`${file} no debe publicarse en la web-only`);
}
const homeSource = await read('public/index.html');
if (/Filtro de idioma fijo y estricto/.test(homeSource) && /id="ts-filter-source"/.test(homeSource) && !/href="\/configure"/.test(homeSource)) {
  ok('portada web con política ES estricta, filtro de fuentes y sin configurador');
} else {
  fail('public/index.html no declara el alcance web-only esperado');
}
if (/discord|ko-fi|kofi|donation-card|crypto-wallet|\/donation/i.test(homeSource)) {
  fail('la portada conserva referencias a apoyo, Discord, donaciones o cripto');
} else {
  ok('portada sin Discord, donaciones ni cripto');
}
for (const [route, file] of [['/legal', 'legal.html'], ['/terms', 'terms.html'], ['/privacy', 'privacy.html'], ['/cookies', 'cookies.html'], ['/dmca', 'dmca.html']]) {
  if (!await exists(`public/${file}`)) {
    fail(`falta public/${file} para ${route}`);
    continue;
  }
  const legal = await read(`public/${file}`);
  if (/class="site-footer"/.test(legal) && /href="\/dmca"/.test(legal) && !/discord|ko-fi|kofi|donation-card|crypto-wallet/i.test(legal)) {
    ok(`${route} tiene documento y pie legal común`);
  } else {
    fail(`${route} no cumple el contrato de pie legal o conserva apoyos externos`);
  }
}

const beamupFile = JSON.parse(await read('beamup.json'));
const slug = String(beamupFile.projectName || '');
if (/^[a-z0-9-]+$/.test(slug)) ok(`beamup.json fija el proyecto "${slug}"`);
else fail('beamup.json.projectName sólo admite minúsculas, dígitos y guiones');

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
const strict = process.argv.includes('--strict');
const rawExpectedRevision = String(process.env.EXPECTED_COMMIT || '').trim();
const expectedRevision = normalizeDeployRevision(rawExpectedRevision);
const explicitUrl = process.argv.slice(2).find(arg => !arg.startsWith('--')) || '';
const origin = offlineOnly ? '' : (explicitUrl || predictedUrl());
if (origin && !explicitUrl) console.log(`aviso sin URL: se comprueba ${origin}`);

if (offlineOnly) {
  ok('modo --offline: comprobaciones de red omitidas');
} else if (!origin) {
  warn('sin URL pública: pasa la URL de Beamup para comprobar la web en vivo');
} else {
  const get = (pathname, options = {}) => fetch(new URL(pathname, origin), {
    ...options,
    signal: AbortSignal.timeout(10_000)
  });
  const requireOk = (res, label) => {
    if (!res.ok) throw new Error(`${label} respondió HTTP ${res.status}`);
  };

  try {
    if (rawExpectedRevision && !expectedRevision) throw new Error('EXPECTED_COMMIT debe ser un SHA hexadecimal de 7 a 40 caracteres');
    const healthRes = await get(`/health?_=${Date.now()}`, { headers: { accept: 'application/json' } });
    requireOk(healthRes, '/health');
    const health = await healthRes.json();
    if (health?.ok !== true) throw new Error('/health respondió sin {"ok":true}');
    const liveVersion = String(health.version || '');
    if (!liveVersion) throw new Error('/health no informa de versión');
    let liveRevision = normalizeDeployRevision(health.revision) || normalizeDeployRevision(health.commit);
    ok(`/health activo (v${liveVersion})`);
    if (liveVersion !== WEB_VERSION) {
      const message = `la instancia en vivo sigue en ${liveVersion} y este commit publica ${WEB_VERSION}: el despliegue no conmutó o el borde sirve una copia anterior`;
      if (strict) fail(message); else warn(message);
    } else {
      ok(`versión en vivo ${liveVersion} coincide con la del repositorio`);
    }

    const statusRes = await get('/api/status', { headers: { accept: 'application/json' } });
    requireOk(statusRes, '/api/status');
    const status = await statusRes.json();
    if (status?.ok !== true || !Number.isFinite(status.startedAtMs) || !Number.isFinite(status.nowMs)) {
      throw new Error('/api/status no exponen el contrato ok/startedAtMs/nowMs');
    }
    ok('/api/status expone ok, startedAtMs y nowMs');
    liveRevision = liveRevision || normalizeDeployRevision(status.revision) || normalizeDeployRevision(status.commit);
    if (expectedRevision) {
      if (!liveRevision) {
        const message = `la instancia no publica un commit válido y no puede acreditar ${expectedRevision}: no se debe dar el despliegue por verificado sólo porque coincida la versión`;
        if (strict) fail(message); else warn(message);
      } else if (!sameDeployRevision(liveRevision, expectedRevision)) {
        const message = `la instancia en vivo sirve el commit ${liveRevision} y este despliegue espera ${expectedRevision}: el contenido puede ser anterior aunque la versión coincida`;
        if (strict) fail(message); else warn(message);
      } else {
        ok(`commit en vivo ${liveRevision} coincide con el despliegue esperado`);
      }
    }

    const homeRes = await get('/');
    requireOk(homeRes, '/');
    const home = await homeRes.text();
    if (!home.includes('id="ts-form"') || !home.includes('Filtro de idioma fijo y estricto')) {
      throw new Error('la portada no contiene el buscador web con filtro ES estricto');
    }
    ok('portada y buscador web disponibles');

    for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
      const legalRes = await get(route);
      const legal = await legalRes.text();
      if (legalRes.status !== 200 || !legal.includes('class="site-footer"') || !legal.includes('href="/dmca"')) {
        fail(`${route} debe servir su documento con el pie legal común (respondió ${legalRes.status})`);
      } else {
        ok(`${route} disponible con pie legal`);
      }
    }
    const retiredSupport = await get('/donation');
    await retiredSupport.arrayBuffer();
    if (retiredSupport.status !== 404) fail(`/donation debe responder 404 (respondió ${retiredSupport.status})`);
    else ok('/donation retirada (404)');

    const titlesRes = await get('/api/torrent-search/titles?q=M', { headers: { accept: 'application/json' } });
    requireOk(titlesRes, '/api/torrent-search/titles');
    const titles = await titlesRes.json();
    if (!Array.isArray(titles.titles)) throw new Error('el autocompletado no devolvió titles[]');
    ok('API de búsqueda y autocompletado disponibles');

    for (const route of ['/manifest.json', '/configure', '/stream/movie/tt0133093.json', '/catalog/movie/cm_top.json', '/meta/movie/tt0133093.json']) {
      const res = await get(route);
      await res.arrayBuffer();
      if (res.status !== 404) fail(`${route} debe responder 404 en la web-only (respondió ${res.status})`);
      else ok(`${route} retirada (404)`);
    }
  } catch (error) {
    const code = error?.cause?.code || error?.name || 'error';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      const message = `la web aún no existe en ${origin}: falta el primer despliegue en Beamup`;
      if (strict) fail(message); else warn(message);
    } else {
      fail(`no se pudo comprobar ${origin}: ${error?.message || code}`);
    }
  }
}

console.log(failures
  ? `\n${failures} problema(s): corrige el despliegue web antes de publicarlo.`
  : '\nSin problemas bloqueantes: web lista para despliegue en Beamup.');
process.exit(failures ? 1 : 0);
