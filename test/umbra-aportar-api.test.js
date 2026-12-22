import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioTracksFrom, runAportarApi, sessionFromPage } from '../scripts/umbra-aportar-api.js';

const BTIH = 'b'.repeat(40);
const COOKIE = '__Host-umbra=abc123def456; umbra_entrance_seen=1';

// Página de /aportar con la sesión iniciada: meta CSRF, formulario /salir y /perfil.
const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true">
  <a href="/perfil">Mi cuenta</a>
  <form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form>
</body></html>`;

const TORRENT = {
  torrent: { name: 'El.Protegido.2000.1080p.Castellano.mkv', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Castellano' }] },
  candidates: 3,
  filters: { languages: ['castellano'], qualities: ['1080p'] }
};

function makeFetcher({ page = PAGE, writes = [], duplicate = '', work = { id: 42, title: 'El protegido', year: 2000, kind: 'movie' } } = {}) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url: String(url), method, body: options.body });
    if (method !== 'GET') writes.push({ url: String(url), method, body: options.body });
    const respond = (status, body, headers = {}) => ({
      status,
      headers: { get: name => headers[name.toLowerCase()] ?? null },
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
    });
    const path = new URL(String(url)).pathname;
    if (path === '/aportar') return respond(200, page, { 'content-type': 'text/html' });
    if (path === '/api/aportes/obras/buscar') return respond(200, { results: [work], has_more: false });
    if (path === '/api/aportes/fuente/verificar') {
      return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files: [{ path: 'Peli/peli.mkv', size_bytes: 1000 }], metadata_verified: true } } });
    }
    if (path === '/api/aportes/duplicados/comprobar') return respond(200, duplicate ? { duplicate } : {});
    if (path === '/api/aportes' && method === 'POST') return respond(200, { contribution: { id: 5, revision: 1, state: 'draft' } });
    if (path === '/api/aportes/5/submit') return respond(200, { contribution: { id: 5, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  return { fetcher, calls, writes };
}

const baseEnv = { UMBRA_COOKIE: COOKIE, UMBRA_TITULO: 'El protegido', UMBRA_ANIO: '2000', UMBRA_REPORTE: 'sin-archivo.json' };
const silent = () => {};

test('sessionFromPage lee sesión y token CSRF de la página', () => {
  const session = sessionFromPage(PAGE, 'https://umbra-lat.org/aportar');
  assert.equal(session.autenticada, true);
  assert.equal(session.csrf, 'sí');
  assert.equal(session.token, 'tok-meta');
  const login = sessionFromPage('<html><body><form action="/acceso"><input type="password" name="password"></form></body></html>', 'https://umbra-lat.org/acceso');
  assert.equal(login.login, true);
  assert.equal(login.autenticada, false);
  assert.equal(login.token, undefined);
});

test('audioTracksFrom traduce las etiquetas a códigos de audio', () => {
  assert.deepEqual(audioTracksFrom([{ label: 'Castellano' }]), [{ language: 'es' }]);
  assert.deepEqual(audioTracksFrom([{ label: 'Español Latino' }]), [{ language: 'es-419' }]);
  assert.deepEqual(audioTracksFrom([]), [{ language: 'es' }]);
});

test('simulacro recorre el flujo sin crear ni enviar aportes', async () => {
  const { fetcher, writes } = makeFetcher();
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'simulacro' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 0, result.error);
  // Sí consulta (inspección y duplicados), pero no crea borrador ni envía nada.
  assert.deepEqual(writes.map(call => new URL(call.url).pathname).sort(), [
    '/api/aportes/duplicados/comprobar', '/api/aportes/fuente/verificar'
  ]);
  assert.equal(result.report.modo, 'simulacro');
  assert.equal(result.report.sesion.autenticada, true);
  assert.equal(result.report.ficha.work_id, 42);
  assert.equal(result.report.inspeccion.id, 31);
  assert.equal(result.report.aporte.archivos.incluidos, 1);
  assert.deepEqual(result.report.aporte.audio, ['es']);
  assert.equal(result.report.aportes[0].duplicado, null);
  assert.equal(result.report.borrador, undefined);
  assert.equal(result.report.pack.modo, 'unico');
});

test('publicar crea el borrador y lo envía a revisión', async () => {
  const { fetcher, writes } = makeFetcher();
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT, uuid: () => 'clave-fija'
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.borrador.id, 5);
  assert.equal(result.report.enviado.estado, 'submitted');
  const create = writes.find(call => call.url.endsWith('/api/aportes') && call.method === 'POST');
  assert.ok(create, 'debe crear el borrador');
  const body = JSON.parse(create.body);
  assert.equal(body.request_key, 'clave-fija');
  assert.equal(body.work_id, 42);
  assert.equal(body.torrent_inspection_id, 31);
  const submit = writes.find(call => call.url.endsWith('/api/aportes/5/submit'));
  assert.deepEqual(JSON.parse(submit.body), { revision: 1 });
});

test('sin sesión se detiene antes de tocar la API', async () => {
  const { fetcher, writes } = makeFetcher({
    page: '<html><body><form action="/acceso" method="post"><input type="password" name="password"></form></body></html>'
  });
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /sesión|acceso/i);
  assert.deepEqual(writes, []);
});

test('una redirección al acceso se informa como cookie caducada', async () => {
  const fetcher = async url => ({
    status: new URL(String(url)).pathname === '/aportar' ? 302 : 404,
    headers: { get: name => (name.toLowerCase() === 'location' ? '/acceso' : null) },
    text: async () => ''
  });
  const result = await runAportarApi({ fetcher, env: { ...baseEnv, UMBRA_MODO: 'descubrir' }, writeFile: silent, log: silent });
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /sesión|redirige/i);
});

test('un duplicado detiene la publicación sin crear borrador', async () => {
  const { fetcher, writes } = makeFetcher({ duplicate: 'Ya existe una versión con esta fuente.' });
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /duplicad|Ya existe/i);
  assert.equal(writes.some(call => call.url.endsWith('/api/aportes') && call.method === 'POST'), false);
});

test('descubrir solo mira sesión y ficha', async () => {
  const { fetcher, writes } = makeFetcher();
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'descubrir' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.deepEqual(writes, []);
  assert.equal(result.report.inspeccion, undefined);
});

test('modo borrador crea el borrador y no envía nada', async () => {
  const { fetcher, writes } = makeFetcher();
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT, uuid: () => 'clave-borrador'
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.borrador.id, 5);
  assert.equal(result.report.enviado, undefined);
  assert.equal(writes.some(call => call.url.endsWith('/submit')), false);
});

test('torrentFromMagnet evita el buscador cuando se da la fuente', async () => {
  const { torrentFromMagnet } = await import('../scripts/umbra-aportar-api.js');
  const found = torrentFromMagnet({ UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}`, UMBRA_NOMBRE: 'Peli.mkv', UMBRA_CALIDAD: '1080p', UMBRA_IDIOMAS: 'castellano' });
  assert.equal(found.torrent.infoHash, BTIH);
  assert.equal(found.torrent.quality, '1080p');
  assert.deepEqual(found.torrent.languages, [{ label: 'castellano' }]);
  assert.equal(found.filters.manual, true);
  assert.equal(torrentFromMagnet({}), null);
  assert.throws(() => torrentFromMagnet({ UMBRA_MAGNET: 'nada' }), /magnet o un BTIH/);
});

