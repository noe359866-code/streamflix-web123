import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CINEMETA_CATALOGS,
  cinemetaCatalogs,
  clearCatalogCache,
  getCinemetaCatalog,
  isCinemetaCatalog,
  parseCinemetaCatalog,
  warmCinemetaCatalogs
} from '../addon/catalog.js';

const page = (from = 0, size = 20) => ({
  metas: Array.from({ length: size }, (_, index) => ({
    id: `tt${1000 + from + index}`,
    name: `Título ${from + index}`,
    type: 'movie',
    poster: `https://images.metahub.space/poster/small/tt${1000 + from + index}/img`,
    background: `https://images.metahub.space/background/medium/tt${1000 + from + index}/img`,
    releaseInfo: '2025',
    imdbRating: '7.5',
    description: 'Sinopsis de prueba.',
    genres: ['Drama', 'Crimen', 'Misterio', 'Suspense', 'Acción', 'Aventura', 'Terror']
  }))
});
const fetcherFor = (data, calls = []) => async url => {
  calls.push(String(url));
  return { ok: true, json: async () => data };
};

test('las listas propias no necesitan credenciales y se declaran por tipo', () => {
  const catalogs = cinemetaCatalogs();
  assert.equal(catalogs.length, CINEMETA_CATALOGS.length);
  assert.deepEqual(catalogs.map(catalog => [catalog.type, catalog.id]), [
    ['movie', 'cm_top'],
    ['series', 'cm_top'],
    ['movie', 'cm_year'],
    ['series', 'cm_year'],
    ['movie', 'cm_featured'],
    ['series', 'cm_featured']
  ]);
  assert.equal(isCinemetaCatalog('movie', 'cm_top'), true);
  assert.equal(isCinemetaCatalog('series', 'cm_featured'), true);
  assert.equal(isCinemetaCatalog('series', 'no_existe'), false);
  // Cada lista debe ofrecer más de una página y filtros, o Stremio no dibuja «Ver todo» ni el selector.
  for (const catalog of catalogs) {
    assert.ok(catalog.extra.some(extra => extra.name === 'skip'));
    assert.ok(catalog.extra.some(extra => extra.name === 'genre' && extra.options.length > 5));
  }
  const year = catalogs.find(catalog => catalog.id === 'cm_year' && catalog.type === 'movie');
  const currentYear = String(new Date().getFullYear());
  assert.equal(year.extra[0].isRequired, true);
  assert.equal(year.extra[0].options[0], currentYear);
});

test('normaliza fichas de CinemaMeta al formato de Stremio', () => {
  const metas = parseCinemetaCatalog(page(0, 2), 'movie');
  assert.equal(metas.length, 2);
  assert.deepEqual(metas[0], {
    id: 'tt1000',
    type: 'movie',
    name: 'Título 0',
    poster: 'https://images.metahub.space/poster/medium/tt1000/img',
    background: 'https://images.metahub.space/background/medium/tt1000/img',
    releaseInfo: '2025',
    imdbRating: '7.5',
    description: 'Sinopsis de prueba.',
    genres: ['Drama', 'Crimen', 'Misterio', 'Suspense', 'Acción', 'Aventura']
  });
  assert.equal(metas[1].id, 'tt1001');
});

test('no inventa una nota IMDb cuando Cinemeta no entrega un valor válido', () => {
  const metas = parseCinemetaCatalog({
    metas: [
      { id: 'tt3000', name: 'Sin nota', vote_average: 9.9 },
      { id: 'tt3001', name: 'Cero', imdbRating: '0' },
      { id: 'tt3002', name: 'Fuera de escala', imdbRating: '10.1' },
      { id: 'tt3003', name: 'Inválida', imdbRating: 'no-disponible' },
      { id: 'tt3004', name: 'Numérica', imdbRating: 8.74 }
    ]
  }, 'movie');
  assert.deepEqual(metas.map(meta => meta.imdbRating), [undefined, undefined, undefined, undefined, '8.7']);
});

test('descarta fichas sin id IMDb, sin nombre y duplicadas, y rellena la imagen por MetaHub', () => {
  const metas = parseCinemetaCatalog({
    metas: [
      { imdb_id: 'tt2000', name: 'Con imdb_id', year: 2021 },
      { id: 'tmdb:12', name: 'Sin IMDb' },
      { id: 'tt2001', name: '   ' },
      { id: 'tt2000', name: 'Duplicada' },
      null
    ]
  }, 'series');
  assert.deepEqual(metas.map(meta => meta.id), ['tt2000']);
  assert.equal(metas[0].type, 'series');
  assert.equal(metas[0].releaseInfo, '2021');
  assert.equal(metas[0].poster, 'https://images.metahub.space/poster/medium/tt2000/img');
  assert.equal(metas[0].background, 'https://images.metahub.space/background/medium/tt2000/img');
});

