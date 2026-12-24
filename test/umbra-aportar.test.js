import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UMBRA_BASE, buildMultipart, chooseAportarForm, classifyResult, describePlan, encodePlan, fetchTorrentFile,
  detectSession, findAportarLink, findCsrfToken, findWorkLinks, looksLikeLogin, normalizeUmbraBase, parseHtmlForms, planAporte,
  rankTorrents, redactSecrets, sanitizeCookie, submitAporte
} from '../addon/umbra-aportar.js';
import { discoverAportarPage, runAportar } from '../scripts/umbra-aportar.js';
import { parseTorrent } from '../addon/torrent-file.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

const COOKIE = 'umbra_session=abc123def456; umbra_remember=xyz987654321';
const FORM_HTML = `<!doctype html><html><body>
  <form method="post" action="/aportar/crear" enctype="multipart/form-data">
    <input type="hidden" name="_token" value="tok-123">
    <input type="hidden" name="csrf" value="csrf-456">
    <select name="categoria">
      <option value="7">Películas</option>
      <option value="9">Series</option>
    </select>
    <input type="text" name="nombre" required>
    <input type="text" name="anio">
    <input type="text" name="url_imdb">
    <input type="text" name="url_tmdb">
    <input type="text" name="magnet">
    <textarea name="sinopsis"></textarea>
    <input type="text" name="temporada">
    <input type="text" name="episodio">
    <input type="file" name="torrent" required>
    <button type="submit">Aportar</button>
  </form>
</body></html>`;

// Variante con un campo obligatorio que el aportador no conoce: sirve para
// comprobar que el modo publicar se detiene en vez de enviar a medias.
const FORM_HTML_STRICT = FORM_HTML.replace(
  '<input type="file" name="torrent" required>',
  '<input type="file" name="torrent" required>\n    <input type="text" name="campo_raro" required>'
);

const TORRENT_NAME = 'Example.2020.1080p.WEB-DL.Latino';
const torrentBuffer = makeTorrent({ name: TORRENT_NAME, length: 900 * 1024 * 1024 });
const TORRENT_HASH = parseTorrent(torrentBuffer).infoHash;

function mockFetch(handler) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url: String(url), method: String(options.method || 'GET').toUpperCase(), options });
    return handler(String(url), options);
  };
  fetcher.calls = calls;
  return fetcher;
}

function reply(body, { status = 200, url = '', headers = {} } = {}) {
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, 'url', { value: url, configurable: true });
  return response;
}

