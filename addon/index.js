// Fachada pública del addon: conserva los imports de clientes, scripts y pruebas.
import { isLiveFetcher, runtimeFetch } from './compat.js';

export { isLiveFetcher };
import { classifyError, parseRetryAfterMs, withDeadline, validStreamId } from './errors.js';
import { DEFAULT_LINK_MODE, LINK_MODES, OPEN_MEDIA_PROVIDERS, defaults, serverProviders, serverConfig } from './config.js';
import { getFanPelisStreams, MAX_FANPELIS_STREAMS } from './fanpelis.js';
import { MAX_TUNGTUBE_STREAMS, getTungTubeStreams } from './tungtube.js';
import { MAX_PENCARIMOVIE_STREAMS, getPencariMovieStreams } from './pencarimovie.js';
import { MAX_YOUPLEX_STREAMS, getYouplexStreams } from './youplex-direct.js';
import { providerGateStats, resetProviderGates } from './provider-gates.js';
import { getCinemetaMetadata } from './cinemeta-meta.js';
import { sources } from './sources.js';
import { formatFusedSource } from './stream-results.js';
import { getArchiveStreams } from './archive.js';
import { getOpenCinemaStreams } from './open-cinema.js';
import { getDiscoveryMediaStreams } from './discovery-media.js';

export { matches, parseSize, createRequestGate } from './common.js';
export { parseRetryAfterMs, providerGateStats, resetProviderGates, formatFusedSource };
export { parseTorrent, selectVideoFile } from './torrent-file.js';
export { parseTorrent9SearchHtml, parseTorrent9DetailMagnet, queryTorrent9 } from './torrent9.js';
export { parseUindexHtml, queryUindex } from './uindex.js';
export { parseTorrentsomeListHtml, parseTorrentsomeDetailHtml, queryTorrentsome } from './torrentsome.js';
export { parseTorlockListHtml, parseTorlockMagnetHtml, queryTorlock } from './torlock.js';
export { parseRargbListHtml, parseRargbMagnetHtml, queryRargb } from './rargb.js';
export { parseShowRssFeed, queryShowRss } from './showrss.js';
export {
  decryptAcortalink, parseEliteTorrentDetail, parseEliteTorrentSearch,
  parseHackTorrentSerieHtml, parseImdbSpanishTitles,
  parseMejorTorrentSearch, parseMejorTorrentDetail, parseDivxTotalSearch,
  parseDivxTotalDetail, parsePasateaTorrentDetail, resolvePasateaTorrentUrl,
  querySpanishDirect
} from './spanish.js';