test('searchWorks toma work_id como identificador de la ficha', async () => {
  const { searchWorks } = await import('../addon/umbra-api.js');
  const fetcher = async () => ({
    status: 200,
    headers: { get: () => null },
    // La API del sitio devuelve `work_id` y deja `id` solo en algunas fichas.
    text: async () => JSON.stringify({ results: [{ work_id: 834, title: 'El protegido', year: '2000' }, { id: 900, title: 'Otra' }] })
  });
  const found = await searchWorks(fetcher, { base: 'https://umbra-lat.org' }, { query: 'El protegido' });
  assert.equal(found.results[0].id, 834);
  assert.equal(found.results[1].work_id, 900);
});

function packFetcher({ files, work, episodes, creates = [] }) {
  return async (url, options = {}) => {
    const method = options.method || 'GET';
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes/obras/buscar') return respond(200, { results: [work] });
    if (parsed.pathname === '/api/aportes/opciones') return respond(200, { work, episodes, limits: { files: 500 } });
    if (parsed.pathname === '/api/aportes/fuente/verificar') {
      return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files } } });
    }
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && method === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1, state: 'draft' } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
}

test('un pack de temporada se aporta con sus episodios mapeados', async () => {
  const creates = [];
  const files = [
    { path: 'SerieX/S01E01.mkv', size_bytes: 900 },
    { path: 'SerieX/S01E02.mkv', size_bytes: 950 },
    { path: 'SerieX/S01E09.mkv', size_bytes: 990 }
  ];
  const fetcher = packFetcher({
    files,
    work: { id: 77, work_id: 77, title: 'Serie X', year: 2020, kind: 'series' },
    episodes: [{ id: 11, season: 1, episode: 1 }, { id: 12, season: 1, episode: 2 }],
    creates
  });
  const result = await runAportarApi({
    fetcher, env: {
      ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_TITULO: 'Serie X', UMBRA_TIPO: 'series', UMBRA_REPORTE: 'x.json'
    },
    writeFile: silent, log: silent,
    findTorrentFn: async () => ({ torrent: { name: 'SerieX.S01.1080p', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Latino' }] }, candidates: 1, filters: {} }),
    uuid: () => 'clave-pack'
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.pack.modo, 'serie');
  assert.deepEqual(result.report.pack.episodios, { en_catalogo: 2, fuera: 1, muestra_fuera: ['S1E9'] });
  assert.equal(creates.length, 1);
  const body = creates[0];
  const included = body.files.filter(file => !file.excluded);
  assert.equal(included.length, 2);
  assert.deepEqual(included.map(file => file.episodes[0].episode_id).sort(), [11, 12]);
  assert.ok(included.every(file => file.mapping_confirmed));
  assert.equal(body.files.find(file => file.path.endsWith('S01E09.mkv')).excluded, true);
  assert.deepEqual(body.technical.audio.map(track => track.language), ['es-419']);
});

test('un lote de películas no se aporta sin pedir dividirlo', async () => {
  const creates = [];
  const fetcher = packFetcher({
    files: [{ path: 'Pack/A (2001)/a.mkv', size_bytes: 10 }, { path: 'Pack/B (2002)/b.mkv', size_bytes: 20 }],
    work: { id: 42, title: 'El protegido', year: 2000, kind: 'movie' },
    episodes: [], creates
  });
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar', UMBRA_REPORTE: 'x.json' },
    writeFile: silent, log: silent, findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /lote de películas/i);
  assert.equal(result.report.pack.modo, 'lote-peliculas');
  assert.equal(creates.length, 0);
});

test('con UMBRA_PACK=dividir cada película del lote va a su ficha', async () => {
  const creates = [];
  const files = [{ path: 'A (2001)/a.mkv', size_bytes: 10 }, { path: 'B (2002)/b.mkv', size_bytes: 20 }];
  const works = { A: { id: 501, title: 'A', year: 2001, kind: 'movie' }, B: { id: 502, title: 'B', year: 2002, kind: 'movie' } };
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      const query = parsed.searchParams.get('q') || '';
      const key = Object.keys(works).find(name => query.startsWith(name));
      return respond(200, { results: key ? [works[key]] : [] });
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1 } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  const result = await runAportarApi({
    fetcher, env: {
      ...baseEnv, UMBRA_MODO: 'publicar', UMBRA_PACK: 'dividir', UMBRA_MAX_APORTES: '2', UMBRA_REPORTE: 'x.json'
    },
    writeFile: silent, log: silent, findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(creates.length, 2);
  assert.deepEqual(creates.map(body => body.work_id), [501, 502]);
  for (const body of creates) {
    const included = body.files.filter(file => !file.excluded);
    assert.equal(included.length, 1, 'cada aporte incluye solo su archivo');
  }
});

test('el lote aporta varios magnets y se detiene en el máximo', async () => {
  const { runAportesEnLote, describeMagnet } = await import('../scripts/umbra-aportar-api.js');
  const fichas = [
    { id: 834, work_id: 834, title: 'El protegido', year: 2000, kind: 'movie' },
    { id: 900, work_id: 900, title: 'Otra peli', year: 1999, kind: 'movie' }
  ];
  const creates = [];
  let turno = 0;
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      // Cada magnet busca su ficha con su propio nombre de release.
      const query = parsed.searchParams.get('q') || '';
      const work = fichas.find(ficha => query.toLowerCase().startsWith(ficha.title.toLowerCase().split(' ')[0])) || fichas[turno] || fichas[0];
      return respond(200, { results: [work] });
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'peli.mkv', size_bytes: 900 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1 } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  const escrito = {};
  const magnetA = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=El.Protegido.2000.1080p.Castellano&tr=http://tracker.invalid/passkey=SECRETO`;
  const magnetB = `magnet:?xt=urn:btih:${'b'.repeat(40)}&dn=Otra.Peli.1999.1080p`;
  const result = await runAportesEnLote({
    fetcher,
    env: {
      ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_TITULO: 'El protegido', UMBRA_REPORTE: 'lote.json',
      UMBRA_MAGNETS: `${magnetA}\n\n${magnetB}\n${magnetA}`,
      UMBRA_MAX_APORTES: '5', UMBRA_ESPERA_MS: '0'
    },
    writeFile: (path, content) => { escrito[path] = content; },
    log: silent,
    findTorrentFn: async ({ env }) => TORRENT,
    uuid: () => 'clave-lote',
    sleep: async () => { turno += 1; }
  });
  assert.equal(result.report.pedidos, 2, 'el magnet repetido no se aporta dos veces');
  assert.equal(escrito['lote.json'] !== undefined, true);
  assert.equal(creates.length, 2);
  assert.equal(result.report.resultados.every(item => item.borrador?.id), true);
  assert.deepEqual(result.report.resultados.map(item => item.ficha?.work_id), [834, 900]);
  // El informe no puede filtrar la URL del tracker.
  const volcado = escrito['lote.json'];
  assert.equal(volcado.includes('SECRETO'), false);
  assert.equal(volcado.includes('tracker.invalid'), false);
  assert.deepEqual(describeMagnet(magnetA), { btih: 'a'.repeat(40), nombre: 'El.Protegido.2000.1080p.Castellano' });

  const tope = await runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'descubrir', UMBRA_TITULO: 'El protegido', UMBRA_REPORTE: 'tope.json', UMBRA_MAGNETS: `${magnetA}\n${magnetB}`, UMBRA_MAX_APORTES: '1', UMBRA_ESPERA_MS: '0' },
    writeFile: () => {},
    log: silent,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(tope.report.maximo, 1);
  assert.equal(tope.report.resultados.length, 1);
});

test('magnetList acepta una línea, varias líneas y comas', async () => {
  const { magnetList } = await import('../scripts/umbra-aportar-api.js');
  const a = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
  const b = 'b'.repeat(40);
  assert.deepEqual(magnetList(`${a}\n${b}\n\n`), [a, b]);
  assert.deepEqual(magnetList(`${a},${b}`), [a, b]);
  assert.deepEqual(magnetList(`${a} ${b}`), [a, b]);
  assert.deepEqual(magnetList(''), []);
});

test('una sola versión por obra y calidad dentro de la tanda', async () => {
  const { runAportesEnLote, parseWorkQualities } = await import('../scripts/umbra-aportar-api.js');
  const creates = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes/obras/buscar') return respond(200, { results: [{ id: 834, work_id: 834, title: 'El protegido', year: 2000, kind: 'movie' }] });
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1 } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  const haces = ['a', 'b', 'c'].map(letra => `magnet:?xt=urn:btih:${letra.repeat(40)}`);
  const nombres = ['El.Protegido.2000.1080p', 'El.Protegido.2000.1080p.REPACK', 'El.Protegido.2000.2160p'];
  const result = await runAportesEnLote({
    fetcher,
    env: {
      ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_REPORTE: 'calidades.json',
      UMBRA_MAGNETS: haces.map((h, i) => `${h}&dn=${nombres[i]}`).join('\n'),
      UMBRA_MAX_APORTES: '15', UMBRA_ESPERA_MS: '0'
    },
    writeFile: () => {}, log: silent,
    findTorrentFn: async (fetcherArg, envArg) => ({
      torrent: { name: 'p', infoHash: 'a'.repeat(40), quality: envArg?.UMBRA_CALIDAD || '1080p', languages: [] },
      candidates: 1, filters: {}
    }),
    uuid: () => 'clave-calidad'
  });
  assert.equal(creates.length, 2, 'el segundo 1080p no se aporta');
  assert.deepEqual(creates.map(body => body.technical.resolution), ['1080p', '2160p']);
  assert.deepEqual(result.report.obras, [{ work_id: 834, calidades: ['1080p', '2160p'] }]);
  assert.match(result.report.resultados[1].omitido, /ya tiene 1080p/);
  assert.deepEqual([...parseWorkQualities('834:1080p,834:2160p,900:720p')], [[834, new Set(['1080p', '2160p'])], [900, new Set(['720p'])]]);
});

test('solo se aportan fuentes de 720p a 4K', async () => {
  const { fetcher } = makeFetcher();
  const run = (quality, extra = {}) => runAportarApi({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'simulacro', UMBRA_REPORTE: 'q.json', ...extra },
    writeFile: silent, log: silent,
    findTorrentFn: async () => ({ torrent: { name: 'p', infoHash: BTIH, quality, languages: [] }, candidates: 1, filters: {} })
  });
  for (const calidad of ['2160p', '1080p', '720p']) {
    const result = await run(calidad);
    assert.equal(result.exitCode, 0, `${calidad} debe entrar: ${result.error}`);
  }
  const sd = await run('other');
  assert.equal(sd.exitCode, 1);
  assert.match(sd.error, /de 720p a 4K/);
  assert.equal((await run('other', { UMBRA_CALIDADES: 'other' })).exitCode, 0, 'se puede habilitar a mano');
});

