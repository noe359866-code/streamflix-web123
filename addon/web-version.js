import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// La versión pública pertenece al paquete web, no al manifiesto interno.
export function readWebVersion(packageJsonUrl) {
  const pkg = JSON.parse(readFileSync(packageJsonUrl, 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new TypeError('package.json debe declarar una versión web no vacía');
  }
  return pkg.version;
}

/**
 * Ubica el paquete en ejecución local sin usar import.meta.url: el bundler CJS
 * de Netlify lo sustituye por un valor vacío. Se prueba el cwd y la entrada del
 * proceso; en Netlify no se ejecuta este fallback porque el build inyecta la
 * versión en MAGNETAR_WEB_VERSION antes de importar la aplicación.
 */
function localPackageJsonUrl() {
  const candidates = [path.resolve(process.cwd(), 'package.json')];
  if (process.argv[1]) {
    const entryDir = path.dirname(path.resolve(process.argv[1]));
    candidates.push(path.resolve(entryDir, 'package.json'), path.resolve(entryDir, '../package.json'));
  }
  return pathToFileURL(candidates.find(candidate => existsSync(candidate)) || candidates[0]);
}

// Netlify inyecta la versión en el módulo generado durante el build. Así el
// bundle no depende de que package.json quede en una ruta relativa distinta.
// Fuera de Netlify se conserva la lectura directa del paquete web.
const generatedVersion = String(process.env.MAGNETAR_WEB_VERSION || '').trim();
export const WEB_VERSION = generatedVersion || readWebVersion(localPackageJsonUrl());
