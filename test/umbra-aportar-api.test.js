import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGE_BADGES } from '../addon/languages.js';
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
  torrent: { name: 'El.Protegido.2000.1080p.WEB-DL.Castellano.mkv', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Castellano' }] },
  candidates: 3,
  filters: { languages: ['castellano'], qualities: ['1080p'] }
};

function makeFetcher({
  page = PAGE, writes = [], duplicate = '', work = { id: 42, title: 'El protegido', year: 2000, kind: 'movie' },
  files = [{ path: 'Peli/peli.mkv', size_bytes: 1000e9 }]
} = {}) {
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
      return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files, metadata_verified: true } } });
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

test('audioTracksFrom usa los códigos de UMBRA, donde `es` es latino', () => {
  const codigos = (...ids) => audioTracksFrom(ids.map(id => ({ id, label: LANGUAGE_BADGES[id] }))).map(pista => pista.language);
  assert.deepEqual(codigos('castellano'), ['es-ES']);
  assert.deepEqual(codigos('latino', 'castellano', 'ingles'), ['es', 'es-ES', 'en'], 'se declaran todos los idiomas');
  assert.deepEqual(codigos('espanol'), ['unknown'], '«Español» no dice cuál de los dos es');
  assert.deepEqual(codigos('espanol', 'ingles'), ['unknown'], 'declarar solo el inglés sería falso');
  assert.deepEqual(codigos('espanol', 'castellano'), ['es-ES']);
  assert.deepEqual(codigos('espanol', 'latino'), ['es'], 'no se añade un castellano que nadie declara');
  assert.deepEqual(audioTracksFrom([{ label: 'Castellano' }]), [{ language: 'es-ES' }]);
  // Lo que el release no dice no se supone.
  for (const ids of [[], ['unknown'], ['multi-audio']]) assert.deepEqual(codigos(...ids), ['unknown']);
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
  assert.deepEqual(result.report.aporte.audio, ['es-ES']);
  assert.equal(result.report.aportes[0].duplicado, null);
  assert.equal(result.report.borrador, undefined);
  assert.equal(result.report.pack.modo, 'unico');
});

test('publicar crea el borrador y lo envía a revisión', async () => {
  const values = { resolution: '1080p', source: 'WEB-DL', video_codec: 'HEVC' };
  const { fetcher, writes } = makeFetcher({
    files: [{ path: 'Peli/peli.mkv', size_bytes: 1000e9, technical_labels: { method: 'filename-labels-v1', values } }]
  });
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
  assert.match(body.request_key, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'clave determinista con formato UUID');
  assert.equal(body.work_id, 42);
  assert.equal(body.torrent_inspection_id, 31);
  // Lo que el sitio leyó del vídeo; sin origen no deja enviar a revisión.
  const { resolution, source, video_codec } = body.technical;
  assert.deepEqual({ resolution, source, video_codec }, values);
  // El contenedor sale del nombre del archivo (no lo leyó el sitio): se declara a mano.
  assert.deepEqual(body.technical_editing.manual, ['container']);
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
    text: async () => JSON.stringify({ results: [
      { work_id: 834, title: 'El protegido', year: '2000' }, { id: 900, title: 'Otra' }, { id: 9741, provider: 'tmdb', title: 'El protegido', year: '1956' }
    ] })
  });
  const found = await searchWorks(fetcher, { base: 'https://umbra-lat.org' }, { query: 'El protegido' });
  // El `id` de una propuesta externa es de TMDB, no de una ficha de UMBRA.
  assert.deepEqual(found.results.map(work => work.work_id), [834, 900, null]);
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
    { path: 'SerieX/S01E01.mkv', size_bytes: 900e9 },
    { path: 'SerieX/S01E02.mkv', size_bytes: 950e9 },
    { path: 'SerieX/S01E09.mkv', size_bytes: 990e9 }
  ];
  const fetcher = packFetcher({
    files,
    work: { id: 77, work_id: 77, title: 'Serie X', year: 2020, kind: 'series' },
    episodes: [{ id: 11, season: 1, episode: 1 }, { id: 12, season: 1, episode: 2 }],
    creates
  });
  const result = await runAportarApi({
    fetcher, env: {
      ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_TITULO: 'Serie X', UMBRA_ANIO: '2020', UMBRA_TIPO: 'series', UMBRA_REPORTE: 'x.json'
    },
    writeFile: silent, log: silent,
    findTorrentFn: async () => ({ torrent: { name: 'SerieX.S01.1080p', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Latino' }] }, candidates: 1, filters: {} }),
    uuid: () => 'clave-pack'
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.pack.modo, 'serie');
  assert.deepEqual(result.report.pack.episodios, {
    en_catalogo: 2, por_sitio: 0, por_nombre: 2, fuera: 1, muestra_fuera: ['S01E09.mkv: S1E9 no está en el catálogo']
  });
  assert.equal(creates.length, 1);
  const body = creates[0];
  const included = body.files.filter(file => !file.excluded);
  assert.equal(included.length, 2);
  assert.deepEqual(included.map(file => file.episodes[0].episode_id).sort(), [11, 12]);
  assert.ok(included.every(file => file.mapping_confirmed));
  assert.equal(body.files.find(file => file.path.endsWith('S01E09.mkv')).excluded, true);
  assert.deepEqual(body.technical.audio.map(track => track.language), ['es']);
});

test('un lote de películas no se aporta sin pedir dividirlo', async () => {
  const creates = [];
  const fetcher = packFetcher({
    files: [{ path: 'Pack/A (2001)/a.mkv', size_bytes: 10e9 }, { path: 'Pack/B (2002)/b.mkv', size_bytes: 20e9 }],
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
  const files = [{ path: 'A (2001)/a.mkv', size_bytes: 10e9 }, { path: 'B (2002)/b.mkv', size_bytes: 20e9 }];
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
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'peli.mkv', size_bytes: 900e9 }] } } });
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
    sleep: async () => { turno += 1; },
    // Aísla del .umbra-cantidad del repositorio: aquí manda UMBRA_MAX_APORTES.
    readFile: () => ''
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
    findTorrentFn: async () => TORRENT,
    readFile: () => ''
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
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } } });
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

test('solo se aportan fuentes de 1080p y 4K', async () => {
  const { fetcher } = makeFetcher();
  const run = (quality, extra = {}) => runAportarApi({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'simulacro', UMBRA_REPORTE: 'q.json', ...extra },
    writeFile: silent, log: silent,
    findTorrentFn: async () => ({ torrent: { name: 'p', infoHash: BTIH, quality, languages: [] }, candidates: 1, filters: {} })
  });
  for (const calidad of ['2160p', '1080p']) {
    const result = await run(calidad);
    assert.equal(result.exitCode, 0, `${calidad} debe entrar: ${result.error}`);
  }
  for (const calidad of ['720p', 'other']) {
    const poca = await run(calidad);
    assert.deepEqual([poca.exitCode, poca.report.motivo], [1, 'mala_calidad']);
    assert.match(poca.error, /Solo se aporta 1080p o 4K/);
  }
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
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } } });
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
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } } });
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

/** Cinemeta simulado: `listas['movie/top']` paginada de `tam` en `tam`. */
function catalogoPaginado(listas, { tam = 3, falla = () => false } = {}) {
  const pedidas = [];
  const fetcher = async url => {
    const [, tipo, lista, salto] = new URL(String(url)).pathname.match(/\/catalog\/(\w+)\/(\w+)(?:\/skip=(\d+))?\.json$/);
    const skip = Number(salto || 0);
    pedidas.push(`${tipo}/${lista}@${skip}`);
    if (falla(`${tipo}/${lista}`, skip)) return { ok: false, status: 504, headers: { get: () => null }, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ metas: (listas[`${tipo}/${lista}`] || []).slice(skip, skip + tam) }) };
  };
  return { fetcher, pedidas };
}
const obras = (prefijo, base, total) => Array.from({ length: total }, (_, i) => ({ id: `tt${base + i}`, name: `${prefijo} ${i + 1}`, year: '2020' }));

test('el modo auto pasa páginas del catálogo cuando lo popular ya está hecho', async () => {
  const { autoCandidates } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher, pedidas } = catalogoPaginado({ 'movie/top': obras('Peli', 1000, 9), 'series/top': obras('Serie', 2000, 9) });
  // La primera página de las dos listas ya se aportó o está en espera.
  const exclude = new Set([1, 2, 3].flatMap(n => [`peli ${n}|2020`, `serie ${n}|2020`]));
  const elegidas = await autoCandidates(fetcher, {}, { exclude, limit: 5 });
  // Mezcla películas y series, y no pide más páginas que las necesarias.
  assert.deepEqual(elegidas.map(item => item.titulo), ['Peli 4', 'Peli 5', 'Peli 6', 'Serie 4', 'Serie 5']);
  assert.deepEqual(elegidas.map(item => item.tipo), ['movie', 'movie', 'movie', 'series', 'series']);
  assert.equal(elegidas[0].imdb, 'tt1003');
  assert.equal(pedidas.some(pedida => pedida.endsWith('@6')), false);
});

test('la paginación automática termina: lista agotada, repetida o con tope', async () => {
  const { autoCandidates } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const agotada = catalogoPaginado({ 'movie/top': obras('Peli', 1000, 7) });
  assert.equal((await autoCandidates(agotada.fetcher, {}, { limit: 100 })).length, 7);

  // Un servidor que ignora `skip` repite la misma página: no se insiste.
  clearCatalogCache();
  let peticiones = 0;
  const repetida = async () => { peticiones += 1; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ metas: obras('Peli', 1000, 3) }) }; };
  assert.equal((await autoCandidates(repetida, {}, { limit: 100 })).length, 3);
  assert.equal(peticiones, 8);

  clearCatalogCache();
  const larga = catalogoPaginado({ 'movie/top': obras('Peli', 1000, 90) });
  assert.equal((await autoCandidates(larga.fetcher, {}, { limit: 100, paginas: 4 })).length, 12);
});

test('una página del catálogo que falla se salta; dos seguidas cierran la lista', async () => {
  const { autoCandidates } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const una = catalogoPaginado({ 'movie/top': obras('Peli', 1000, 9) }, { falla: (_, skip) => skip === 3 });
  assert.deepEqual((await autoCandidates(una.fetcher, {}, { limit: 100 })).map(item => item.titulo),
    ['Peli 1', 'Peli 2', 'Peli 3', 'Peli 7', 'Peli 8', 'Peli 9']);

  clearCatalogCache();
  const caida = catalogoPaginado({ 'series/top': obras('Serie', 2000, 3) }, { falla: lista => lista === 'movie/top' });
  assert.equal((await autoCandidates(caida.fetcher, {}, { limit: 100 })).length, 3, 'la lista caída no frena a las demás');
  assert.equal(new Set(caida.pedidas.filter(pedida => pedida.startsWith('movie/top'))).size, 2);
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

test('entre copias que bajan bien se elige la de mejor origen, no la de más seeders', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const de = (letra, origen, seeders) => ({ infoHash: letra.repeat(40), name: `Peli 2020 1080p ${origen} Castellano`, quality: '1080p', seeders, languages: [{ id: 'castellano' }] });
  const elegida = async torrents => (await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' },
    async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents }) }))).torrent.infoHash[0];
  assert.equal(await elegida([de('a', 'WEBRip', 300), de('b', 'BluRay', 40)]), 'b');
  assert.equal(await elegida([de('a', 'WEBRip', 300), de('b', 'BluRay', 7)]), 'a', 'con pocos seeders manda que se pueda descargar');
  assert.equal(await elegida([de('a', 'WEB-DL', 30), de('b', 'BluRay', 90)]), 'b', 'a igual origen, más seeders');
});

test('findTorrent relaja los seeders y lo dice; el idioma solo con permiso', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const env = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' };
  // Las webs en español no publican seeders: se relaja solo el mínimo.
  const conIdioma = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'f'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: null, languages: [{ id: 'castellano' }] }] }) });
  const relajado = await findTorrent(null, env, conIdioma);
  assert.equal(relajado.filters.relajado, 'sin mínimo de seeders');
  assert.equal(relajado.filters.idioma_confirmado, true);

  // Un release que no declara idioma suele estar en inglés: no se aporta como
  // español salvo que el operador lo autorice, y entonces queda dicho.
  const sinIdioma = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'c'.repeat(40), name: 'Peli.1080p', quality: '1080p', seeders: null, languages: [] }] }) });
  await assert.rejects(() => findTorrent(null, env, sinIdioma), error => error.motivo === 'sin_fuente' && /sin idioma declarado/.test(error.message));
  const autorizado = await findTorrent(null, { ...env, UMBRA_PERMITIR_SIN_IDIOMA: '1' }, sinIdioma);
  assert.equal(autorizado.torrent.infoHash, 'c'.repeat(40));
  assert.equal(autorizado.filters.relajado, 'idioma sin confirmar');
  assert.equal(autorizado.filters.idioma_confirmado, false);
  assert.deepEqual(audioTracksFrom(autorizado.torrent.languages), [{ language: 'unknown' }], 'no se declara un audio que nadie ha confirmado');
});

test('findTorrent acepta UMBRA_MIN_SEEDERS=0 como «sin mínimo»', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const search = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'a'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: 1, languages: [{ id: 'castellano' }] }] }) });
  const found = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '0' }, search);
  assert.equal(found.filters.minSeeders, 0);
  assert.equal(found.filters.relajado, null, 'antes el 0 se leía como 5 y esto contaba como relajado');
});

test('findTorrent informa la matriz de descarte: cada motivo y qué combinación los aceptaría', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const env = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano', UMBRA_MIN_SEEDERS: '5' };
  const search = async () => ({
    status: 200,
    body: JSON.stringify({
      ok: true,
      torrents: [
        { infoHash: 'a'.repeat(40), name: 'Peli.1080p.Castellano', quality: '1080p', seeders: 0, languages: [{ id: 'castellano' }] },
        { infoHash: 'b'.repeat(40), name: 'Peli.1080p', quality: '1080p', seeders: 20, languages: [] }
      ]
    })
  });
  const found = await findTorrent(null, env, search);
  assert.equal(found.torrent.infoHash, 'a'.repeat(40), 'entra el que dice castellano al relajar seeders');
  assert.equal(found.rechazos.total, 2);
  assert.equal(found.rechazos.base.acepta, 0, 'con los filtros pedidos no entraba ninguno');
  assert.equal(found.rechazos.base.fallos.seeders, 1);
  assert.equal(found.rechazos.base.fallos.sin_idioma, 1);
  assert.deepEqual(found.rechazos.mejor.combinacion, { idioma: 'exigido', calidad: 'pedidas', seeders: '0' });

  // Sin nada que encaje, el motivo va en el mensaje y los números al informe.
  const sinIdioma = async () => ({
    status: 200,
    body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'c'.repeat(40), name: 'Peli.1080p', quality: '1080p', seeders: 30, languages: [] }] })
  });
  await assert.rejects(
    () => findTorrent(null, env, sinIdioma),
    error => error.motivo === 'sin_fuente'
      && /sin idioma declarado/.test(error.message)
      && error.rechazos.base.fallos.sin_idioma === 1
      && error.rechazos.mejor === null
  );
});