test('la cola de aportes.txt se ejecuta sin configurar nada', async () => {
  const { runAportesEnLote, parseQueue, yearRange, yearInRange } = await import('../scripts/umbra-aportar-api.js');
  const creates = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      const query = (parsed.searchParams.get('q') || '').toLowerCase();
      const results = query.includes('protegido')
        ? [{ id: 834, title: 'El protegido', year: 2000, kind: 'movie' }]
        : [{ id: 700, title: 'Dune', year: 1984, kind: 'movie' }, { id: 701, title: 'Dune', year: 2021, kind: 'movie' }];
      return respond(200, { results });
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1 } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  const cola = [
    '# Cola de prueba',
    'El protegido | 2000 | magnet:?xt=urn:btih:' + 'a'.repeat(40),
    'Dune | 2021 |',
    'Antigua | 1905 | magnet:?xt=urn:btih:' + 'b'.repeat(40)
  ].join('\n');
  assert.equal(parseQueue(cola).length, 3);
  assert.deepEqual(yearRange({}), { min: 1913, max: 2037 });
  assert.equal(yearInRange(1905, {}), false);

  const result = await runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_REPORTE: 'cola.json', UMBRA_ESPERA_MS: '0', UMBRA_MAX_APORTES: '15' },
    writeFile: () => {}, log: silent,
    findTorrentFn: async (fetcherArg, envArg) => ({
      torrent: { name: 'fuente', infoHash: 'a'.repeat(40), quality: envArg?.UMBRA_CALIDAD && envArg.UMBRA_CALIDAD !== 'other' ? envArg.UMBRA_CALIDAD : '1080p', languages: [] },
      candidates: 1, filters: {}
    }),
    uuid: () => 'clave-cola',
    readFile: () => cola
  });
  assert.equal(result.report.cola, 'aportes.txt');
  assert.equal(creates.length, 2, 'la línea de 1905 se descarta por el rango de años');
  // «Dune» se queda con la de 2021 y no con la de 1984.
  assert.deepEqual(creates.map(body => body.work_id), [834, 701]);
  const descartado = result.report.resultados.find(item => item.linea === 4);
  assert.match(descartado.omitido, /fuera de 1913-2037/);
});

