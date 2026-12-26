import { readFileSync } from 'node:fs';

// La versión pública pertenece al paquete web, no al manifiesto interno.
export function readWebVersion(packageJsonUrl) {
  const pkg = JSON.parse(readFileSync(packageJsonUrl, 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new TypeError('package.json debe declarar una versión web no vacía');
  }
  return pkg.version;
}

export const WEB_VERSION = readWebVersion(new URL('../package.json', import.meta.url));