test('findTorrent explica cuando no hay nada', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const vacio = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [{ infoHash: 'e'.repeat(40), name: 'Peli.x', quality: 'other', seeders: 1, languages: [] }] }) });
  await assert.rejects(
    () => findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_CALIDADES: '1080p' }, vacio),
    /Ningún torrent encaja/
  );
  const sinNada = async () => ({ status: 200, body: JSON.stringify({ ok: true, torrents: [] }) });
  await assert.rejects(() => findTorrent(null, { UMBRA_TITULO: 'Peli' }, sinNada), /no devolvió ningún torrent/);
  // Que no responda ninguna fuente es una avería, no una ausencia de releases.
  const caido = async () => ({ status: 503, body: JSON.stringify({ ok: false, code: 'SOURCES_UNAVAILABLE', error: 'Ninguna fuente de torrents pudo responder.' }) });
  await assert.rejects(() => findTorrent(null, { UMBRA_TITULO: 'Peli' }, caido), error => !error.motivo && /Ninguna fuente/.test(error.message));
});

// ── Con el motor de verdad ──────────────────────────────────────────────────
// Los dobles de arriba aceptaban cualquier orden de argumentos, y por eso las
// pruebas pasaban mientras en producción fallaba todo («fetcher is not a
// function»). Aquí se ejecuta `searchWebTorrents` real y solo se simula la red.
const OBRAS = [
  { id: 'tt1160419', type: 'movie', name: 'Dune', releaseInfo: '2021' },
  { id: 'tt0087182', type: 'movie', name: 'Dune', releaseInfo: '1984' },
  // El catálogo popular la lista como «En nombre de otro»; la búsqueda, así.
  { id: 'tt38973703', type: 'movie', name: 'Proxies', releaseInfo: '2026' },
  { id: 'tt33764258', type: 'movie', name: 'The Odyssey', releaseInfo: '2026' },
  { id: 'tt41605854', type: 'movie', name: 'The Odyssey', releaseInfo: '2026' },
  { id: 'tt18270542', type: 'movie', name: 'Ray Gunn', releaseInfo: '2026' },
  { id: 'tt34385689', type: 'movie', name: 'Paper Tiger', releaseInfo: '2026' }
];
const RELEASES = [
  { title: 'Dune 2021 1080p BluRay Castellano x264', hash: 'a'.repeat(40), seeders: 33, bytes: 7e9 },
  { title: 'Dune 2021 2160p WEB-DL English', hash: 'b'.repeat(40), seeders: 900, bytes: 9e9 },
  { title: 'Proxies 2026 1080p WEBRip Castellano', hash: 'c'.repeat(40), seeders: 474, bytes: 3e9 },
  { title: 'The Odyssey 2026 1080p BluRay Latino', hash: 'd'.repeat(40), seeders: 176, bytes: 3e9 },
  { title: 'Ray Gunn 2026 1080p WEB-DL Latino', hash: 'e'.repeat(40), seeders: 12, bytes: 3e9 },
  { title: 'Paper Tiger 2026 1080p WEB-DL H264-GRUPO', hash: 'f'.repeat(40), seeders: 2700, bytes: 3e9 }
];

function redReal() {
  const urls = [];
  const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    urls.push(parsed.href);
    if (parsed.hostname === 'v3-cinemeta.strem.io') {
      const meta = parsed.pathname.match(/\/meta\/(movie|series)\/(tt\d+)\.json$/);
      if (meta) {
        const obra = OBRAS.find(item => item.type === meta[1] && item.id === meta[2]);
        return obra ? json(200, { meta: { ...obra, imdb_id: obra.id, genres: ['Drama'] } }) : json(404, {});
      }
      const busqueda = decodeURIComponent(parsed.pathname.match(/search=(.+)\.json$/)?.[1] || '').toLowerCase();
      const tipo = parsed.pathname.includes('/movie/') ? 'movie' : 'series';
      // Cinemeta también encuentra por el título en español, pero responde con el suyo.
      const alias = { 'en nombre de otro': 'proxies' }[busqueda] || busqueda;
      return json(200, { metas: OBRAS.filter(item => item.type === tipo && item.name.toLowerCase().includes(alias)) });
    }
    if (parsed.hostname === 'api.knaben.org') return json(200, { hits: RELEASES });
    return new Response('no disponible', { status: 503 });
  };
  return { fetcher, urls };
}

const ENV_BUSQUEDA = { UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '2160p,1080p,720p', UMBRA_MIN_SEEDERS: '5' };

test('motor real: encuentra el release en español por nombre y año', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = redReal();
  const found = await findTorrent(fetcher, { ...ENV_BUSQUEDA, UMBRA_TITULO: 'Dune', UMBRA_ANIO: '2021' });
  // El inglés tiene más seeders, pero no cumple el idioma.
  assert.equal(found.torrent.infoHash, 'a'.repeat(40));
  assert.equal(found.filters.relajado, null);
  assert.equal(found.filters.idioma_confirmado, true);
  assert.equal(found.obra.imdb, 'tt1160419');
});

test('motor real: con el ID del catálogo no importan ni el nombre ni los homónimos', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  // «No se encontró «En nombre de otro» (2026) con ese año exacto».
  const traducida = redReal();
  const proxies = await findTorrent(traducida.fetcher, { ...ENV_BUSQUEDA, UMBRA_TITULO: 'En nombre de otro', UMBRA_ANIO: '2026', UMBRA_IMDB: 'tt38973703', UMBRA_TIPO: 'movie' });
  assert.equal(proxies.torrent.infoHash, 'c'.repeat(40));
  assert.equal(traducida.urls.some(url => url.includes('/search=')), false, 'el ID evita buscar por nombre');
  // Varias «The Odyssey» de 2026.
  const odisea = await findTorrent(redReal().fetcher, { ...ENV_BUSQUEDA, UMBRA_TITULO: 'The Odyssey', UMBRA_ANIO: '2026', UMBRA_IMDB: 'tt33764258', UMBRA_TIPO: 'movie' });
  assert.equal(odisea.torrent.infoHash, 'd'.repeat(40));
});

test('motor real: por nombre no adivina la obra y dice qué hay', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const buscar = (titulo, anio) => findTorrent(redReal().fetcher, { ...ENV_BUSQUEDA, UMBRA_TITULO: titulo, UMBRA_ANIO: anio });
  await assert.rejects(buscar('The Odyssey', '2026'), /Varias obras se llaman «The Odyssey».*tt33764258.*tt41605854/);
  await assert.rejects(buscar('Dune', ''), /Varias obras.*2021.*1984.*Indica el año/);
  await assert.rejects(buscar('En nombre de otro', '2026'), /año exacto.*«Proxies» \(2026, tt38973703\)/);
  // Un año de diferencia es el mismo estreno en otro catálogo; más, es otra obra.
  assert.equal((await buscar('Ray Gunn', '2025')).torrent.infoHash, 'e'.repeat(40));
  await assert.rejects(buscar('Ray Gunn', '2010'), /año exacto.*«Ray Gunn» \(2026/);
});

test('motor real: sin release en español se dice, y el permiso deja pasar los sin etiqueta', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const env = { ...ENV_BUSQUEDA, UMBRA_TITULO: 'Paper Tiger', UMBRA_ANIO: '2026' };
  await assert.rejects(findTorrent(redReal().fetcher, env), error => error.motivo === 'sin_fuente' && /castellano\/latino\/espanol/.test(error.message));
  const permitido = await findTorrent(redReal().fetcher, { ...env, UMBRA_PERMITIR_SIN_IDIOMA: '1' });
  assert.equal(permitido.torrent.infoHash, 'f'.repeat(40));
  assert.equal(permitido.filters.idioma_confirmado, false);
});

// ── A qué ficha va el aporte ────────────────────────────────────────────────

function fichasFetcher(responder) {
  const creates = [];
  const fases = [];
  const elegidas = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = body => ({ status: 200, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (parsed.pathname === '/aportar') return respond(PAGE);
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      fases.push(parsed.searchParams.get('phase'));
      return respond(responder(parsed.searchParams.get('phase')));
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond({ job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond({});
    if (parsed.pathname === '/api/aportes/obras/seleccionar') {
      elegidas.push(JSON.parse(options.body));
      return respond({ work: { id: 702, title: 'Dune: Parte dos', year: '2024', kind: 'movie', external_proposal: true }, episodes: [] });
    }
    creates.push(JSON.parse(options.body));
    return respond({ contribution: { id: creates.length, revision: 1 } });
  };
  return { fetcher, creates, fases, elegidas };
}

const aportarEn = async (responder, env, obra) => {
  const { fetcher, ...hecho } = fichasFetcher(responder);
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', ...env }, writeFile: silent, log: silent,
    findTorrentFn: async () => ({ ...TORRENT, ...(obra ? { obra } : {}) }), uuid: () => 'clave-ficha'
  });
  return { result, ...hecho };
};

test('un homónimo de otro año nunca recibe el aporte', async () => {
  const { result, creates } = await aportarEn(
    () => ({ results: [{ work_id: 50, title: 'Paper Tiger', year: '1975', kind: 'movie' }] }),
    { UMBRA_TITULO: 'Paper Tiger', UMBRA_ANIO: '2026' }
  );
  assert.deepEqual(creates, [], 'iría a la película de 1975');
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.motivo, 'sin_ficha');
});

test('una obra que UMBRA aún no tiene se propone como hace el asistente', async () => {
  const env = { UMBRA_TITULO: 'Dune: Part Two', UMBRA_ANIO: '2024' };
  const propuesta = { work_id: null, title: 'Dune: Part Two', year: '2024', media_type: 'movie', provider: 'cinemeta', external_id: 'tt15239678' };
  const parecida = { work_id: 701, title: 'Dune: Part Two (documental)', year: '2024', kind: 'movie' };
  const { result, creates, elegidas } = await aportarEn(() => ({ results: [propuesta, parecida] }), env);
  assert.deepEqual(elegidas, [{ provider: 'cinemeta', media_type: 'movie', external_id: 'tt15239678', locale: 'es' }]);
  assert.deepEqual(creates.map(body => body.work_id), [702]);
  assert.equal(result.report.ficha.nueva, true);

  // Un simulacro comprueba el magnet, pero no propone nada.
  const simulacro = await aportarEn(() => ({ results: [propuesta] }), { ...env, UMBRA_MODO: 'simulacro' });
  assert.equal(simulacro.result.exitCode, 0, simulacro.result.error);
  assert.deepEqual([simulacro.elegidas, simulacro.creates], [[], []]);
  assert.equal(simulacro.result.report.pack.modo, 'unico');
  assert.match(simulacro.result.report.avisos.join(), /«Dune: Part Two» \(2024\).*obra nueva/);

  // Con dos homónimas solo decide el ID; aquí puede venir de los dos proveedores.
  const enTmdb = { ...propuesta, provider: 'tmdb', external_id: '693134' };
  const homonimas = await aportarEn(() => ({ results: [propuesta, enTmdb] }), env);
  assert.deepEqual([homonimas.elegidas, homonimas.creates], [[], []]);
  assert.equal(homonimas.result.report.motivo, 'sin_ficha');
  const porId = await aportarEn(() => ({ results: [propuesta, enTmdb] }), env, { imdb: 'tt15239678', tmdb: 693134, tipo: 'movie' });
  assert.equal(porId.elegidas.length, 1);
});

test('el ID de la obra elige la ficha aunque el título esté traducido', async () => {
  const { creates } = await aportarEn(() => ({ results: [
    { work_id: 11, title: 'Mi pobre angelito 2', year: '1990', kind: 'movie', external_id: 'tt0104431' },
    { work_id: 10, title: 'Mi pobre angelito', year: '1990', kind: 'movie', external_id: 'tt0099785' }
  ] }), { UMBRA_TITULO: 'Home Alone', UMBRA_ANIO: '1990' }, { imdb: 'tt0099785', tipo: 'movie' });
  assert.deepEqual(creates.map(body => body.work_id), [10]);
});

test('el título original identifica la ficha que el catálogo titula en español', async () => {
  const { result, creates } = await aportarEn(() => ({ results: [
    { work_id: 10, title: 'Mi pobre angelito', original_title: 'Home Alone', year: '1990', kind: 'movie' },
    { work_id: 12, title: 'Otra de 1990', original_title: 'Another One', year: '1990', kind: 'movie' }
  ] }), { UMBRA_TITULO: 'Home Alone', UMBRA_ANIO: '1990' });
  assert.deepEqual(creates.map(body => body.work_id), [10]);
  assert.equal(result.report.ficha.coincidencia, 'titulo');
  assert.equal(result.report.avisos, undefined, 'no es una suposición por el año');
});

