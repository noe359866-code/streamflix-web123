import { isLiveFetcher } from './compat.js';
import { isKnownNonAnimationMeta, normalizeImdbId, objectRows } from './provider-support.js';
import { TORZNAB_PROVIDERS, TPB_PROVIDER, CPASBIEN_PROVIDER, validTorznabUrl, validTpbApiUrl, validCpasbienBaseUrl } from './config.js';
import { classifyError, withDeadline } from './errors.js';
import { normalize, urlWith } from './common.js';
import { SPANISH_PROVIDERS, loadTitleCandidates, queryBySpanishTitle, querySpanish } from './spanish.js';
import { episodeMatches } from './episodes.js';
import { otrasPeliculasDe, puedeSerOtra } from './otras-peliculas.js';
import { queryPacksEnEspanol } from './packs.js';
import { selectStreams } from './stream-results.js';
import { endpoints, json } from './providers/support.js';
import {
  basicProviderGates, acgRipGate, acgnxGate, aniRenaGate, animeGardenGate, animeToshoGate, bitsearchGate, bt4gGate, dmhyGate,
  eztvGate, frozenLayerGate, limeTorrentsGate, nekoBtGate, nyaaGate, rargbGate, rutorGate, torrentsomeGate,
  showRssGate, solidGate, subsPleaseGate, theRarbgGate,
  tokyoToshoGate, torlockGate, torrent9Gate, torrentDownloadGate,
  torrentDownloadsGate, torrentFunkGate, torrentelaGate, tsukihimeGate,
  uindexGate, youplexGate, yourBittorrentGate, troveGate, ytsGate,
  kickassGate, x1337xGate, tpbGate, tpbrunGate, cpasbienGate, torrentioGate, peerflixGate, torrentsdbGate, freeclawGate, magnetioGate, btsowGate, torrentkittyGate, mikanGate, latinoboxGate, cometGate, mediafusionGate, torrentclawGate, meteorGate, spanishStreamsGate, stremthruGate,
  torrentGalaxyGate, extraTorrentGate, hdrTorrentGate, torrenttipGate, exttoGate, trkGate, dhtsoGate, zeroMagGate, torrentquestGate, damagGate,
  bangumiMoeGate, anilibriaGate, anibtGate, shanaProjectGate, seadexGate,
  zamundaLifeGate, fileMoodGate, skTorrentGate, btDirectoryGate,
  bigFanGroupGate, comandoGate, knabenSpanishGate, knabenPacksGate, bt1LouGate, nnmClubGate, srrdbGate, xrelGate
} from './provider-gates.js';
import { queryYgg } from './ygg.js';
import { queryTorrent9 } from './torrent9.js';
import { queryUindex } from './uindex.js';
import { queryTorrentsome } from './torrentsome.js';
import { queryTorlock } from './torlock.js';
import { queryRargb } from './rargb.js';
import { queryShowRss } from './showrss.js';
import { queryNyaa } from './providers/nyaa.js';
import { filterAnimeItems, queryTokyoTosho, queryAniRenaStreams, queryAcgRipStreams, queryAnimeGardenStreams, queryNekoBt, queryAnimeTosho, querySubsPlease } from './providers/anime.js';
import { queryAcgnx } from './providers/acgnx.js';
import { queryDmhy } from './providers/dmhy.js';
import { queryFrozenLayer } from './providers/frozenlayer.js';
import { tsukihimeNormalizeTitle, queryTsukihime } from './providers/tsukihime.js';
import { queryEztv, queryTheRarbg, queryYts, queryBitsearch, querySolidTorrents, querySeedJson, queryYouplex } from './providers/general.js';
import { queryBt4g, queryTorrentDownload, queryTorrentDownloads, queryLimeTorrents } from './providers/rss.js';
import { queryTorrentelaStreams, queryRutor } from './providers/web-search.js';
import { queryTrove } from './trove.js';
import { queryKickass } from './kickass.js';
import { queryX1337x } from './providers/1337x.js';
import { queryTpb } from './providers/tpb.js';
import { queryTpbRun } from './providers/tpbrun.js';
import { queryCpasbien } from './providers/cpasbien.js';
import { STREMIO_ADDON_PROVIDERS, marcarPerfilEspanol, queryStremioAddon, stremioBase } from './providers/stremio-addon.js';
import { queryBtsow } from './btsow.js';
import { queryTorrentkitty } from './torrentkitty.js';
import { queryMikan } from './providers/mikan.js';
import { queryTorrentGalaxy } from './providers/torrentgalaxy.js';
import { queryExtraTorrent } from './providers/extratorrent.js';
import { queryHdrTorrent } from './hdrtorrent.js';
import { queryTorrenttip } from './torrenttip.js';
import { queryExtto } from './providers/extto.js';
import { queryTrk } from './providers/trk.js';
import { queryDhtso } from './providers/dhtso.js';
import { queryZeroMag } from './providers/0mag.js';
import { queryTorrentquest } from './providers/torrentquest.js';
import { queryDamag } from './providers/damag.js';
import { queryBangumiMoe } from './providers/bangumimoe.js';
import { queryAnilibria } from './providers/anilibria.js';
import { queryAnibt } from './providers/anibt.js';
import { queryShanaProject } from './providers/shanaproject.js';
import { querySeaDex } from './providers/seadex.js';
import { queryZamundaLife } from './providers/zamundalife.js';
import { queryFileMood } from './providers/filemood.js';
import { querySkTorrent } from './providers/sktorrent.js';
import { queryBtDirectory } from './providers/btdirectory.js';
import { queryBigFanGroup } from './providers/bigfangroup.js';
import { queryComando } from './providers/comando.js';
import { queryBt1Lou } from './providers/bt1lou.js';
import { queryNnmClub } from './providers/nnmclub.js';
import { markSrrdbVerified, querySrrdbReleases, srrdbImdbDigits } from './providers/srrdb.js';
import { queryXrelReleases } from './providers/xrel.js';
import { fetchTorznab } from './providers/torznab.js';
import { debridSearchCandidateLimit, enhanceStreamsWithDebrid } from './debrid.js';
import { resolveWebOrigin, webSearchUrl } from './web-links.js';

