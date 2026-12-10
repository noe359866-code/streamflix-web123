import { isLiveFetcher } from './compat.js';
import { objectRows } from './provider-support.js';
import { validTorznabUrl } from './config.js';
import { withDeadline } from './errors.js';
import { normalize, urlWith } from './common.js';
import { querySpanish } from './spanish.js';
import { selectStreams } from './stream-results.js';
import { endpoints, json } from './providers/support.js';
import {
  basicProviderGates, acgRipGate, acgnxGate, aniRenaGate, animeGardenGate, animeToshoGate, bitsearchGate, bt4gGate,
  eztvGate, frozenLayerGate, limeTorrentsGate, nekoBtGate, nyaaGate, rargbGate, rutorGate,
  rutrackerRuGate, showRssGate, solidGate, subsPleaseGate, theRarbgGate,
  tokyoToshoGate, torlockGate, torrent9Gate, torrentByGate, torrentDownloadGate,
  torrentDownloadsGate, torrentFunkGate, torrentelaGate, tsukihimeGate,
  uindexGate, youplexGate, yourBittorrentGate, x1337Gate, btdigGate, ytsGate
} from './provider-gates.js';
import { queryYgg } from './ygg.js';
import { queryTorrentBy } from './torrentby.js';
import { queryTorrent9 } from './torrent9.js';
import { queryUindex } from './uindex.js';
import { queryRutrackerRu } from './rutracker-ru.js';
import { queryTorlock } from './torlock.js';
import { queryRargb } from './rargb.js';
import { queryShowRss } from './showrss.js';
import { queryNyaa } from './providers/nyaa.js';
import { queryTokyoTosho, queryAniRenaStreams, queryAcgRipStreams, queryAnimeGardenStreams, queryNekoBt, queryAnimeTosho, querySubsPlease } from './providers/anime.js';
import { queryAcgnx } from './providers/acgnx.js';
import { queryFrozenLayer } from './providers/frozenlayer.js';
import { tsukihimeNormalizeTitle, queryTsukihime } from './providers/tsukihime.js';
import { queryEztv, queryTheRarbg, queryYts, queryBitsearch, querySolidTorrents, querySeedJson, queryYouplex } from './providers/general.js';
import { queryBt4g, queryTorrentDownload, queryTorrentDownloads, queryLimeTorrents } from './providers/rss.js';
import { queryTorrentelaStreams, queryRutor } from './providers/web-search.js';
import { query1337x, queryBtdig } from './providers/extra-indexers.js';
import { fetchTorznab } from './providers/torznab.js';
import { debridSearchCandidateLimit, enhanceStreamsWithDebrid } from './debrid.js';

