import { TORZNAB_PROVIDERS } from './config.js';
import { createRequestGate } from './common.js';
import { cinemetaMetaGate } from './cinemeta-meta.js';

export { cinemetaMetaGate } from './cinemeta-meta.js';

// Un único conjunto de cachés, colas de ritmo y cortacircuitos adaptativos por proceso.
const REGISTERED_GATES = new Map();

export function registerGate(id, options) {
  const gate = createRequestGate({
    propagateErrors: true,
    failureThreshold: 4,
    baseBackoffMs: 5_000,
    maxBackoffMs: 60_000,
    respectRetryAfter: true,
    ...options
  });
  REGISTERED_GATES.set(id, gate);
  return gate;
}

export function providerGateStats() {
  const snapshot = {};
  for (const [id, gate] of REGISTERED_GATES) {
    snapshot[id] = gate.stats();
  }
  return snapshot;
}

export function resetProviderGates() {
  for (const gate of REGISTERED_GATES.values()) gate.clear();
}

REGISTERED_GATES.set('cinemeta', cinemetaMetaGate);
export const tokyoToshoGate = registerGate('tokyotosho', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 30 });
export const nyaaGate = registerGate('nyaa', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
export const nekoBtGate = registerGate('nekobt', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const animeToshoGate = registerGate('animetosho', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const subsPleaseGate = registerGate('subsplease', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
export const theRarbgGate = registerGate('therarbg', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const eztvGate = registerGate('eztv', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const ytsGate = registerGate('yts', { ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 400 });
export const bitsearchGate = registerGate('bitsearch', { ttlMs: 30 * 60_000, emptyTtlMs: 10 * 60_000, minIntervalMs: 2000, hourlyCap: 180, windowMs: 24 * 60 * 60_000 });
export const solidGate = registerGate('solid', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 500 });
export const bt4gGate = registerGate('bt4g', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
export const torrentDownloadGate = registerGate('torrentdownload', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const torrentDownloadsGate = registerGate('torrentdownloads', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const limeTorrentsGate = registerGate('limetorrents', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// YourBittorrent y TorrentFunk piden caché de 15 min en búsquedas y 5 min en `latest`; un fallo se reintenta pronto.
export const yourBittorrentGate = registerGate('yourbittorrent', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const torrentFunkGate = registerGate('torrentfunk', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
// Torrentela no documenta API: se consulta su página de resultados por título con moderación.
export const torrentelaGate = registerGate('torrentela', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
export const rutorGate = registerGate('rutor', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// AniRena y ACG.RIP no publican el infoHash en sus listas: hay que leer el .torrent de cada resultado.
export const aniRenaGate = registerGate('anirena', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
export const acgRipGate = registerGate('acgrip', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// AcgnX publica el magnet en el propio RSS; se cachea igual que los demás buscadores de anime.
export const acgnxGate = registerGate('acgnx', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000 });
// DMHY entrega el magnet en `<enclosure>` del RSS: 1 petición por consulta, ritmo moderado y cupo anti-abuso.
export const dmhyGate = registerGate('dmhy', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const animeGardenGate = registerGate('animegarden', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// Frozen-Layer publica el magnet en su tabla de resultados, pero un pack obliga a leer su `.torrent`: navegación HTML moderada.
export const frozenLayerGate = registerGate('frozenlayer', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const youplexGate = registerGate('youplex', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000 });
// torrent9 necesita una ficha por resultado para el magnet: intervalo alto y caché larga.
export const torrent9Gate = registerGate('torrent9', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const uindexGate = registerGate('uindex', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500 });
// Torlock y rargb necesitan una ficha por resultado: mismo patrón que torrent9.
export const torlockGate = registerGate('torlock', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const rargbGate = registerGate('rargb', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// Trove Search entrega el magnet en la propia página de resultados (una petición por consulta).
export const troveGate = registerGate('trove', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// Kickass, Torrent Kitty y Mikan entregan el magnet en la propia página de resultados (una petición
// por consulta); BTSOW necesita una ficha por resultado, así que se trata como torrent9/torlock.
export const kickassGate = registerGate('kickass', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 180 });
// 1337x necesita hasta 12 fichas por búsqueda; TPB es una API JSON de una petición.
export const x1337xGate = registerGate('1337x', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const tpbGate = registerGate('tpb', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// TPB.run entrega el magnet en la tabla HTML de una sola petición.
export const tpbrunGate = registerGate('tpbrun', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// Torrentio y Peerflix son addons de Stremio: una petición por título/episodio.
export const torrentioGate = registerGate('torrentio', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const peerflixGate = registerGate('peerflix', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// Comet, MediaFusion y LatinoBox: instancias públicas de terceros y rate-limited (por defecto a petición del propietario, 26-dic-2026); ritmo conservador.
export const cometGate = registerGate('comet', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const mediafusionGate = registerGate('mediafusion', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const latinoboxGate = registerGate('latinobox', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// TorrentClaw: endpoint público de addon (sin clave); mismo ritmo conservador que el resto de instancias anidadas.
export const torrentclawGate = registerGate('torrentclaw', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// Meteor: instancia de terceros con perfil en la ruta; mismo ritmo conservador.
export const meteorGate = registerGate('meteor', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// Spanish Streams: instancia en Beamup de terceros; mismo ritmo conservador.
export const spanishStreamsGate = registerGate('spanishstreams', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// StremThru Torz: instancia de terceros con perfil P2P en la ruta; ritmo conservador.
export const stremthruGate = registerGate('stremthru', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const torrentsdbGate = registerGate('torrentsdb', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const freeclawGate = registerGate('freeclaw', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const magnetioGate = registerGate('magnetio', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// CPASBIEN limita las peticiones consecutivas con HTTP 429: ritmo conservador
// y cooldown adaptativo, sin convertir el límite en un vacío cacheable.
export const cpasbienGate = registerGate('cpasbien', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
export const torrentkittyGate = registerGate('torrentkitty', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 150 });
export const mikanGate = registerGate('mikan', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const btsowGate = registerGate('btsow', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// Torrentsome abre hasta 4 fichas por búsqueda.
export const torrentsomeGate = registerGate('torrentsome', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2500, hourlyCap: 120 });
// TorrentGalaxy y ExtraTorrent resuelven en una sola petición RSS/HTML; HDRTorrent y Torrenttip abren fichas acotadas.
export const torrentGalaxyGate = registerGate('torrentgalaxy', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000, hourlyCap: 180 });
export const extraTorrentGate = registerGate('extratorrent', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 180 });
export const hdrTorrentGate = registerGate('hdrtorrent', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const torrenttipGate = registerGate('torrenttip', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// EXT.to: una búsqueda por título y, solo si la fila no trae hash, unas pocas fichas.
export const exttoGate = registerGate('extto', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// TRK: una búsqueda de temas por título y hasta 6 fichas por consulta.
export const trkGate = registerGate('trk', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// DHT.so: una búsqueda y hasta 6 fichas de recurso.
export const dhtsoGate = registerGate('dhtso', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// ØMagnet: una búsqueda y hasta 6 fichas por consulta.
export const zeroMagGate = registerGate('zeromag', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// TorrentQuest: el magnet viaja en la propia fila de búsqueda (una petición).
export const torrentquestGate = registerGate('torrentquest', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000, hourlyCap: 180 });
// DaMagNet: búsqueda en portada y hasta 6 fichas por consulta.
export const damagGate = registerGate('damag', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
// Bangumi.moe, AniLibria, AniBT, ShanaProject y SeaDex (anime): moderación por proceso y cupos anti-abuso.
export const bangumiMoeGate = registerGate('bangumimoe', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const anilibriaGate = registerGate('anilibria', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const anibtGate = registerGate('anibt', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const shanaProjectGate = registerGate('shanaproject', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const seadexGate = registerGate('seadex', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000, hourlyCap: 180 });
// Fuentes públicas limpias sin retos anti-bot: APIs JSON/HTML de 1 petición y trackers acotados.
export const zamundaLifeGate = registerGate('zamundalife', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1000, hourlyCap: 180 });
export const fileMoodGate = registerGate('filemood', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const skTorrentGate = registerGate('sktorrent', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const btDirectoryGate = registerGate('btdirectory', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 1500, hourlyCap: 150 });
export const bigFanGroupGate = registerGate('bigfangroup', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const comandoGate = registerGate('comando', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const bt1LouGate = registerGate('bt1lou', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
export const nnmClubGate = registerGate('nnmclub', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// showRSS publica un único feed global que cambia cada pocos minutos: caché corta y coalescing.
export const showRssGate = registerGate('showrss', { ttlMs: 10 * 60_000, emptyTtlMs: 2 * 60_000, minIntervalMs: 1000 });
export const tsukihimeGate = registerGate('tsukihime', { ttlMs: 20 * 60_000, emptyTtlMs: 5 * 60_000 });
export const tsukihimeTorrentGate = registerGate('tsukihime-torrent', { ttlMs: 30 * 60_000, emptyTtlMs: 5 * 60_000, maxEntries: 200 });
export const tsukihimeApiGate = registerGate('tsukihime-api', { ttlMs: 1, emptyTtlMs: 1, maxEntries: 1000, minIntervalMs: 350 });

// srrDB pide usar su API sin scraping: una consulta por IMDb, caché larga, ritmo moderado y cupo horario.
export const srrdbGate = registerGate('srrdb', { ttlMs: 6 * 60 * 60_000, emptyTtlMs: 30 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// xREL: búsqueda por título de releases ya publicados (inmutables en la práctica); misma moderación.
export const xrelGate = registerGate('xrel', { ttlMs: 6 * 60 * 60_000, emptyTtlMs: 30 * 60_000, minIntervalMs: 2000, hourlyCap: 120 });
// Pósters sin clave: TVmaze (series por IMDb) y Wikipedia (respaldo por título). APIs públicas
// con imágenes inmutables: caché larga, ritmo moderado y cupo amplio por hora.
export const tvmazeGate = registerGate('tvmaze', { ttlMs: 24 * 60 * 60_000, emptyTtlMs: 6 * 60 * 60_000, minIntervalMs: 600, hourlyCap: 1800 });
export const wikipediaGate = registerGate('wikipedia', { ttlMs: 24 * 60 * 60_000, emptyTtlMs: 6 * 60 * 60_000, minIntervalMs: 350, hourlyCap: 1800 });
// Búsqueda en Knaben por el título en español; aparte de la del título de la ficha.
export const knabenSpanishGate = registerGate('knaben-es', { ttlMs: 15 * 60_000, emptyTtlMs: 5 * 60_000, minIntervalMs: 800 });
export const knabenPacksGate = registerGate('knaben-packs', { ttlMs: 6 * 60 * 60_000, emptyTtlMs: 60 * 60_000, minIntervalMs: 500 });

// Estas APIs también comparten consultas idénticas y moderan su ritmo de búsqueda.
export const basicProviderGates = Object.fromEntries(['knaben', 'blackhole', 'torrentscsv', 'apibay', ...Object.keys(TORZNAB_PROVIDERS)]
  .map(provider => [provider, registerGate(provider, { ttlMs: 15 * 60_000, emptyTtlMs: 60_000, minIntervalMs: 800 })]));