const ANIME_ONLY_PROVIDERS = new Set([
  'animetosho', 'tokyotosho', 'anirena', 'acgrip', 'acgnx', 'frozenlayer',
  'dmhy', 'animegarden', 'tsukihime', 'mikan', 'bangumimoe', 'anilibria',
  'anibt', 'shanaproject', 'seadex'
]);
const TORZNAB_PROVIDER_IDS = Object.freeze(Object.keys(TORZNAB_PROVIDERS));

// Knaben copia algunos títulos con las entidades del HTML: «Espa&ntilde;ol», «3&ordf;».
const ENTIDADES = { ntilde: 'ñ', Ntilde: 'Ñ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', uuml: 'ü', ordf: 'ª', ordm: 'º', iquest: '¿', iexcl: '¡', amp: '&', quot: '"', nbsp: ' ' };
const tildes = value => value.replace(/&([a-z]{3,6});/gi, (token, name) => ENTIDADES[name] ?? token);

export async function sources(fetcher, type, imdb, meta, season, episode, config, report = () => {}, diagnostics = null) {
  const query = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  const cleanName = String(meta.name || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const rssQuery = type === 'series' ? `${cleanName || meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : (cleanName || meta.name);
  // Los índices de anime mayoritariamente titulan «Obra - 02», no «Obra S01E02»: buscar con
  // SxxEyy perdía la mayoría de releases. Se consulta por título y se valida el episodio localmente.
  const animeTitle = cleanName || meta.name;
  const animeContext = { type, meta, season, episode };
  const animeKey = `${type}:${normalize(animeTitle)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
  const detailContext = { type, meta, season, episode };
  const activeProviders = Array.isArray(config.providers) ? config.providers : [];
  const spanishItems = providerKey => querySpanish(fetcher, { type, imdb, meta, season, episode, providers: [providerKey] });
  const buscarKnaben = async query => {
    const data = await json(fetcher, endpoints.knaben, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 100, hide_unsafe: true, hide_xxx: true }) });
    return objectRows(data.hits).map(t => ({ source: 'Knaben', name: typeof t.title === 'string' ? tildes(t.title) : t.title, hash: t.hash, magnet: t.magnetUrl, size: t.bytes, seeders: t.liveSeeders ?? t.seeders, ...(Number.isFinite(t.leechers) ? { leechers: t.leechers } : {}) }));
  };
  const providers = {
    knaben: () => buscarKnaben(query),
    blackhole: async () => {
      const data = await json(fetcher, urlWith(endpoints.blackhole, { q: query, category: '200' }));
      return objectRows(data.results).map(t => ({ source: 'Black Hole Bay', name: t.name, hash: t.info_hash, magnet: t.magnet, size: t.size, seeders: t.seeders }));
    },
    torrentscsv: async () => {
      const data = await json(fetcher, urlWith(endpoints.torrentscsv, { q: query, size: 100 }));
      return objectRows(data.torrents).map(t => ({
        source: 'Torrents-CSV', name: t.name, hash: t.infohash || t.info_hash || t.hash,
        magnet: t.magnet, size: t.size_bytes ?? t.size, seeders: t.seeders ?? t.seeds
      }));
    },
    apibay: async () => {
      const data = await json(fetcher, urlWith(endpoints.apibay, { q: query, cat: 200 }));
      const wantedImdb = normalizeImdbId(imdb);
      return objectRows(data)
        .filter(t => {
          const rowImdb = normalizeImdbId(t?.imdb);
          return !wantedImdb || !rowImdb || rowImdb === wantedImdb;
        })
        .map(t => ({
          source: 'APiBay', name: t.name, hash: t.info_hash || t.infohash || t.hash,
          magnet: t.magnet || t.magnet_url, size: t.size_bytes ?? t.size, seeders: t.seeders ?? t.seeds
        }));
    },
    yts: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryYts(fetcher, type, imdb, live);
      return live ? ytsGate(`${type}:${imdb}`, task) : task();
    },
    solid: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySolidTorrents(fetcher, searchQ, type);
      return isLiveFetcher(fetcher) ? solidGate(`${type}:${searchQ}`, task) : task();
    },
    eztv: () => {
      const task = () => queryEztv(fetcher, type, imdb);
      return isLiveFetcher(fetcher) ? eztvGate(`${type}:${imdb}`, task) : task();
    },
    therarbg: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${imdb}:${season || 0}:${episode || 0}`;
      const task = () => queryTheRarbg(fetcher, type, imdb, meta, season, episode, query, live);
      return live ? theRarbgGate(key, task) : task();
    },
    yggmy: () => queryYgg(fetcher, type, meta, season, episode),
    bitsearch: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBitsearch(fetcher, type, searchQ);
      return isLiveFetcher(fetcher) ? bitsearchGate(`${type}:${searchQ}`, task) : task();
    },
    bt4g: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBt4g(fetcher, searchQ, type);
      return isLiveFetcher(fetcher) ? bt4gGate(`${type}:${searchQ}`, task) : task();
    },
    trove: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTrove(fetcher, type, meta, season, episode, searchQ);
      return live ? troveGate(`${type}:${searchQ}`, task) : task();
    },
    kickass: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryKickass(fetcher, type, searchQ);
      return live ? kickassGate(`${type}:${searchQ}`, task) : task();
    },
    '1337x': () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryX1337x(fetcher, type, searchQ, detailContext);
      return live ? x1337xGate(`${type}:${searchQ}`, task) : task();
    },
    torrentio: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentio, { type, imdb, season, episode });
      return live ? torrentioGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    peerflix: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.peerflix, { type, imdb, season, episode });
      return live ? peerflixGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    torrentsdb: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentsdb, { type, imdb, season, episode });
      return live ? torrentsdbGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    freeclaw: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.freeclaw, { type, imdb, season, episode });
      return live ? freeclawGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    magnetio: () => {
      const live = isLiveFetcher(fetcher);
      // El perfil por defecto pide español en el servidor de Magnetio, pero sus
      // streams no lo dicen: `marcarPerfilEspanol` deja constancia de dónde
      // viene la declaración para que el filtro estricto no los tire.
      const task = async () => marcarPerfilEspanol(
        await queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.magnetio, { type, imdb, season, episode }),
        STREMIO_ADDON_PROVIDERS.magnetio
      );
      return live ? magnetioGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    latinobox: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.latinobox, { type, imdb, season, episode });
      return live ? latinoboxGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    comet: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.comet, { type, imdb, season, episode });
      return live ? cometGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    mediafusion: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.mediafusion, { type, imdb, season, episode });
      return live ? mediafusionGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    torrentclaw: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.torrentclaw, { type, imdb, season, episode });
      return live ? torrentclawGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    meteor: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.meteor, { type, imdb, season, episode });
      return live ? meteorGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    spanishstreams: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.spanishstreams, { type, imdb, season, episode });
      return live ? spanishStreamsGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    stremthru: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryStremioAddon(fetcher, STREMIO_ADDON_PROVIDERS.stremthru, { type, imdb, season, episode });
      return live ? stremthruGate(`${type}:${imdb}:${season || 0}:${episode || 0}`, task) : task();
    },
    tpb: () => {
      const live = isLiveFetcher(fetcher);
      // TPB busca por título y categoría; el episodio se valida después con matches.
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const task = () => queryTpb(fetcher, type, searchQ);
      return live ? tpbGate(`${type}:${searchQ}`, task) : task();
    },
    tpbrun: () => {
      const live = isLiveFetcher(fetcher);
      // Se busca por título y el episodio se valida localmente al seleccionar.
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const task = () => queryTpbRun(fetcher, type, searchQ);
      return live ? tpbrunGate(`${type}:${searchQ}`, task) : task();
    },
    cpasbien: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const task = () => queryCpasbien(fetcher, type, searchQ, detailContext);
      return live ? cpasbienGate(`${type}:${searchQ}`, task) : task();
    },
    btsow: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBtsow(fetcher, type, meta, season, episode, searchQ);
      return live ? btsowGate(`${type}:${searchQ}:${season || 0}:${episode || 0}`, task) : task();
    },
    torrentkitty: () => {
      const live = isLiveFetcher(fetcher);
      // Indexa por nombre del release: se consulta sin `SxxEyy` y se valida el episodio después.
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const task = () => queryTorrentkitty(fetcher, searchQ);
      return live ? torrentkittyGate(`${type}:${searchQ}`, task) : task();
    },
    mikan: () => {
      const live = isLiveFetcher(fetcher);
      // Solo animación: la búsqueda se hace por título y `filterAnimeItems` valida temporada y episodio.
      const task = () => queryMikan(fetcher, type, meta, season, episode, animeTitle);
      return live ? mikanGate(animeKey, task) : task();
    },
    torrentdownload: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTorrentDownload(fetcher, searchQ);
      return isLiveFetcher(fetcher) ? torrentDownloadGate(searchQ, task) : task();
    },
    torrentdownloads: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTorrentDownloads(fetcher, type, searchQ);
      return isLiveFetcher(fetcher) ? torrentDownloadsGate(`${type}:${searchQ}`, task) : task();
    },
    limetorrents: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryLimeTorrents(fetcher, searchQ);
      return isLiveFetcher(fetcher) ? limeTorrentsGate(searchQ, task) : task();
    },
    yourbittorrent: () => {
      // La API ya filtra por categoría y año no está disponible: se busca por título limpio y se valida en `matches`.
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySeedJson(fetcher, endpoints.yourbittorrent, type, searchQ, imdb);
      return isLiveFetcher(fetcher) ? yourBittorrentGate(`${type}:${searchQ}`, task) : task();
    },
    torrentfunk: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySeedJson(fetcher, endpoints.torrentfunk, type, searchQ, imdb);
      return isLiveFetcher(fetcher) ? torrentFunkGate(`${type}:${searchQ}`, task) : task();
    },
    torrentela: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${rssQuery}`;
      const task = () => queryTorrentelaStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? torrentelaGate(key, task) : task();
    },
    rutor: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${imdb}:${rssQuery}`;
      const task = () => queryRutor(fetcher, type, imdb, rssQuery, live);
      return live ? rutorGate(key, task) : task();
    },
    nyaa: async () => {
      const live = isLiveFetcher(fetcher);
      const task = async () => filterAnimeItems(await queryNyaa(fetcher, animeTitle, live), animeContext);
      return live ? nyaaGate(animeKey, task) : task();
    },
    nekobt: () => {
      const key = `${type}:${meta.tvdb_id || meta.moviedb_id || normalize(animeTitle)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = async () => filterAnimeItems(await queryNekoBt(fetcher, type, meta, season, episode, animeTitle), animeContext);
      return isLiveFetcher(fetcher) ? nekoBtGate(key, task) : task();
    },
    animetosho: async () => {
      const task = async () => filterAnimeItems(await queryAnimeTosho(fetcher, animeTitle), animeContext);
      return isLiveFetcher(fetcher) ? animeToshoGate(animeKey, task) : task();
    },
    subsplease: () => {
      const task = () => querySubsPlease(fetcher, type, meta, season, episode);
      return isLiveFetcher(fetcher) ? subsPleaseGate(animeKey, task) : task();
    },
    tokyotosho: async () => {
      const task = async () => filterAnimeItems(await queryTokyoTosho(fetcher, animeTitle), animeContext);
      return isLiveFetcher(fetcher) ? tokyoToshoGate(animeKey, task) : task();
    },
    anirena: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryAniRenaStreams(fetcher, type, meta, season, episode, animeTitle);
      return live ? aniRenaGate(animeKey, task) : task();
    },
    acgrip: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryAcgRipStreams(fetcher, type, meta, season, episode, animeTitle);
      return live ? acgRipGate(animeKey, task) : task();
    },
    acgnx: () => {
      const live = isLiveFetcher(fetcher);
      // Consulta por título y validación de episodio dentro de `queryAcgnx`: la clave incluye S/E.
      const task = () => queryAcgnx(fetcher, type, meta, season, episode, animeTitle);
      return live ? acgnxGate(animeKey, task) : task();
    },
    frozenlayer: () => {
      const live = isLiveFetcher(fetcher);
      // Solo anime: su catálogo son fansubs con subtítulos en español (se filtra antes de pedir nada).
      const key = `${type}:${normalize(meta.name)}:${season || 0}:${episode || 0}`;
      const task = () => queryFrozenLayer(fetcher, type, meta, season, episode, rssQuery);
      return live ? frozenLayerGate(key, task) : task();
    },
    dmhy: () => {
      const live = isLiveFetcher(fetcher);
      // Solo animación: `sort_id=2`, sin packs de temporada, validando alias «/», «第N季» y episodio.
      const task = () => queryDmhy(fetcher, type, meta, season, episode, animeTitle);
      return live ? dmhyGate(animeKey, task) : task();
    },
    animegarden: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${normalize(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryAnimeGardenStreams(fetcher, type, meta, season, episode);
      return live ? animeGardenGate(key, task) : task();
    },
    tsukihime: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${tsukihimeNormalizeTitle(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      // `queryTsukihime` añade el año en películas; en series recibe solo el título.
      const task = () => queryTsukihime(fetcher, type, meta, season, episode, animeTitle);
      return live ? tsukihimeGate(key, task) : task();
    },
    youplex: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${normalize(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryYouplex(fetcher, type, meta, season, episode);
      return live ? youplexGate(key, task) : task();
    },
    torrent9: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryTorrent9(fetcher, searchQ, detailContext, live);
      return live ? torrent9Gate(key, task) : task();
    },
    uindex: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryUindex(fetcher, searchQ);
      return live ? uindexGate(key, task) : task();
    },
    torrentsome: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryTorrentsome(fetcher, type, searchQ, detailContext);
      return live ? torrentsomeGate(key, task) : task();
    },
    torlock: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryTorlock(fetcher, type, searchQ, detailContext);
      return live ? torlockGate(key, task) : task();
    },
    rargb: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryRargb(fetcher, type, searchQ, detailContext);
      return live ? rargbGate(key, task) : task();
    },
    showrss: () => {
      // Solo series: el feed no tiene películas y solo lista episodios recién publicados.
      if (type !== 'series') return [];
      const task = () => queryShowRss(fetcher);
      return isLiveFetcher(fetcher) ? showRssGate('all', task) : task();
    },
    torrentgalaxy: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryTorrentGalaxy(fetcher, searchQ, live);
      return live ? torrentGalaxyGate(`${type}:${searchQ}`, task) : task();
    },
    extratorrent: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryExtraTorrent(fetcher, searchQ);
      return live ? extraTorrentGate(`${type}:${searchQ}`, task) : task();
    },
    hdrtorrent: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = cleanName || meta.name;
      const key = `${type}:${imdb || normalize(searchQ)}:${season || 0}:${episode || 0}`;
      const task = () => queryHdrTorrent(fetcher, type, imdb, meta, season, episode, searchQ, live);
      return live ? hdrTorrentGate(key, task) : task();
    },
    torrenttip: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryTorrenttip(fetcher, type, searchQ, detailContext);
      return live ? torrenttipGate(key, task) : task();
    },
    extto: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryExtto(fetcher, type, searchQ, detailContext);
      return live ? exttoGate(key, task) : task();
    },
    trk: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryTrk(fetcher, type, searchQ, detailContext);
      return live ? trkGate(key, task) : task();
    },
    dhtso: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryDhtso(fetcher, type, searchQ, detailContext);
      return live ? dhtsoGate(key, task) : task();
    },
    '0mag': () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryZeroMag(fetcher, type, searchQ, detailContext);
      return live ? zeroMagGate(key, task) : task();
    },
    torrentquest: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryTorrentquest(fetcher, type, searchQ, detailContext);
      return live ? torrentquestGate(key, task) : task();
    },
    damag: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}:${season || 0}:${episode || 0}`;
      const task = () => queryDamag(fetcher, type, searchQ, detailContext);
      return live ? damagGate(key, task) : task();
    },
    bangumimoe: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryBangumiMoe(fetcher, type, meta, season, episode, animeTitle);
      return live ? bangumiMoeGate(animeKey, task) : task();
    },
    anilibria: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryAnilibria(fetcher, type, meta, season, episode, animeTitle);
      return live ? anilibriaGate(animeKey, task) : task();
    },
    anibt: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryAnibt(fetcher, type, meta, season, episode, animeTitle);
      return live ? anibtGate(animeKey, task) : task();
    },
    shanaproject: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryShanaProject(fetcher, type, meta, season, episode, animeTitle);
      return live ? shanaProjectGate(animeKey, task) : task();
    },
    seadex: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => querySeaDex(fetcher, type, meta, season, episode, animeTitle, live);
      return live ? seadexGate(animeKey, task) : task();
    },
    zamundalife: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryZamundaLife(fetcher, type, searchQ, live);
      return live ? zamundaLifeGate(`${type}:${searchQ}`, task) : task();
    },
    filemood: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryFileMood(fetcher, searchQ, live);
      return live ? fileMoodGate(`${type}:${searchQ}`, task) : task();
    },
    sktorrent: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySkTorrent(fetcher, type, searchQ, live);
      return live ? skTorrentGate(`${type}:${searchQ}`, task) : task();
    },
    btdirectory: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBtDirectory(fetcher, searchQ, live);
      return live ? btDirectoryGate(`${type}:${searchQ}`, task) : task();
    },
    bigfangroup: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${imdb || normalize(searchQ)}:${season || 0}:${episode || 0}`;
      const task = () => queryBigFanGroup(fetcher, type, imdb, searchQ, detailContext, live);
      return live ? bigFanGroupGate(key, task) : task();
    },
    comando: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = cleanName || meta.name;
      const key = `${type}:${imdb || normalize(searchQ)}:${season || 0}:${episode || 0}`;
      const task = () => queryComando(fetcher, type, imdb, meta, season, episode, searchQ, live);
      return live ? comandoGate(key, task) : task();
    },
    bt1lou: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${imdb || normalize(searchQ)}:${season || 0}:${episode || 0}`;
      const task = () => queryBt1Lou(fetcher, type, imdb, meta, season, episode, searchQ, live);
      return live ? bt1LouGate(key, task) : task();
    },
    nnmclub: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${normalize(searchQ)}:${season || 0}:${episode || 0}`;
      const task = () => queryNnmClub(fetcher, type, meta, season, episode, searchQ, live);
      return live ? nnmClubGate(key, task) : task();
    },
    mejortorrent: () => spanishItems('mejortorrent'),
    divxtotal: () => spanishItems('divxtotal'),
    elitetorrent: () => spanishItems('elitetorrent'),
    hacktorrent: () => spanishItems('hacktorrent'),
    pelispanda: () => spanishItems('pelispanda'),
    pasateatorrent: () => spanishItems('pasateatorrent'),
    cinecalidad: () => spanishItems('cinecalidad'),
    ...Object.fromEntries(TORZNAB_PROVIDER_IDS.map(id => [
      id, () => fetchTorznab(fetcher, type, imdb, meta, season, episode, process.env, id)
    ]))
  };
  // No consultar índices especializados cuando Cinemeta declara otros géneros.
  // `nyaa` y `nekoBT`, en cambio, son índices generales y siguen disponibles para
  // películas y series no animadas. Si los géneros faltan, se conserva la búsqueda:
  // descartarlos por falta de metadata también podía perder resultados de anime.
  let nonAnimation;
  const isNonAnimation = () => {
    if (nonAnimation === undefined) nonAnimation = isKnownNonAnimationMeta(meta);
    return nonAnimation;
  };
  const isApplicable = provider => {
    if (provider === 'yts' || provider === 'cinecalidad') return type === 'movie';
    if (provider === 'eztv' || provider === 'showrss') return type === 'series';
    if (provider === 'subsplease') return type === 'series' && !isNonAnimation();
    if (ANIME_ONLY_PROVIDERS.has(provider)) return !isNonAnimation();
    if (provider === 'newstudio' && type !== 'series') return false;
    if (provider === TPB_PROVIDER.id) return !!validTpbApiUrl(process.env[TPB_PROVIDER.urlEnv]);
    if (provider === CPASBIEN_PROVIDER.id) return !!validCpasbienBaseUrl(process.env[CPASBIEN_PROVIDER.urlEnv]);
    if (STREMIO_ADDON_PROVIDERS[provider]) return !!stremioBase(STREMIO_ADDON_PROVIDERS[provider], process.env);
    if (TORZNAB_PROVIDERS[provider]) {
      const settings = TORZNAB_PROVIDERS[provider];
      return !!validTorznabUrl(process.env[settings.urlEnv]);
    }
    return true;
  };
  const requested = [...new Set(activeProviders)].filter(p => providers[p]);
  // Evaluar una sola vez evita repetir la validación de URLs y metadatos cuando
  // se construyen tanto `skipped` como la lista de peticiones.
  const applicability = new Map(requested.map(provider => [provider, isApplicable(provider)]));
  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.skipped = requested.filter(provider => !applicability.get(provider));
  }
  // El título en español ya lo resuelven las webs españolas: si están activas, se
  // busca también en Knaben. Es un extra: ni cuenta como fuente ni como fallo.
  const porTituloEspanol = async () => {
    if (!requested.includes('knaben') || !requested.some(provider => SPANISH_PROVIDERS.includes(provider))) return [];
    const task = () => withDeadline(() => queryBySpanishTitle(fetcher, { type, imdb, meta, season, episode }, buscarKnaben), 7500);
    try {
      return await (isLiveFetcher(fetcher) ? knabenSpanishGate(`${type}:${imdb}:${season}:${episode}`, task) : task());
    } catch { return []; }
  };
  // Los packs de temporada no salen al pedir un episodio suelto.
  const enPacks = async () => {
    if (type !== 'series' || !requested.includes('knaben') || !requested.some(provider => SPANISH_PROVIDERS.includes(provider))) return [];
    // La búsqueda es la misma para toda la serie: solo cambia el archivo elegido.
    const buscar = query => (isLiveFetcher(fetcher) ? knabenPacksGate(normalize(query), () => buscarKnaben(query)) : buscarKnaben(query));
    const pendiente = () => { if (diagnostics && typeof diagnostics === 'object') diagnostics.pendiente = true; };
    try {
      return await withDeadline(() => queryPacksEnEspanol(fetcher, { imdb, meta, season, episode }, buscar, { alQuedarPendiente: pendiente }), 9000);
    } catch { pendiente(); return []; }
  };
  // Se pregunta en cuanto una fuente trae un nombre dudoso, sin esperar a las demás.
  let hermanas = null;
  const mirarHermanas = items => {
    if (type === 'movie' && !hermanas && Array.isArray(items) && items.some(item => !item?.verified && puedeSerOtra(item?.name, meta?.name))) {
      hermanas = otrasPeliculasDe(fetcher, meta, imdb);
    }
    return items;
  };
  const extra = Promise.all([porTituloEspanol(), enPacks()]).then(listas => listas.flat());
  const pedidos = requested.filter(provider => applicability.get(provider));
  const results = await Promise.allSettled(pedidos.map(async p => {
    try {
      const task = providers[p];
      const gate = isLiveFetcher(fetcher) && basicProviderGates[p];
      // Cada torrent lleva el id de la fuente que lo encontró: el informe del
      // aportador y la telemetría pueden decir «torrentio: 12, magnetio: 3» en
      // vez de una lista vacía, y al fusionar por info-hash se conservan todas.
      const items = mirarHermanas(await withDeadline(() => gate ? gate(`${type}:${imdb}:${season}:${episode}`, task) : task()));
      return Array.isArray(items)
        ? items.map(item => (item && typeof item === 'object' && !item.provider ? { ...item, provider: p } : item))
        : items;
    } catch (error) { report(p, error); throw error; }
  }));
  // `successes` permite distinguir un vacío real (alguna fuente respondió) de un fallo total:
  // con el vacío real el cliente muestra «sin resultados» en vez de un error 503 reintentable.
  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.successes = (diagnostics.successes ?? 0) + results.filter(result => result.status === 'fulfilled').length;
    // Cuántos torrents devolvió cada fuente que respondió, ANTES de los filtros
    // de idioma/calidad/cupo. Es la única forma de distinguir «no la consulté» de
    // «la consulté y no trajo nada que sirviera», que era justo la duda con
    // Torrentio, Magnetio y FreeClaw.
    const respondieron = {};
    results.forEach((result, indice) => {
      if (result.status !== 'fulfilled') return;
      const cuantos = Array.isArray(result.value) ? result.value.length : 0;
      if (cuantos > 0) respondieron[pedidos[indice]] = cuantos;
    });
    diagnostics.proveedores = respondieron;
  }
  const candidates = [...results.flatMap(result => result.status === 'fulfilled' ? result.value : []), ...await extra];
  // Validación de releases opcional (desactivable con `srrdb: false` en el token): sólo
  // se consulta si ya hay candidatos que validar. srrDB indexa la escena por IMDb; xREL
  // busca por título y se filtra por el IMDb de cada release (scene y P2P). Ambos van
  // con gate propio y plazo breve; cualquier fallo se ignora y nada se descarta por no coincidir.
  if (candidates.length && config.srrdb !== false) {
    const srrdbDigits = srrdbImdbDigits(imdb);
    if (srrdbDigits) {
      const validate = async (key, gate, task) => {
        try {
          return await withDeadline(() => isLiveFetcher(fetcher) ? gate(key, task) : task(), 5000);
        } catch { return []; }
      };
      const [srrdbResult, xrelResult] = await Promise.all([
        validate(srrdbDigits, srrdbGate, () => querySrrdbReleases(fetcher, imdb)),
        validate(`${srrdbDigits}:${normalize(meta.name)}`, xrelGate, () => queryXrelReleases(fetcher, { name: meta.name, year: meta.year, imdb }))
      ]);
      // Las dos responden por serie, no por episodio: sin este filtro, pedir el 10x05 de
      // «Los Simpson» daba por buenos los últimos estrenos de la temporada 38.
      const delPedido = names => (type === 'series' ? names.filter(name => episodeMatches(name, season, episode)) : names);
      const matched = markSrrdbVerified(candidates, delPedido(srrdbResult));
      const xrelMatched = markSrrdbVerified(candidates, delPedido(xrelResult));
      if (diagnostics && typeof diagnostics === 'object') {
        diagnostics.srrdb = { releases: srrdbResult.length, matched };
        diagnostics.xrel = { releases: xrelResult.length, matched: xrelMatched };
      }
    }
  }
  // Títulos en español de la obra (IMDb/Wikidata): los releases localizados
  // sin verificar («Duna.2021…Latino») no contienen el título de la ficha y
  // `selectStreams` los descartaba. Las webs españolas ya los piden (con
  // caché compartida); con una búsqueda solo en español también hacen falta
  // aunque esas webs estén apagadas. Si ya vienen en `meta`, se respetan.
  let titleAliases = Array.isArray(meta?.titleAliases) ? meta.titleAliases : null;
  if (!titleAliases && candidates.length && candidates.some(item => item && !item.verified) && /^tt\d+$/.test(String(imdb || ''))) {
    const langsConfig = Array.isArray(config.languages) ? config.languages.map(v => String(v).toLowerCase()) : [];
    const soloEspanolPedido = langsConfig.some(v => ['castellano', 'latino', 'espanol'].includes(v))
      && langsConfig.every(v => ['castellano', 'latino', 'espanol', 'unknown'].includes(v));
    if (soloEspanolPedido || requested.some(provider => SPANISH_PROVIDERS.includes(provider))) {
      titleAliases = await withDeadline(() => loadTitleCandidates(fetcher, imdb, meta), 5000).catch(() => null);
    }
  }
  const collect = Array.isArray(diagnostics?.webItems) ? diagnostics.webItems : null;
  const hasDebrid = Array.isArray(config.debrid) && config.debrid.length > 0;
  const extraOut = hasDebrid ? [] : null;
  const extraLimit = hasDebrid ? debridSearchCandidateLimit(Number.isInteger(config.limit) ? config.limit : 1) : 0;
  const selected = selectStreams(candidates, { meta, type, season, episode, config, collect, extraLimit, extraOut, otrasPeliculas: await hermanas || [], titleAliases });
  if (!hasDebrid || !selected.length) return selected;
  const searchStreams = extraOut.length > selected.length ? extraOut : selected;
  try {
    // «Ver en la web» con la identidad real de la obra: IMDb manda y el
    // título queda como respaldo cuando el addon no recibe un ID válido.
    const webUrl = webSearchUrl({
      origin: resolveWebOrigin(process.env),
      type,
      imdbId: imdb,
      title: meta?.name,
      season,
      episode
    });
    return await withDeadline(
      () => enhanceStreamsWithDebrid({ streams: selected, searchStreams, candidates, debrid: config.debrid, fetcher, diagnostics, webUrl }),
      15000
    );
  } catch (error) {
    if (diagnostics && typeof diagnostics === 'object') {
      (diagnostics.debrid ||= {})._error = classifyError(error).code;
    }
    return selected;
  }
}