test('una cola vacía termina en verde y lo dice', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const result = await runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_REPORTE: 'v.json' },
    writeFile: () => {}, log: silent,
    readFile: () => '# solo comentarios\n# El protegido | 2000 |\n'
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.report.vacio, true);
});

test('modo auto elige títulos solo y no repite lo ya aportado', async () => {
  const { runAportesEnLote, readAutoState } = await import('../scripts/umbra-aportar-api.js');
  const creates = [];
  const catalogo = { metas: [
    { id: 'tt1', name: 'El protegido', year: '2000', type: 'movie' },
    { id: 'tt2', name: 'Otra peli', year: '1999', type: 'movie' },
    { id: 'tt3', name: 'Antigua', year: '1905', type: 'movie' }
  ] };
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/aportar') return { ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname.includes('/catalog/')) {
      // El catálogo exige `ok` y lee `json()`, no `text()`.
      return { ...respond(200, catalogo), json: async () => catalogo };
    }
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      const query = (parsed.searchParams.get('q') || '').toLowerCase();
      const results = query.startsWith('otra')
        ? [{ id: 900, title: 'Otra peli', year: 1999, kind: 'movie' }]
        : [{ id: 834, title: 'El protegido', year: 2000, kind: 'movie' }];
      return respond(200, { results });
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond(200, {});
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'POST') {
      creates.push(JSON.parse(options.body));
      return respond(200, { contribution: { id: creates.length, revision: 1 } });
    }
    if (/\/submit$/.test(parsed.pathname)) return respond(200, { contribution: { id: 1, revision: 2, state: 'submitted' } });
    return respond(404, { error: 'not_found' });
  };
  const escrito = {};
  const result = await runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'auto', UMBRA_REPORTE: 'auto.json', UMBRA_ESPERA_MS: '0', UMBRA_ESTADO: 'estado.json' },
    writeFile: (path, content) => { escrito[path] = content; },
    log: silent,
    findTorrentFn: async () => TORRENT,
    uuid: () => 'clave-auto',
    readFile: path => (path === 'estado.json' ? JSON.stringify({ hechas: ['otra peli|1999'] }) : '')
  });
  assert.equal(result.exitCode, 0, result.error);
  // «Otra peli» ya estaba hecha y «Antigua» cae fuera de 1913-2037.
  assert.deepEqual(creates.map(body => body.work_id), [834]);
  assert.equal(result.report.auto.fuente, 'cinemeta');
  const estado = readAutoState(escrito['estado.json']);
  assert.equal(estado.has('otra peli|1999'), true);
  assert.equal(estado.has('el protegido|2000'), true);
  // Y en automático nunca se envía a revisión.
  assert.equal(Object.keys(escrito).includes('auto.json'), true);
  assert.match(escrito['auto.json'], /"borrador"/);
  assert.equal(/"enviado":\s*\{/.test(escrito['auto.json']), false);
});