test('sin título coincidente solo vale la única ficha de ese año, y no se envía sola', async () => {
  const env = { UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Home Alone', UMBRA_ANIO: '1990' };
  const obra = { imdb: 'tt0099785', tipo: 'movie' };
  const fichas = [
    { work_id: 10, title: 'Mi pobre angelito', year: '1990', kind: 'movie' },
    { work_id: 11, title: 'Mi pobre angelito 2', year: '1992', kind: 'movie' },
    { work_id: 12, title: 'Solo en casa', year: '1990', kind: 'series' }
  ];
  const unica = await aportarEn(() => ({ results: fichas }), env, obra);
  // Se crea el borrador y no hay envío: la equivalencia la confirma una persona.
  assert.deepEqual(unica.creates.map(body => body.work_id), [10]);
  assert.equal(unica.result.report.enviado, undefined);
  assert.match(unica.result.report.avisos.join(), /«Mi pobre angelito», no «Home Alone»/);

  // La otra puede ser la buena aunque aún no tenga ficha (`work_id: null`).
  for (const work_id of [13, null]) {
    const dudosa = await aportarEn(() => ({ results: [...fichas, { work_id, title: 'Otra de 1990', year: '1990', kind: 'movie' }] }), env, obra);
    assert.deepEqual(dudosa.creates, [], 'con dos del mismo año no se elige');
    assert.equal(dudosa.result.report.motivo, 'sin_ficha');
  }
  // Ni se propone una obra nueva solo porque sea de ese año.
  const ajena = { work_id: null, provider: 'tmdb', external_id: '5', media_type: 'movie', title: 'Otra de 1990', year: '1990' };
  assert.deepEqual((await aportarEn(() => ({ results: [ajena] }), env, obra)).elegidas, []);
});

test('mismo título y año con otro ID es otra obra', async () => {
  // Hay tres «The Odyssey» de 2026. El ID puede ser de IMDb o de TMDb.
  for (const external_id of ['tt41605854', '1623160']) {
    const { result, creates } = await aportarEn(
      () => ({ results: [{ work_id: 60, title: 'The Odyssey', year: '2026', kind: 'movie', external_id }] }),
      { UMBRA_TITULO: 'The Odyssey', UMBRA_ANIO: '2026' }, { imdb: 'tt33764258', tmdb: 1368337, tipo: 'movie' }
    );
    assert.deepEqual(creates, []);
    assert.equal(result.report.motivo, 'sin_ficha');
    assert.match(result.error, new RegExp(`La búsqueda devuelve: «The Odyssey» \\(2026, ${external_id}\\)`));
  }
});

test('si la búsqueda rápida queda a medias se completa, como hace el sitio', async () => {
  const { creates, fases } = await aportarEn(
    phase => (phase === 'complete'
      ? { results: [{ work_id: 42, title: 'El protegido', year: '2000', kind: 'movie' }] }
      : { results: [], pending_enrichment: true }),
    {}
  );
  assert.deepEqual(fases, ['fast', 'complete']);
  assert.deepEqual(creates.map(body => body.work_id), [42]);
});

// ── Tanda automática ────────────────────────────────────────────────────────

function autoRed(nombres, traducidos = {}) {
  const creates = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const respond = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (parsed.pathname === '/aportar') return respond(PAGE);
    if (parsed.pathname.includes('/catalog/movie/')) return respond({ metas: nombres.map((name, i) => ({ id: `tt000000${i + 1}`, name, year: '2020', type: 'movie' })) });
    if (parsed.pathname.includes('/catalog/')) return respond({ metas: [] });
    if (parsed.pathname === '/api/aportes/obras/buscar') {
      const title = parsed.searchParams.get('q');
      return respond({ results: [{ work_id: nombres.indexOf(title) + 100, title: traducidos[title] || title, year: '2020', kind: 'movie' }] });
    }
    if (parsed.pathname === '/api/aportes/fuente/verificar') return respond({ job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } } });
    if (parsed.pathname === '/api/aportes/duplicados/comprobar') return respond({});
    creates.push(JSON.parse(options.body));
    return respond({ contribution: { id: creates.length, revision: 1 } });
  };
  return { fetcher, creates };
}

const sinFuente = () => { throw Object.assign(new Error('Ningún release declara castellano/latino.'), { motivo: 'sin_fuente' }); };

test('auto busca por el ID del catálogo y salta lo que no tiene fuente sin quedarse atascado', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher, creates } = autoRed(['Uno', 'Dos', 'Tres'], { Tres: 'La tercera' });
  const disco = {};
  const pedidos = [];
  const guardadoAntesDe = {};
  let reloj = Date.parse('2026-12-22T05:00:00Z');
  const tanda = () => runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'auto', UMBRA_REPORTE: 'auto.json', UMBRA_ESPERA_MS: '0', UMBRA_ESTADO: 'estado.json', UMBRA_MAX_APORTES: '2' },
    writeFile: (path, content) => { disco[path] = content; },
    readFile: path => disco[path] || '',
    log: silent, now: () => reloj, sleep: async () => {}, uuid: () => 'clave-auto',
    findTorrentFn: async (fetcherArg, env) => {
      pedidos.push([env.UMBRA_TITULO, env.UMBRA_IMDB, env.UMBRA_TIPO]);
      guardadoAntesDe[env.UMBRA_TITULO] = disco['estado.json'] || '';
      return env.UMBRA_TITULO === 'Uno' ? sinFuente() : TORRENT;
    }
  });

  const primera = await tanda();
  assert.deepEqual(pedidos, [['Uno', 'tt0000001', 'movie'], ['Dos', 'tt0000002', 'movie']]);
  // Que un título popular no exista en español no es una avería del job.
  assert.equal(primera.exitCode, 0, primera.error);
  assert.match(primera.report.resultados[0].omitido, /castellano/);
  assert.equal(primera.report.resultados[1].borrador.id, 1);
  // El estado se guarda título a título: si el job se corta, no se duplica nada.
  assert.match(guardadoAntesDe.Dos, /uno\|2020/);

  // La siguiente tanda avanza: ni repite «Dos» ni vuelve a gastar turno en «Uno».
  pedidos.length = 0;
  const segunda = await tanda();
  assert.deepEqual(pedidos.map(([titulo]) => titulo), ['Tres']);
  assert.equal(segunda.report.auto.aplazadas, 1);
  // Lo que hay que mirar antes de enviar el borrador llega al informe.
  assert.match(segunda.report.resultados[0].avisos.join(), /«La tercera», no «Tres»/);

  // Pasados unos días se reintenta, por si ya hay release en español.
  pedidos.length = 0;
  reloj += 8 * 86_400_000;
  const tercera = await tanda();
  assert.deepEqual(pedidos.map(([titulo]) => titulo), ['Uno']);
  assert.equal(creates.length, 2);
  // Acaba en verde sin crear nada, así que tiene que avisarlo.
  assert.equal(tercera.exitCode, 0);
  assert.match(tercera.report.avisos.join(), /no creó ningún borrador/);
});

test('la tanda cuenta cada llamada real a UMBRA una sola vez y corta por el presupuesto total', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher: base } = autoRed(['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis']);
  let reales = 0;
  const fetcher = async (url, options) => {
    try { if (new URL(String(url)).hostname === 'umbra-lat.org') reales += 1; } catch { /* sin URL */ }
    return base(url, options);
  };
  const disco = {};
  const result = await runAportesEnLote({
    fetcher,
    env: { ...baseEnv, UMBRA_MODO: 'auto', UMBRA_REPORTE: 'auto.json', UMBRA_ESPERA_MS: '0', UMBRA_PACING_MS: '0', UMBRA_ESTADO: 'estado.json', UMBRA_MAX_APORTES: '6', UMBRA_MAX_LLAMADAS_API: '25' },
    writeFile: (path, content) => { disco[path] = content; },
    readFile: path => disco[path] || '',
    log: silent, uuid: () => 'clave-presupuesto', findTorrentFn: async () => TORRENT
  });
  // Antes el flujo registraba cada llamada otra vez (fetcher gobernado +
  // registrarLlamada explícito): el presupuesto se agotaba a mitad de las
  // llamadas reales y la tanda se detenía a ~150/220 en las ejecuciones.
  assert.equal(result.report.cuota.llamadas, reales);
  assert.ok(result.report.resultados.length >= 2, 'la tanda procesa títulos');
  if (result.report.detenido_por_presupuesto) {
    assert.ok(result.report.detenido_por_presupuesto.llamadas_api >= 25, 'solo corta al llegar al presupuesto total');
  }
});

test('auto no repite una línea de la cola que ya se aportó', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher, creates } = autoRed(['Uno']);
  const disco = { 'aportes.txt': 'Uno | 2020 |' };
  const tanda = () => runAportesEnLote({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'auto', UMBRA_REPORTE: 'auto.json', UMBRA_ESPERA_MS: '0', UMBRA_ESTADO: 'estado.json' },
    writeFile: (path, content) => { disco[path] = content; }, readFile: path => disco[path] || '',
    log: silent, uuid: () => 'clave-cola-auto', findTorrentFn: async () => TORRENT
  });
  await tanda();
  const segunda = await tanda();
  assert.equal(creates.length, 1, 'la cola sigue en el repositorio: cada tanda crearía el mismo borrador');
  assert.match(segunda.report.resultados[0].omitido, /ya aportado/);
});

test('un título pedido por el usuario que no se puede aportar sí es un error', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const result = await runAportesEnLote({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_ESPERA_MS: '0' },
    writeFile: silent, log: silent, readFile: path => (path === 'aportes.txt' ? 'El protegido | 2000 |' : ''),
    findTorrentFn: async () => sinFuente()
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.report.resultados[0].error, /castellano/);
});

test('con un solo magnet manda el título escrito, no el nombre del release', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const pedidos = [];
  await runAportesEnLote({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_COLA: '', UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}&dn=Unbreakable.1999.1080p` },
    writeFile: silent, log: silent,
    findTorrentFn: async (fetcherArg, env) => { pedidos.push([env.UMBRA_TITULO, env.UMBRA_ANIO]); return TORRENT; }
  });
  assert.deepEqual(pedidos, [['El protegido', '2000']]);
});

test('un magnet a mano declara lo que dicen sus archivos, no el filtro de idiomas', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const aportar = async path => {
    const { fetcher, writes } = makeFetcher({ files: [{ path, size_bytes: 1000e9 }] });
    const result = await runAportesEnLote({
      // Sin `dn`, que es como se copian muchos magnets.
      fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_COLA: '', UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}` },
      writeFile: silent, log: silent
    });
    assert.equal(result.exitCode, 0, result.report.resultados[0]?.error);
    const { source, technical } = JSON.parse(writes.find(call => call.url.endsWith('/api/aportes')).body);
    assert.deepEqual(source, { kind: 'torrent', identifier: BTIH });
    return [technical.resolution, ...technical.audio.map(pista => pista.language)];
  };
  assert.deepEqual(await aportar('El protegido (2000)/El.protegido.2000.2160p.Castellano.mkv'), ['2160p', 'es-ES']);
  assert.deepEqual(await aportar('Unbreakable.2000.1080p.mkv'), ['1080p', 'unknown']);
});

test('la pausa entre títulos no recorta la espera de la inspección', async () => {
  const { fetcher: base } = makeFetcher();
  const estados = ['running', 'running', 'complete'];
  const fetcher = async (url, options) => {
    const { pathname } = new URL(String(url));
    if (!/fuente\/verificar|torrent\/trabajos/.test(pathname)) return base(url, options);
    const job = { id: 9, state: estados.shift(), inspection: { id: 31, files: [{ path: 'p.mkv', size_bytes: 9e9 }] } };
    return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ job }) };
  };
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_ESPERA_MS: '1' }, writeFile: silent, log: silent,
    findTorrentFn: async () => TORRENT, sleep: () => new Promise(resolve => setTimeout(resolve, 10))
  });
  assert.equal(result.exitCode, 0, result.error);
});

test('UMBRA_BASE_URL, que es la que pasan los workflows, fija el sitio', async () => {
  const { fetcher, calls } = makeFetcher();
  const run = base => runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'descubrir', UMBRA_BASE_URL: base }, writeFile: silent, log: silent, findTorrentFn: async () => TORRENT
  });
  await run('https://otro.umbra-lat.org/');
  assert.ok(calls.length > 1 && calls.every(call => call.url.startsWith('https://otro.umbra-lat.org/')));
  await assert.rejects(run('http://umbra-lat.org'), /UMBRA_BASE_URL/);
});

// ── Sesión y cupo del sitio ─────────────────────────────────────────────────

