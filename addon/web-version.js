/*
 * Versión pública del paquete web, no del manifiesto interno.
 *
 * Cloudflare Workers no expone `node:fs` ni `node:path`: el build inyecta la
 * versión en `MAGNETAR_WEB_VERSION` (worker/generated/deploy-meta.js, el
 * equivalente a lo que Netlify incrustaba), y el módulo nunca toca el
 * disco en ese runtime. En Node, si el entorno no inyecta la versión, se
 * resuelve lazy desde `package.json` (los módulos de Node se importan
 * dinámicamente dentro de la función, para que el módulo cargue igual en
 * ambos runtimes).
 */

/**
 * Lee la versión de un `package.json` concreto. Solo tiene sentido en Node:
 * el runtime de Workers no expone `node:fs`.
 */
export async function readWebVersion(packageJsonUrl) {
  const fs = await import('node:fs');
  const pkg = JSON.parse(fs.readFileSync(packageJsonUrl, 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new TypeError('package.json debe declarar una versión web no vacía');
  }
  return pkg.version;
}

/**
 * Ubica el paquete en ejecución local sin usar import.meta.url: el bundler CJS
 * puede sustituir `import.meta.url` por un valor vacío. Se prueba el cwd y la
 * entrada del proceso; en Workers no se ejecuta porque el build inyecta la
 * versión en MAGNETAR_WEB_VERSION antes de importar la aplicación.
 */
async function localPackageJsonUrl() {
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const candidates = [path.resolve(process.cwd(), 'package.json')];
    if (process.argv[1]) {
      const entryDir = path.dirname(path.resolve(process.argv[1]));
      candidates.push(path.resolve(entryDir, 'package.json'), path.resolve(entryDir, '../package.json'));
    }
    return pathToFileURL(candidates.find(candidate => fs.existsSync(candidate)) || candidates[0]);
  } catch {
    // Workers: sin node:fs/node:path. La versión siempre está inyectada.
    return '';
  }
}

// El build inyecta la versión en MAGNETAR_WEB_VERSION (Netlify y Cloudflare
// lo hacen igual), así que el bundle no depende de que package.json quede en
// una ruta relativa distinta. Fuera de un build inyectado, se conserva la
// lectura directa del paquete web.
const generatedVersion = String(process.env.MAGNETAR_WEB_VERSION || '').trim();
export const WEB_VERSION = generatedVersion
  || await (async () => {
    const url = await localPackageJsonUrl();
    if (!url) return '';
    try { return await readWebVersion(url); } catch { return ''; }
  })();