test('findTorrent elige el primer torrent válido (rankTorrents devuelve un objeto)', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const torrents = [
    { infoHash: 'a'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: 42, languages: [{ id: 'castellano' }] },
    { infoHash: 'b'.repeat(40), name: 'Peli.2160p', quality: '2160p', seeders: 9, languages: [] }
  ];
  const search = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents }) });
  const found = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' }, search);
  // Este caso fallaba siempre con «No hay torrents que cumplan los filtros».
  assert.equal(found.torrent.infoHash, 'a'.repeat(40));
  assert.equal(found.filters.idioma_confirmado, true);
  assert.equal(found.filters.relajado, null);
});

test('findTorrent relaja filtros cuando nada encaja y lo dice', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const torrents = [{ infoHash: 'c'.repeat(40), name: 'Peli.720p', quality: '720p', seeders: null, languages: [] }];
  const search = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents }) });
  const found = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' }, search);
  assert.equal(found.torrent.infoHash, 'c'.repeat(40));
  // Sin idioma declarado solo pasa en la última pasada, y queda dicho.
  assert.equal(found.filters.relajado, 'idioma sin confirmar');
  assert.equal(found.filters.idioma_confirmado, false);

  // Si declara el idioma pero no los seeders, se relaja solo el mínimo.
  const conIdioma = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'f'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: null, languages: [{ id: 'castellano' }] }] }) });
  const relajado = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' }, conIdioma);
  assert.equal(relajado.filters.relajado, 'sin mínimo de seeders');
  assert.equal(relajado.filters.idioma_confirmado, true);
});

test('findTorrent reintenta sin año y explica cuando no hay nada', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const intentos = [];
  const search = async (fetcher, input) => {
    intentos.push(input.nameYear);
    if (input.nameYear) return { status: 404, body: JSON.stringify({ ok: false, error: 'No se encontró «Peli» (2026) con ese año exacto.' }) };
    return { status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'd'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: 12, languages: [{ id: 'castellano' }] }] }) };
  };
  const found = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_ANIO: '2026', UMBRA_IDIOMAS: 'castellano' }, search);
  assert.deepEqual(intentos, [2026, null]);
  assert.equal(found.torrent.quality, '1080p');

  const vacio = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'e'.repeat(40), name: 'Peli.x', quality: 'other', seeders: 1, languages: [] }] }) });
  await assert.rejects(
    () => findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_CALIDADES: '1080p' }, vacio),
    /Ningún torrent encaja/
  );
  const sinNada = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [] }) });
  await assert.rejects(() => findTorrent(null, { UMBRA_TITULO: 'Peli' }, sinNada), /no devolvió ningún torrent/);
});
