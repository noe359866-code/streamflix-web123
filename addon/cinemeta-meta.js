import { isLiveFetcher, runtimeFetch } from './compat.js';
import { AddonError, withDeadline } from './errors.js';
import { json } from './providers/support.js';
import { createRequestGate } from './request-gate.js';

// Una sola caché/coalescing para streams, buscador web y puntuaciones. Antes,
// ratings y getStreams consultaban la misma ficha por carriles separados.
export const cinemetaMetaGate = createRequestGate({
  propagateErrors: true,
  ttlMs: 30 * 60_000,
  emptyTtlMs: 60_000,
  maxEntries: 1000,
  failureThreshold: 6,
  baseBackoffMs: 5_000,
  maxBackoffMs: 60_000,
  respectRetryAfter: true
});

/** Devuelve la forma histórica `[meta]` que comparten los consumidores del gate. */
export async function getCinemetaMetadata(type, imdbId, fetcher = runtimeFetch) {
  const loadMetadata = async () => {
    const metadataUrl = `https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(imdbId)}.json`;
    const data = await withDeadline(() => json(fetcher, metadataUrl), 8500);
    if (!data?.meta?.name) throw new AddonError('INVALID_RESPONSE', 'Metadatos no disponibles', 502);
    return [data.meta];
  };
  return isLiveFetcher(fetcher)
    ? cinemetaMetaGate(`${type}:${imdbId}`, loadMetadata)
    : loadMetadata();
}