export { manifest, defaults, LEGACY_PROVIDERS, TORZNAB_PROVIDERS, TPB_PROVIDER, CPASBIEN_PROVIDER, DEFAULT_HLS_PROVIDERS, DEFAULT_LINK_MODE, LINK_MODES, OPEN_MEDIA_PROVIDERS, parseConfig, serverProviders, serverConfig, validTorznabUrl, validTpbApiUrl, validCpasbienBaseUrl } from './config.js';
export { FANPELIS_MANIFEST_CONTRACT, FANPELIS_MANIFEST_URL, FANPELIS_ORIGIN, FANPELIS_STREAM_NAME, MAX_FANPELIS_STREAMS, getFanPelisStreams, parseFanPelisStreams } from './fanpelis.js';
export { TUNGTUBE_CONTRACT, TUNGTUBE_PROVIDER, TUNGTUBE_STREAM_NAME, MAX_TUNGTUBE_STREAMS, getTungTubeStreams, parseTungTubeStreams, validTungTubeBaseUrl } from './tungtube.js';
export { PENCARIMOVIE_PROVIDER, PENCARIMOVIE_STREAM_NAME, MAX_PENCARIMOVIE_STREAMS, getPencariMovieStreams, parsePencariMovieStreams, validPencariMovieBaseUrl } from './pencarimovie.js';
export { DEBRID_SERVICES, DEBRID_ADAPTERS, MAX_DEBRID_SEARCH_STREAMS, debridSearchCandidateLimit, enhanceStreamsWithDebrid, pickDebridFile, isValidDebridCredential, resetDebridUsageLimiter } from './debrid.js';
export { LANGUAGE_BADGES, languagesOf } from './languages.js';
export { parseNyaaRss, parseNyaaHtml } from './providers/nyaa.js';
export { parseTokyoToshoRss, parseNekoBtTitle, parseAniRenaRss, parseAcgRipXml, animeReleaseMatches, anirenaCandidateTitle, parseAnimeToshoJson, parseSubsPleaseJson } from './providers/anime.js';
export { parseAcgnxRss, queryAcgnx } from './providers/acgnx.js';
export { parseDmhyRss, queryDmhy } from './providers/dmhy.js';
export {
  parseFrozenLayerListHtml, frozenLayerAnimeTitle, frozenLayerKeywords, frozenLayerPackRange,
  frozenLayerResolution, frozenLayerRowTitle, queryFrozenLayer
} from './providers/frozenlayer.js';
export { parseTsukihimeResults } from './providers/tsukihime.js';
export { parseTheRarbgStremioStreams, parseYtsMovies, parseSeedJson, parseYouplexTorrents } from './providers/general.js';
export { parseBt4gRss, parseTorrentDownloadRss, parseTorrentDownloadsRss, parseLimeTorrentsRss } from './providers/rss.js';
export { parseTorrentelaSearch, parseTorrentelaDetail, parseRutorHtml } from './providers/web-search.js';
export { parseTroveSearchHtml, queryTrove } from './trove.js';
export { parseKickassSearchHtml, kickassMagnetFromHref, queryKickass } from './kickass.js';
export { parseX1337xSearchHtml, parseX1337xDetailHtml, queryX1337x } from './providers/1337x.js';
export { parseTpbResults, queryTpb } from './providers/tpb.js';
export { parseTpbRunSearchHtml, queryTpbRun } from './providers/tpbrun.js';
export { cpasbienBase, parseCpasbienSearchHtml, parseCpasbienDetailHtml, queryCpasbien } from './providers/cpasbien.js';
export { parseBtsowSearchHtml, parseBtsowDetail, cleanBtsowTitle, queryBtsow } from './btsow.js';
export { parseTorrentkittyHtml, queryTorrentkitty } from './torrentkitty.js';
export { parseMikanSearchHtml, mikanLanguageTags, queryMikan } from './providers/mikan.js';
export { parseTorrentGalaxyRss, queryTorrentGalaxy } from './providers/torrentgalaxy.js';
export { parseExtraTorrentHtml, queryExtraTorrent } from './providers/extratorrent.js';
export { parseCineCalidadPosts, parseCineCalidadMovieHtml, parseCineCalidadProtectHtml, queryCineCalidad } from './cinecalidad.js';
export { parseHdrTorrentSearchHtml, parseHdrTorrentDetailHtml, queryHdrTorrent } from './hdrtorrent.js';
export { parseTorrenttipListHtml, parseTorrenttipDetailHtml, queryTorrenttip } from './torrenttip.js';
export { parseExttoListHtml, parseExttoDetailHtml, queryExtto } from './providers/extto.js';
export { parseTrkSearchHtml, parseTrkDetailHtml, queryTrk } from './providers/trk.js';
export { parseDhtsoSearchHtml, parseDhtsoDetailHtml, queryDhtso } from './providers/dhtso.js';
export { parseZeroMagSearchHtml, parseZeroMagDetailHtml, queryZeroMag } from './providers/0mag.js';
export { parseTorrentquestSearchHtml, queryTorrentquest } from './providers/torrentquest.js';
export { parseDamagSearchHtml, parseDamagDetailHtml, queryDamag } from './providers/damag.js';
export { parseBangumiMoeResults, queryBangumiMoe } from './providers/bangumimoe.js';
export { parseAnilibriaSearch, parseAnilibriaTorrents, anilibriaEpisodeMatches, queryAnilibria } from './providers/anilibria.js';
export { parseAnibtRss, queryAnibt } from './providers/anibt.js';
export { parseShanaProjectHtml, queryShanaProject } from './providers/shanaproject.js';
export { buildSeaDexFilter, parseSeaDexRecords, querySeaDex } from './providers/seadex.js';
export { parseZamundaLifeResults, queryZamundaLife } from './providers/zamundalife.js';
export { parseFileMoodHtml, queryFileMood } from './providers/filemood.js';
export { parseSkTorrentHtml, querySkTorrent } from './providers/sktorrent.js';
export { parseBtDirectoryHtml, queryBtDirectory } from './providers/btdirectory.js';
export { parseBigFanGroupSearchHtml, parseBigFanGroupDetailHtml, queryBigFanGroup } from './providers/bigfangroup.js';
export { parseComandoSearchHtml, parseComandoDetailHtml, queryComando } from './providers/comando.js';
export { encodeBt1LouKeyword, parseBt1LouSearchHtml, parseBt1LouThreadHtml, queryBt1Lou } from './providers/bt1lou.js';
export { encodeWindows1251Form, parseNnmClubSearchHtml, queryNnmClub } from './providers/nnmclub.js';

