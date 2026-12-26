/**
 * Prepara el artefacto de Netlify sin modificar las fuentes públicas.
 *
 * Netlify expone COMMIT_REF durante el build, pero no garantiza que esté en
 * una Function al atender peticiones. Generamos un módulo ignorado por Git con
 * ese SHA y lo importamos desde la Function. También copiamos public/ a dist/,
 * añadimos el SHA al HTML y publicamos deploy-revision.json para que la CDN y
 * la Function puedan comprobarse por separado.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDeployRevision } from '../addon/deploy-info.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META_MODULE = path.join('netlify', 'functions', 'generated', 'deploy-meta.js');
export const DEFAULT_DEPLOY_ORIGIN = 'https://torrent-pro.netlify.app';

export function resolveDeployOrigin(env = process.env) {
  // URL es genérica en algunos shells/CI. Netlify Dev además inyecta URLs
  // simuladas que no identifican un deploy público: sólo se respeta una URL
  // explícita del operador en ese modo.
  const names = env?.NETLIFY_LOCAL === 'true'
    ? ['NETLIFY_URL']
    : ['DEPLOY_PRIME_URL', 'DEPLOY_URL', 'NETLIFY_URL'];
  for (const name of names) {
    const candidate = String(env?.[name] || '').trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && !url.username && !url.password
        && url.pathname === '/' && !url.search && !url.hash) return url.origin;
    } catch { /* Prueba la siguiente variable específica de Netlify. */ }
  }
  return DEFAULT_DEPLOY_ORIGIN;
}

export function injectDeployOrigin(html, origin) {
  const normalized = resolveDeployOrigin({ DEPLOY_PRIME_URL: origin });
  return String(html).replaceAll(DEFAULT_DEPLOY_ORIGIN, normalized);
}

export function resolveBuildRevision(env = process.env, cwd = ROOT) {
  for (const name of ['COMMIT_REF', 'NETLIFY_DEPLOY_REVISION', 'GITHUB_SHA', 'GIT_REV']) {
    const revision = normalizeDeployRevision(env?.[name]);
    if (revision) return revision;
  }
  try {
    return normalizeDeployRevision(execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }));
  } catch {
    return '';
  }
}

export function injectDeployRevision(html, revision) {
  const normalized = normalizeDeployRevision(revision);
  if (!normalized) throw new TypeError('La revisión para el HTML debe ser un SHA hexadecimal');
  const withoutPrevious = String(html).replace(/\s*<meta\s+name=["']magnetar-deploy-revision["'][^>]*>/gi, '');
  const meta = `<meta name="magnetar-deploy-revision" content="${normalized}">`;
  if (/<\/head\s*>/i.test(withoutPrevious)) return withoutPrevious.replace(/<\/head\s*>/i, `${meta}\n</head>`);
  throw new TypeError('El HTML público debe tener un elemento </head> para marcar el despliegue');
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
  const source = `// Generado por scripts/netlify-build.js; no editar ni confirmar.\n`
    + `export const NETLIFY_BUILD_REVISION = ${JSON.stringify(metadata.revision)};\n`
    + `export const NETLIFY_WEB_VERSION = ${JSON.stringify(metadata.version)};\n`
    + `export const NETLIFY_CONTEXT = ${JSON.stringify(metadata.context)};\n`
    + `if (NETLIFY_BUILD_REVISION && !process.env.NETLIFY_DEPLOY_REVISION) process.env.NETLIFY_DEPLOY_REVISION = NETLIFY_BUILD_REVISION;\n`
    + `if (NETLIFY_WEB_VERSION && !process.env.MAGNETAR_WEB_VERSION) process.env.MAGNETAR_WEB_VERSION = NETLIFY_WEB_VERSION;\n`
    + `if (NETLIFY_CONTEXT === 'production') process.env.NODE_ENV = 'production';\n`
    + `else if (!process.env.NODE_ENV) process.env.NODE_ENV = 'development';\n`;
  await writeFile(destination, source, 'utf8');
}

export async function prepareNetlifyBuild({
  rootDir = ROOT,
  revision = resolveBuildRevision(process.env, rootDir),
  context = String(process.env.CONTEXT || 'development'),
  origin = resolveDeployOrigin(process.env),
  functionsOnly = false
} = {}) {
  const normalized = normalizeDeployRevision(revision);
  if (!normalized) {
    throw new Error('No se pudo determinar el SHA del despliegue. Define COMMIT_REF o NETLIFY_DEPLOY_REVISION; no se publica un artefacto sin identidad.');
  }
  const packageJson = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'));
  if (typeof packageJson.version !== 'string' || !packageJson.version.trim()) {
    throw new Error('package.json debe declarar la versión pública');
  }
  const metadata = {
    revision: normalized,
    version: packageJson.version,
    context: String(context || 'development')
  };
  await writeGeneratedModule(rootDir, metadata);
  if (functionsOnly) return metadata;

  const publishDir = path.join(rootDir, 'dist');
  await rm(publishDir, { recursive: true, force: true });
  await mkdir(publishDir, { recursive: true });
  await cp(path.join(rootDir, 'public'), publishDir, { recursive: true });
  for (const file of await htmlFiles(publishDir)) {
    const html = await readFile(file, 'utf8');
    const localized = injectDeployOrigin(html, origin);
    await writeFile(file, injectDeployRevision(localized, normalized), 'utf8');
  }
  const publicMetadata = {
    ok: true,
    service: 'magnetar',
    version: metadata.version,
    commit: normalized.slice(0, 7),
    revision: normalized,
    context: metadata.context
  };
  await writeFile(path.join(publishDir, 'deploy-revision.json'), `${JSON.stringify(publicMetadata, null, 2)}\n`, 'utf8');
  return metadata;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    const functionsOnly = process.argv.includes('--functions-only');
    const metadata = await prepareNetlifyBuild({ functionsOnly });
    console.log(`Netlify ${metadata.context}: ${metadata.version} (${metadata.revision})${functionsOnly ? ' — módulo generado' : ' — dist/ preparado'}`);
  } catch (error) {
    console.error(`::error::${error?.message || error}`);
    process.exitCode = 1;
  }
}
