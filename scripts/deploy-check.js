/**
 * Preflight y verificación en vivo para la web publicada (Netlify o
 * Cloudflare Workers).
 *
 *   node scripts/deploy-check.js --offline
 *   node scripts/deploy-check.js --strict https://www.torrent-pro.top
 *
 * No valida ni publica un addon de Stremio. La superficie esperada es
 * web-only; las rutas addon y las antiguas APIs deben responder 404.
 */
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_VERSION } from '../addon/web-version.js';
import { normalizeDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';
import '../addon/web-http.js';
import { resolveDeployOrigin } from './netlify-build.js';
import { resolveCloudflareOrigin } from './cloudflare-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const exists = async file => { try { await access(path.join(ROOT, file)); return true; } catch { return false; } };
let failures = 0;
const ok = message => console.log(`ok   ${message}`);
const fail = message => { failures++; console.log(`FALLA ${message}`); };
const warn = message => console.log(`aviso ${message}`);

const pkg = JSON.parse(await read('package.json'));
if (pkg.scripts?.build?.includes('cloudflare-build.js')) ok('package.json declara el build del artefacto del Worker');
else fail('package.json.scripts.build debe ejecutar scripts/cloudflare-build.js (seguro ante cualquier Build command del dashboard)');
if (pkg.scripts?.['build:full']?.includes('netlify-build.js') && pkg.scripts?.['build:full']?.includes('npm test')) ok('build:full conserva la pipeline completa de verificación');
else fail('package.json.scripts.build:full debe conservar netlify-build + npm test + smoke + deploy-check');
if (pkg.scripts?.pretest?.includes('netlify-build.js')) ok('npm test genera la identidad antes de importar la aplicación');
else fail('package.json.scripts.pretest debe preparar metadatos de despliegue');
if (pkg.scripts?.['cf:build']?.includes('cloudflare-build.js')) ok('package.json declara el build de Cloudflare Workers');
else fail('package.json.scripts.cf:build debe ejecutar scripts/cloudflare-build.js');
if (!pkg.dependencies?.['serverless-http']) ok('serverless-http retirado: el Worker usa la Fetch API de la plataforma');
else fail('serverless-http era del adaptador Netlify y debe retirarse');
if (pkg.engines?.node) ok(`engines.node = ${pkg.engines.node}`);
else fail('package.json no declara engines.node');
if (pkg.version !== WEB_VERSION) fail(`web-version.js no coincide con package.json (${WEB_VERSION} != ${pkg.version})`);
if (/^\d+\.\d+\.\d+$/.test(pkg.devDependencies?.wrangler || '')) ok(`wrangler fijado en devDependencies (${pkg.devDependencies.wrangler})`);
else fail('wrangler debe estar fijado (versión exacta) en devDependencies para que Workers Builds use la versión probada');

const lock = JSON.parse(await read('package-lock.json'));
if (lock.version === pkg.version && lock.packages?.['']?.version === pkg.version) ok(`versión web sincronizada (${WEB_VERSION})`);
else fail('package.json y package-lock.json tienen versiones desincronizadas');

const wrangler = await read('wrangler.toml');
for (const [pattern, label] of [
  [/main\s*=\s*"worker\/index\.js"/, 'declara worker/index.js como entrada'],
  [/directory\s*=\s*"\.\/dist"/, 'sirve dist/ como Workers Assets'],
  [/binding\s*=\s*"ASSETS"/, 'expone los assets como binding ASSETS'],
  [/run_worker_first\s*=\s*true/, 'ejecuta el Worker antes de servir assets'],
  [/\[build\][\s\S]*?command\s*=\s*"npm run cf:build"/, 'genera dist/ y worker/generated/ al desplegar']
]) {
  if (pattern.test(wrangler)) ok(`wrangler.toml ${label}`);
  else fail(`wrangler.toml no ${label}`);
}
const workerSource = await read('worker/index.js');
const workerShim = await read('worker/node-shim.js');
if (/createCloudflareHandler/.test(workerSource) && /handleWebApiRequest/.test(workerSource) && /ASSETS/.test(workerSource)
  && /cf-connecting-ip/i.test(workerShim)) {
  ok('el Worker monta solamente la entrada pública web');
} else fail('worker/index.js debe usar createCloudflareHandler y handleWebApiRequest, nunca el router histórico');

for (const file of ['public/addon.html', 'public/js/config-main.js', 'public/css/config.css']) {
  if (await exists(file)) fail(`${file} no debe publicarse en la web-only`);
}
const homeSource = await read('public/index.html');
if (/Filtros opcionales/.test(homeSource) && /id="ts-work-backdrop"/.test(homeSource) && !/id="ts-filter-source"/.test(homeSource) && !/href="\/configure"/.test(homeSource)) {
  ok('portada web con ficha tipo Netflix, filtros opcionales, sin filtro de fuente y sin configurador');
} else fail('public/index.html no declara el alcance web-only esperado');
if (/discord|ko-fi|kofi|donation-card|crypto-wallet|\/donation/i.test(homeSource)) fail('la portada conserva referencias a apoyo, Discord, donaciones o cripto');
else ok('portada sin Discord, donaciones ni cripto');
if (/baby-beamup\.club/i.test(homeSource)) fail('la portada conserva URLs absolutas del antiguo host Beamup');
else ok('portada sin URLs del antiguo host');
for (const [route, file] of [['/legal', 'legal.html'], ['/terms', 'terms.html'], ['/privacy', 'privacy.html'], ['/cookies', 'cookies.html'], ['/dmca', 'dmca.html']]) {
  if (!await exists(`public/${file}`)) { fail(`falta public/${file} para ${route}`); continue; }
  const legal = await read(`public/${file}`);
  if (/class="site-footer"/.test(legal) && /href="\/dmca"/.test(legal) && !/discord|ko-fi|kofi|donation-card|crypto-wallet/i.test(legal)) ok(`${route} tiene documento y pie legal común`);
  else fail(`${route} no cumple el contrato de pie legal o conserva apoyos externos`);
}

if (await exists('worker/generated/deploy-meta.js')) {
  const generated = await read('worker/generated/deploy-meta.js');
  const revision = generated.match(/CF_BUILD_REVISION\s*=\s*"([a-f0-9]{7,40})"/i)?.[1] || '';
  if (normalizeDeployRevision(revision)) ok(`módulo de despliegue del Worker generado (${revision})`);
  else fail('el módulo generado no contiene un SHA válido');
} else warn('no hay módulo generado: ejecuta npm run cf:build antes de empaquetar');

if (await exists('worker/generated/pages.js')) {
  const pages = await read('worker/generated/pages.js');
  if (/export const PAGES = \{/.test(pages) && /index\.html/.test(pages)) ok('HTML del Worker incrustado en el bundle');
  else fail('worker/generated/pages.js no contiene los HTML esperados');
} else warn('no hay HTML incrustado: ejecuta npm run cf:build antes de empaquetar');

if (await exists('dist')) {
  // dist/ es el directorio de Workers Assets (CSS, JS e imágenes). Los HTML
  // y deploy-revision.json se sirven dinámicamente: el assets layer
  // reemplazaba sus cabeceras (CSP, no-store) en las rutas que coincidían
  // con un archivo.
  if (await exists('dist/deploy-revision.json')) fail('dist/deploy-revision.json se sirve dinámicamente: no debe existir como asset');
  else ok('deploy-revision.json se sirve dinámicamente con no-store');
  const pagesSource = await read('worker/generated/pages.js');
  const pagesMatch = pagesSource.match(/export const PAGES = (\{[\s\S]*\});/);
  const pages = pagesMatch ? JSON.parse(pagesMatch[1]) : {};
  const generated = await read('worker/generated/deploy-meta.js');
  const revision = normalizeDeployRevision(generated.match(/CF_BUILD_REVISION\s*=\s*"([a-f0-9]{7,40})"/i)?.[1]);
  const builtHome = pages['/index.html'] || '';
  if (revision && builtHome.includes(`<meta name="magnetar-deploy-revision" content="${revision}">`)) ok('la portada del bundle lleva la misma identidad');
  else fail('la portada del bundle no lleva el SHA del módulo generado');
  if (/baby-beamup\.club/i.test(builtHome)) fail('el bundle del Worker conserva URLs del antiguo host Beamup');
  const artifactOrigin = resolveCloudflareOrigin(process.env);
  const artifactSocialImage = `${artifactOrigin}/images/torrent-pro-og.png`;
  const artifactSocialTags = [
    `<meta property="og:url" content="${artifactOrigin}/">`,
    `<meta property="og:image" content="${artifactSocialImage}">`,
    `<meta name="twitter:image" content="${artifactSocialImage}">`
  ];
  if (artifactSocialTags.some(tag => !builtHome.includes(tag))) fail(`el bundle del Worker no publica Open Graph/Twitter con el origen ${artifactOrigin}`);
  else ok(`Open Graph/Twitter del bundle usan ${artifactOrigin}`);
} else warn('dist/ aún no existe: ejecuta npm run cf:build para probar el artefacto');

const offlineOnly = process.argv.includes('--offline');
const strict = process.argv.includes('--strict');
const rawExpectedRevision = String(process.env.EXPECTED_COMMIT || '').trim();
const expectedRevision = normalizeDeployRevision(rawExpectedRevision);
const explicitUrl = process.argv.slice(2).find(arg => !arg.startsWith('--')) || '';
const origin = offlineOnly ? '' : (explicitUrl || String(process.env.NETLIFY_URL || process.env.WEB_URL || '').trim());
if (rawExpectedRevision && !expectedRevision) fail('EXPECTED_COMMIT debe ser un SHA hexadecimal de 7 a 40 caracteres');

if (offlineOnly) {
  ok('modo --offline: comprobaciones de red omitidas');
} else if (!origin) {
  warn('sin URL pública: pasa la URL del despliegue o define NETLIFY_URL/CLOUDFLARE_WORKER_URL/WEB_URL');
} else {
  const get = pathname => fetch(new URL(pathname, origin), {
    headers: { 'cache-control': 'no-cache', pragma: 'no-cache' },
    signal: AbortSignal.timeout(12_000)
  });
  const liveProblem = message => { if (strict) fail(message); else warn(message); };
  const identity = (body, label) => {
    const revision = normalizeDeployRevision(body?.revision) || normalizeDeployRevision(body?.commit);
    if (body?.ok !== true) liveProblem(`${label} respondió sin {"ok":true}`);
    if (String(body?.version || '') !== WEB_VERSION) liveProblem(`${label} sirve la versión ${body?.version || 'desconocida'} y se esperaba ${WEB_VERSION}`);
    if (expectedRevision && !sameDeployRevision(revision, expectedRevision)) liveProblem(`${label} no acredita ${expectedRevision} (recibido ${revision || 'sin SHA'})`);
    return revision;
  };

  try {
    const healthRes = await get(`/health?_=${Date.now()}`);
    if (healthRes.status !== 200) liveProblem(`/health respondió HTTP ${healthRes.status}`);
    else {
      const health = await healthRes.json();
      identity(health, '/health');
      if (healthRes.headers.get('cache-control') !== 'no-store') liveProblem('/health debe responder Cache-Control: no-store');
      ok(`/health activo (v${health.version || 'desconocida'})`);
    }

    const statusRes = await get(`/api/status?_=${Date.now()}`);
    if (statusRes.status !== 200) liveProblem(`/api/status respondió HTTP ${statusRes.status}`);
    else {
      const status = await statusRes.json();
      identity(status, '/api/status');
      if (!Number.isFinite(status.startedAtMs) || !Number.isFinite(status.nowMs)) liveProblem('/api/status no expone startedAtMs/nowMs');
      else ok('/api/status expone ok, startedAtMs y nowMs');
    }

    const metadataRes = await get(`/deploy-revision.json?_=${Date.now()}`);
    if (metadataRes.status !== 200) liveProblem(`/deploy-revision.json respondió HTTP ${metadataRes.status}`);
    else {
      const metadata = await metadataRes.json();
      identity(metadata, '/deploy-revision.json');
      if (metadataRes.headers.get('cache-control') !== 'no-store') liveProblem('/deploy-revision.json debe responder no-store');
      else ok('metadata estático y el Worker pueden compararse por separado');
    }

    const homeRes = await get(`/?_=${Date.now()}`);
    const home = await homeRes.text();
    if (homeRes.status !== 200) liveProblem(`/ respondió HTTP ${homeRes.status}`);
    else {
      if (!home.includes('id="ts-form"') || !home.includes('Filtros opcionales')) liveProblem('la portada no contiene el buscador web con ficha y filtros opcionales');
      if (/discord|ko-fi|kofi|donation-card|crypto-wallet/i.test(home)) liveProblem('la portada sirve contenido de apoyo retirado');
      if (/baby-beamup\.club/i.test(home)) liveProblem('la portada conserva URLs absolutas del antiguo host Beamup');
      const socialImage = new URL('/images/torrent-pro-og.png', origin).href;
      const expectedSocialTags = [
        `<meta property="og:url" content="${new URL('/', origin).href}">`,
        `<meta property="og:image" content="${socialImage}">`,
        `<meta name="twitter:image" content="${socialImage}">`
      ];
      if (expectedSocialTags.some(tag => !home.includes(tag))) liveProblem(`la portada no publica Open Graph/Twitter con el origen ${origin}`);
      const marker = home.match(/<meta\s+name=["']magnetar-deploy-revision["']\s+content=["']([a-f0-9]{7,40})["'][^>]*>/i)?.[1] || '';
      if (expectedRevision && !sameDeployRevision(marker, expectedRevision)) liveProblem(`la portada no lleva el SHA esperado ${expectedRevision} (recibido ${marker || 'sin marca'})`);
      else ok('portada y buscador web disponibles con identidad de build');
      const csp = homeRes.headers.get('content-security-policy') || '';
      if (!csp.includes("connect-src 'self'") || /strem\.io/i.test(csp)) liveProblem('la portada no conserva la CSP web-only');
    }

    for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
      const response = await get(route);
      const legal = await response.text();
      if (response.status !== 200 || !legal.includes('class="site-footer"') || !legal.includes('href="/dmca"')) liveProblem(`${route} debe servir su documento con el pie legal común (HTTP ${response.status})`);
      else ok(`${route} disponible con pie legal`);
      if (route === '/dmca' && !legal.includes('No almacenamos archivos de vídeo, torrents ni contenido multimedia')) liveProblem('/dmca perdió la declaración exacta de no almacenamiento');
    }

    const retiredSupport = await get('/donation');
    await retiredSupport.arrayBuffer();
    if (retiredSupport.status !== 404) liveProblem(`/donation debe responder 404 (respondió ${retiredSupport.status})`);
    else ok('/donation retirada (404)');

    const titlesRes = await get('/api/torrent-search/titles?q=M');
    if (titlesRes.status !== 200) liveProblem(`el autocompletado respondió HTTP ${titlesRes.status}`);
    else {
      const titles = await titlesRes.json();
      if (!Array.isArray(titles.titles)) liveProblem('el autocompletado no devolvió titles[]');
      else ok('API de búsqueda y autocompletado disponibles');
    }

    for (const route of ['/manifest.json', '/configure', '/stream/movie/tt0133093.json', '/catalog/movie/cm_top.json', '/meta/movie/tt0133093.json', '/api/platforms']) {
      const response = await get(route);
      const body = await response.text();
      if (response.status !== 404) liveProblem(`${route} debe responder 404 en la web-only (respondió ${response.status})`);
      else {
        let jsonBody = {};
        try { jsonBody = JSON.parse(body); } catch {}
        if (jsonBody.code !== 'NOT_FOUND' || response.headers.get('cache-control') !== 'no-store') liveProblem(`${route} debe devolver el 404 JSON no-store de la web-only`);
        else ok(`${route} retirada (404)`);
      }
    }
  } catch (error) {
    liveProblem(`no se pudo comprobar ${origin}: ${error?.cause?.code || error?.message || error}`);
  }
}

console.log(failures
  ? `\n${failures} problema(s): corrige el despliegue web antes de publicarlo.`
  : '\nSin problemas bloqueantes: web lista para Cloudflare Workers.');
process.exit(failures ? 1 : 0);
