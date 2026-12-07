/* Public error messages never contain upstream URLs, tokens or response bodies. */
export class AddonError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.name = 'AddonError';
    this.code = code;
    this.status = status;
  }
}

export function classifyError(error) {
  if (error instanceof AddonError) return error;
  if (['AbortError', 'TimeoutError'].includes(error?.name)) return new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504);
  if (/\bHTTP 429\b/.test(error?.message || '')) return new AddonError('RATE_LIMITED', 'Una fuente alcanzó su límite temporal de consultas.', 503);
  if (/\bHTTP (401|403)\b/.test(error?.message || '')) return new AddonError('SOURCE_ACCESS_DENIED', 'Una fuente rechazó el acceso. Revisa su configuración.', 503);
  if (error instanceof SyntaxError) return new AddonError('INVALID_RESPONSE', 'Una fuente devolvió una respuesta inválida.', 502);
  return new AddonError('UPSTREAM_UNAVAILABLE', 'Una fuente no está disponible temporalmente.', 503);
}

/* Also bounds adapters that ignore AbortSignal; their late rejections are consumed. */
export async function withDeadline(task, timeoutMs = 12_000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new AddonError('UPSTREAM_TIMEOUT', 'La fuente tardó demasiado en responder.', 504)), timeoutMs);
      })
    ]);
  } finally { clearTimeout(timer); }
}

export function validStreamId(type, id) {
  if (typeof id !== 'string' || id.length > 80) return false;
  if (type === 'movie') return /^tt\d+$/.test(id);
  if (type !== 'series') return false;
  const match = id.match(/^tt\d+:(\d+):(\d+)$/);
  return !!match && Number(match[1]) <= 999 && Number(match[2]) >= 1 && Number(match[2]) <= 999;
}
