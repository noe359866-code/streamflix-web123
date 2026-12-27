/*
 * Rellena las APIs de `process` que el motor usa pero que Cloudflare Workers
 * no expone. El runtime Workers sí provee `process` con `env`; lo que no
 * tiene es `uptime()`, `memoryUsage()`, `cwd()` ni `argv`. Los valores son
 * honestos: el uptime se mide desde el arranque del Worker y la memoria se
 * reporta como nula (no hay una medida comparable al proceso Node).
 *
 * Se importa al inicio de worker/index.js, antes que cualquier módulo del
 * motor, para que el shim esté en vigor antes de cualquier lectura.
 */

const WORKER_STARTED_AT_MS = Date.now();

if (typeof globalThis.process === 'object' && globalThis.process !== null) {
  // El runtime Workers expone `process.uptime()` pero devuelve segundos desde
  // el epoch, no desde el arranque del Worker: se sobreescribe siempre para
  // que `startedAt`/uptime de /api/status sea real.
  globalThis.process.uptime = () => (Date.now() - WORKER_STARTED_AT_MS) / 1000;
  if (typeof globalThis.process.memoryUsage !== 'function') {
    const unavailable = () => ({ rss: null, heapUsed: null, heapTotal: null, external: null, arrayBuffers: null });
    globalThis.process.memoryUsage = unavailable;
  }
  if (typeof globalThis.process.cwd !== 'function') {
    globalThis.process.cwd = () => '/';
  }
  if (!Array.isArray(globalThis.process.argv)) {
    globalThis.process.argv = ['worker'];
  }
  if (!globalThis.process.versions || typeof globalThis.process.versions !== 'object') {
    globalThis.process.versions = { ...(globalThis.process.versions || {}), node: 'cloudflare-workers' };
  }
}

export {};
