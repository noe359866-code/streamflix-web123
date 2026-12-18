/**
 * Estimación de la caché del nginx generado por Beamup.
 *
 * La plantilla declara `proxy_cache_valid 200 302 2h` y no usa
 * `proxy_ignore_headers`. Las cabeceras de respuesta tienen prioridad sobre
 * ese valor por defecto. Esta función no consulta la configuración efectiva de
 * un servidor: sólo interpreta las cabeceras de una respuesta según esa
 * plantilla y la documentación de nginx.
 */
const DEFAULT_CACHE_SECONDS = 2 * 60 * 60;

const notCacheable = reason => ({ cacheable: false, reason, ttlSeconds: 0 });
const cacheable = (reason, ttlSeconds) => ({ cacheable: true, reason, ttlSeconds });

function cacheControlDirectives(raw) {
  const directives = new Map();
  let invalid = false;
  for (const part of String(raw || '').split(',')) {
    const text = part.trim();
    if (!text) continue;
    const match = text.match(/^([A-Za-z-]+)(?:\s*=\s*(.*))?$/);
    if (!match) {
      invalid = true;
      continue;
    }
    const name = match[1].toLowerCase();
    let value = match[2]?.trim();
    if (value !== undefined) {
      if ((value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      else if (value.includes('"') || value.includes("'")) invalid = true;
    }
    // La primera aparición es la que usa nginx al buscar dentro de una línea.
    if (!directives.has(name)) directives.set(name, value === undefined ? true : value);
  }
  return { directives, invalid };
}

function positiveSeconds(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

export function beamupEdgeCachePolicy(headers = {}, status = 200, now = Date.now()) {
  const read = name => {
    let value;
    if (typeof headers?.get === 'function') value = headers.get(name);
    else {
      const key = Object.keys(headers || {}).find(candidate => candidate.toLowerCase() === name);
      value = key ? headers[key] : undefined;
    }
    if (Array.isArray(value)) value = value.join(', ');
    return value === undefined || value === null ? '' : String(value).trim();
  };
  const currentTime = now instanceof Date ? now.getTime() : Number(now);
  const code = Number(status);
  if (code !== 200 && code !== 302) {
    return notCacheable(`proxy_cache_valid sólo declara 200/302; recibido HTTP ${code}`);
  }

  // Estas cabeceras impiden guardar la respuesta aunque X-Accel-Expires sea
  // positivo; nginx no las ignore en la plantilla revisada.
  if (read('set-cookie')) return notCacheable('Set-Cookie desactiva el caché por defecto');
  const vary = read('vary');
  if (vary.split(',').some(value => value.trim() === '*')) {
    return notCacheable('Vary: * desactiva el caché por defecto');
  }

  // X-Accel-Expires tiene prioridad sobre Expires y Cache-Control. Un valor
  // positivo también cancela no-cache/no-store en nginx; cero o un valor
  // inválido se tratan de forma conservadora como no cacheable.
  const accel = read('x-accel-expires');
  if (accel) {
    if (/^\d+$/.test(accel)) {
      const seconds = positiveSeconds(accel);
      if (seconds !== null) return cacheable(`X-Accel-Expires: ${seconds} segundos`, seconds);
      return notCacheable(`X-Accel-Expires: ${accel} desactiva el caché o es inválida`);
    }
    const absolute = accel.match(/^@(\d+)$/);
    if (absolute) {
      const expiresAt = Number(absolute[1]) * 1000;
      if (Number.isSafeInteger(expiresAt) && expiresAt > currentTime) {
        const seconds = Math.max(1, Math.ceil((expiresAt - currentTime) / 1000));
        return cacheable(`X-Accel-Expires absoluto: ${absolute[1]} (${seconds} segundos restantes)`, seconds);
      }
      return notCacheable(`X-Accel-Expires absoluto ya vencido o inválido: ${accel}`);
    }
    return notCacheable(`X-Accel-Expires inválida (${accel})`);
  }

  const cacheControl = read('cache-control');
  const { directives, invalid } = cacheControlDirectives(cacheControl);
  if (invalid) return notCacheable(`Cache-Control inválida (${cacheControl})`);
  if (directives.has('no-store') || directives.has('no-cache') || directives.has('private')) {
    const name = ['no-store', 'no-cache', 'private'].find(key => directives.has(key));
    return notCacheable(`Cache-Control: ${name} desactiva el caché por defecto`);
  }

  // En una caché compartida s-maxage prevalece sobre max-age y Expires.
  // No confundir max-age=0 con s-maxage=0: el primero no anula un s-maxage
  // positivo, mientras que s-maxage=0 sí impide reutilizarla sin revalidar.
  if (directives.has('s-maxage')) {
    const seconds = positiveSeconds(directives.get('s-maxage'));
    if (seconds !== null) return cacheable(`Cache-Control: s-maxage=${seconds} segundos`, seconds);
    return notCacheable(`Cache-Control: s-maxage inválido o cero (${cacheControl})`);
  }
  if (directives.has('max-age')) {
    const seconds = positiveSeconds(directives.get('max-age'));
    if (seconds !== null) return cacheable(`Cache-Control: max-age=${seconds} segundos`, seconds);
    return notCacheable(`Cache-Control: max-age inválido o cero (${cacheControl})`);
  }

  const expires = read('expires');
  if (expires) {
    const expiresAt = Date.parse(expires);
    if (!Number.isFinite(expiresAt) || expiresAt <= currentTime) {
      return notCacheable(`Expires ya vencido o inválido (${expires})`);
    }
    const seconds = Math.max(1, Math.ceil((expiresAt - currentTime) / 1000));
    return cacheable(`Expires: ${expires} (${seconds} segundos restantes)`, seconds);
  }

  return cacheable(
    `proxy_cache_valid 200/302: ${DEFAULT_CACHE_SECONDS} segundos como fallback de la plantilla`,
    DEFAULT_CACHE_SECONDS
  );
}