export function dedupeFinalStreams(streams) {
  const seen = new Set();
  const out = [];
  for (const stream of streams) {
    if (!stream || typeof stream !== 'object') continue;
    let key = '';
    if (typeof stream.infoHash === 'string' && stream.infoHash) {
      key = `btih:${stream.infoHash.toLowerCase()}:${Number.isInteger(stream.fileIdx) ? stream.fileIdx : ''}`;
    } else if (typeof stream.url === 'string' && stream.url) {
      try {
        const parsed = new URL(stream.url);
        parsed.hash = '';
        key = `url:${parsed.toString()}`;
      } catch {
        key = `url:${stream.url.trim()}`;
      }
    }
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(stream);
  }
  return out;
}

function mergeDirectStreams(fanPelis, tungTube, pencari, youplex) {
  // Reserva visibilidad para la fuente opcional sin desplazar el primer FanPelis.
  return dedupeFinalStreams([...fanPelis.slice(0, 1), ...pencari.slice(0, 1), ...youplex.slice(0, 1), ...fanPelis.slice(1), ...tungTube, ...pencari.slice(1), ...youplex.slice(1)]);
}

export async function getStreams(type, id, fetcher = runtimeFetch, config, diagnostics, { metadata: suppliedMetadata = null } = {}) {
  const report = (source, error) => {
    if (!Array.isArray(diagnostics?.errors)) return;
    const safe = classifyError(error);
    diagnostics.errors.push({ source, code: safe.code });
    if (Number.isFinite(safe.retryAfterMs) && safe.retryAfterMs > 0) {
      diagnostics.retryAfterMs = Math.max(diagnostics.retryAfterMs || 0, safe.retryAfterMs);
    }
  };
  if (!validStreamId(type, id)) return [];
  const match = String(id).match(/^(tt\d+|tmdb:[1-9]\d*)(?::(\d+):(\d+))?$/);
  if (!match || !['movie', 'series'].includes(type) || (type === 'series' && (!match[2] || !match[3] || +match[2] > 999 || +match[3] > 999 || +match[2] < 1 || +match[3] < 1)) || (type === 'movie' && match[2])) return [];
  const activeConfig = config
    ? {
        providers: config.providers ?? serverProviders(),
        hlsProviders: Array.isArray(config.hlsProviders) ? config.hlsProviders : [],
        linkMode: LINK_MODES.includes(config.linkMode) ? config.linkMode : DEFAULT_LINK_MODE,
        qualities: config.qualities ?? defaults.qualities,
        languages: config.languages ?? defaults.languages,
        sort: config.sort ?? defaults.sort,
        limit: config.limit ?? defaults.limit,
        streamStyle: config.streamStyle,
        srrdb: config.srrdb !== false,
        debrid: Array.isArray(config.debrid) ? config.debrid : []
      }
    : { ...serverConfig(), debrid: [] };
  const wantsTorrents = activeConfig.linkMode !== 'hls';
  const wantsHls = activeConfig.linkMode !== 'torrents';
  const wantsOpenMedia = activeConfig.linkMode === 'both';
  const catalogProviders = wantsOpenMedia
    ? activeConfig.providers
    : activeConfig.providers.filter(provider => !OPEN_MEDIA_PROVIDERS.includes(provider));
  const season = Number(match[2]), episode = Number(match[3]);
  const fanPelisTask = wantsHls && activeConfig.hlsProviders.includes('fanpelis')
    ? withDeadline(() => getFanPelisStreams(type, id, fetcher), 7000).then(streams => {
        if (diagnostics && typeof diagnostics === 'object') diagnostics.successes = (diagnostics.successes ?? 0) + 1;
        return streams;
      }).catch(error => {
        report('fanpelis_hls', error);
        return [];
      })
    : Promise.resolve([]);
  // TungTube es opcional y sólo existe si el operador definió TUNGTUBE_URL.
  // Sin configuración, `getTungTubeStreams` devuelve [] sin tocar la red.
  const tungTubeTask = wantsHls && activeConfig.hlsProviders.includes('tungtube') && match[1].startsWith('tt')
    ? withDeadline(() => getTungTubeStreams(type, match[1], season, episode, fetcher), 7000).then(streams => {
        if (streams.length && diagnostics && typeof diagnostics === 'object') diagnostics.successes = (diagnostics.successes ?? 0) + 1;
        return streams;
      }).catch(error => {
        report('tungtube_hls', error);
        return [];
      })
    : Promise.resolve([]);
  const pencariTask = wantsHls && activeConfig.hlsProviders.includes('pencarimovie')
    ? withDeadline(() => getPencariMovieStreams(type, id, fetcher), 7000).then(streams => {
        if (diagnostics && typeof diagnostics === 'object') diagnostics.successes = (diagnostics.successes ?? 0) + 1;
        return streams;
      }).catch(error => {
        report('pencarimovie', error);
        return [];
      })
    : Promise.resolve([]);
  const youplexTask = wantsHls && activeConfig.hlsProviders.includes('youplex_direct')
    ? withDeadline(() => getYouplexStreams(type, id, fetcher), 7000).then(streams => {
        if (diagnostics && typeof diagnostics === 'object') diagnostics.successes = (diagnostics.successes ?? 0) + 1;
        return streams;
      }).catch(error => { report('youplex_direct', error); return []; })
    : Promise.resolve([]);
  if (match[1].startsWith('tmdb:')) {
    // Las fuentes torrent de Magnetar requieren IMDb; TungTube también.
    if (!wantsHls) return [];
    const [fanPelis, pencari, youplex] = await Promise.all([fanPelisTask, pencariTask, youplexTask]);
    return mergeDirectStreams(fanPelis, [], pencari, youplex).slice(0, Math.min(MAX_FANPELIS_STREAMS + MAX_PENCARIMOVIE_STREAMS + MAX_YOUPLEX_STREAMS, activeConfig.limit));
  }
  const catalog = (async () => {
    if (!wantsTorrents || !catalogProviders.length) return { torrents: [], archive: [], loc: [], discovery: [] };
    try {
      // Comparte transporte y caché con ratings y con el buscador web: una ficha
      // no debe descargarse dos veces sólo porque se muestra su tarjeta de notas.
      // El buscador web ya validó esta ficha al resolver la obra; la reutiliza
      // sin una segunda lectura. La comprobación de identidad impide mezclar
      // metadatos de otra obra si un caller pasa un objeto ajeno.
      const suppliedId = String(suppliedMetadata?.imdb_id || suppliedMetadata?.id || '').toLowerCase();
      const suppliedType = String(suppliedMetadata?.type || type).toLowerCase();
      const canReuseSupplied = suppliedMetadata && typeof suppliedMetadata === 'object'
        && Boolean(suppliedMetadata.name) && suppliedId === match[1] && suppliedType === type;
      const metadata = canReuseSupplied
        ? [suppliedMetadata]
        : await getCinemetaMetadata(type, match[1], fetcher);
      const meta = metadata[0] ? { ...metadata[0] } : null;
      if (!meta?.name) return { torrents: [], archive: [], loc: [], discovery: [] };
      meta.year = Number(meta.year || String(meta.releaseInfo || '').match(/\d{4}/)?.[0]) || undefined;
      const selectedDiscovery = catalogProviders.filter(provider => ['nasa', 'europeana'].includes(provider));
      const torrentConfig = { ...activeConfig, providers: catalogProviders };
      const [torrents, archive, loc, discovery] = await Promise.allSettled([
        sources(fetcher, type, match[1], meta, season, episode, torrentConfig, report, diagnostics),
        catalogProviders.includes('archive') ? withDeadline(() => getArchiveStreams(fetcher, type, meta)) : [],
        catalogProviders.includes('loc') ? withDeadline(() => getOpenCinemaStreams(fetcher, type, meta)) : [],
        selectedDiscovery.length ? withDeadline(() => getDiscoveryMediaStreams(fetcher, type, meta, selectedDiscovery)) : []
      ]);
      [torrents, archive, loc, discovery].forEach((result, i) => { if (result.status === 'rejected') report(['torrents', 'archive', 'loc', 'discovery'][i], result.reason); });
      return { torrents: torrents.status === 'fulfilled' ? torrents.value : [], archive: archive.status === 'fulfilled' ? archive.value : [], loc: loc.status === 'fulfilled' ? loc.value : [], discovery: discovery.status === 'fulfilled' ? discovery.value : [] };
    } catch (error) { report('metadata', error); return { torrents: [], archive: [], loc: [], discovery: [] }; }
  })();
  const [{ torrents, archive, loc, discovery }, rawFanPelis, rawTungTube, rawPencari, rawYouplex] = await Promise.all([catalog, fanPelisTask, tungTubeTask, pencariTask, youplexTask]);
  const hlsStreams = mergeDirectStreams(rawFanPelis, rawTungTube, rawPencari, rawYouplex).slice(0, MAX_FANPELIS_STREAMS + MAX_TUNGTUBE_STREAMS + MAX_PENCARIMOVIE_STREAMS + MAX_YOUPLEX_STREAMS);
  const torrentStreams = dedupeFinalStreams(torrents);
  const dedupedOpen = dedupeFinalStreams([...archive, ...loc, ...discovery]);
  // Keep FanPelis visible before the other sources, but still respect the user's total stream limit.
  // Preserve at least one Internet Archive result alongside torrents when the limit allows it.
  if (torrentStreams.length && archive.length && activeConfig.limit > 1) {
    const dedupedArchive = dedupeFinalStreams(archive);
    const reservedArchive = Math.min(dedupedArchive.length, Math.max(1, Math.min(2, activeConfig.limit - 1)));
    const selectedHls = hlsStreams.slice(0, Math.min(hlsStreams.length, activeConfig.limit - reservedArchive));
    const selectedTorrents = torrentStreams.slice(0, Math.max(0, activeConfig.limit - reservedArchive - selectedHls.length));
    return dedupeFinalStreams([
      ...selectedHls,
      ...selectedTorrents,
      ...dedupedArchive.slice(0, activeConfig.limit - selectedHls.length - selectedTorrents.length),
      ...loc,
      ...discovery
    ]).slice(0, activeConfig.limit);
  }
  const selectedHls = hlsStreams.slice(0, Math.min(hlsStreams.length, activeConfig.limit));
  const selectedTorrents = torrentStreams.slice(0, Math.max(0, activeConfig.limit - selectedHls.length));
  return dedupeFinalStreams([...selectedHls, ...selectedTorrents, ...dedupedOpen]).slice(0, activeConfig.limit);
}