function catalogFetcher({ postHandler = null, hits = null } = {}) {
  return mockFetch((url, options) => {
    if (url.startsWith(DEFAULT_UMBRA_BASE)) {
      if (String(options.method || 'GET').toUpperCase() === 'POST') {
        if (postHandler) return postHandler(url, options);
        throw new Error(`POST inesperado a ${url}`);
      }
      if (url.endsWith('/aportar')) return reply(FORM_HTML, { url: `${DEFAULT_UMBRA_BASE}/aportar` });
      return reply('<html><body>sin formulario</body></html>', { status: 404, url });
    }
    if (url.includes('/catalog/movie/top/search=')) {
      return reply(JSON.stringify({ metas: [{ id: 'tt1234567', type: 'movie', name: 'Example', releaseInfo: '2020', poster: '' }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/catalog/series/top/search=')) {
      return reply(JSON.stringify({ metas: [] }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/meta/movie/tt1234567.json')) {
      return reply(JSON.stringify({
        meta: {
          id: 'tt1234567', type: 'movie', name: 'Example', releaseInfo: '2020', moviedb_id: 42,
          description: 'Una sinopsis de ejemplo.', poster: 'https://images.metahub.space/poster/medium/tt1234567/img'
        }
      }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('api.knaben.org')) {
      return reply(JSON.stringify({
        hits: hits || [
          { title: 'Example.2020.720p.WEB-DL.Latino', hash: 'b'.repeat(40), magnetUrl: `magnet:?xt=urn:btih:${'b'.repeat(40)}`, bytes: 400_000_000, liveSeeders: 2 },
          { title: TORRENT_NAME, hash: TORRENT_HASH, magnetUrl: `magnet:?xt=urn:btih:${TORRENT_HASH}`, bytes: 943_718_400, liveSeeders: 37 }
        ]
      }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('itorrents.org/torrent/')) {
      return reply(new Uint8Array(torrentBuffer), { headers: { 'Content-Type': 'application/x-bittorrent' } });
    }
    if (url.includes('itorrents.net/torrent/')) return reply('no', { status: 404 });
    throw new Error(`Petición inesperada en la prueba: ${url}`);
  });
}

function baseEnv(overrides = {}) {
  return {
    UMBRA_COOKIE: COOKIE,
    UMBRA_MODO: 'descubrir',
    UMBRA_TITULO: 'Example',
    UMBRA_TIPO: 'movie',
    UMBRA_PROVEEDORES: 'knaben',
    UMBRA_MIN_SEEDERS: '5',
    UMBRA_CALIDADES: '1080p',
    ...overrides
  };
}

test('normalizeUmbraBase solo acepta orígenes HTTPS públicos', () => {
  assert.equal(normalizeUmbraBase(DEFAULT_UMBRA_BASE), DEFAULT_UMBRA_BASE);
  assert.equal(normalizeUmbraBase('https://umbra-lat.org/'), DEFAULT_UMBRA_BASE);
  assert.equal(normalizeUmbraBase('http://umbra-lat.org'), null);
  assert.equal(normalizeUmbraBase('https://user:pass@umbra-lat.org'), null);
  assert.equal(normalizeUmbraBase('https://umbra-lat.org/aportar?x=1'), null);
  assert.equal(normalizeUmbraBase('https://127.0.0.1'), null);
  assert.equal(normalizeUmbraBase('https://localhost:8443'), null);
  assert.equal(normalizeUmbraBase('umbra-lat.org'), null);
});

test('sanitizeCookie normaliza la cabecera y rechaza inyección de cabeceras', () => {
  assert.deepEqual(sanitizeCookie(`Cookie: ${COOKIE}`).pairs.map(pair => pair.name), ['umbra_session', 'umbra_remember']);
  assert.equal(sanitizeCookie(COOKIE).header, COOKIE);
  assert.match(sanitizeCookie('umbra_session=abc\r\nX-Injected: 1').error, /saltos de línea/);
  assert.match(sanitizeCookie('').error, /Falta la cookie/);
  assert.match(sanitizeCookie('sin-signo-igual').error, /formato nombre=valor/);
  assert.match(sanitizeCookie('a=;b=2').error, /vacío o mal formado/);
});

test('sanitizeCookie acepta JSON de extensión y filtra dominio y caducidad', () => {
  const json = JSON.stringify([
    { name: 'umbra_session', value: 'abc123def456', domain: '.umbra-lat.org', expirationDate: 4102444800 },
    { name: 'ajena', value: 'valor-de-otro-sitio', domain: '.otro-sitio.com', expirationDate: 4102444800 },
    { name: 'vieja', value: 'caducada-123', domain: 'umbra-lat.org', expirationDate: 1000000000 }
  ]);
  const result = sanitizeCookie(json, { host: 'umbra-lat.org' });
  assert.equal(result.format, 'json');
  assert.equal(result.header, 'umbra_session=abc123def456');
  assert.deepEqual(result.skipped.map(item => item.motivo), ['dominio .otro-sitio.com', 'caducada']);
});

test('sanitizeCookie acepta el envoltorio {"cookies": [...]}', () => {
  const json = JSON.stringify({ cookies: [{ name: 'a', value: '1', domain: 'umbra-lat.org' }] });
  const result = sanitizeCookie(json, { host: 'umbra-lat.org' });
  assert.equal(result.format, 'json');
  assert.equal(result.header, 'a=1');
});

test('sanitizeCookie acepta cookies.txt de Netscape con #HttpOnly_', () => {
  const file = [
    '# Netscape HTTP Cookie File',
    '#HttpOnly_.umbra-lat.org\tTRUE\t/\tTRUE\t4102444800\tumbra_session\tabc123def456',
    'umbra-lat.org\tFALSE\t/\tFALSE\t0\tpref\t1',
    'otro.com\tFALSE\t/\tFALSE\t0\tno\t2'
  ].join('\n');
  const result = sanitizeCookie(file, { host: 'umbra-lat.org' });
  assert.equal(result.format, 'netscape');
  assert.equal(result.header, 'umbra_session=abc123def456; pref=1');
  assert.deepEqual(result.skipped.map(item => item.motivo), ['dominio otro.com']);
});

test('sanitizeCookie explica cuando no queda ninguna cookie del dominio', () => {
  const json = JSON.stringify([{ name: 'x', value: '1', domain: '.otro.com' }]);
  const result = sanitizeCookie(json, { host: 'umbra-lat.org' });
  assert.match(result.error, /Ninguna cookie del JSON sirve/);
});

test('sanitizeCookie rechaza un JSON roto en vez de enviarlo tal cual', () => {
  const result = sanitizeCookie('{"name":', { host: 'umbra-lat.org' });
  assert.match(result.error, /parece JSON/);
  assert.equal(result.header, '');
});

test('redactSecrets oculta la cookie completa y cada valor por separado', () => {
  const text = `Cookie: ${COOKIE} value=abc123def456 other=xyz987654321`;
  const clean = redactSecrets(text, COOKIE);
  assert.ok(!clean.includes('abc123def456'));
  assert.ok(!clean.includes('xyz987654321'));
  assert.ok(clean.includes('[oculto]'));
  assert.equal(redactSecrets('nada que ocultar', COOKIE), 'nada que ocultar');
});

test('parseHtmlForms extrae action, enctype, ocultos, select y archivo', () => {
  const forms = parseHtmlForms(FORM_HTML, `${DEFAULT_UMBRA_BASE}/aportar`);
  assert.equal(forms.length, 1);
  const [form] = forms;
  assert.equal(form.action, `${DEFAULT_UMBRA_BASE}/aportar/crear`);
  assert.equal(form.method, 'post');
  assert.equal(form.enctype, 'multipart/form-data');
  assert.equal(form.fileField, 'torrent');
  const token = form.fields.find(field => field.name === '_token');
  assert.equal(token.value, 'tok-123');
  assert.equal(token.type, 'hidden');
  const category = form.fields.find(field => field.name === 'categoria');
  assert.equal(category.type, 'select');
  assert.deepEqual(category.options.map(option => option.label), ['Películas', 'Series']);
  assert.ok(!form.fields.some(field => field.name === 'torrent'), 'el input file no se trata como campo de texto');
  assert.ok(!form.fields.some(field => field.name === ''));
});

test('chooseAportarForm ignora el formulario de login y prefiere el de aporte', () => {
  const login = parseHtmlForms('<form method="post" action="/acceso"><input type="email" name="correo"><input type="password" name="password"></form>', DEFAULT_UMBRA_BASE);
  const aportar = parseHtmlForms(FORM_HTML, DEFAULT_UMBRA_BASE);
  const chosen = chooseAportarForm([...login, ...aportar]);
  assert.equal(chosen.action, `${DEFAULT_UMBRA_BASE}/aportar/crear`);
  assert.equal(chooseAportarForm(login), null);
});

test('looksLikeLogin detecta la pantalla de acceso por ruta y por campo de contraseña', () => {
  assert.equal(looksLikeLogin('<html>Entrar</html>', 'https://umbra-lat.org/acceso?next=/aportar'), true);
  assert.equal(looksLikeLogin('<form><input type="PASSWORD" name="p"></form>', 'https://umbra-lat.org/aportar'), true);
  assert.equal(looksLikeLogin(FORM_HTML, 'https://umbra-lat.org/aportar'), false);
});

test('detectSession reconoce la sesión por el formulario /salir y data-authenticated', () => {
  const logged = `<!doctype html><html><body class="" data-authenticated="true">
    <a href="/perfil">Mi cuenta</a>
    <form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok"><button>Salir</button></form>
  </body></html>`;
  const publicPage = `<html><body><form action="/explorar" method="get"><input name="q"></form></body></html>`;
  assert.deepEqual(detectSession(logged), {
    autenticada: true,
    senales: ['body[data-authenticated]', 'formulario /salir', 'enlace /perfil']
  });
  assert.deepEqual(detectSession(publicPage), { autenticada: false, senales: [] });
  assert.deepEqual(detectSession(''), { autenticada: false, senales: [] });
});

test('looksLikeLogin no confunde un cambio de contraseña con la pantalla de acceso', () => {
  // Página privada con modal de contraseña: hay campo password, pero la sesión está viva.
  const privada = `<html><body data-authenticated="true">
    <form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok"></form>
    <form action="/perfil/clave" method="post"><input type="password" name="clave_actual"></form>
  </body></html>`;
  assert.equal(looksLikeLogin(privada, 'https://umbra-lat.org/perfil'), false);
});

test('findWorkLinks lista las fichas /titulo/ enlazadas y descarta duplicados', () => {
  const html = `<a class="poster-link" href="/titulo/el-protegido-tt0217869?from=/">Cartel</a>
    <a href="/titulo/el-protegido-tt0217869">El protegido</a>
    <a href="/titulo/breaking-bad-tt0903747">Breaking Bad</a>
    <a href="/explorar?genre=Terror">Terror</a>`;
  assert.deepEqual(findWorkLinks(html), [
    { href: '/titulo/el-protegido-tt0217869', titulo: 'Cartel' },
    { href: '/titulo/breaking-bad-tt0903747', titulo: 'Breaking Bad' }
  ]);
  assert.deepEqual(findWorkLinks(html, { limit: 1 }), [{ href: '/titulo/el-protegido-tt0217869', titulo: 'Cartel' }]);
  assert.deepEqual(findWorkLinks(''), []);
});

test('findCsrfToken lee el token de las etiquetas meta', () => {
  assert.equal(findCsrfToken('<meta name="csrf-token" content="tok-abc">'), 'tok-abc');
  assert.equal(findCsrfToken('<meta name="_token" content="tok-def">'), 'tok-def');
  assert.equal(findCsrfToken('<meta name="csrf-token" content="a\nb">'), '');
  assert.equal(findCsrfToken('<meta name="theme" content="dark">'), '');
});

test('findAportarLink encuentra la ruta de aporte en la portada', () => {
  const html = '<nav><a href="/">Inicio</a><a href="/aportar">Aportar</a></nav>';
  assert.equal(findAportarLink(html, DEFAULT_UMBRA_BASE), `${DEFAULT_UMBRA_BASE}/aportar`);
  assert.equal(findAportarLink('<a href="/foro">Foro</a>', DEFAULT_UMBRA_BASE), '');
});

test('planAporte rellena por sinónimos, conserva el CSRF y avisa de lo que no mapea', () => {
  const [form] = parseHtmlForms(FORM_HTML_STRICT, `${DEFAULT_UMBRA_BASE}/aportar`);
  const plan = planAporte(form, {
    title: TORRENT_NAME,
    description: 'Sinopsis',
    category: 'Películas',
    magnet: `magnet:?xt=urn:btih:${TORRENT_HASH}`,
    imdb: 'tt1234567',
    tmdb: '42',
    year: '2020',
    season: '1',
    episode: '2',
    quality: '1080p',
    infoHash: TORRENT_HASH,
    type: 'movie'
  });
  const byName = Object.fromEntries(plan.entries.map(entry => [entry.name, entry.value]));
  assert.equal(byName._token, 'tok-123');
  assert.equal(byName.csrf, 'csrf-456');
  assert.equal(byName.nombre, TORRENT_NAME);
  assert.equal(byName.sinopsis, 'Sinopsis');
  assert.equal(byName.categoria, '7', 'la categoría se resuelve contra las opciones del select');
  assert.equal(byName.url_imdb, 'https://www.imdb.com/title/tt1234567/');
  assert.equal(byName.url_tmdb, 'https://www.themoviedb.org/movie/42');
  assert.equal(byName.anio, '2020');
  assert.equal(byName.temporada, '1');
  assert.match(byName.magnet, /^magnet:\?xt=urn:btih:/);
  assert.deepEqual(plan.missing, ['campo_raro']);
  assert.equal(plan.fileField, 'torrent');
  assert.deepEqual(plan.warnings, []);
  assert.match(describePlan(plan), /Campos obligatorios sin mapear/);
});

test('planAporte no inventa categoría si el valor no está entre las opciones', () => {
  const [form] = parseHtmlForms(FORM_HTML, DEFAULT_UMBRA_BASE);
  const plan = planAporte(form, { title: 'X', magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), category: 'Documentales', type: 'movie' });
  const category = plan.entries.find(entry => entry.name === 'categoria');
  assert.equal(category.value, '7', 'mantiene la opción preseleccionada del formulario');
});

test('buildMultipart arma partes con CRLF y adjunta el .torrent', () => {
  const { body, contentType, boundary } = buildMultipart(
    [{ name: 'nombre', value: 'Example 2020' }, { name: 'magnet', value: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) }],
    { buffer: Buffer.from('d4:infoe', 'latin1'), name: 'example.torrent', field: 'torrent' },
    'BOUNDARY123'
  );
  const text = body.toString('latin1');
  assert.equal(contentType, 'multipart/form-data; boundary=BOUNDARY123');
  assert.match(text, /--BOUNDARY123\r\nContent-Disposition: form-data; name="nombre"\r\n\r\nExample 2020\r\n/);
  assert.match(text, /name="torrent"; filename="example.torrent"\r\nContent-Type: application\/x-bittorrent\r\n\r\n/);
  assert.ok(text.endsWith('--BOUNDARY123--\r\n'));
});

test('buildMultipart descarta nombres de campo peligrosos', () => {
  const { body } = buildMultipart([{ name: 'ok', value: '1' }, { name: 'mal"nombre', value: '2' }], null, 'B');
  const text = body.toString('utf8');
  assert.ok(text.includes('name="ok"'));
  assert.ok(!text.includes('mal"nombre'));
});

test('encodePlan usa urlencoded cuando el formulario no es multipart', () => {
  const plan = { action: 'https://umbra-lat.org/aportar', method: 'post', enctype: 'application/x-www-form-urlencoded', entries: [{ name: 'nombre', value: 'A b' }], fileField: '', filled: [], missing: [], warnings: [] };
  const encoded = encodePlan(plan);
  assert.equal(encoded.kind, 'urlencoded');
  assert.equal(encoded.body.toString('utf8'), 'nombre=A+b');
  assert.equal(encoded.contentType, 'application/x-www-form-urlencoded');
});

test('submitAporte envía la cookie y el referer sin filtrarlos en el resultado', async () => {
  const fetcher = mockFetch(() => reply('<p>Aporte publicado</p>', { status: 200, url: 'https://umbra-lat.org/torrent/9/example' }));
  const plan = {
    action: 'https://umbra-lat.org/aportar/crear', method: 'post', enctype: 'application/x-www-form-urlencoded',
    entries: [{ name: 'nombre', value: 'Example 2020' }], fileField: '', filled: [], missing: [], warnings: []
  };
  const result = await submitAporte({ fetcher, plan, cookie: COOKIE, referer: 'https://umbra-lat.org/aportar' });
  assert.equal(fetcher.calls.length, 1);
  assert.equal(fetcher.calls[0].options.headers.Cookie, COOKIE);
  assert.equal(fetcher.calls[0].options.headers.Referer, 'https://umbra-lat.org/aportar');
  assert.equal(result.status, 200);
  assert.ok(!JSON.stringify(result).includes('abc123def456'));
});

test('submitAporte añade los tokens CSRF y XSRF como cabeceras cuando existen', async () => {
  const fetcher = mockFetch(() => reply('ok', { status: 200, url: 'https://umbra-lat.org/aportar' }));
  const plan = {
    action: 'https://umbra-lat.org/aportar', method: 'post', enctype: 'application/x-www-form-urlencoded',
    entries: [], fileField: '', filled: [], missing: [], warnings: []
  };
  await submitAporte({ fetcher, plan, cookie: COOKIE, csrf: 'tok-meta', xsrf: 'xsrf-value' });
  assert.equal(fetcher.calls[0].options.headers['X-CSRF-TOKEN'], 'tok-meta');
  assert.equal(fetcher.calls[0].options.headers['X-XSRF-TOKEN'], 'xsrf-value');
});

test('classifyResult distingue publicado, duplicado, error y respuesta ambigua', () => {
  assert.equal(classifyResult({ status: 200, url: 'https://umbra-lat.org/torrent/9/example', text: '' }).outcome, 'publicado');
  assert.equal(classifyResult({ status: 200, url: 'https://umbra-lat.org/aportar', text: 'Aporte publicado correctamente' }).outcome, 'publicado');
  assert.equal(classifyResult({ status: 302, url: 'https://umbra-lat.org/aportar' }).outcome, 'publicado');
  assert.equal(classifyResult({ status: 200, url: 'https://umbra-lat.org/aportar', text: 'Ese torrent ya existe' }).outcome, 'rechazado');
  assert.equal(classifyResult({ status: 422, url: 'https://umbra-lat.org/aportar', text: 'Datos inválidos' }).outcome, 'rechazado');
  assert.equal(classifyResult({ status: 200, url: 'https://umbra-lat.org/aportar', text: '<form>...</form>' }).outcome, 'desconocido');
});

test('rankTorrents filtra por seeders, calidad e idioma y ordena por semillas', () => {
  const torrents = [
    { infoHash: 'a'.repeat(40), name: 'A 1080p', quality: '1080p', seeders: 3, languages: [{ id: 'latino' }], sizeBytes: 10 },
    { infoHash: 'b'.repeat(40), name: 'B 1080p', quality: '1080p', seeders: 50, languages: [{ id: 'latino' }], sizeBytes: 20 },
    { infoHash: 'c'.repeat(40), name: 'C 720p', quality: '720p', seeders: 90, languages: [{ id: 'latino' }], sizeBytes: 5 },
    { infoHash: 'd'.repeat(40), name: 'D 1080p', quality: '1080p', seeders: 80, languages: [{ id: 'ingles' }], sizeBytes: 30 },
    { infoHash: 'b'.repeat(40), name: 'B repetido', quality: '1080p', seeders: 50, languages: [{ id: 'latino' }], sizeBytes: 20 },
    { infoHash: 'e'.repeat(40), name: 'E 1080p', quality: '1080p', seeders: null, languages: [], sizeBytes: 1 }
  ];
  const { chosen, rejected } = rankTorrents(torrents, { qualities: ['1080p'], languages: ['latino'], minSeeders: 10, max: 2 });
  assert.deepEqual(chosen.map(item => item.infoHash), ['b'.repeat(40)]);
  assert.ok(rejected.some(item => /seeders/.test(item.reason)));
  assert.ok(rejected.some(item => /idioma/.test(item.reason)));
  assert.ok(rejected.some(item => /duplicado/.test(item.reason)));
  assert.ok(rejected.some(item => /sin dato/.test(item.reason)));
  const all = rankTorrents(torrents, { qualities: ['1080p'], minSeeders: 0, allowUnknownSeeders: true, max: 5 });
  assert.deepEqual(all.chosen.map(item => item.seeders), [80, 50, 3, null]);
});

test('rankTorrents exige idioma declarado cuando se pide', () => {
  const torrents = [
    { infoHash: 'a'.repeat(40), name: 'A 1080p Latino', quality: '1080p', seeders: 10, languages: [{ id: 'latino' }] },
    { infoHash: 'b'.repeat(40), name: 'B 1080p sin idioma', quality: '1080p', seeders: 20, languages: [] },
    { infoHash: 'c'.repeat(40), name: 'C 1080p English', quality: '1080p', seeders: 30, languages: [{ id: 'ingles' }] },
    { infoHash: 'd'.repeat(40), name: 'D 720p Castellano', quality: '720p', seeders: 5, languages: [{ id: 'castellano' }] }
  ];
  const estricto = rankTorrents(torrents, {
    languages: ['castellano', 'latino', 'espanol'], requireLanguage: true, qualities: ['2160p', '1080p', '720p', 'other'], max: 5
  });
  assert.deepEqual(estricto.chosen.map(item => item.infoHash), ['a'.repeat(40), 'd'.repeat(40)]);
  assert.ok(estricto.rejected.some(item => /sin idioma declarado/.test(item.reason)));
  assert.ok(estricto.rejected.some(item => /idioma no pedido \(ingles\)/.test(item.reason)));

  const permisivo = rankTorrents(torrents, {
    languages: ['castellano', 'latino', 'espanol'], requireLanguage: false, qualities: ['2160p', '1080p', '720p', 'other'], max: 5
  });
  assert.deepEqual(permisivo.chosen.map(item => item.infoHash), ['b'.repeat(40), 'a'.repeat(40), 'd'.repeat(40)]);
});

test('rankTorrents trata «multi audio» como idioma no declarado, no como extranjero', () => {
  const torrents = [
    { infoHash: 'a'.repeat(40), name: 'A 1080p Multi Audio', quality: '1080p', seeders: 10, languages: [{ id: 'multi-audio' }] },
    { infoHash: 'b'.repeat(40), name: 'B 1080p Ingles', quality: '1080p', seeders: 20, languages: [{ id: 'ingles' }] }
  ];
  const estricto = rankTorrents(torrents, { languages: ['latino'], requireLanguage: true, max: 5 });
  assert.deepEqual(estricto.chosen, []);
  assert.equal(estricto.rejected.find(item => item.name.includes('Multi')).reason, 'sin idioma declarado');
  const permisivo = rankTorrents(torrents, { languages: ['latino'], requireLanguage: false, max: 5 });
  assert.deepEqual(permisivo.chosen.map(item => item.infoHash), ['a'.repeat(40)]);
});

test('rankTorrents en modo estricto no deja pasar audio que no sea español', () => {
  const torrents = [
    { infoHash: 'a'.repeat(40), name: 'A 1080p Portugues', quality: '1080p', seeders: 90, languages: [{ id: 'portugues' }] },
    { infoHash: 'b'.repeat(40), name: 'B 1080p Dual', quality: '1080p', seeders: 10, languages: [{ id: 'latino' }, { id: 'ingles' }] },
    { infoHash: 'c'.repeat(40), name: 'C 1080p sin idioma', quality: '1080p', seeders: 50, languages: [] },
    { infoHash: 'd'.repeat(40), name: 'D 1080p Multi', quality: '1080p', seeders: 40, languages: [{ id: 'multi-audio' }] }
  ];
  // Sin filtro de idioma pedido, el modo estricto igual descarta lo no español:
  // un UMBRA_IDIOMAS vacío no lo desactiva. Lo que no declara idioma sigue
  // entrando aquí (lo decide la publicación: sin idioma no se envía).
  const solo = rankTorrents(torrents, { spanishOnly: true, max: 5 });
  assert.deepEqual(solo.chosen.map(item => item.infoHash), ['c'.repeat(40), 'd'.repeat(40), 'b'.repeat(40)]);
  assert.equal(solo.rejected.find(item => item.name.includes('Portugues')).reason, 'audio no español (portugues)');
  // Con idioma exigido, lo que no declara también queda fuera (el dual pasa:
  // tiene español).
  const exigente = rankTorrents(torrents, { spanishOnly: true, requireLanguage: true, max: 5 });
  assert.deepEqual(exigente.chosen.map(item => item.infoHash), ['b'.repeat(40)]);
  assert.ok(exigente.rejected.some(item => /sin idioma declarado/.test(item.reason)));
  // Sin el modo estricto, lo no español pasa si nadie pide idioma (como antes).
  const permisivo = rankTorrents(torrents, { max: 5 });
  assert.ok(permisivo.chosen.some(item => item.infoHash === 'a'.repeat(40)), 'sin spanishOnly lo no español entra');
});

test('runAportar solo aporta audio español y en cualquier calidad por defecto', async () => {
  const hits = [
    { title: 'Example.2020.2160p.WEB-DL.Ingles', hash: 'e'.repeat(40), magnetUrl: `magnet:?xt=urn:btih:${'e'.repeat(40)}`, bytes: 900_000_000, liveSeeders: 80 },
    { title: 'Example.2020.720p.WEB-DL', hash: 'f'.repeat(40), magnetUrl: `magnet:?xt=urn:btih:${'f'.repeat(40)}`, bytes: 500_000_000, liveSeeders: 40 },
    { title: 'Example.2020.480p.DVDRip.Castellano', hash: 'a'.repeat(40), magnetUrl: `magnet:?xt=urn:btih:${'a'.repeat(40)}`, bytes: 300_000_000, liveSeeders: 12 }
  ];
  const estricto = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'simulacro', UMBRA_CALIDADES: '' }),
    fetcher: catalogFetcher({ hits }),
    writeFile: () => {},
    summaryPath: null
  });
  // 480p es «other»: entra porque el defecto es cualquier calidad.
  assert.equal(estricto.report.aportes.length, 1);
  assert.equal(estricto.report.aportes[0].hash, 'a'.repeat(40));
  assert.deepEqual(estricto.report.busqueda.filtros.idiomas, ['castellano', 'latino', 'espanol']);
  assert.equal(estricto.report.busqueda.filtros.exige_idioma, true);
  assert.ok(estricto.report.busqueda.descartados.some(item => /sin idioma declarado/.test(item.reason)));
  // El release en inglés ni siquiera llega al ranking: el buscador del addon ya
  // filtra por los idiomas pedidos.
  assert.ok(!estricto.report.busqueda.elegidos.some(item => item.hash === 'e'.repeat(40)));
  assert.ok(!estricto.report.aportes.some(item => item.hash === 'e'.repeat(40)));

  const permisivo = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'simulacro', UMBRA_CALIDADES: '', UMBRA_PERMITIR_SIN_IDIOMA: '1' }),
    fetcher: catalogFetcher({ hits }),
    writeFile: () => {},
    summaryPath: null
  });
  assert.ok(permisivo.report.aportes.some(item => item.hash === 'f'.repeat(40)), 'con permiso, el release sin idioma entra');
});