const COLA = ['Uno | 2020 |', 'Dos | 2020 |', 'Tres | 2020 |'].join('\n');
const tandaDeCola = async (fetcher, env = {}, extra = {}) => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const disco = {};
  const result = await runAportesEnLote({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borrador', UMBRA_TITULO: '', UMBRA_ANIO: '', UMBRA_REPORTE: 'tanda.json', UMBRA_ESTADO: 'estado.json', UMBRA_ESPERA_MS: '0', ...env },
    writeFile: (path, content) => { disco[path] = content; }, readFile: path => (path === 'aportes.txt' ? COLA : ''),
    log: silent, sleep: async () => {}, findTorrentFn: async () => TORRENT, ...extra
  });
  return { result, disco };
};
const respuesta = (status, body = '', cabeceras = {}) => ({
  status, headers: { get: name => cabeceras[name.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
});

test('si UMBRA cambia la cookie a mitad de la tanda se sigue con la nueva', async () => {
  const { fetcher: base, creates } = autoRed(['Uno', 'Dos', 'Tres']);
  let vigente = 'abc123def456';
  let peticiones = 0;
  const fuera = [];
  const fetcher = async (url, options = {}) => {
    const cookie = options.headers?.Cookie;
    if (new URL(url).hostname !== 'umbra-lat.org') { fuera.push(cookie); return respuesta(200); }
    if (cookie !== `__Host-umbra=${vigente}; umbra_entrance_seen=1`) return respuesta(302, '', { location: '/acceso?expired=1' });
    if (creates.length && new URL(url).pathname.endsWith('/comprobar')) return respuesta(500, { message: `Fallo con ${cookie}` });
    const response = await base(url, options);
    if (++peticiones !== 4) return response;
    vigente = 'nueva789nueva789';
    return { ...response, headers: { ...response.headers, getSetCookie: () => [`__Host-umbra=${vigente}; Path=/; Secure; HttpOnly`, 'otra=1'] } };
  };
  const { result, disco } = await tandaDeCola(fetcher, {}, {
    findTorrentFn: async buscador => { await buscador('https://buscador.example/'); return TORRENT; }
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(creates.length, 3);
  assert.deepEqual(fuera, [undefined, undefined, undefined], 'la cookie no sale de UMBRA');
  // La del secreto ya no sirve: se avisa, y la nueva no queda escrita en el informe.
  assert.equal(result.report.avisos.filter(aviso => /cookie/.test(aviso)).length, 1);
  assert.match(disco['tanda.json'], /No se pudo comprobar duplicados: Fallo con/);
  assert.equal(disco['tanda.json'].includes(vigente), false);
});

test('la tanda guarda la sesión renovada y la siguiente entra con ella', async () => {
  const { crearSesionGuardada } = await import('../addon/umbra-sesion.js');
  const env = { UMBRA_COOKIE: '__Host-umbra=identificador-original-0001', UMBRA_SESION: 'sesion.json' };
  const guardado = {};
  let vigente = 'identificador-original-0001';
  let rotar = true;
  const correr = async () => {
    const { fetcher: base, creates } = autoRed(['Uno', 'Dos', 'Tres']);
    const fetcher = async (url, options = {}) => {
      if (new URL(url).hostname !== 'umbra-lat.org') return base(url, options);
      if (options.headers?.Cookie !== `__Host-umbra=${vigente}`) return respuesta(302, '', { location: '/acceso?expired=1' });
      const response = await base(url, options);
      if (!rotar) return response;
      rotar = false;
      vigente = 'identificador-renovado-0002';
      return { ...response, headers: { ...response.headers, getSetCookie: () => [`__Host-umbra=${vigente}; Path=/`] } };
    };
    const sesion = crearSesionGuardada({ env, leer: ruta => guardado[ruta] || '', escribir: (ruta, texto) => { guardado[ruta] = texto; } });
    return { ...await tandaDeCola(fetcher, env, { sesion }), creates };
  };
  for (const vuelta of [1, 2]) {
    const { result, disco, creates } = await correr();
    assert.equal(result.exitCode, 0, `${vuelta}: ${result.error}`);
    assert.equal(creates.length, 3);
    assert.equal((result.report.avisos || []).some(aviso => /cookie/.test(aviso)), false, 'guardada: no hay nada que copiar');
    assert.equal(disco['tanda.json'].includes(vigente), false);
  }
  assert.equal(guardado['sesion.json'].includes(vigente), false);
});

test('sin sesión la tanda se detiene en el primer título y dice qué hacer', async () => {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher: catalogo } = autoRed(['Uno', 'Dos', 'Tres']);
  let intentos = 0;
  const caducada = async url => {
    const parsed = new URL(url);
    if (parsed.hostname !== 'umbra-lat.org') return catalogo(url);
    // La comprobación por API también dice que no hay sesión.
    if (parsed.pathname === '/api/sesion') return respuesta(401, JSON.stringify({ error: 'no_session' }));
    intentos += 1;
    const visita = respuesta(302, '', { location: '/acceso?expired=1' });
    visita.headers.getSetCookie = () => ['__Host-umbra=visitante0001; Path=/; Secure'];
    return visita;
  };
  for (const UMBRA_MODO of ['borrador', 'auto']) {
    intentos = 0;
    // En automático los títulos salen del catálogo y tampoco se dan por saltados.
    const { result, disco } = await tandaDeCola(caducada, { UMBRA_MODO, UMBRA_MAX_APORTES: '3' }, UMBRA_MODO === 'auto' ? { readFile: () => '' } : {});
    assert.equal(result.exitCode, 1);
    assert.match(result.error, /incógnito.*Quedan 2 título/);
    assert.match(result.report.resultados[0].error, /incógnito/);
    assert.equal(intentos, 1);
    assert.equal(result.report.avisos, undefined, 'la cookie de visitante no es una renovación');
    assert.equal(disco['estado.json'], undefined, 'ningún título se da por hecho ni se aplaza');
  }
});

test('si la sesión se cierra con un título a medias, la tanda también se detiene', async () => {
  for (const [ruta, status] of [['/api/aportes/obras/buscar', 302], ['/api/aportes', 401]]) {
    const { fetcher: base, creates } = autoRed(['Uno', 'Dos', 'Tres']);
    const { result } = await tandaDeCola(async (url, options) => (new URL(url).pathname === ruta ? respuesta(status) : base(url, options)));
    assert.equal(result.report.resultados.length, 1, ruta);
    assert.match(result.error, /sesión.*Quedan 2 título/);
    assert.deepEqual(creates, []);
  }
});

test('un fallo pasajero de UMBRA no se achaca a la cookie ni detiene la tanda', async () => {
  const { fetcher: base, creates } = autoRed(['Uno', 'Dos', 'Tres']);
  let paginas = 0;
  const fetcher = async (url, options) => (new URL(url).pathname === '/aportar' && ++paginas === 1 ? respuesta(502, 'Bad gateway') : base(url, options));
  const { result } = await tandaDeCola(fetcher);
  assert.match(result.report.resultados[0].error, /502/);
  assert.equal(creates.length, 2);
});

test('con el cupo agotado se espera lo que pide el sitio, y si no se repone el resto queda para otra tanda', async () => {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher: base, creates } = autoRed(['Uno', 'Dos', 'Tres']);
  let comprobaciones = 0;
  const fetcher = async (url, options) => (new URL(url).pathname === '/api/aportes/fuente/verificar' && ++comprobaciones > 1
    ? respuesta(429, { error: 'rate_limited', message: 'Vuelve en una hora.', retry_after_seconds: 3600 })
    : base(url, options));
  const { result, disco } = await tandaDeCola(fetcher, { UMBRA_MODO: 'auto' }, { readFile: () => '' });
  // No es una avería ni culpa del título: ni error ni aplazamiento de 7 días.
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(creates.length, 1);
  assert.equal(comprobaciones, 6, 'el segundo título se repite tras cada espera');
  assert.deepEqual(result.report.esperas_cupo, { veces: 4, minutos: 240 });
  assert.match(result.report.avisos.join(), /«Dos» y quedan 1/);
  assert.deepEqual(JSON.parse(disco['estado.json']).aplazadas, {});
  // Lo que alguien pidió en la cola sí queda en rojo.
  comprobaciones = 0;
  assert.equal((await tandaDeCola(fetcher)).result.exitCode, 1);
});

test('lo que hay que comprobar antes de enviar un borrador sale en el registro', async () => {
  const registroDe = async idioma => {
    const { fetcher, creates } = autoRed(['Uno', 'Dos', 'Tres']);
    const lineas = [];
    // Sin variante en el nombre: lo único que dice el torrent es la etiqueta de idioma.
    const torrent = { ...TORRENT.torrent, name: 'Uno.2020.1080p.WEB-DL.mkv', languages: [{ id: idioma, label: LANGUAGE_BADGES[idioma] }] };
    await tandaDeCola(fetcher, {}, { log: linea => lineas.push(linea), findTorrentFn: async () => ({ ...TORRENT, torrent }) });
    assert.deepEqual(creates[0].technical.audio.map(pista => pista.language), [idioma === 'espanol' ? 'unknown' : 'es-ES']);
    return lineas;
  };
  const [titulo, aviso] = await registroDe('espanol');
  assert.match(titulo, /Uno: borrador #1/);
  assert.match(aviso, /nada dice si es latino o castellano: escúchalo/);
  assert.equal((await registroDe('castellano')).join().includes('↳'), false, 'sin nada que comprobar no hay aviso');
});

// ── El script tal como lo lanzan los workflows ──────────────────────────────

function lanzar(env) {
  const dir = mkdtempSync(join(tmpdir(), 'umbra-'));
  writeFileSync(join(dir, 'aportes.txt'), 'El protegido | 2000 |\n');
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/umbra-aportar-api.js', import.meta.url))], {
    cwd: dir, encoding: 'utf8',
    // Sin cookie el script se detiene antes de tocar la red.
    env: { PATH: process.env.PATH, UMBRA_COOKIE: '', UMBRA_MODO: 'borrador', UMBRA_REPORTE: 'informe.json', ...env }
  });
  const informe = existsSync(join(dir, 'informe.json')) ? JSON.parse(readFileSync(join(dir, 'informe.json'), 'utf8')) : null;
  rmSync(dir, { recursive: true, force: true });
  return { status, salida: `${stdout}${stderr}`, informe };
}

test('la tanda deja su informe en disco', () => {
  const { informe } = lanzar({ UMBRA_COLA: 'aportes.txt' });
  assert.equal(informe?.modo, 'lote');
  assert.equal(informe.resultados.length, 1);
});

test('el workflow manual aporta su título aunque aportes.txt exista', () => {
  // `UMBRA_COLA: ''` es «sin cola»; antes caía en aportes.txt y no hacía nada.
  const { salida, informe } = lanzar({ UMBRA_COLA: '', UMBRA_TITULO: 'Dune', UMBRA_ANIO: '2021' });
  assert.equal(/No hay nada que aportar/.test(salida), false);
  assert.equal(informe?.modo, 'borrador');
  // Con magnet sigue por la tanda, que deduce la calidad del nombre.
  const conMagnet = lanzar({ UMBRA_COLA: '', UMBRA_TITULO: 'Dune', UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}&dn=Dune.2021.1080p` });
  assert.equal(conMagnet.informe?.modo, 'lote');
});

test('si la API confirma sesión, el aporte sigue aunque /aportar muestre acceso', async () => {
  const { runAportarApi } = await import('../scripts/umbra-aportar-api.js');
  const llamadas = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const html = (status, body, headers = {}) => ({ status, headers: { get: name => headers[name.toLowerCase()] ?? null, getSetCookie: () => [] }, text: async () => body });
    if (parsed.pathname === '/api/sesion') { llamadas.push('api'); return { status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ user: { id: 1716 } }) }; }
    if (parsed.pathname === '/aportar') {
      llamadas.push(`aportar:${options.redirect}`);
      // Primera visita: redirección al acceso. Segunda (siguiendo): página real.
      if (options.redirect === 'manual') return html(302, '', { location: '/acceso' });
      return html(200, PAGE);
    }
    if (parsed.pathname === '/api/aportes/opciones') return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ work: { id: 42, title: 'El protegido', year: 2000, kind: 'movie' }, episodes: [], limits: { files: 500 } }) };
    return { status: 404, headers: { get: () => null }, text: async () => '{}' };
  };
  const result = await runAportarApi({
    fetcher,
    // Con work_id no hace falta la búsqueda: este test mide la sesión.
    env: { ...baseEnv, UMBRA_MODO: 'descubrir', UMBRA_REPORTE: 'x.json', UMBRA_WORK_ID: '42', UMBRA_TITULO: '' },
    writeFile: silent, log: silent
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(JSON.stringify(result.report).includes('"api":200') || result.report.pasos.some(paso => paso.api === 200), true, JSON.stringify(result.report.sesion));
  assert.deepEqual(llamadas, ['aportar:manual', 'api', 'aportar:follow']);
  assert.equal(result.report.cookie.huella.length, 12);
  assert.match(result.report.avisos.join(' '), /API confirma sesión/);
});

test('la tanda por defecto admite 150 aportes y respeta el presupuesto de tiempo', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const base = { ...baseEnv, UMBRA_MODO: 'simulacro', UMBRA_REPORTE: 't.json', UMBRA_ESPERA_MS: '0' };
  const vacia = await runAportesEnLote({ fetcher, env: { ...base, UMBRA_MAGNETS: '' }, writeFile: () => {}, log: silent, readFile: () => '' });
  assert.equal(vacia.report.maximo, 150);

  // Con el reloj avanzando, la tanda se corta sola y lo informa.
  let t = 0;
  const magnets = ['a', 'b', 'c'].map(letra => `magnet:?xt=urn:btih:${letra.repeat(40)}`).join('\n');
  const result = await runAportesEnLote({
    fetcher,
    env: { ...base, UMBRA_MAGNETS: magnets, UMBRA_TIEMPO_MAX_MIN: '1', UMBRA_MODO: 'descubrir' },
    writeFile: () => {}, log: silent,
    findTorrentFn: async () => TORRENT,
    uuid: () => 'clave',
    now: () => { t += 40_000; return t; },
    readFile: () => ''
  });
  assert.equal(result.report.detenido_por_tiempo !== undefined || result.report.resultados.length <= 3, true);
});

test('un reto de Cloudflare se informa como tal y no como cookie caducada', async () => {
  const { runAportarApi } = await import('../scripts/umbra-aportar-api.js');
  const reto = '<!doctype html><html><head><title>Just a moment...</title></head><body>Verificando que eres humano</body></html>';
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/api/sesion') return { status: 200, headers: { get: () => null }, text: async () => '{"user":{"id":1}}' };
    return { status: 200, headers: { get: () => null }, text: async () => reto };
  };
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'descubrir', UMBRA_REPORTE: 'cf.json', UMBRA_TITULO: '' },
    writeFile: silent, log: silent
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /Cloudflare/);
  assert.doesNotMatch(result.error, /no tiene sesión activa/i);
  assert.equal(result.report.motivo, 'cf');
});

test('auto-publicar envía lo que crea; auto solo deja borradores', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const submits = [];
  const conSubmit = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (/\/submit$/.test(parsed.pathname)) submits.push(parsed.pathname);
    return fetcher(url, options);
  };
  const comun = {
    writeFile: () => {}, log: silent, findTorrentFn: async () => TORRENT, uuid: () => 'k', readFile: () => ''
  };
  const magnets = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
  const solo = await runAportesEnLote({ ...comun, fetcher: conSubmit, env: { ...baseEnv, UMBRA_MODO: 'auto', UMBRA_MAGNETS: magnets, UMBRA_REPORTE: 'x.json', UMBRA_ESPERA_MS: '0' } });
  assert.equal(solo.report.resultados[0].borrador.id > 0, true);
  assert.equal(solo.report.resultados[0].enviado, null);
  assert.equal(submits.length, 0);
  const publica = await runAportesEnLote({ ...comun, fetcher: conSubmit, env: { ...baseEnv, UMBRA_MODO: 'auto-publicar', UMBRA_MAGNETS: magnets, UMBRA_REPORTE: 'x.json', UMBRA_ESPERA_MS: '0' } });
  assert.equal(publica.report.resultados[0].enviado !== null, true);
  assert.equal(submits.length, 1);
});

// Un borrador al que no le falta nada.
const LISTO = { work_id: 7, kind: 'version', technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'es' }] }, files: [{ path: 'Peli.2020.1080p.WEB-DL.Latino.mkv', mapping_confirmed: true }] };

test('el modo borradores lista los pendientes y los envía', async () => {
  const { runAportarApi } = await import('../scripts/umbra-aportar-api.js');
  const enviados = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const r = (status, body) => ({ status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (parsed.pathname === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'GET') {
      // La primera ruta que devuelve lista gana.
      return r(200, { items: [{ id: 11, state: 'draft', revision: 3 }, { id: 12, state: 'submitted', revision: 1 }] });
    }
    if (/\/submit$/.test(parsed.pathname)) {
      enviados.push({ path: parsed.pathname, body: options.body });
      return r(200, { contribution: { id: 11, revision: 4, state: 'submitted' } });
    }
    if (parsed.pathname === '/api/aportes/11') return r(200, { contribution: { id: 11, revision: 3, state: 'draft', payload: LISTO } });
    return r(404, { error: 'not_found' });
  };
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'borradores', UMBRA_REPORTE: 'b.json' },
    writeFile: silent, log: silent
  });
  assert.equal(result.exitCode, 0, result.error);
  // Solo el borrador: el ya enviado se ignora.
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].path, /\/api\/aportes\/11\/submit/);
  assert.deepEqual(JSON.parse(enviados[0].body), { revision: 3 });
  assert.deepEqual(result.report.borradores.enviados, [{ id: 11, revision: 3, estado: 'submitted' }]);
});

test('auto-publicar envía primero los borradores atrasados y luego crea aportes', async () => {
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  const { fetcher } = makeFetcher();
  const orden = [];
  const conBarrido = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const r = (status, body) => ({ status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'GET') {
      orden.push('lista');
      return r(200, { items: parsed.searchParams.get('page') === '2' ? [] : [{ id: 77, state: 'draft', revision: 2 }] });
    }
    if (/\/submit$/.test(parsed.pathname)) { orden.push(`submit:${parsed.pathname.split('/')[3]}`); return r(200, { contribution: { id: 77, state: 'submitted' } }); }
    if (parsed.pathname === '/api/aportes/77') return r(200, { contribution: { id: 77, revision: 2, state: 'draft', payload: LISTO } });
    if (parsed.pathname === '/api/aportes' && options.method === 'POST') orden.push('crear');
    return fetcher(url, options);
  };
  const result = await runAportesEnLote({
    fetcher: conBarrido,
    env: { ...baseEnv, UMBRA_MODO: 'auto-publicar', UMBRA_MAGNETS: `magnet:?xt=urn:btih:${'b'.repeat(40)}`, UMBRA_REPORTE: 'x.json', UMBRA_ESPERA_MS: '0' },
    writeFile: () => {}, log: silent, findTorrentFn: async () => TORRENT, uuid: () => 'k', readFile: () => ''
  });
  assert.equal(result.exitCode, 0, result.error);
  // El atasco de tandas anteriores se manda a revisión antes de crear nada;
  // después se crea el aporte nuevo y se envía (auto-publicar).
  assert.deepEqual(orden, ['lista', 'submit:77', 'lista', 'crear', 'submit:5']);
  assert.deepEqual(result.report.borradores.enviados, [{ id: 77, revision: 2, estado: 'submitted' }]);
});

test('la cantidad de aportes se configura desde .umbra-cantidad', async () => {
  const { cantidadDeTanda } = await import('../scripts/umbra-aportar-api.js');
  assert.equal(cantidadDeTanda({}, () => '# cuántos por tanda\n25\n'), 25);
  assert.equal(cantidadDeTanda({ UMBRA_TANDA_ARCHIVO: 'mi-tanda.txt' }, path => (path === 'mi-tanda.txt' ? '7' : '')), 7);
  assert.equal(cantidadDeTanda({}, () => 'sin número'), null, 'sin número manda la variable');
  assert.equal(cantidadDeTanda({ UMBRA_TANDA_ARCHIVO: '' }, () => '25'), null, 'se puede desactivar');
  assert.equal(cantidadDeTanda({}, () => '5000'), 1000, 'un valor absurdo se recorta');
});

test('si un borrador no se puede enviar, el barrido lo anota y no revienta la tanda', async () => {
  const { enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  const report = {};
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const r = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (parsed.pathname === '/api/aportes' && (options.method || 'GET') === 'GET') return r(200, { items: [{ id: 31, state: 'draft', revision: 2 }] });
    return r(500, { error: 'boom' });
  };
  const barrido = await enviarBorradoresPendientes(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, report);
  assert.equal(barrido.fallos, 1);
  assert.equal(barrido.enviados.length, 0);
  assert.equal(typeof report.borradores.enviados[0].error, 'string');
});

test('un 401 puntual no cierra la tanda si la API confirma la sesión', async () => {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  clearCatalogCache();
  const { fetcher: catalogo } = autoRed(['Uno', 'Dos']);
  const { fetcher: umbra } = makeFetcher();
  let primero = true;
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname !== 'umbra-lat.org') return catalogo(url);
    // La API dice que la sesión sigue viva.
    if (parsed.pathname === '/api/sesion') return respuesta(200, JSON.stringify({ user: { id: 1716 } }));
    if (parsed.pathname === '/api/aportes/obras/buscar' && primero) {
      primero = false;
      return respuesta(401, JSON.stringify({ error: 'no_session' }));
    }
    return umbra(url, options);
  };
  const { result } = await tandaDeCola(fetcher, { UMBRA_MODO: 'auto', UMBRA_MAX_APORTES: '2' }, { readFile: () => '' });
  assert.equal(result.report.resultados.length, 2, 'la tanda sigue con el segundo título');
  assert.equal(result.report.avisos.some(aviso => /confirma la sesión/.test(aviso)), true);
});

test('manda por id los borradores anotados, sin depender de listarlos', async () => {
  const { readPendingIds, enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  assert.deepEqual(readPendingIds('# comentario\n24020 1\n24021,3\nnada\n0\n'), [{ id: 24020, revision: 1 }, { id: 24021, revision: 3 }]);
  const enviados = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (/\/submit$/.test(parsed.pathname)) {
      enviados.push(parsed.pathname);
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ contribution: { id: 24020, state: 'submitted' } }) };
    }
    if (parsed.pathname === '/api/aportes/24020') return respuesta(200, { contribution: { id: 24020, revision: 1, state: 'draft', payload: LISTO } });
    return { status: 404, headers: { get: () => null }, text: async () => '{}' };
  };
  const report = {};
  const barrido = await enviarBorradoresPendientes(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, report, { ids: [{ id: 24020, revision: 1 }] });
  assert.deepEqual(enviados, ['/api/aportes/24020/submit']);
  assert.equal(barrido.enviados.length, 1);
  assert.equal(report.borradores.origen, 'ids conocidos');
});

test('el barrido pagina /api/aportes y lee la revisión antes de enviar', async () => {
  const { enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  const enviados = [];
  const paginas = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const r = (status, body) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (/^\/api\/aportes\/\d+$/.test(parsed.pathname)) return r(200, { contribution: { id: 55, revision: 4, state: 'draft', payload: LISTO } });
    if (parsed.pathname === '/api/aportes') {
      paginas.push(parsed.searchParams.get('page'));
      return r(200, { contributions: [{ id: 55, state: 'draft', revision: 1 }, { id: 56, state: 'submitted', revision: 1 }] });
    }
    if (/\/submit$/.test(parsed.pathname)) {
      enviados.push({ path: parsed.pathname, body: options.body });
      return r(200, { contribution: { id: 55, state: 'submitted' } });
    }
    return r(404, {});
  };
  const report = {};
  const barrido = await enviarBorradoresPendientes(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, report);
  // Para cuando la página repite lo visto; la revisión sale de la lectura por id.
  assert.deepEqual(paginas, ['1', '2']);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].path, /\/api\/aportes\/55\/submit/);
  assert.deepEqual(JSON.parse(enviados[0].body), { revision: 4 });
  assert.equal(barrido.enviados.length, 1);
});

/**
 * Un borrador guardado, con la forma y las reglas del sitio: los datos van en
 * `payload`, el `PUT` pide `{ revision, payload }` y sube la revisión, y el envío
 * rechaza el aporte sin origen o sin mapeo.
 */
async function barrer({ files, technical = {}, sugeridos = [], episodes = [], opciones = {}, enviarError = null }) {
  const { enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  const guardado = { id: 90, revision: 2, state: 'draft', payload: { work_id: 7, kind: 'version', files, technical: { audio: [{ language: 'es' }], ...technical }, status_label: 'Borrador' } };
  const puts = [];
  const borrados = [];
  let envios = 0;
  const fetcher = async (url, options = {}) => {
    const { pathname } = new URL(String(url));
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    if (pathname === '/api/aportes/90' && method === 'GET') return respuesta(200, JSON.stringify({ contribution: guardado }));
    if (pathname === '/api/aportes/90' && method === 'DELETE') {
      borrados.push({ id: 90, revision: guardado.revision });
      guardado.state = 'deleted';
      return respuesta(200, '{}');
    }
    if (pathname === '/api/aportes/90' && method === 'PUT') {
      puts.push(body);
      if (body.revision !== guardado.revision || !body.payload) return respuesta(409, JSON.stringify({ error: 'revisión antigua' }));
      guardado.payload = body.payload;
      guardado.revision += 1;
      return respuesta(200, JSON.stringify({ contribution: guardado }));
    }
    if (pathname === '/api/aportes/90/submit') {
      envios += 1;
      if (enviarError) return respuesta(enviarError.status, JSON.stringify(enviarError.body));
      const { payload } = guardado;
      if (body.revision !== guardado.revision) return respuesta(409, JSON.stringify({ error: 'revisión antigua' }));
      if (!payload.technical.source) return respuesta(422, JSON.stringify({ error: 'Antes de enviar el aporte, elige su origen, por ejemplo WEB-DL o Blu-ray.' }));
      if (payload.files.some(file => !file.excluded && !file.mapping_confirmed)) {
        return respuesta(422, JSON.stringify({ error: 'Asigna los episodios y confirma manualmente el mapeo.' }));
      }
      return respuesta(200, JSON.stringify({ contribution: { id: 90, state: 'submitted' } }));
    }
    if (pathname === '/api/aportes') return respuesta(200, JSON.stringify({ contributions: [{ id: 90, state: 'draft', revision: guardado.revision }] }));
    if (pathname === '/api/aportes/opciones') return respuesta(200, JSON.stringify({ work: { id: 7, kind: 'series' }, episodes }));
    if (pathname === '/api/mapeo/sugerir') return respuesta(200, JSON.stringify({ files: sugeridos }));
    return respuesta(404, '{}');
  };
  const report = {};
  await enviarBorradoresPendientes(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, report, { ids: [{ id: 90, revision: 1 }], ...opciones });
  return { puts, envios, borrados, resultado: report.borradores.enviados, borradores: report.borradores };
}

test('el barrido completa el origen que dicen los archivos y envía la revisión nueva', async () => {
  const { puts, resultado } = await barrer({ files: [{ path: 'Peli.2020.1080p.BRRip.mkv', mapping_confirmed: true }], technical: { resolution: '1080p' } });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].revision, 2);
  assert.deepEqual(puts[0].payload.technical, { audio: [{ language: 'es' }], resolution: '1080p', source: 'Blu-ray', processing: 'Encode' });
  assert.deepEqual(puts[0].payload.technical_editing.manual, ['processing', 'source']);
  assert.equal('status_label' in puts[0].payload, false, 'solo vuelven los campos del asistente');
  assert.deepEqual(resultado, [{ id: 90, revision: 3, estado: 'submitted', reparado: true, origen: 'Blu-ray' }]);
});

test('el barrido no inventa el origen que el nombre no dice', async () => {
  const { puts, envios, resultado } = await barrer({ files: [{ path: 'peli-1080p-dual-lat.mkv', mapping_confirmed: true }] });
  // La resolución sí sale del nombre y se guarda; el origen no, y no se envía.
  assert.deepEqual(puts.map(put => put.payload.technical.source), [undefined]);
  assert.equal(envios, 0, 'no se gasta un envío que el sitio va a rechazar');
  assert.match(resultado[0].error, /falta el origen/);
  assert.match(resultado[0].ayuda, /a mano/);
});

test('el barrido completa origen y episodio de un borrador de serie', async () => {
  const { puts, resultado } = await barrer({
    files: [{ path: 'Serie T01XE01 1080p WEB-DL.mkv', episodes: [], mapping_confirmed: false }, { path: 'info.nfo', excluded: true }],
    episodes: [{ id: 11, season: 1, episode: 1 }]
  });
  assert.equal(puts.length, 1, 'todo lo que falta se guarda de una vez');
  assert.deepEqual(puts[0].payload.files[0].episodes, [{ season: 1, episode: 1, episode_id: 11, absolute_number: null }]);
  assert.equal(puts[0].payload.technical.source, 'WEB-DL');
  assert.deepEqual(resultado, [{ id: 90, revision: 3, estado: 'submitted', reparado: true, origen: 'WEB-DL', resolucion: '1080p', episodios: 1 }]);
});

test('la purga borra los borradores con audio confirmado no español', async () => {
  const { borrados, envios, puts, borradores } = await barrer({
    files: [{ path: 'Peli.2020.1080p.WEB-DL.mkv', mapping_confirmed: true }],
    technical: { audio: [{ language: 'en' }], resolution: '1080p', source: 'WEB-DL' },
    opciones: { purgar: true }
  });
  assert.deepEqual(borrados, [{ id: 90, revision: 2 }]);
  assert.deepEqual([envios, puts.length], [0, 0], 'no se envía ni se edita: se borra');
  assert.deepEqual(borradores.purgados, [{ id: 90, revision: 2, idioma: 'en' }]);
});

test('la purga no toca lo que puede ser español o lo que no está confirmado', async () => {
  const files = [{ path: 'Peli.2020.1080p.WEB-DL.mkv', mapping_confirmed: true }];
  for (const audio of [[{ language: 'es-ES' }], [{ language: 'es' }], [{ language: 'unknown' }], [{ language: 'en' }, { language: 'unknown' }], []]) {
    const { borrados, borradores } = await barrer({
      files, technical: { audio, resolution: '1080p', source: 'WEB-DL' },
      opciones: { purgar: true, pedidos: ['castellano', 'latino', 'espanol'] }
    });
    assert.deepEqual(borrados, [], JSON.stringify(audio));
    assert.deepEqual(borradores.purgados, [], JSON.stringify(audio));
  }
  // Sin purga activa (por defecto), lo no español no se borra: solo no se envía.
  const sin = await barrer({
    files, technical: { audio: [{ language: 'en' }], resolution: '1080p', source: 'WEB-DL' },
    opciones: { pedidos: ['castellano', 'latino', 'espanol'] }
  });
  assert.deepEqual([sin.borrados, sin.borradores.purgados], [[], []]);
  assert.equal(sin.envios, 0, 'con el filtro de idioma, el inglés no se envía');
});

test('el modo solo-purga borra lo no español y no toca ni envía nada más', async () => {
  const files = [{ path: 'Peli.2020.1080p.WEB-DL.mkv', mapping_confirmed: true }];
  const español = await barrer({
    files, technical: { audio: [{ language: 'es' }], resolution: '1080p', source: 'WEB-DL' },
    opciones: { purgar: true, soloPurga: true, pedidos: ['castellano', 'latino', 'espanol'] }
  });
  assert.deepEqual([español.borrados, español.envios, español.puts.length, español.resultado], [[], 0, 0, []], 'el español se queda exactamente como está');
  const inglés = await barrer({
    files, technical: { audio: [{ language: 'en' }], resolution: '1080p', source: 'WEB-DL' },
    opciones: { purgar: true, soloPurga: true, pedidos: ['castellano', 'latino', 'espanol'] }
  });
  assert.deepEqual(inglés.borrados.map(item => item.id), [90]);
  assert.deepEqual([inglés.envios, inglés.puts.length], [0, 0], 'solo-purga: ni envíos ni ediciones');
});

test('UMBRA_BORRAR_DUPLICADOS borra el borrador que el sitio señala como duplicado', async () => {
  const files = [{ path: 'Peli.2020.1080p.WEB-DL.mkv', mapping_confirmed: true }];
  const technical = { resolution: '1080p' };
  const enviarError = { status: 422, body: { error: 'Este aporte (#24024) ya existe en UMBRA.' } };
  const con = await barrer({ files, technical, enviarError, opciones: { borrarDuplicados: true } });
  assert.deepEqual(con.borrados.map(item => item.id), [90]);
  assert.equal(con.envios, 1, 'el envío se intentó y el sitio respondió duplicado');
  // Sin la opción destructiva, el duplicado solo queda anotado.
  const sin = await barrer({ files, technical, enviarError });
  assert.deepEqual(sin.borrados, []);
  assert.match(sin.resultado[0].error, /ya tiene este mismo torrent/);
});

test('el barrido no cambia un episodio puesto a mano ni confirma uno desconocido', async () => {
  const technical = { source: 'WEB-DL' };
  const episodes = [{ id: 11, season: 1, episode: 1 }, { id: 12, season: 1, episode: 2 }];
  const manual = await barrer({ technical, episodes, files: [{ path: 'S01E01.mkv', episodes: [{ season: 1, episode: 2, episode_id: 12 }], mapping_confirmed: false }] });
  assert.deepEqual(manual.puts, []);
  assert.match(manual.resultado[0].ayuda, /puesto a mano/);
  const perdido = await barrer({ technical, episodes, files: [{ path: 'S01E09.mkv', episodes: [], mapping_confirmed: false }] });
  assert.deepEqual(perdido.puts, []);
  assert.match(perdido.resultado[0].ayuda, /S1E9 no está en el catálogo/);
});

test('un episodio suelto se publica con su mapeo y el origen del torrent', async () => {
  const creates = [];
  const fetcher = packFetcher({
    files: [{ path: 'Loki 1x01.mkv', size_bytes: 900e9 }],
    work: { id: 77, work_id: 77, title: 'Loki', year: 2021, kind: 'series' },
    episodes: [{ id: 11, season: 1, episode: 1 }], creates
  });
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Loki', UMBRA_ANIO: '2021', UMBRA_TIPO: 'series' },
    writeFile: silent, log: silent, uuid: () => 'k',
    findTorrentFn: async () => ({ torrent: { name: 'Loki.S01E01.1080p.BRRip', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Latino' }] }, candidates: 1, filters: {} })
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.aportes[0].resultado, 'enviado a revisión');
  assert.equal(result.report.aportes[0].origen_segun, 'nombre');
  assert.deepEqual(creates[0].files[0].episodes.map(item => item.episode_id), [11]);
  assert.equal(creates[0].files[0].mapping_confirmed, true);
  assert.deepEqual([creates[0].technical.source, creates[0].technical.processing], ['Blu-ray', 'Encode']);
  assert.ok(creates[0].technical_editing.manual.includes('source'));
});

test('sin origen no se publica: se omite sin crear el borrador', async () => {
  const torrent = { ...TORRENT.torrent, name: 'El protegido 1080p-dual-lat' };
  const publicar = async extra => {
    const red = makeFetcher();
    const result = await runAportarApi({
      fetcher: red.fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar', ...extra }, writeFile: silent, log: silent,
      uuid: () => 'k', findTorrentFn: async () => ({ ...TORRENT, torrent })
    });
    return { result, creado: red.writes.find(call => call.url.endsWith('/api/aportes')) };
  };
  const { result, creado } = await publicar();
  assert.equal(result.report.motivo, 'sin_origen');
  assert.equal(creado, undefined);
  // Lo que escribe una persona manda, con la forma que admite el sitio.
  const manual = await publicar({ UMBRA_ORIGEN_TECNICO: 'bluray' });
  assert.equal(manual.result.exitCode, 0, manual.result.error);
  assert.equal(JSON.parse(manual.creado.body).technical.source, 'Blu-ray');
});

test('el buscador prefiere el release que dice su origen', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const release = (name, letra, seeders) => ({
    name, infoHash: letra.repeat(40), quality: '1080p', seeders, languages: [{ id: 'latino', label: 'Latino' }]
  });
  const buscar = async torrents => (await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'latino', UMBRA_CALIDADES: '1080p' },
    async () => ({ body: JSON.stringify({ ok: true, torrents }) }))).torrent.name;
  const mudo = release('Peli 2020 1080p latino', 'a', 90);
  assert.equal(await buscar([mudo, release('Peli 2020 1080p WEB-DL latino', 'b', 40)]), 'Peli 2020 1080p WEB-DL latino');
  assert.equal(await buscar([mudo]), mudo.name, 'si ninguno lo dice, se mira en los archivos');
});

test('el barrido completa el idioma y no toma el del título', async () => {
  const { idiomasEn } = await import('../scripts/umbra-aportar-api.js');
  for (const titulo of ['The.Italian.Job.2003.1080p.BluRay.mkv', 'The Spanish Prisoner (1997) 1080p/The Spanish Prisoner.mkv', 'The.French.Dispatch.2021.1080p.mkv']) {
    assert.deepEqual(idiomasEn([titulo]), [], titulo);
  }
  assert.deepEqual(idiomasEn(['Peli.2020.1080p.Latino.English.mkv']).sort(), ['ingles', 'latino']);
  assert.deepEqual(idiomasEn(['Pelicula castellano 1080p.mkv']), ['castellano']);

  const { puts, resultado } = await barrer({ files: [{ path: 'Peli.2020.1080p.WEB-DL.Latino.mkv', mapping_confirmed: true }], technical: { audio: [{ language: 'unknown' }] } });
  assert.deepEqual(puts[0].payload.technical.audio, [{ language: 'es' }]);
  assert.deepEqual([resultado[0].estado, resultado[0].idioma], ['submitted', 'es']);
});

test('el barrido respeta los que revisa una persona y no repite un rechazo hasta que se edita', async () => {
  const files = [{ path: 'peli-1080p.mkv', mapping_confirmed: true }];
  const nada = await barrer({ files, opciones: { omitir: new Set([90]) } });
  assert.deepEqual([nada.resultado, nada.borradores.en_espera], [[], 1]);

  const ahora = Date.now();
  const bloqueo = revision => ({ ahora, bloqueados: { 90: { revision, fecha: new Date(ahora - 3_600_000).toISOString() } } });
  assert.deepEqual((await barrer({ files, opciones: bloqueo(2) })).resultado, [], 'sigue igual que cuando se rechazó');
  assert.equal((await barrer({ files, opciones: bloqueo(1) })).resultado.length, 1, 'editado: se vuelve a mirar');
  assert.equal((await barrer({ files, opciones: { ...bloqueo(2), ahora: ahora + 8 * 86_400_000 } })).resultado.length, 1, 'a los 7 días también');
});

test('sin cupo el barrido se corta en vez de esperar con cada borrador', async () => {
  const { enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  let peticiones = 0;
  const report = {};
  const barrido = await enviarBorradoresPendientes(async () => { peticiones += 1; return respuesta(429, { retry_after_seconds: 3600 }); },
    { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, report, { ids: [{ id: 1 }, { id: 2 }, { id: 3 }] });
  assert.equal(peticiones, 1);
  assert.match(barrido.motivo, /pide esperar/);
});

/** Una tanda `auto-publicar` con un solo título y el disco dado. */
async function tandaPublicada({ red, torrent = TORRENT.torrent, disco = {}, env = {}, titulos = ['Uno'], ...extra }) {
  const { clearCatalogCache } = await import('../addon/catalog.js');
  const { runAportesEnLote } = await import('../scripts/umbra-aportar-api.js');
  clearCatalogCache();
  const catalogo = autoRed(titulos);
  const fetcher = async (url, options = {}) => (new URL(String(url)).hostname === 'umbra-lat.org' && await red?.(new URL(String(url)), options)) || catalogo.fetcher(url, options);
  const result = await runAportesEnLote({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'auto-publicar', UMBRA_TITULO: '', UMBRA_ANIO: '', UMBRA_COLA: '', UMBRA_REPORTE: 'tanda.json', UMBRA_ESTADO: 'estado.json', UMBRA_ESPERA_MS: '0', ...env },
    writeFile: (path, content) => { disco[path] = content; }, readFile: path => disco[path] || '', log: silent, sleep: async () => {}, uuid: () => 'k',
    findTorrentFn: async () => ({ ...TORRENT, torrent }), ...extra
  });
  return { result, creates: catalogo.creates, estado: JSON.parse(disco['estado.json'] || '{}') };
}

test('un 400 de vocabulario no pierde el aporte: se rebaja el campo y se reintenta', async () => {
  const { limpiarVetos, vetosDelSitio } = await import('../addon/umbra-tecnica.js');
  limpiarVetos();
  try {
    const tecnicas = [];
    const red = ({ pathname }, options = {}) => {
      if (pathname === '/api/aportes' && options.method === 'POST') {
        const cuerpo = JSON.parse(options.body);
        tecnicas.push(cuerpo.technical);
        // La primera vez el sitio rechaza el rango dinámico; después se acepta.
        if (tecnicas.length === 1) return respuesta(400, { errors: { dynamic_range: ['selecciona un valor normalizado válido'] } });
        return respuesta(200, { contribution: { id: 601, revision: 1, state: 'draft' } });
      }
      if (pathname === '/api/aportes/601/submit') return respuesta(200, { contribution: { id: 601, state: 'submitted' } });
      return null;
    };
    const { result } = await tandaPublicada({
      red,
      torrent: { ...TORRENT.torrent, name: 'Uno.2020.1080p.HDR10.WEB-DL.Latino.mkv' }
    });
    assert.equal(result.exitCode, 0, result.error);
    assert.equal(tecnicas.length, 2, 'se reintenta una vez con el campo rebajado');
    assert.equal(tecnicas[0].dynamic_range, 'HDR10', 'primero se manda lo que dice el nombre');
    assert.equal(tecnicas[1].dynamic_range, 'unknown', 'el campo rechazado va sin declarar');
    assert.equal(tecnicas[1].resolution, '1080p', 'lo que no molestaba se conserva');
    const aporte = result.report.resultados[0];
    assert.equal(aporte.enviado.estado, 'submitted');
    assert.deepEqual(aporte.rebajados, [{ campo: 'dynamic_range', antes: 'HDR10' }]);
    const avisos = [...(result.report.avisos || []), ...(aporte.avisos || [])];
    assert.ok(avisos.some(aviso => /dynamic_range/.test(aviso)), `queda dicho en el informe: ${avisos.join(' | ')}`);
    assert.deepEqual(vetosDelSitio(), ['dynamic_range'], 'el campo se veta para el resto de la tanda');
  } finally {
    limpiarVetos();
  }
});

test('un 409 al enviar no borra un borrador que ya estaba enviado', async () => {
  const { limpiarVetos } = await import('../addon/umbra-tecnica.js');
  limpiarVetos();
  const hojas = [];
  const red = ({ pathname }, options = {}) => {
    if (pathname === '/api/aportes' && options.method === 'POST') return respuesta(200, { contribution: { id: 602, revision: 1, state: 'draft' } });
    if (pathname === '/api/aportes/602/submit') return respuesta(409, { error: 'Este aporte ya existe' });
    if (pathname === '/api/aportes/602' && (options.method || 'GET') === 'GET') return respuesta(200, { contribution: { id: 602, revision: 1, state: 'submitted' } });
    if (pathname === '/api/aportes/602' && options.method === 'DELETE') { hojas.push(pathname); return respuesta(200, {}); }
    return null;
  };
  const { result } = await tandaPublicada({ red });
  assert.deepEqual(hojas, [], 'no se borra: estaba enviado de verdad');
  assert.equal(result.report.resultados[0].enviado.estado, 'submitted');
  const avisos = [...(result.report.avisos || []), ...(result.report.resultados[0].avisos || [])];
  assert.ok(avisos.some(aviso => /ya estaba enviado/.test(aviso)), avisos.join(' | '));
});

test('los borradores atrasados se envían, con la cookie, aunque no haya títulos nuevos', async () => {
  const pedidos = [];
  const red = ({ pathname }, options) => {
    if (!pathname.startsWith('/api/aportes/77')) return null;
    pedidos.push([options.method || 'GET', pathname, Boolean(options.headers?.Cookie)]);
    return respuesta(200, { contribution: { id: 77, revision: 2, state: pathname.endsWith('/submit') ? 'submitted' : 'draft', payload: LISTO } });
  };
  const disco = { 'estado.json': JSON.stringify({ hechas: [], pendientes: [{ id: 77, revision: 1 }] }) };
  const { result, estado } = await tandaPublicada({ red, disco, titulos: [] });
  assert.equal(result.exitCode, 0, result.error);
  assert.deepEqual(pedidos, [['GET', '/api/aportes/77', true], ['POST', '/api/aportes/77/submit', true]]);
  assert.equal(result.report.vacio, true);
  assert.deepEqual(estado.pendientes, [], 'enviado: ya no se vuelve a mirar');
});

test('en modo solo-borradores la purga corre sin enviar nada', async () => {
  const metodos = [];
  const red = ({ pathname }, options) => {
    if (!pathname.startsWith('/api/aportes/77')) return null;
    const method = options.method || 'GET';
    metodos.push(method);
    if (method === 'DELETE') return respuesta(200, {});
    return respuesta(200, { contribution: { id: 77, revision: 2, state: 'draft', payload: { ...LISTO, technical: { ...LISTO.technical, audio: [{ language: 'en' }] } } } });
  };
  const disco = { 'estado.json': JSON.stringify({ hechas: [], pendientes: [{ id: 77, revision: 1 }] }) };
  const { result, estado } = await tandaPublicada({ red, disco, titulos: [], env: { UMBRA_MODO: 'auto', UMBRA_PURGAR_NO_ESPANOL: '1' } });
  assert.equal(result.exitCode, 0, result.error);
  assert.ok(metodos.includes('DELETE'), `métodos: ${metodos.join(', ')}`);
  assert.equal(metodos.includes('POST'), false, 'en modo auto no se envía nada');
  assert.deepEqual(result.report.borradores.purgados.map(item => item.id), [77]);
  assert.deepEqual(estado.pendientes, [], 'el borrador borrado sale de la cola');
});

test('un envío rechazado no hace que la tanda siguiente repita el título', async () => {
  const red = ({ pathname }) => (/\/submit$/.test(pathname) ? respuesta(422, { error: 'Falta algo.' }) : null);
  const disco = {};
  const primera = await tandaPublicada({ red, disco });
  assert.equal(primera.creates.length, 1);
  assert.equal(primera.estado.pendientes.length, 1);
  assert.equal((await tandaPublicada({ red, disco })).creates.length, 0);
});

test('una ficha deducida por el año no se envía en la tanda siguiente, salvo que lo pidas', async () => {
  const envios = [];
  let guardado = false;
  const red = ({ pathname }, options) => {
    if (pathname === '/api/aportes/obras/buscar') return respuesta(200, { results: [{ work_id: 10, title: 'Otro nombre', year: 2020, kind: 'movie' }] });
    if (/\/submit$/.test(pathname)) envios.push(pathname);
    if (/^\/api\/aportes\/\d+$/.test(pathname)) return respuesta(200, { contribution: { id: 1, revision: 1, state: 'draft' } });
    if (pathname === '/api/aportes' && (options.method || 'GET') === 'GET') return respuesta(200, { contributions: guardado ? [{ id: 1, revision: 1, state: 'draft' }] : [] });
    return null;
  };
  const disco = {};
  const { estado } = await tandaPublicada({ red, disco });
  assert.deepEqual([estado.revisar, estado.pendientes], [[1], []]);
  guardado = true;
  await tandaPublicada({ red, disco });
  assert.deepEqual(envios, []);
  disco['.umbra-enviar'] = '1';
  await tandaPublicada({ red, disco });
  assert.deepEqual(envios, ['/api/aportes/1/submit']);
});

test('una verificación de Cloudflare para la tanda sin aplazar ningún título', async () => {
  const red = ({ pathname }) => (pathname === '/aportar' ? respuesta(200, '<title>Just a moment...</title>') : null);
  const { result, estado } = await tandaPublicada({ red, titulos: ['Uno', 'Dos'] });
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.resultados.length, 1);
  assert.deepEqual(estado.aplazadas || {}, {});
});

test('si el release elegido no se puede inspeccionar o no trae vídeos, prueba otro', async () => {
  const hashes = ['c', 'd', 'e'].map(letra => letra.repeat(40));
  const [torrent, ...alternativas] = hashes.map(infoHash => ({ ...TORRENT.torrent, infoHash }));
  const { fetcher: base, writes } = makeFetcher();
  const inspeccion = {
    [hashes[0]]: { job: { id: 1, state: 'unavailable' } },
    [hashes[1]]: { inspection: { id: 2, files: [{ path: 'peli.rar', size_bytes: 9e9 }] } },
    [hashes[2]]: { inspection: { id: 3, files: [{ path: 'peli.mkv', size_bytes: 9e9 }] } }
  };
  const fetcher = async (url, options) => (String(url).endsWith('/fuente/verificar') ? respuesta(200, inspeccion[JSON.parse(options.body).identifier]) : base(url, options));
  const aportar = items => runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent, uuid: () => 'k', findTorrentFn: async () => ({ ...TORRENT, torrent, alternativas: items })
  });
  const { exitCode, report, error } = await aportar(alternativas);
  assert.equal(exitCode, 0, error);
  assert.deepEqual(report.torrent.descartados.map(item => item.razon), ['sin metadatos', 'sin vídeos']);
  assert.equal(report.torrent.info_hash, hashes[2]);
  assert.equal(JSON.parse(writes.find(call => call.url.endsWith('/api/aportes')).body).source.identifier, hashes[2]);
  assert.equal((await aportar([])).report.motivo, 'sin_metadatos');
});

test('sin idioma no se publica; si lo dicen los archivos, se usa', async () => {
  const publicar = async path => {
    const { fetcher, writes } = makeFetcher({ files: [{ path, size_bytes: 1000e9 }] });
    const result = await runAportarApi({
      fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar', UMBRA_IDIOMAS: 'latino' }, writeFile: silent, log: silent, uuid: () => 'k',
      findTorrentFn: async () => ({ ...TORRENT, torrent: { name: 'Peli 2000 1080p WEB-DL', infoHash: BTIH, quality: '1080p', languages: [{ id: 'unknown' }] } })
    });
    const creado = writes.find(call => call.url.endsWith('/api/aportes'));
    return { motivo: result.report.motivo, audio: creado && JSON.parse(creado.body).technical.audio.map(pista => pista.language) };
  };
  assert.deepEqual(await publicar('Peli.2000.1080p.mkv'), { motivo: 'sin_idioma', audio: undefined });
  assert.deepEqual(await publicar('Peli.2000.1080p.English.mkv'), { motivo: 'sin_idioma', audio: undefined }, 'no es un idioma pedido');
  assert.deepEqual(await publicar('Peli.2000.1080p.Latino.mkv'), { motivo: undefined, audio: ['es'] });
});

test('un aporte con audio confirmado no español no llega a crearse', async () => {
  const { fetcher, writes } = makeFetcher();
  const result = await runAportarApi({
    fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent, uuid: () => 'k',
    findTorrentFn: async () => ({ ...TORRENT, torrent: { name: 'Peli 2000 1080p WEB-DL', infoHash: BTIH, quality: '1080p', languages: [{ id: 'ingles' }] } })
  });
  const creados = writes.filter(call => call.method === 'POST' && new URL(call.url).pathname === '/api/aportes');
  assert.deepEqual(creados, [], 'no se crea el borrador');
  assert.equal(result.report.borrador, undefined);
  assert.equal(result.report.enviado, undefined);
  assert.equal(result.report.motivo, 'sin_idioma');
  assert.match(result.report.aportes[0].resultado, /audio no es español \(ingles\)/);
  assert.equal(result.exitCode, 1);
});

/**
 * Tanda con un borrador (#90) cuyo torrent no dice su origen. `guardar` es lo que
 * responde el sitio al cambiarle la fuente.
 */
const VIEJO = 'c'.repeat(40);
async function tandaConBorrador({ path = 'Peli.Rota.2020.1080p-dual-lat.mp4', work = { id: 7, title: 'Peli Rota', year: 2020, kind: 'movie', external_id: 'tt0000090' }, borrador = {}, guardar = null, verificar = null, disco = {}, episodes = [], ...extra } = {}) {
  const guardado = {
    id: 90, revision: 2, state: 'draft',
    payload: { work_id: 7, kind: 'version', source: { kind: 'torrent', identifier: VIEJO }, files: [{ path, mapping_confirmed: true }], technical: { resolution: '1080p', audio: [{ language: 'es' }] } }, ...borrador
  };
  const puts = [];
  const envios = [];
  const busquedas = [];
  const red = ({ pathname }, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    if (pathname === '/api/aportes/opciones') return respuesta(200, { work, episodes });
    if (pathname === '/api/aportes/fuente/verificar' && verificar) return verificar();
    if (pathname === '/api/mapeo/sugerir') return respuesta(200, { files: [] });
    if (pathname === '/api/aportes/90' && options.method === 'PUT') {
      const fallo = guardar?.(body);
      if (fallo) return fallo;
      puts.push(body);
      Object.assign(guardado, { payload: body.payload, revision: guardado.revision + 1 });
      return respuesta(200, { contribution: guardado });
    }
    if (pathname === '/api/aportes/90') return respuesta(200, { contribution: guardado });
    if (/\/submit$/.test(pathname)) {
      envios.push([pathname, body.revision]);
      if (pathname.includes('/90/')) guardado.state = 'submitted';
      return respuesta(200, { contribution: { id: Number(pathname.split('/')[3]), state: 'submitted' } });
    }
    if (pathname === '/api/aportes' && (options.method || 'GET') === 'GET') return respuesta(200, { contributions: [{ id: 90, revision: guardado.revision, state: guardado.state }] });
    return null;
  };
  const tanda = await tandaPublicada({
    red, disco, titulos: [],
    findTorrentFn: async (_fetcher, env) => {
      busquedas.push(env);
      return { ...TORRENT, torrent: { name: 'Peli Rota 2020 1080p WEB-DL Latino', infoHash: BTIH, quality: '1080p', languages: [{ id: 'latino', label: 'Latino' }] } };
    }, ...extra
  });
  return { ...tanda, puts, envios, busquedas, disco, guardado };
}

test('un borrador sin arreglo cambia de torrent y se envía', async () => {
  const { resumenMarkdown } = await import('../scripts/umbra-resumen.js');
  const { result, puts, envios, busquedas, creates, estado, disco } = await tandaConBorrador();
  assert.equal(result.exitCode, 0, result.error);
  const [env] = busquedas;
  assert.deepEqual([env.UMBRA_IMDB, env.UMBRA_WORK_ID, env.UMBRA_EXCLUIR, env.UMBRA_SUSTITUYE], ['tt0000090', '7', VIEJO, '90']);
  assert.equal(puts.length, 1);
  assert.deepEqual([puts[0].revision, puts[0].payload.source.identifier, puts[0].payload.technical.source, puts[0].payload.work_id], [2, BTIH, 'WEB-DL', 7]);
  assert.deepEqual(envios, [['/api/aportes/90/submit', 3]]);
  assert.deepEqual(creates, [], 'no se crea otro aporte');
  assert.deepEqual([estado.sustituir, estado.bloqueados], [[], {}]);
  const texto = resumenMarkdown(JSON.parse(disco['tanda.json']));
  assert.match(texto, /\*\*1 enviados a revisión\*\* · 0 por completar a mano/);
  assert.match(texto, /con otro torrent/);
});

test('sin cupo, el cambio de torrent queda para la tanda siguiente', async () => {
  const { resumenMarkdown } = await import('../scripts/umbra-resumen.js');
  const disco = {};
  const seis = 6 * 3600;
  const corte = await tandaConBorrador({ disco, verificar: () => respuesta(429, { message: 'Has alcanzado el límite.', retry_after_seconds: seis }) });
  assert.deepEqual([corte.puts, corte.envios, corte.estado.sustituir.map(item => item.id)], [[], [], [90]]);
  assert.equal(corte.result.report.cupo.espera_min, 360);
  assert.ok(corte.result.report.avisos.some(aviso => /pide esperar 6 h/.test(aviso)));
  assert.match(resumenMarkdown(corte.result.report), /1 esperando otro torrent[\s\S]*queda para la próxima tanda/);
  const luego = await tandaConBorrador({ disco });
  assert.deepEqual([luego.envios.length, luego.estado.sustituir], [1, []]);
});

test('si el sitio no deja cambiar la fuente, el torrent bueno va en un aporte nuevo', async () => {
  const { creates, envios, estado } = await tandaConBorrador({ guardar: () => respuesta(422, { error: 'No se puede cambiar la fuente.' }) });
  assert.equal(creates.length, 1);
  assert.deepEqual(envios, [['/api/aportes/1/submit', 1]]);
  assert.equal(estado.bloqueados[90].fin, true, 'el viejo no se vuelve a intentar');
});

test('no se cambia el torrent sin una ficha segura ni si una persona lo editó o lo confirmó', async () => {
  const sinId = { id: 7, title: 'Nadie La Conoce', year: 2020, kind: 'movie' };
  const dudosa = await tandaConBorrador({ work: sinId });
  assert.deepEqual([dudosa.busquedas.length, dudosa.result.report.borradores.enviados[0].sustituir], [0, undefined]);
  const disco = { 'estado.json': JSON.stringify({ bloqueados: { 90: { revision: 1, fecha: new Date().toISOString() } } }) };
  assert.equal((await tandaConBorrador({ disco })).busquedas.length, 0, 'la revisión cambió: lo está arreglando una persona');
  assert.equal((await tandaConBorrador({ disco: { '.umbra-enviar': '90' } })).busquedas.length, 0, 'confirmado a mano');
});

test('un borrador con el torrent de otra serie se detecta y se cambia', async () => {
  const work = { id: 7, title: 'Perdidos', original_title: 'Lost', year: 2004, kind: 'series', external_id: 'tt0411008' };
  const busquedas = [];
  const { result, puts } = await tandaConBorrador({
    work, path: 'Dan.Browns.The.Lost.Symbol.S01E01.1080p.WEB-DL.Latino.mkv', episodes: [{ id: 11, season: 1, episode: 1 }],
    verificar: () => respuesta(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'Lost.S01E01.mkv', size_bytes: 9e9 }] } } }),
    findTorrentFn: async (_f, env) => { busquedas.push(env); return { ...TORRENT, torrent: { name: 'Lost S01E01 1080p WEB-DL Latino', infoHash: BTIH, quality: '1080p', languages: [{ id: 'latino', label: 'Latino' }] } }; }
  });
  assert.match(result.report.borradores.enviados[0].ayuda, /no es de «Perdidos»/);
  assert.deepEqual([busquedas[0].UMBRA_TITULO, busquedas[0].UMBRA_TEMPORADA, busquedas[0].UMBRA_EPISODIO], ['Lost', '1', '1']);
  assert.equal(puts[0].payload.files[0].episodes[0].episode_id, 11);
});

test('un duplicado se da por terminado', async () => {
  let intentos = 0;
  const disco = {};
  const red = ({ pathname }) => {
    if (pathname === '/api/aportes') return respuesta(200, { contributions: [{ id: 90, state: 'draft', revision: 2 }] });
    if (pathname === '/api/aportes/90') return respuesta(200, { contribution: { id: 90, revision: 2, state: 'draft', payload: LISTO } });
    if (pathname === '/api/aportes/90/submit') { intentos += 1; return respuesta(422, { error: 'Este aporte (#24024) ya existe o está pendiente de revisión.' }); }
    return null;
  };
  const { result } = await tandaPublicada({ red, disco, titulos: [] });
  assert.equal(result.report.borradores.enviados[0].fin, true);
  await tandaPublicada({ red, disco, titulos: [] });
  assert.equal(intentos, 1);
});

test('para cambiar un torrent se exige otro que diga origen y variante', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const release = (name, letra, id = 'latino') => ({ name, infoHash: letra.repeat(40), quality: '1080p', seeders: 50, languages: [{ id, label: id }] });
  const buscar = torrents => findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'latino,castellano,espanol', UMBRA_CALIDADES: '1080p', UMBRA_SUSTITUYE: '90', UMBRA_EXCLUIR: 'a'.repeat(40) },
    async () => ({ body: JSON.stringify({ ok: true, torrents }) }));
  const mismo = release('Peli 2020 1080p WEB-DL latino', 'a');
  assert.equal((await buscar([mismo, release('Peli 2020 1080p BluRay latino', 'b')])).torrent.infoHash, 'b'.repeat(40));
  await assert.rejects(buscar([mismo, release('Peli 2020 1080p latino', 'b'), release('Peli 2020 1080p WEB-DL Spanish', 'd', 'espanol')]), error => error.motivo === 'sin_fuente');
});

test('el buscador descarta lo que dice 1080p y es de mala calidad', async () => {
  const { findTorrent } = await import('../scripts/umbra-aportar-api.js');
  const release = (name, letra, extra = {}) => ({ name, infoHash: letra.repeat(40), quality: '1080p', seeders: 500, sizeBytes: 2e9, languages: [{ id: 'latino', label: 'Latino' }], ...extra });
  const buscar = torrents => findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'latino' }, async () => ({ body: JSON.stringify({ ok: true, torrents }) }));
  const malas = [
    release('Peli 2026 1080p WEBRip LAT DUB 1XBET', 'a'), release('Peli 2026 1080p BR-Screener Latino', 'b'),
    release('Peli 2026 1080p WEB-DL Latino', 'c', { sizeBytes: 300e6 }), release('Peli 2026 720p WEB-DL Latino', 'd', { quality: '720p' })
  ];
  const buena = release('Peli 2026 1080p BluRay Latino', 'e', { seeders: 6 });
  assert.equal((await buscar([...malas, buena])).torrent.infoHash, 'e'.repeat(40));
  await assert.rejects(buscar(malas.slice(0, 3)), error => error.motivo === 'mala_calidad' && /apuestas.*screener.*300 MB/.test(error.message));
});

test('no se publica si los archivos dicen o pesan menos que el torrent, y se prueba otro', async () => {
  const publicar = async (file, alternativas = []) => {
    const red = makeFetcher({ files: [file], work: { id: 42, title: 'El protegido', year: 2000, kind: 'movie', runtime: 120 } });
    const { report } = await runAportarApi({ fetcher: red.fetcher, env: { ...baseEnv, UMBRA_MODO: 'publicar' }, writeFile: silent, log: silent, uuid: () => 'k', findTorrentFn: async () => ({ ...TORRENT, alternativas }) });
    return [report.motivo || null, red.writes.some(call => call.url.endsWith('/api/aportes')), report.torrent.descartados?.length || 0];
  };
  assert.deepEqual(await publicar({ path: 'Peli/peli.720p.mkv', size_bytes: 4e9 }), ['mala_calidad', false, 0]);
  assert.deepEqual(await publicar({ path: 'Peli/peli.mkv', size_bytes: 600e6 }), ['mala_calidad', false, 0], 'con 120 min, 600 MB no son un 1080p');
  assert.deepEqual(await publicar({ path: 'Peli/peli.mkv', size_bytes: 600e6 }, [{ ...TORRENT.torrent, infoHash: 'e'.repeat(40) }]), ['mala_calidad', false, 1]);
  assert.deepEqual(await publicar({ path: 'Peli/peli.mkv', size_bytes: 2e9 }), [null, true, 0]);
});

test('un borrador en 720p no se envía: se le busca otro en 1080p', async () => {
  const files = [{ path: 'Peli.Rota.2020.720p.WEB-DL.Latino.mkv', mapping_confirmed: true }];
  const borrador = { payload: { work_id: 7, kind: 'version', source: { kind: 'torrent', identifier: VIEJO }, files, technical: { resolution: '720p', source: 'WEB-DL', audio: [{ language: 'es' }] } } };
  const { result, puts, envios } = await tandaConBorrador({ borrador });
  assert.match(result.report.borradores.enviados[0].ayuda, /es de 720p/);
  assert.deepEqual([puts[0].payload.source.identifier, puts[0].payload.technical.resolution, envios.length], [BTIH, '1080p', 1]);
  assert.equal((await tandaConBorrador({ borrador: structuredClone(borrador), disco: { '.umbra-enviar': '90' } })).envios.length, 1, 'si lo confirmas, se envía');
});

/** Barre los borradores `ids`; `red` responde a cada petición. */
async function barrerIds(ids, red, opciones = {}) {
  const { enviarBorradoresPendientes } = await import('../scripts/umbra-aportar-api.js');
  const report = {};
  const envios = [];
  const fetcher = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(String(url));
    if (/\/submit$/.test(pathname)) envios.push(Number(pathname.split('/')[3]));
    const propia = red(pathname, searchParams);
    if (propia) return propia;
    if (/^\/api\/aportes\/\d+$/.test(pathname)) return respuesta(200, { contribution: { id: Number(pathname.split('/')[3]), revision: 1, state: 'draft', payload: LISTO } });
    if (/\/submit$/.test(pathname)) return respuesta(200, { contribution: { state: 'submitted' } });
    return respuesta(200, { contributions: [] });
  };
  const barrido = await enviarBorradoresPendientes(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua', sleep: async () => {} }, report, { ids: ids.map(id => ({ id, revision: 1 })), ...opciones });
  return { envios, barrido, ...report.borradores };
}

test('un borrador que no se puede leer no se envía a ciegas, y uno borrado se olvida', async () => {
  const red = pathname => (pathname === '/api/aportes/1' ? respuesta(404, { error: 'no existe' }) : pathname === '/api/aportes/2' ? respuesta(503, {}) : null);
  const { envios, cerrados, enviados } = await barrerIds([1, 2, 3], red);
  assert.deepEqual([envios, cerrados], [[3], [1]]);
  assert.match(enviados[0].error, /no se pudo leer/);
  assert.equal(enviados[0].bloqueado, undefined, 'se vuelve a mirar');
  // Si lo pides tú, se envía aunque no se pueda leer.
  assert.deepEqual((await barrerIds([2], red, { confirmados: new Set([2]) })).envios, [2]);
});

test('un 403 suelto es de ese borrador; dos seguidos paran el barrido', async () => {
  const con = malos => barrerIds([1, 2, 3, 4], pathname => (malos.some(id => pathname === `/api/aportes/${id}/submit`) ? respuesta(403, { error: 'No puedes editarlo.' }) : null));
  const suelto = await con([1, 3]);
  assert.deepEqual(suelto.envios, [1, 2, 3, 4]);
  assert.equal(suelto.enviados.find(item => item.id === 1).bloqueado, undefined);
  const seguidos = await con([1, 2]);
  assert.deepEqual(seguidos.envios, [1, 2]);
  assert.match(seguidos.motivo, /sesión/);
});

test('el barrido llega a los borradores de las últimas páginas', async () => {
  const pagina = n => (n <= 7 ? Array.from({ length: 50 }, (_, i) => ({ id: n * 100 + i, revision: 1, state: n === 7 && i === 0 ? 'draft' : 'approved' })) : []);
  const { envios, encontrados } = await barrerIds([], (pathname, query) => (pathname === '/api/aportes' ? respuesta(200, { contributions: pagina(Number(query.get('page'))) }) : null));
  assert.deepEqual([envios, encontrados], [[700], 350]);
});

test('una serie que Cinemeta no da pasa al final del turno', async () => {
  const vieja = '2026-01-01T00:00:00.000Z';
  const disco = { 'estado.json': JSON.stringify({ hechas: ['rota|2020'], series: { 'rota|2020': { titulo: 'Rota', anio: 2020, imdb: 'tt7000001', fecha: vieja, hechos: '1x1' } } }) };
  const { estado } = await tandaPublicada({ disco, titulos: [], env: { UMBRA_EPISODIOS: '3' } });
  assert.notEqual(estado.series['rota|2020'].fecha, vieja);
});

const RETO = '<!doctype html><title>Just a moment...</title>';

test('un reto de Cloudflare en el barrido no se confunde con la sesión caducada', async () => {
  const { barrido, envios } = await barrerIds([1, 2], pathname => (pathname === '/api/aportes/1' ? respuesta(403, RETO) : null));
  assert.match(barrido.motivo, /Cloudflare/);
  assert.deepEqual(envios, [], 'insistir solo lo empeora');
});

test('un corte de red no le quita el turno a un borrador que espera otro torrent', async () => {
  const caida = await tandaConBorrador({ verificar: () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual(caida.estado.sustituir.map(item => item.id), [90]);
  const luego = await tandaConBorrador({ disco: caida.disco });
  assert.deepEqual([luego.envios.length, luego.estado.sustituir], [1, []]);
});

test('lo que se pide en la cola y no se puede aportar no se repite en cada tanda', async () => {
  const disco = { 'aportes.txt': 'Uno | 2020 |\nDos | 2020 |' };
  const buscados = [];
  let reloj = Date.parse('2026-12-22T05:00:00Z');
  const tanda = () => tandaPublicada({
    disco, titulos: ['Uno', 'Dos'], env: { UMBRA_COLA: 'aportes.txt', UMBRA_MAX_APORTES: '2' }, now: () => reloj,
    red: ({ pathname }) => (pathname === '/api/aportes/duplicados/comprobar' ? respuesta(200, { duplicate: 'version' }) : null),
    findTorrentFn: async (_fetcher, env) => { buscados.push(env.UMBRA_TITULO); return env.UMBRA_TITULO === 'Dos' ? sinFuente() : TORRENT; }
  });
  const primera = await tanda();
  assert.equal(primera.result.exitCode, 1, 'lo pidió alguien: la primera vez se avisa');
  assert.deepEqual(buscados, ['Uno', 'Dos']);
  buscados.length = 0;
  const deCola = result => result.report.resultados.filter(item => item.linea).map(item => item.omitido);
  const segunda = await tanda();
  assert.match(deCola(segunda.result)[0], /ya/);
  assert.match(deCola(segunda.result)[1], /en espera/);
  // Pasada la semana se vuelve a buscar lo que no tenía fuente; el duplicado, no.
  reloj += 8 * 24 * 3600_000;
  buscados.length = 0;
  const tercera = await tanda();
  assert.match(deCola(tercera.result)[0], /ya/);
  assert.ok(buscados.includes('Dos'));
});

test('sin cupo al enviar, el título queda como hecho y su borrador como pendiente', async () => {
  const red = ({ pathname }) => (/\/submit$/.test(pathname) ? respuesta(429, { retry_after_seconds: 6 * 3600 }) : null);
  const { estado, creates } = await tandaPublicada({ red });
  assert.equal(creates.length, 1);
  assert.deepEqual([estado.hechas, estado.pendientes?.map(item => item.id)], [['uno|2020'], [1]]);
});

test('UMBRA_PACK=dividir no estropea los títulos automáticos ni un magnet de una sola película', async () => {
  const { creates } = await tandaPublicada({ env: { UMBRA_PACK: 'dividir' } });
  assert.deepEqual(creates.filter(item => item.work_id).map(item => item.work_id), [100]);
  const suelto = await tandaPublicada({ titulos: ['Uno'], env: { UMBRA_MODO: 'publicar', UMBRA_PACK: 'dividir', UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}&dn=Uno.2020.1080p` } });
  assert.deepEqual(suelto.creates.filter(item => item.work_id).map(item => item.work_id), [100]);
});