test('CinemaMeta respeta el skip exacto aunque el desplazamiento no esté alineado a 100', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    const path = new URL(url).pathname;
    const skip = Number(path.match(/skip=(\d+)/)?.[1] ?? 0);
    return { ok: true, json: async () => page(skip, 100) };
  };
  const first = await getCinemetaCatalog('movie', 'cm_top', 0, fetcher);
  const next = await getCinemetaCatalog('movie', 'cm_top', 100, fetcher);
  const between = await getCinemetaCatalog('movie', 'cm_top', 5, fetcher);
  assert.equal(first.length, 100);
  assert.equal(next.length, 100);
  assert.equal(first.at(-1).id, 'tt1099');
  assert.equal(next[0].id, 'tt1100');
  assert.equal(between.length, 100);
  assert.equal(between[0].id, 'tt1005');
  assert.equal(between.at(-1).id, 'tt1104');
  assert.match(calls[0], /\/top\/catalog\/movie\/top\.json$/);
  assert.match(calls[1], /\/top\/catalog\/movie\/top\/skip=100\.json$/);
  assert.match(calls[2], /\/top\/catalog\/movie\/top\/skip=5\.json$/);
  assert.equal(calls.length, 3);
});

test('continúa los catálogos CinemaMeta de 20 fichas sin quedarse en la primera página', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = async url => {
    const parsed = new URL(url);
    calls.push(parsed.pathname);
    const skip = Number(parsed.pathname.match(/skip=(\d+)/)?.[1] ?? 0);
    return { ok: true, json: async () => page(skip, 20) };
  };
  const first = await getCinemetaCatalog('series', 'cm_top', 0, fetcher);
  const next = await getCinemetaCatalog('series', 'cm_top', 20, fetcher);
  assert.equal(first.length, 20);
  assert.equal(next.length, 20);
  assert.equal(first[0].id, 'tt1000');
  assert.equal(first.at(-1).id, 'tt1019');
  assert.equal(next[0].id, 'tt1020');
  assert.equal(next.at(-1).id, 'tt1039');
  assert.match(calls[1], /\/top\/catalog\/series\/top\/skip=20\.json$/);
});

test('pasa el género como filtro y lo aísla en la caché', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = fetcherFor(page(0), calls);
  await getCinemetaCatalog('movie', 'cm_top', 0, fetcher, 'Horror');
  await getCinemetaCatalog('movie', 'cm_top', 0, fetcher, 'Comedy');
  await getCinemetaCatalog('movie', 'cm_top', 0, fetcher, 'Horror');
  assert.match(calls[0], /genre=Horror/);
  assert.match(calls[1], /genre=Comedy/);
  assert.equal(calls.length, 2);
  // Sin género no se envía el parámetro: `top.json` ya devuelve lo popular.
  await getCinemetaCatalog('movie', 'cm_top', 0, fetcher);
  assert.doesNotMatch(calls[2], /genre=/);
});

test('el catálogo por año exige un año válido y usa el actual si falta', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = fetcherFor(page(0), calls);
  const currentYear = String(new Date().getFullYear());
  await getCinemetaCatalog('movie', 'cm_year', 0, fetcher);
  assert.match(calls[0], new RegExp(`genre=${currentYear}`));
  await getCinemetaCatalog('series', 'cm_year', 20, fetcher, '1999');
  assert.match(calls[1], /genre=1999/);
  await getCinemetaCatalog('series', 'cm_year', 40, fetcher, 'no-es-un-año');
  assert.match(calls[2], new RegExp(`genre=${currentYear}`));
});

test('reutiliza la caché y comparte peticiones simultáneas', async () => {
  clearCatalogCache();
  let hits = 0;
  const fetcher = async () => {
    hits += 1;
    await new Promise(resolve => setTimeout(resolve, 10));
    return { ok: true, json: async () => page(0) };
  };
  const [a, b] = await Promise.all([
    getCinemetaCatalog('series', 'cm_top', 0, fetcher),
    getCinemetaCatalog('series', 'cm_top', 0, fetcher)
  ]);
  assert.equal(a.length, 20);
  assert.deepEqual(a.map(meta => meta.id), b.map(meta => meta.id));
  assert.equal(hits, 1);
  await getCinemetaCatalog('series', 'cm_top', 0, fetcher);
  assert.equal(hits, 1);
});