export async function sources(fetcher, type, imdb, meta, season, episode, config, report = () => {}, diagnostics = null) {
  const query = type === 'series' ? `${meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : meta.name;
  const cleanName = String(meta.name || '').replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const rssQuery = type === 'series' ? `${cleanName || meta.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : (cleanName || meta.name);
  const activeProviders = Array.isArray(config.providers) ? config.providers : [];
  const spanishItems = providerKey => querySpanish(fetcher, { type, imdb, meta, season, episode, providers: [providerKey] });
  const providers = {
    knaben: async () => {
      const data = await json(fetcher, endpoints.knaben, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', order_by: 'seeders', order_direction: 'desc', size: 100, hide_unsafe: true, hide_xxx: true }) });
      return objectRows(data.hits).map(t => ({ source: 'Knaben', name: t.title, hash: t.hash, magnet: t.magnetUrl, size: t.bytes, seeders: t.liveSeeders ?? t.seeders }));
    },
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
      return objectRows(data).map(t => ({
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
      const task = () => querySolidTorrents(fetcher, searchQ);
      return isLiveFetcher(fetcher) ? solidGate(searchQ, task) : task();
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
    '1337x': () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => query1337x(fetcher, type, meta, season, episode, searchQ);
      return live ? x1337Gate(`${type}:${searchQ}`, task) : task();
    },
    yggmy: () => queryYgg(fetcher, type, meta, season, episode),
    bitsearch: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBitsearch(fetcher, type, searchQ);
      return isLiveFetcher(fetcher) ? bitsearchGate(`${type}:${searchQ}`, task) : task();
    },
    bt4g: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBt4g(fetcher, searchQ);
      return isLiveFetcher(fetcher) ? bt4gGate(searchQ, task) : task();
    },
    btdig: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => queryBtdig(fetcher, type, meta, season, episode, searchQ);
      return live ? btdigGate(`${type}:${searchQ}`, task) : task();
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
      const task = () => querySeedJson(fetcher, endpoints.yourbittorrent, type, searchQ);
      return isLiveFetcher(fetcher) ? yourBittorrentGate(`${type}:${searchQ}`, task) : task();
    },
    torrentfunk: () => {
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const task = () => querySeedJson(fetcher, endpoints.torrentfunk, type, searchQ);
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
    nyaa: () => {
      const live = isLiveFetcher(fetcher);
      const task = () => queryNyaa(fetcher, rssQuery, live);
      return live ? nyaaGate(rssQuery, task) : task();
    },
    nekobt: () => {
      const key = `${type}:${meta.tvdb_id || meta.moviedb_id || rssQuery}:${season || 0}:${episode || 0}`;
      const task = () => queryNekoBt(fetcher, type, meta, season, episode, rssQuery);
      return isLiveFetcher(fetcher) ? nekoBtGate(key, task) : task();
    },
    animetosho: () => {
      const task = () => queryAnimeTosho(fetcher, rssQuery);
      return isLiveFetcher(fetcher) ? animeToshoGate(rssQuery, task) : task();
    },
    subsplease: () => {
      const key = `${type}:${meta.name}:${season || 0}:${episode || 0}`;
      const task = () => querySubsPlease(fetcher, type, meta, season, episode);
      return isLiveFetcher(fetcher) ? subsPleaseGate(key, task) : task();
    },
    tokyotosho: () => {
      const task = () => queryTokyoTosho(fetcher, rssQuery);
      return isLiveFetcher(fetcher) ? tokyoToshoGate(rssQuery, task) : task();
    },
    anirena: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${rssQuery}`;
      const task = () => queryAniRenaStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? aniRenaGate(key, task) : task();
    },
    acgrip: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${rssQuery}`;
      const task = () => queryAcgRipStreams(fetcher, type, meta, season, episode, rssQuery);
      return live ? acgRipGate(key, task) : task();
    },
    acgnx: () => {
      const live = isLiveFetcher(fetcher);
      // Se busca por título limpio: el episodio se valida después con `matches`.
      const searchQ = cleanName || meta.name;
      const key = `${type}:${searchQ}`;
      const task = () => queryAcgnx(fetcher, type, meta, season, episode, searchQ);
      return live ? acgnxGate(key, task) : task();
    },
    frozenlayer: () => {
      const live = isLiveFetcher(fetcher);
      // Solo anime: su catálogo son fansubs con subtítulos en español (se filtra antes de pedir nada).
      const key = `${type}:${normalize(meta.name)}:${season || 0}:${episode || 0}`;
      const task = () => queryFrozenLayer(fetcher, type, meta, season, episode, rssQuery);
      return live ? frozenLayerGate(key, task) : task();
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
      const task = () => queryTsukihime(fetcher, type, meta, season, episode, rssQuery);
      return live ? tsukihimeGate(key, task) : task();
    },
    youplex: () => {
      const live = isLiveFetcher(fetcher);
      const key = `${type}:${normalize(meta.name)}:${meta.year || ''}:${season || 0}:${episode || 0}`;
      const task = () => queryYouplex(fetcher, type, meta, season, episode);
      return live ? youplexGate(key, task) : task();
    },
    torrentby: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryTorrentBy(fetcher, searchQ);
      return live ? torrentByGate(key, task) : task();
    },
    torrent9: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryTorrent9(fetcher, searchQ);
      return live ? torrent9Gate(key, task) : task();
    },
    uindex: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryUindex(fetcher, searchQ);
      return live ? uindexGate(key, task) : task();
    },
    rutrackerru: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : (cleanName || meta.name);
      const key = `${type}:${searchQ}`;
      const task = () => queryRutrackerRu(fetcher, searchQ);
      return live ? rutrackerRuGate(key, task) : task();
    },
    torlock: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryTorlock(fetcher, type, searchQ);
      return live ? torlockGate(key, task) : task();
    },
    rargb: () => {
      const live = isLiveFetcher(fetcher);
      const searchQ = type === 'movie' && meta.year ? `${cleanName || meta.name} ${meta.year}` : rssQuery;
      const key = `${type}:${searchQ}`;
      const task = () => queryRargb(fetcher, type, searchQ);
      return live ? rargbGate(key, task) : task();
    },
    showrss: () => {
      // Solo series: el feed no tiene películas y solo lista episodios recién publicados.
      if (type !== 'series') return [];
      const task = () => queryShowRss(fetcher);
      return isLiveFetcher(fetcher) ? showRssGate('all', task) : task();
    },
    mejortorrent: () => spanishItems('mejortorrent'),
    dontorrent: () => spanishItems('dontorrent'),
    divxtotal: () => spanishItems('divxtotal'),
    elitetorrent: () => spanishItems('elitetorrent'),
    hacktorrent: () => spanishItems('hacktorrent'),
    pelispanda: () => spanishItems('pelispanda'),
    pasateatorrent: () => spanishItems('pasateatorrent'),
    torznab: async () => fetchTorznab(fetcher, type, imdb, meta, season, episode)
  };
  const isApplicable = provider => {
    if (provider === 'yts') return type === 'movie';
    if (['eztv', 'subsplease', 'showrss'].includes(provider)) return type === 'series';
    if (provider === 'tsukihime') return /\b(?:animation|anime)\b/i.test(String(meta.genres || ''));
    if (provider === 'frozenlayer') return /\b(?:animation|anime)\b/i.test(String(meta.genres || ''));
    if (provider === 'torznab') return !!validTorznabUrl(process.env.TORZNAB_URL);
    return true;
  };
  const requested = [...new Set(activeProviders)].filter(p => providers[p]);
  if (diagnostics && typeof diagnostics === 'object') diagnostics.skipped = requested.filter(p => !isApplicable(p));
  const results = await Promise.allSettled(requested.filter(isApplicable).map(async p => {
    try {
      const task = providers[p];
      const gate = isLiveFetcher(fetcher) && basicProviderGates[p];
      return await withDeadline(() => gate ? gate(`${type}:${imdb}:${season}:${episode}`, task) : task());
    } catch (error) { report(p, error); throw error; }
  }));
  // `successes` permite distinguir un vacío real (alguna fuente respondió) de un fallo total:
  // con el vacío real el cliente muestra «sin resultados» en vez de un error 503 reintentable.
  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.successes = (diagnostics.successes ?? 0) + results.filter(result => result.status === 'fulfilled').length;
  }
  const candidates = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const selected = selectStreams(candidates, { meta, type, season, episode, config });
  if (!Array.isArray(config.debrid) || !config.debrid.length || !selected.length) return selected;
  const searchLimit = debridSearchCandidateLimit(Number.isInteger(config.limit) ? config.limit : selected.length);
  const searchStreams = searchLimit > selected.length
    ? selectStreams(candidates, { meta, type, season, episode, config: { ...config, limit: searchLimit } })
    : selected;
  try {
    return await withDeadline(
      () => enhanceStreamsWithDebrid({ streams: selected, searchStreams, candidates, debrid: config.debrid, fetcher, diagnostics }),
      15000
    );
  } catch {
    return selected;
  }
}