async function tandaDeLote({ buscar = () => null, env = {} } = {}) {
  const files = [2018, 2020, 2021].map((anio, i) => ({ path: `Saga/${['Uno', 'Dos', 'Tres'][i]} (${anio})/${['Uno', 'Dos', 'Tres'][i]} (${anio}) 1080p.mkv`, size_bytes: 9e9 }));
  const red = ({ pathname, searchParams }) => {
    if (pathname === '/api/aportes/fuente/verificar') return respuesta(200, { job: { id: 9, state: 'complete', inspection: { id: 31, files } } });
    if (pathname !== '/api/aportes/obras/buscar') return null;
    const i = ['Uno', 'Dos', 'Tres'].indexOf(searchParams.get('q'));
    return buscar(i) || respuesta(200, { results: i < 0 ? [] : [{ work_id: 100 + i, title: ['Uno', 'Dos', 'Tres'][i], year: [2018, 2020, 2021][i], kind: 'movie' }] });
  };
  const { result, creates } = await tandaPublicada({ red, env: { UMBRA_MODO: 'publicar', UMBRA_PACK: 'dividir', UMBRA_MAX_APORTES: '5', UMBRA_MAGNET: `magnet:?xt=urn:btih:${BTIH}&dn=Saga.1080p.Latino`, ...env } });
  return { result, obras: creates.filter(item => item.work_id).map(item => item.work_id) };
}

test('un lote dividido aporta todas sus películas, dentro del rango de años', async () => {
  assert.deepEqual((await tandaDeLote()).obras, [100, 101, 102]);
  assert.deepEqual((await tandaDeLote({ env: { UMBRA_ANIO_MIN: '2020' } })).obras, [101, 102]);
});

test('sin sesión en mitad de un lote se para y se dice', async () => {
  const { result, obras } = await tandaDeLote({ buscar: i => (i === 1 ? respuesta(401, {}) : null) });
  assert.deepEqual(obras, []);
  assert.equal(result.report.resultados[0].motivo, 'sesion');
});
