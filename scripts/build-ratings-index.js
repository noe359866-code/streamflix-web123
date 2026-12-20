#!/usr/bin/env node
// Genera un índice JSON estático sin clave API (p. ej. para GitHub Pages + RATINGS_INDEX_URL).
// Fuentes:
//   - Datasets diarios oficiales de IMDb (datasets.imdbws.com: películas, series y episodios)
//   - Mapeo opcional de IDs vía Wikidata SPARQL (CC0: IMDb -> Rotten Tomatoes, Metacritic, Letterboxd, FilmAffinity)
//   - Opcional (--fetch-rt): lectura limitada en tiempo de Tomatometer + Popcornmeter desde rottentomatoes.com
//
// Uso:
//   node scripts/build-ratings-index.js [--out ./ratings-site] [--min-votes 500] [--series-min-votes 1500]
//                                       [--max-episodes 250000] [--with-wikidata] [--fetch-rt] [--rt-limit 500]
//
// Nota: los datasets de IMDb se publican bajo términos de uso personal / no comercial.

import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { parseRottenTomatoesScoresHtml, parseWikidataIds } from '../addon/ratings.js';

const IMDB_BASE = (process.env.IMDB_BASE || 'https://datasets.imdbws.com').replace(/\/+$/, '');
const WIKIDATA_URL = process.env.WIKIDATA_URL || 'https://query.wikidata.org/sparql';
const RT_BASE = (process.env.RT_BASE || 'https://www.rottentomatoes.com').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (compatible; MagnetarRatingsBuilder/1.0; +https://github.com/noe359866-code/streamflix-web123)';

const MOVIE_TYPES = new Set(['movie', 'tvMovie', 'tvSpecial', 'video']);
const SERIES_TYPES = new Set(['tvSeries', 'tvMiniSeries']);
const SKIP_GENRES = /Talk-Show|News|Game-Show/;

function parseArgs(argv) {
  const args = {
    out: path.resolve('ratings-site'),
    cache: path.resolve('.ratings-cache'),
    minVotes: 500,
    seriesMinVotes: 1500,
    maxEpisodes: 250000,
    withWikidata: false,
    fetchRt: false,
    rtLimit: 500,
    rtDelayMs: 600
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (flag === '--cache' && argv[i + 1]) args.cache = path.resolve(argv[++i]);
    else if (flag === '--min-votes' && argv[i + 1]) args.minVotes = Math.max(10, Number(argv[++i]) || 500);
    else if (flag === '--series-min-votes' && argv[i + 1]) args.seriesMinVotes = Math.max(100, Number(argv[++i]) || 1500);
    else if (flag === '--max-episodes' && argv[i + 1]) args.maxEpisodes = Math.max(1000, Number(argv[++i]) || 250000);
    else if (flag === '--rt-limit' && argv[i + 1]) args.rtLimit = Math.max(1, Number(argv[++i]) || 500);
    else if (flag === '--rt-delay-ms' && argv[i + 1]) args.rtDelayMs = Math.max(100, Number(argv[++i]) || 600);
    else if (flag === '--with-wikidata') args.withWikidata = true;
    else if (flag === '--fetch-rt') { args.withWikidata = true; args.fetchRt = true; }
  }
  return args;
}

const log = (...parts) => console.log(`[ratings-index ${new Date().toISOString().slice(11, 19)}]`, ...parts);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eachImdbRow(fileName, onRow) {
  const url = `${IMDB_BASE}/${fileName}`;
  log('Descargando', url);
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok || !res.body) throw new Error(`${fileName}: HTTP ${res.status}`);
  const rl = readline.createInterface({
    input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()),
    crlfDelay: Infinity
  });
  let header = true;
  let count = 0;
  for await (const line of rl) {
    if (header) { header = false; continue; }
    onRow(line.split('\t'));
    count++;
  }
  log(`${fileName}: ${count.toLocaleString('en-US')} filas`);
}

async function readJsonSafe(filePath, fallback) {
  try { return JSON.parse(await readFile(filePath, 'utf8')); } catch { return fallback; }
}