test('fetchTorrentFile valida el info-hash y cae a la siguiente caché', async () => {
  const bad = makeTorrent({ name: 'Otro', length: 1024 });
  const fetcher = mockFetch(url => (url.includes('itorrents.org') ? reply(new Uint8Array(bad)) : reply(new Uint8Array(torrentBuffer))));
  const result = await fetchTorrentFile(fetcher, TORRENT_HASH);
  assert.equal(result.buffer.equals(torrentBuffer), true);
  assert.equal(result.name, TORRENT_NAME);
  assert.match(result.source, /itorrents\.net\/torrent\//);
  await assert.rejects(() => fetchTorrentFile(mockFetch(() => reply('x', { status: 404 })), TORRENT_HASH), /No se pudo obtener el \.torrent/);
  await assert.rejects(() => fetchTorrentFile(mockFetch(() => reply('x')), 'no-es-un-hash'), /Info-hash inválido/);
});

test('discoverAportarPage informa de cookie caducada sin seguir probando rutas', async () => {
  const fetcher = mockFetch(url => reply('<html><form action="/acceso"><input type="password" name="password"></form></html>', { url: `${DEFAULT_UMBRA_BASE}/acceso` }));
  const result = await discoverAportarPage({ fetcher, base: DEFAULT_UMBRA_BASE, cookie: COOKIE, env: {} });
  assert.equal(result.status, 'login');
  assert.equal(fetcher.calls.length, 1);
  assert.ok(result.attempts[0].login);
});

test('discoverAportarPage no confunde un modal de contraseña con la pantalla de acceso', async () => {
  const html = `${FORM_HTML}<dialog><form method="post" action="/perfil/clave"><input type="password" name="actual"><input type="password" name="nueva"></form></dialog>`;
  const fetcher = mockFetch(url => reply(html, { url: `${DEFAULT_UMBRA_BASE}/aportar` }));
  const result = await discoverAportarPage({ fetcher, base: DEFAULT_UMBRA_BASE, cookie: COOKIE, env: {} });
  assert.equal(result.status, 'form');
  assert.equal(result.form.fileField, 'torrent');
});

test('runAportar en modo descubrir escribe el informe y no hace POST', async () => {
  const fetcher = catalogFetcher();
  const files = new Map();
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'descubrir' }),
    fetcher,
    writeFile: (path, content) => files.set(path, content),
    summaryPath: null
  });
  assert.equal(exitCode, 0);
  assert.equal(report.modo, 'descubrir');
  assert.equal(report.descubrimiento.estado, 'form');
  assert.equal(report.descubrimiento.formulario.action, `${DEFAULT_UMBRA_BASE}/aportar/crear`);
  assert.equal(report.descubrimiento.formulario.archivo, 'torrent');
  assert.ok(report.descubrimiento.formulario.campos.some(field => field.nombre === '_token' && field.oculto));
  assert.ok(report.descubrimiento.plan_de_ejemplo.rellenos.some(field => field.name === 'nombre'));
  assert.ok(files.has('umbra-aportar-report.json'));
  assert.ok(!fetcher.calls.some(call => call.method === 'POST' && call.url.startsWith(DEFAULT_UMBRA_BASE)));
  assert.ok(!files.get('umbra-aportar-report.json').includes('abc123def456'));
});

