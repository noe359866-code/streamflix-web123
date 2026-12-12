import { createRequestGate } from './common.js';

// Un único conjunto de cachés y límites por proceso, compartido por los adaptadores.

export const cinemetaMetaGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 60_000, maxEntries: 1000 });
export const tokyoToshoGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 30 });
export const nyaaGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
export const nekoBtGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const animeToshoGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const subsPleaseGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const theRarbgGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const eztvGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const ytsGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 400 });
export const bitsearchGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 2000, hourlyCap: 180, windowMs: 24 * 60 * 60_000 });
export const solidGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const bt4gGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
export const torrentDownloadGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const torrentDownloadsGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const limeTorrentsGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// YourBittorrent y TorrentFunk piden caché de 15 min en búsquedas y 5 min en `latest`; un fallo se reintenta pronto.
export const yourBittorrentGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const torrentFunkGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// Torrentela no documenta API: se consulta su página de resultados por título con moderación.
export const torrentelaGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
export const rutorGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// AniRena y ACG.RIP no publican el infoHash en sus listas: hay que leer el .torrent de cada resultado.
export const aniRenaGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
export const acgRipGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// AcgnX publica el magnet en el propio RSS; se cachea igual que los demás buscadores de anime.
export const acgnxGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// DMHY entrega el magnet en `<enclosure>` del RSS: 1 petición por consulta, ritmo moderado y cupo anti-abuso.
export const dmhyGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const animeGardenGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// Frozen-Layer publica el magnet en su tabla de resultados, pero un pack obliga a leer su `.torrent`: navegación HTML moderada.
export const frozenLayerGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const youplexGate = createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const torrentByGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// torrent9 necesita una ficha por resultado para el magnet: intervalo alto y caché larga.
export const torrent9Gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const uindexGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
export const rutrackerRuGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// Torlock y rargb necesitan una ficha por resultado: mismo patrón que torrent9.
export const torlockGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const rargbGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// 1337x necesita leer fichas para obtener magnets; BTDig responde con su índice DHT sin ficha.
export const x1337Gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const btdigGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// Trove Search entrega el magnet en la propia página de resultados (una petición por consulta):
// se trata como buscador HTML con moderación, igual que BTDig.
export const troveGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// Kickass, Torrent Kitty y Mikan entregan el magnet en la propia página de resultados (una petición
// por consulta); BTSOW necesita una ficha por resultado, así que se trata como torrent9/torlock.
export const kickassGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 180 });
export const torrentkittyGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 150 });
export const mikanGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const btsowGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// Torrentsome abre hasta 4 fichas por búsqueda; 52BT resuelve con una sola página (`requestDelay: 2` en ambos).
export const torrentsomeGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const bt52Gate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// showRSS publica un único feed global que cambia cada pocos minutos: caché corta y coalescing.
export const showRssGate = createRequestGate({ propagateErrors: true, ttlMs: 10 * 60_000, emptyTtlMs: 2 * 60_000, minIntervalMs: 1000 });
export const tsukihimeGate = createRequestGate({ propagateErrors: true, ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000 });
export const tsukihimeTorrentGate = createRequestGate({ propagateErrors: true, ttlMs: 30 * 60_000, emptyTtlMs: 5 * 60_000, maxEntries: 200 });
export const tsukihimeApiGate = createRequestGate({ propagateErrors: true, ttlMs: 1, emptyTtlMs: 1, maxEntries: 1000, minIntervalMs: 350 });

// Estas APIs también comparten consultas idénticas y moderan su ritmo de búsqueda.
export const basicProviderGates = Object.fromEntries(['knaben', 'blackhole', 'torrentscsv', 'apibay', 'torznab']
  .map(provider => [provider, createRequestGate({ propagateErrors: true, ttlMs: 15 * 60_000, emptyTtlMs: 60_000, minIntervalMs: 800 })]));