test('rechaza catálogos desconocidos, tipos cruzados y skip inválido sin llamar a la red', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = fetcherFor(page(0), calls);
  assert.deepEqual(await getCinemetaCatalog('movie', 'no_existe', 0, fetcher), []);
  assert.deepEqual(await getCinemetaCatalog('movie', 'watch_movie_8', 0, fetcher), []);
  assert.deepEqual(await getCinemetaCatalog('movie', 'cm_top', -1, fetcher), []);
  assert.deepEqual(await getCinemetaCatalog('movie', 'cm_top', 10001, fetcher), []);
  assert.deepEqual(await getCinemetaCatalog('movie', 'cm_top', 1.5, fetcher), []);
  assert.equal(calls.length, 0);
});

test('si CinemaMeta falla se informa el error para no cachear un catálogo vacío', async () => {
  clearCatalogCache();
  const error = () => { throw new Error('sin red'); };
  await assert.rejects(getCinemetaCatalog('movie', 'cm_featured', 0, error), /sin red/);
  const broken = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(getCinemetaCatalog('movie', 'cm_featured', 0, broken), /503/);
  const junk = async () => ({ ok: true, json: async () => ({ metas: 'nada' }) });
  await assert.rejects(getCinemetaCatalog('movie', 'cm_featured', 0, junk), /inválida/);
});

test('lanza el respaldo de CinemaMeta si el host principal tarda y cancela la consulta perdedora', async () => {
  clearCatalogCache();
  const calls = [];
  let primarySignal;
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    calls.push(url.hostname);
    if (url.hostname === 'cinemeta-catalogs.strem.io') {
      primarySignal = options.signal;
      return new Promise((resolve, reject) => {
        const fail = () => reject(options.signal.reason || new Error('Consulta principal cancelada'));
        if (options.signal.aborted) fail();
        else options.signal.addEventListener('abort', fail, { once: true });
      });
    }
    return { ok: true, json: async () => page(0, 3) };
  };
  const metas = await getCinemetaCatalog('movie', 'cm_top', 0, fetcher);
  assert.equal(metas.length, 3);
  assert.deepEqual(calls, ['cinemeta-catalogs.strem.io', 'v3-cinemeta.strem.io']);
  assert.equal(primarySignal.aborted, true);
  clearCatalogCache();
});

test('precalienta las primeras páginas de las seis listas base para acelerar la carga inicial', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = fetcherFor(page(0), calls);
  const results = await warmCinemetaCatalogs(fetcher);
  assert.equal(results.length, CINEMETA_CATALOGS.length);
  assert.ok(results.every(result => result.status === 'fulfilled'));
  assert.equal(calls.length, CINEMETA_CATALOGS.length);
  const before = calls.length;
  await Promise.all(CINEMETA_CATALOGS.map(catalog => getCinemetaCatalog(
    catalog.type,
    catalog.id,
    0,
    fetcher,
    catalog.genreParam === 'year' ? String(new Date().getFullYear()) : null
  )));
  assert.equal(calls.length, before, 'la primera carga reutiliza las páginas precargadas');
  clearCatalogCache();
});

test('pide las listas al host de catálogos y conserva el clásico como respaldo', async () => {
  clearCatalogCache();
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    const host = new URL(url).hostname;
    // El host clásico ya no sirve `/top/…` ni `/year/…`; el nuevo sí.
    if (host === 'v3-cinemeta.strem.io') return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, json: async () => page(0) };
  };
  const metas = await getCinemetaCatalog('movie', 'cm_top', 0, fetcher);
  assert.equal(metas.length, 20);
  assert.equal(new URL(calls[0]).hostname, 'cinemeta-catalogs.strem.io');
  assert.match(calls[0], /\/top\/catalog\/movie\/top\.json$/);
  assert.equal(calls.length, 1, 'con el host nuevo respondiendo no se consulta el respaldo');

  // Si el host nuevo falla (red o 5xx), se intenta el clásico y la lista no se da por caída.
  clearCatalogCache();
  const retryCalls = [];
  const flaky = async url => {
    retryCalls.push(String(url));
    if (new URL(url).hostname === 'cinemeta-catalogs.strem.io') throw new TypeError('fetch failed');
    return { ok: true, json: async () => page(0) };
  };
  const fallback = await getCinemetaCatalog('series', 'cm_year', 0, flaky, '2024');
  assert.equal(fallback.length, 20);
  assert.deepEqual(retryCalls.map(url => new URL(url).hostname), ['cinemeta-catalogs.strem.io', 'v3-cinemeta.strem.io']);
  assert.match(retryCalls[1], /\/year\/catalog\/series\/year\/genre=2024\.json$/);
});