test('runAportar en modo simulacro elige el mejor torrent y no envía nada', async () => {
  const fetcher = catalogFetcher();
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'simulacro' }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 0);
  assert.equal(report.busqueda.obra.imdb, 'tt1234567');
  assert.equal(report.busqueda.elegidos.length, 1);
  assert.equal(report.busqueda.elegidos[0].hash, TORRENT_HASH);
  assert.equal(report.aportes[0].estado, 'simulado');
  assert.equal(report.aportes[0].archivo.nombre.startsWith(TORRENT_NAME.split(' ')[0]), true);
  assert.ok(report.aportes[0].descripcion.includes('Una sinopsis de ejemplo.'));
  assert.ok(!fetcher.calls.some(call => call.method === 'POST' && call.url.startsWith(DEFAULT_UMBRA_BASE)));
});

test('runAportar en modo publicar envía el multipart con cookie y detecta la ficha', async () => {
  let posted = null;
  const fetcher = catalogFetcher({
    postHandler: (url, options) => {
      posted = { url, options };
      return reply('<h1>Aporte publicado</h1>', { status: 200, url: 'https://umbra-lat.org/torrent/9/example-2020' });
    }
  });
  const files = new Map();
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'publicar' }),
    fetcher,
    writeFile: (path, content) => files.set(path, content),
    summaryPath: null
  });
  assert.equal(exitCode, 0);
  assert.equal(report.aportes[0].estado, 'publicado');
  assert.ok(posted, 'debe existir un POST');
  assert.equal(posted.options.headers.Cookie, COOKIE);
  // Sin <meta>, el token CSRF del campo oculto viaja también en la cabecera.
  assert.equal(posted.options.headers['X-CSRF-TOKEN'], 'tok-123');
  const body = posted.options.body.toString('latin1');
  assert.match(body, /name="_token"\r\n\r\ntok-123/);
  assert.match(body, /name="nombre"\r\n\r\nExample\.2020\.1080p\.WEB-DL\.Latino/);
  assert.match(body, /name="torrent"; filename="Example\.2020\.1080p\.WEB-DL\.Latino\.torrent"/);
  assert.match(body, /name="url_imdb"\r\n\r\nhttps:\/\/www\.imdb\.com\/title\/tt1234567\//);
  assert.ok(!files.get('umbra-aportar-report.json').includes('abc123def456'));
});

