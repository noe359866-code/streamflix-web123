/**
 * Prepara el artefacto de Cloudflare Workers sin modificar las fuentes públicas.
 *
 * Es el equivalente a `scripts/netlify-build.js` para el Worker: copia
 * `public/` a `dist/` (directorio de Workers Assets), incrusta el SHA y el
 * origen público en el HTML, publica `deploy-revision.json` y genera el
 * módulo `worker/generated/deploy-meta.js` con la identidad del despliegue
 * (el Worker no puede leer `package.json` ni el SHA del entorno en runtime).
 *
 * El origen público sale de `PUBLIC_ORIGIN` (la URL pública del Worker, p.
 * ej. `https://torrent-pro.tu-subdominio.workers.dev` o un dominio propio); sin
 * él se conserva el origen por defecto del repositorio.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDeployRevision } from '../addon/deploy-info.js';
import {
  DEFAULT_DEPLOY_ORIGIN,
  injectDeployRevision,
  resolveBuildRevision,
  resolveDeployOrigin
} from './netlify-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META_MODULE = path.join('worker', 'generated', 'deploy-meta.js');

/** Origen público HTTPS del Worker; `PUBLIC_ORIGIN` manda, si no el defecto del Worker. */
export function resolveCloudflareOrigin(env = process.env) {
  const candidate = String(env?.PUBLIC_ORIGIN || env?.MAGNETAR_WEB_ORIGIN || '').trim();
  if (!candidate) return 'https://www.torrent-pro.top';
  if (/^https:\/\//i.test(candidate)) return resolveDeployOrigin({ DEPLOY_PRIME_URL: candidate });
  // Solo se permite http en orígenes locales de desarrollo (wrangler dev):
  // un deploy real siempre es https y un origen http ajeno se rechaza.
  if (/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]|169\.254\.)/i.test(candidate)) return candidate;
  return 'https://www.torrent-pro.top';
}

async function htmlFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await htmlFiles(absolute));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) files.push(absolute);
  }
  return files;
}

async function writeGeneratedModule(rootDir, metadata) {
  const destination = path.join(rootDir, META_MODULE);
  await mkdir(path.dirname(destination), { recursive: true });
  const source = `// Generado por scripts/cloudflare-build.js; no editar ni confirmar.\n`
    + `export const CF_BUILD_REVISION = ${JSON.stringify(metadata.revision)};\n`
    + `export const CF_WEB_VERSION = ${JSON.stringify(metadata.version)};\n`
    + `if (CF_BUILD_REVISION && !process.env.CF_DEPLOY_REVISION) process.env.CF_DEPLOY_REVISION = CF_BUILD_REVISION;\n`
    + `if (CF_WEB_VERSION && !process.env.MAGNETAR_WEB_VERSION) process.env.MAGNETAR_WEB_VERSION = CF_WEB_VERSION;\n`;
  await writeFile(destination, source, 'utf8');
}

/**
 * Incrustas los HTML en el bundle del Worker. Los estáticos de Workers Assets
 * reemplazan las cabeceras del handler (CSP, Cache-Control) en las rutas que
 * coinciden con un archivo, así que el Worker sirve los HTML directamente
 * para garantizar no-cache, CSP y X-Request-Id. Solo se incrusta el HTML;
 * CSS, JS e imágenes siguen por Workers Assets.
 */
async function writeGeneratedPages(rootDir, htmlDir, { origin, revision } = {}) {
  const pages = {};
  for (const file of await htmlFiles(htmlDir)) {
    let html = await readFile(file, 'utf8');
    if (origin) html = html.replaceAll(DEFAULT_DEPLOY_ORIGIN, origin);
    if (revision) html = injectDeployRevision(html, revision);
    const rel = `/${path.relative(htmlDir, file).split(path.sep).join('/')}`;
    pages[rel] = html;
  }
  const destination = path.join(rootDir, 'worker', 'generated', 'pages.js');
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, `// Generado por scripts/cloudflare-build.js; no editar ni confirmar.\nexport const PAGES = ${JSON.stringify(pages, null, 2)};\n`, 'utf8');
}

export async function prepareCloudflareBuild({
  rootDir = ROOT,
  revision = resolveBuildRevision(process.env, rootDir),
  origin = resolveCloudflareOrigin(process.env),
  functionsOnly = false
} = {}) {
  const normalized = normalizeDeployRevision(revision);
  if (!normalized) {
    throw new Error('No se pudo determinar el SHA del despliegue. Define COMMIT_REF, GITHUB_SHA o GIT_REV; no se publica un artefacto sin identidad.');
  }
  const packageJson = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'));
  if (typeof packageJson.version !== 'string' || !packageJson.version.trim()) {
    throw new Error('package.json debe declarar la versión pública');
  }
  const metadata = {
    revision: normalized,
    version: packageJson.version,
    origin: String(origin || DEFAULT_DEPLOY_ORIGIN)
  };
  await writeGeneratedModule(rootDir, metadata);
  await writeGeneratedPages(rootDir, path.join(rootDir, 'public'), { origin: metadata.origin, revision: normalized });
  if (functionsOnly) return metadata;

  const publishDir = path.join(rootDir, 'dist');
  await rm(publishDir, { recursive: true, force: true });
  await mkdir(publishDir, { recursive: true });
  await cp(path.join(rootDir, 'public'), publishDir, { recursive: true });
  // Los HTML y `deploy-revision.json` no se publican como assets: Workers
  // Assets reemplazaba las cabeceras del handler (CSP, Cache-Control) en las
  // rutas que coincidían con un archivo. Los HTML viven solo en el bundle
  // (worker/generated/pages.js) y /deploy-revision.json se sirve
  // dinámicamente con no-store.
  for (const file of await htmlFiles(publishDir)) {
    await rm(file, { force: true });
  }
  await rm(path.join(publishDir, 'deploy-revision.json'), { force: true });
  return metadata;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    const functionsOnly = process.argv.includes('--functions-only');
    const metadata = await prepareCloudflareBuild({ functionsOnly });
    console.log(`Cloudflare Workers: ${metadata.version} (${metadata.revision})${functionsOnly ? ' — módulo generado' : ` — dist/ preparado (${metadata.origin})`}`);
  } catch (error) {
    console.error(`::error::${error?.message || error}`);
    process.exitCode = 1;
  }
}
