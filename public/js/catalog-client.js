const BASES = ['/api/cinemeta', 'https://v3-cinemeta.strem.io', 'https://cinemeta.strem.io'];

export function createCatalogClient({
  fetcher = (...args) => fetch(...args),
  now = Date.now,
  timeoutMs = 6000,
  budgetMs = 12000,
  ttlMs = 5 * 60_000,
  maxEntries = 100,
  bases = BASES
} = {}) {
  const cache = new Map();

  async function fetchJSON(url, { signal, timeout = timeoutMs } = {}) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      const timeoutError = new Error('La consulta tardó demasiado');
      timeoutError.name = 'TimeoutError';
      controller.abort(timeoutError);
    }, timeout);
    try {
      const response = await fetcher(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      let data;
      try {
        data = await response.json();
      } catch {
        throw new SyntaxError('Respuesta de catálogo inválida');
      }
      if (data === null || typeof data !== 'object') throw new SyntaxError('Respuesta de catálogo inválida');
      signal?.throwIfAborted();
      return data;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  async function cinemeta(path, { signal, validate = () => true } = {}) {
    signal?.throwIfAborted();
    const hit = cache.get(path);
    if (hit && hit.expires > now()) {
      cache.delete(path);
      cache.set(path, hit);
      return hit.data;
    }
    cache.delete(path);
    let lastError;
    const deadline = now() + budgetMs;
    for (const base of bases) {
      const remaining = deadline - now();
      if (remaining <= 0) break;
      try {
        const data = await fetchJSON(base + path, { signal, timeout: Math.min(timeoutMs, remaining) });
        if (!validate(data)) throw new Error('Respuesta de catálogo inválida');
        if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
        cache.set(path, { data, expires: now() + ttlMs });
        return data;
      } catch (error) {
        signal?.throwIfAborted();
        lastError = error;
      }
    }
    throw lastError || new Error('No se pudo conectar al catálogo');
  }

  return { fetchJSON, cinemeta };
}