test('runAportar no envía un aporte con campos obligatorios sin mapear', async () => {
  const fetcher = mockFetch((url, options) => {
    if (url.endsWith('/aportar')) return reply(FORM_HTML_STRICT, { url: `${DEFAULT_UMBRA_BASE}/aportar` });
    return catalogFetcher()(url, options);
  });
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'publicar' }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 1);
  assert.equal(report.aportes[0].estado, 'revisar');
  assert.match(report.aportes[0].motivo, /campo_raro/);
  assert.ok(!fetcher.calls.some(call => call.method === 'POST' && call.url.startsWith(DEFAULT_UMBRA_BASE)));
});

test('runAportar no manda la cookie a un action de otro origen', async () => {
  const externalForm = FORM_HTML.replace('action="/aportar/crear"', 'action="https://rastreador.example/aportar"');
  const fetcher = mockFetch((url, options) => {
    if (url.endsWith('/aportar')) return reply(externalForm, { url: `${DEFAULT_UMBRA_BASE}/aportar` });
    return catalogFetcher()(url, options);
  });
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'publicar' }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 1);
  assert.equal(report.aportes[0].estado, 'omitido');
  assert.match(report.aportes[0].motivo, /la cookie no sale de/);
  assert.ok(!fetcher.calls.some(call => call.url.startsWith('https://rastreador.example')));
});