async function fetchWikidataBatch(imdbIds) {
  if (!imdbIds.length) return {};
  const values = imdbIds.map(id => `"${id}"`).join(' ');
  const sparql = `SELECT ?imdb ?rt ?mc ?lb ?fa WHERE { VALUES ?imdb { ${values} } ?item wdt:P345 ?imdb. OPTIONAL { ?item wdt:P1258 ?rt. } OPTIONAL { ?item wdt:P1712 ?mc. } OPTIONAL { ?item wdt:P6127 ?lb. } OPTIONAL { ?item wdt:P480 ?fa. } }`;
  const url = `${WIKIDATA_URL}?format=json&query=${encodeURIComponent(sparql)}`;
  const res = await fetch(url, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);
  const data = await res.json();
  const map = {};
  for (const row of data?.results?.bindings || []) {
    const imdb = row?.imdb?.value?.trim();
    if (!imdb || !/^tt\d{5,12}$/.test(imdb)) continue;
    map[imdb] = parseWikidataIds({ results: { bindings: [row] } });
  }
  return map;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const byImdbDir = path.join(args.out, 'by-imdb');
  const episodesDir = path.join(args.out, 'episodes');
  await mkdir(byImdbDir, { recursive: true });
  await mkdir(episodesDir, { recursive: true });
  await mkdir(args.cache, { recursive: true });

  const rtCachePath = path.join(args.cache, 'rt-cache.json');
  const rtCache = await readJsonSafe(rtCachePath, {});

  const ratings = new Map();
  await eachImdbRow('title.ratings.tsv.gz', cols => {
    const id = cols[0];
    const rating = Number(cols[1]);
    const votes = Number(cols[2]);
    if (id && Number.isFinite(rating) && Number.isFinite(votes)) ratings.set(id, [rating, votes]);
  });

  const titles = new Map();
  await eachImdbRow('title.basics.tsv.gz', cols => {
    const id = cols[0];
    const type = cols[1];
    const genres = cols[8] || '';
    if (!MOVIE_TYPES.has(type) && !SERIES_TYPES.has(type)) return;
    const score = ratings.get(id);
    if (!score) return;
    if (MOVIE_TYPES.has(type) && score[1] < args.minVotes) return;
    if (SERIES_TYPES.has(type) && (score[1] < args.seriesMinVotes || SKIP_GENRES.test(genres))) return;
    titles.set(id, { type: SERIES_TYPES.has(type) ? 'series' : 'movie', imdb: score[0], votes: score[1] });
  });
  log(`Títulos seleccionados: ${titles.size.toLocaleString('en-US')}`);

  const seriesSeasons = new Map();
  let epCount = 0;
  await eachImdbRow('title.episode.tsv.gz', cols => {
    if (epCount >= args.maxEpisodes) return;
    const epId = cols[0];
    const parentId = cols[1];
    if (!titles.has(parentId) || titles.get(parentId).type !== 'series') return;
    const season = Number(cols[2]);
    const episode = Number(cols[3]);
    const score = ratings.get(epId);
    if (!score || !Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) return;
    let seasons = seriesSeasons.get(parentId);
    if (!seasons) { seasons = {}; seriesSeasons.set(parentId, seasons); }
    const key = String(season);
    if (!seasons[key]) seasons[key] = [];
    seasons[key].push({ e: episode, r: score[0], v: score[1] });
    epCount++;
  });

  // Opcional: enriquecer IDs externos vía Wikidata (en lotes de 150) para RT/MC/LB/FA.
  const wikiIds = {};
  if (args.withWikidata) {
    const sorted = [...titles.entries()].sort((a, b) => b[1].votes - a[1].votes).map(([id]) => id);
    const batchTarget = sorted.slice(0, Math.min(sorted.length, 3000));
    for (let i = 0; i < batchTarget.length; i += 150) {
      const batch = batchTarget.slice(i, i + 150);
      try {
        Object.assign(wikiIds, await fetchWikidataBatch(batch));
      } catch (error) {
        log('Wikidata lote omitido:', error.message);
      }
      await sleep(250);
    }
    log(`IDs mapeados vía Wikidata: ${Object.keys(wikiIds).length.toLocaleString('en-US')}`);
  }

  // Opcional: consultar páginas públicas de RT para Tomatometer + Popcornmeter con caché persistente.
  if (args.fetchRt) {
    let fetched = 0;
    const now = Date.now();
    for (const [imdbId, ids] of Object.entries(wikiIds)) {
      if (fetched >= args.rtLimit) break;
      if (!ids?.rt) continue;
      const cached = rtCache[imdbId];
      if (cached && now - Number(cached.ts || 0) < 7 * 86400_000) continue;
      const rtUrl = `${RT_BASE}/${ids.rt.replace(/^\/+/, '')}`;
      try {
        const res = await fetch(rtUrl, { headers: { Accept: 'text/html', 'User-Agent': UA } });
        if (res.ok) {
          const parsed = parseRottenTomatoesScoresHtml(await res.text());
          if (parsed) {
            rtCache[imdbId] = { ...parsed, rtUrl, ts: now };
            fetched++;
          }
        }
      } catch { /* mejor esfuerzo */ }
      await sleep(args.rtDelayMs);
    }
    await writeFile(rtCachePath, JSON.stringify(rtCache));
    log(`RT actualizados en esta ejecución: ${fetched}`);
  }

  for (const [imdbId, info] of titles) {
    const entry = { imdb: info.imdb };
    const rt = rtCache[imdbId];
    if (rt) {
      if (rt.tomatoes != null) entry.tomatoes = rt.tomatoes;
      if (rt.popcorn != null) entry.popcorn = rt.popcorn;
      if (rt.rtUrl) entry.rtUrl = rt.rtUrl;
    }
    const ext = wikiIds[imdbId];
    if (ext?.mc) entry.mcUrl = `https://www.metacritic.com/${info.type === 'series' ? 'tv' : 'movie'}/${ext.mc.replace(/^(movie|tv)\//, '')}`;
    if (ext?.lb) entry.lbUrl = `https://letterboxd.com/film/${ext.lb}/`;
    if (ext?.fa) entry.faUrl = `https://www.filmaffinity.com/es/film${ext.fa}.html`;
    await writeFile(path.join(byImdbDir, `${imdbId}.json`), JSON.stringify(entry));
  }

  for (const [seriesId, seasons] of seriesSeasons) {
    for (const key of Object.keys(seasons)) seasons[key].sort((a, b) => a.e - b.e);
    await writeFile(path.join(episodesDir, `${seriesId}.json`), JSON.stringify({ seasons }));
  }

  await writeFile(path.join(args.out, 'index-meta.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    titles: titles.size,
    seriesWithEpisodes: seriesSeasons.size,
    episodes: epCount
  }, null, 2));
  log(`Índice listo en ${args.out} (${titles.size} títulos, ${seriesSeasons.size} series con episodios)`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
