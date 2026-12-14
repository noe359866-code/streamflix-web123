// Fachada pública del addon: conserva los imports de clientes, scripts y pruebas.
import { isLiveFetcher, runtimeFetch } from './compat.js';

export { isLiveFetcher };
import { AddonError, classifyError, parseRetryAfterMs, withDeadline, validStreamId } from './errors.js';
import { defaults, serverProviders, serverConfig } from './config.js';
import { cinemetaMetaGate, providerGateStats, resetProviderGates } from './provider-gates.js';
import { json } from './providers/support.js';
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

export { manifest, defaults, LEGACY_PROVIDERS, parseConfig, serverProviders, serverConfig } from './config.js';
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
export { parseBtsowSearchHtml, parseBtsowDetail, cleanBtsowTitle, queryBtsow } from './btsow.js';
export { parseTorrentkittyHtml, queryTorrentkitty } from './torrentkitty.js';
export { parseMikanSearchHtml, mikanLanguageTags, queryMikan } from './providers/mikan.js';
export { parseTorrentGalaxyRss, queryTorrentGalaxy } from './providers/torrentgalaxy.js';
export { parseExtraTorrentHtml, queryExtraTorrent } from './providers/extratorrent.js';
export { parseCineCalidadPosts, parseCineCalidadMovieHtml, parseCineCalidadProtectHtml, queryCineCalidad } from './cinecalidad.js';
export { parseHdrTorrentSearchHtml, parseHdrTorrentDetailHtml, queryHdrTorrent } from './hdrtorrent.js';
export { parseTorrenttipListHtml, parseTorrenttipDetailHtml, queryTorrenttip } from './torrenttip.js';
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

export async function getStreams(type, id, fetcher = runtimeFetch, config, diagnostics) {
  const report = (source, error) => {
    if (!Array.isArray(diagnostics?.errors)) return;
    const safe = classifyError(error);
    diagnostics.errors.push({ source, code: safe.code });
    if (Number.isFinite(safe.retryAfterMs) && safe.retryAfterMs > 0) {
      diagnostics.retryAfterMs = Math.max(diagnostics.retryAfterMs || 0, safe.retryAfterMs);
    }
  };
  if (!validStreamId(type, id)) return [];
  const match = String(id).match(/^(tt\d+)(?::(\d+):(\d+))?$/);
  if (!match || !['movie', 'series'].includes(type) || (type === 'series' && (!match[2] || !match[3] || +match[2] > 999 || +match[3] > 999 || +match[3] < 1)) || (type === 'movie' && match[2])) return [];
  const activeConfig = config
    ? { providers: config.providers ?? serverProviders(), qualities: config.qualities ?? defaults.qualities, languages: config.languages ?? defaults.languages, sort: config.sort ?? defaults.sort, limit: config.limit ?? defaults.limit, streamStyle: config.streamStyle, debrid: Array.isArray(config.debrid) ? config.debrid : [] }
    : { ...serverConfig(), debrid: [] };
  const season = Number(match[2]), episode = Number(match[3]);
  const catalog = (async () => {
    if (!activeConfig.providers.length) return { torrents: [], archive: [], loc: [], discovery: [] };
    try {
      const metadataUrl = `https://v3-cinemeta.strem.io/meta/${type}/${match[1]}.json`;
      const loadMetadata = async () => {
        const data = await withDeadline(() => json(fetcher, metadataUrl), 8500);
        if (!data?.meta?.name) throw new AddonError('INVALID_RESPONSE', 'Metadatos no disponibles', 502);
        return data.meta?.name ? [data.meta] : [];
      };
      // El transporte real del servidor es `runtimeFetch` (undici pinneado);
      // solo un fetcher inyectado por pruebas/integraciones se salta los gates.
      const metadata = isLiveFetcher(fetcher)
        ? await cinemetaMetaGate(`${type}:${match[1]}`, loadMetadata)
        : await loadMetadata();
      const meta = metadata[0] ? { ...metadata[0] } : null;
      if (!meta?.name) return { torrents: [], archive: [], loc: [], discovery: [] };
      meta.year = Number(meta.year || String(meta.releaseInfo || '').match(/\d{4}/)?.[0]) || undefined;
      const selectedDiscovery = activeConfig.providers.filter(provider => ['nasa', 'europeana'].includes(provider));
      const [torrents, archive, loc, discovery] = await Promise.allSettled([
        sources(fetcher, type, match[1], meta, season, episode, activeConfig, report, diagnostics),
        activeConfig.providers.includes('archive') ? withDeadline(() => getArchiveStreams(fetcher, type, meta)) : [],
        activeConfig.providers.includes('loc') ? withDeadline(() => getOpenCinemaStreams(fetcher, type, meta)) : [],
        selectedDiscovery.length ? withDeadline(() => getDiscoveryMediaStreams(fetcher, type, meta, selectedDiscovery)) : []
      ]);
      [torrents, archive, loc, discovery].forEach((result, i) => { if (result.status === 'rejected') report(['torrents', 'archive', 'loc', 'discovery'][i], result.reason); });
      return { torrents: torrents.status === 'fulfilled' ? torrents.value : [], archive: archive.status === 'fulfilled' ? archive.value : [], loc: loc.status === 'fulfilled' ? loc.value : [], discovery: discovery.status === 'fulfilled' ? discovery.value : [] };
    } catch (error) { report('metadata', error); return { torrents: [], archive: [], loc: [], discovery: [] }; }
  })();
  const { torrents, archive, loc, discovery } = await catalog;
  const dedupedOpen = dedupeFinalStreams([...archive, ...loc, ...discovery]);
  // Preserve at least one Internet Archive result alongside torrents when the limit allows it.
  if (torrents.length && archive.length && activeConfig.limit > 1) {
    const dedupedArchive = dedupeFinalStreams(archive);
    const reserved = Math.min(dedupedArchive.length, Math.max(1, Math.min(2, activeConfig.limit - 1)));
    const selectedTorrents = dedupeFinalStreams(torrents).slice(0, activeConfig.limit - reserved);
    return dedupeFinalStreams([
      ...selectedTorrents,
      ...dedupedArchive.slice(0, activeConfig.limit - selectedTorrents.length),
      ...loc,
      ...discovery
    ]).slice(0, activeConfig.limit);
  }
  return dedupeFinalStreams([...torrents, ...dedupedOpen]).slice(0, activeConfig.limit);
}