test('runAportar normaliza una cookie JSON y no envía la de otro dominio', async () => {
  const json = JSON.stringify([
    { name: 'umbra_session', value: 'abc123def456', domain: '.umbra-lat.org', expirationDate: 4102444800 },
    { name: 'ajena', value: 'no-debe-viajar-123', domain: '.ejemplo.com', expirationDate: 4102444800 }
  ]);
  let posted = null;
  const fetcher = catalogFetcher({
    postHandler: (url, options) => {
      posted = options;
      return reply('ok', { status: 200, url: 'https://umbra-lat.org/torrent/9/x' });
    }
  });
  const { report, exitCode } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'publicar', UMBRA_COOKIE: json }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 0);
  assert.equal(posted.headers.Cookie, 'umbra_session=abc123def456');
  assert.equal(report.autorizacion.formato, 'json');
  assert.equal(report.autorizacion.cookies, 1);
  assert.deepEqual(report.autorizacion.descartadas, [{ nombre: 'ajena', motivo: 'dominio .ejemplo.com' }]);
});

test('runAportar falla con un mensaje accionable si la cookie caducó', async () => {
  const fetcher = mockFetch(() => reply('<html><form action="/acceso"><input type="password" name="password"></form></html>', { url: `${DEFAULT_UMBRA_BASE}/acceso` }));
  const { exitCode, error } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'publicar' }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 1);
  assert.match(error, /cookie no tiene sesión activa/);
});

test('runAportar explica qué ruta fijar si no hay formulario de aporte', async () => {
  const fetcher = mockFetch(url => reply('<html><body>Nada</body></html>', { status: 404, url }));
  const { exitCode, error } = await runAportar({
    env: baseEnv({ UMBRA_MODO: 'descubrir' }),
    fetcher,
    writeFile: () => {},
    summaryPath: null
  });
  assert.equal(exitCode, 1);
  assert.match(error, /UMBRA_APORTAR_PATH/);
});

test('runAportar exige cookie antes de tocar la red', async () => {
  const fetcher = mockFetch(() => reply('', { status: 200 }));
  await assert.rejects(
    () => runAportar({ env: baseEnv({ UMBRA_COOKIE: '' }), fetcher, writeFile: () => {}, summaryPath: null }),
    /Falta la cookie/
  );
  assert.equal(fetcher.calls.length, 0);
});

test('runAportar rechaza un modo desconocido', async () => {
  await assert.rejects(
    () => runAportar({ env: baseEnv({ UMBRA_MODO: 'publicar-todo' }), fetcher: mockFetch(() => reply('', {})), writeFile: () => {}, summaryPath: null }),
    /UMBRA_MODO debe ser/
  );
});
