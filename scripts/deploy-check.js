/**
 * Preflight y verificación en vivo para la web publicada en Netlify.
 *
 *   node scripts/deploy-check.js --offline
 *   node scripts/deploy-check.js --strict https://torrent-pro.netlify.app
 *
 * No valida ni publica un addon de Stremio. La superficie esperada es web-only;
 * las rutas addon y las antiguas APIs deben responder 404.
 */
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_VERSION } from '../addon/web-version.js';
import { normalizeDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';
import '../addon/web-http.js';
import { resolveDeployOrigin } from './netlify-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFile(path.join(ROOT, file), 'utf8');
const exists = async file => { try { await access(path.join(ROOT, file)); return true; } catch { return false; } };
let failures = 0;
const ok = message => console.log(`ok   ${message}`);
const fail = message => { failures++; console.log(`FALLA ${message}`); };
const warn = message => console.log(`aviso ${message}`);

const pkg = JSON.parse(await read('package.json'));
if (pkg.scripts?.build?.includes('netlify-build.js')) ok('package.json declara el build de Netlify');
else fail('package.json.scripts.build debe ejecutar scripts/netlify-build.js');
if (pkg.scripts?.pretest?.includes('netlify-build.js')) ok('npm test genera la identidad antes de importar la Function');
else fail('package.json.scripts.pretest debe preparar metadatos de Netlify');
if (pkg.dependencies?.['serverless-http']) ok('serverless-http es una dependencia de producción');
else fail('falta serverless-http en dependencies');
if (pkg.engines?.node) ok(`engines.node = ${pkg.engines.node}`);
else fail('package.json no declara engines.node');
if (pkg.version !== WEB_VERSION) fail(`web-version.js no coincide con package.json (${WEB_VERSION} != ${pkg.version})`);

const lock = JSON.parse(await read('package-lock.json'));
if (lock.version === pkg.version && lock.packages?.['']?.version === pkg.version) ok(`versión web sincronizada (${WEB_VERSION})`);
else fail('package.json y package-lock.json tienen versiones desincronizadas');

const netlify = await read('netlify.toml');
for (const [pattern, label] of [
  [/publish\s*=\s*"dist"/, 'publica dist/'],
  [/directory\s*=\s*"netlify\/functions"/, 'declara netlify/functions'],
  [/node_bundler\s*=\s*"esbuild"/, 'usa el bundler esbuild'],
  [/from\s*=\s*"\/api\/\*"/, 'reescribe /api/*'],
  [/from\s*=\s*"\/\*"[\s\S]*?to\s*=\s*"\/\.netlify\/functions\/server\/:splat"[\s\S]*?force\s*=\s*false/, 'conserva los estáticos y envía el resto a la Function']
]) {
  if (pattern.test(netlify)) ok(`netlify.toml ${label}`);
  else fail(`netlify.toml no ${label}`);
}
const functionSource = await read('netlify/functions/server.js');
if (/serverless-http/.test(functionSource) && /handleWebApiRequest/.test(functionSource) && !/legacy-http|handleApiRequest/.test(functionSource)) {
  ok('la Function monta solamente la entrada pública web');
} else fail('netlify/functions/server.js debe usar serverless-http y handleWebApiRequest, nunca el router histórico');

for (const file of ['public/addon.html', 'public/js/config-main.js', 'public/css/config.css']) {
  if (await exists(file)) fail(`${file} no debe publicarse en la web-only`);
}
const homeSource = await read('public/index.html');
if (/Filtro de idioma fijo y estricto/.test(homeSource) && /id="ts-filter-source"/.test(homeSource) && !/href="\/configure"/.test(homeSource)) {
  ok('portada web con política ES estricta, filtro de fuentes y sin configurador');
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

if (await exists('netlify/functions/generated/deploy-meta.js')) {
  const generated = await read('netlify/functions/generated/deploy-meta.js');
  const revision = generated.match(/NETLIFY_BUILD_REVISION\s*=\s*"([a-f0-9]{7,40})"/i)?.[1] || '';
  if (normalizeDeployRevision(revision)) ok(`módulo de despliegue generado (${revision})`);
  else fail('el módulo generado no contiene un SHA válido');
} else warn('no hay módulo generado: ejecuta npm run netlify:prepare antes de empaquetar');

if (await exists('dist/deploy-revision.json')) {
  try {
    const metadata = JSON.parse(await read('dist/deploy-revision.json'));
    const revision = normalizeDeployRevision(metadata.revision);
    if (metadata.ok === true && metadata.version === WEB_VERSION && revision) ok(`artefacto dist/ identificado como ${revision}`);
    else fail('dist/deploy-revision.json no coincide con la versión o no tiene SHA');
    const builtHome = await read('dist/index.html');
    if (revision && builtHome.includes(`<meta name="magnetar-deploy-revision" content="${revision}">`)) ok('la portada de dist/ lleva la misma identidad');
    else fail('la portada de dist/ no lleva el SHA de deploy-revision.json');
    if (/baby-beamup\.club/i.test(builtHome)) fail('el artefacto dist/ conserva URLs del antiguo host Beamup');
    const artifactOrigin = resolveDeployOrigin();
    const artifactSocialImage = `${artifactOrigin}/images/magnetar-og.png`;
    const artifactSocialTags = [
      `<meta property="og:url" content="${artifactOrigin}/">`,
      `<meta property="og:image" content="${artifactSocialImage}">`,
      `<meta name="twitter:image" content="${artifactSocialImage}">`
    ];
    if (artifactSocialTags.some(tag => !builtHome.includes(tag))) fail(`el artefacto dist/ no publica Open Graph/Twitter con el origen ${artifactOrigin}`);
    else ok(`Open Graph/Twitter del artefacto usan ${artifactOrigin}`);
  } catch (error) { fail(`no se pudo validar dist/: ${error?.message || error}`); }
} else warn('dist/ aún no existe: ejecuta npm run netlify:prepare para probar el artefacto');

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
  warn('sin URL pública: pasa la URL de Netlify o define NETLIFY_URL/WEB_URL');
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
      else ok('metadata estático y Function pueden compararse por separado');
    }

    const homeRes = await get(`/?_=${Date.now()}`);
    const home = await homeRes.text();
    if (homeRes.status !== 200) liveProblem(`/ respondió HTTP ${homeRes.status}`);
    else {
      if (!home.includes('id="ts-form"') || !home.includes('Filtro de idioma fijo y estricto')) liveProblem('la portada no contiene el buscador web con filtro ES estricto');
      if (/discord|ko-fi|kofi|donation-card|crypto-wallet/i.test(home)) liveProblem('la portada sirve contenido de apoyo retirado');
      if (/baby-beamup\.club/i.test(home)) liveProblem('la portada conserva URLs absolutas del antiguo host Beamup');
      const socialImage = new URL('/images/magnetar-og.png', origin).href;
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
  : '\nSin problemas bloqueantes: web lista para Netlify.');
process.exit(failures ? 1 : 0);
