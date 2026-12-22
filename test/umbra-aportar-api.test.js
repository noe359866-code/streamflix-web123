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
  assert.equal(result.report.duplicado, null);
  assert.equal(result.report.borrador, undefined);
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
