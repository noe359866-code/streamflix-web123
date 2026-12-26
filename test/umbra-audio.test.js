import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crearConsultorAudio, idiomaDePista, idiomasDePistas, leerRemuxdb, leerTorrentclaw } from '../addon/umbra-audio.js';
import { languagesOf } from '../addon/languages.js';
import { esGrabacionDeCine } from '../addon/umbra-release.js';
import { findTorrent, idiomasEn, runAportarApi } from '../scripts/umbra-aportar-api.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const pista = (language, title) => ({ kind: 'audio', language, title });
const version = (hash, tracks, duration = 6000) => ({ duration, tracks, sources: [{ kind: 'torrent', torrent_info_hash: hash }] });
const json = (body, status = 200) => ({ status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('el título de la pista decide qué español es; el código solo, no', () => {
  // Etiquetas reales de RemuxDB.
  for (const titulo of ['Español (Latinoamérica)', 'Spanish (Latin America) [Dolby Digital 5.1]', 'hackstore.ac Audio Latino', 'LATINO. Cinecalidad.cat', 'ES-LAT AC-3 2.0', 'Latin American']) {
    assert.equal(idiomaDePista(pista('spa', titulo)), 'latino', titulo);
  }
  for (const titulo of ['Castellano DD 5.1 @ 640 kbps', 'Spanish (Spain) [DTS 5.1]', 'Español (España)', 'Castellano DTS [www.newpct.com]']) {
    assert.equal(idiomaDePista(pista('spa', titulo)), 'castellano', titulo);
  }
  for (const titulo of [undefined, 'DD 5.1', 'Surround', 'Spanish Line (LMHD)', 'Latino / Castellano']) assert.equal(idiomaDePista(pista('spa', titulo)), 'espanol', String(titulo));
  assert.equal(idiomaDePista(pista('es-419')), 'latino');
  assert.equal(idiomaDePista(pista(undefined, 'Español')), 'espanol');
  assert.equal(idiomaDePista(pista('lat', 'Español Latino')), 'latino');
  assert.equal(idiomaDePista(pista('por', 'Latino')), 'portugues', 'el título no cambia otro idioma');
  assert.equal(idiomaDePista(pista('cze')), 'otro');
  for (const muda of [pista('und'), pista('lat'), pista(null), pista('la', '[detected:la(0%)]'), pista('en', '[detected:en(57%)]')]) assert.equal(idiomaDePista(muda), null);
});

test('los comentarios no cuentan y una pista sin idioma deja la lista incompleta', () => {
  assert.deepEqual(idiomasDePistas([pista('spa', 'Latino'), pista('eng', 'Commentary with the director')]), { idiomas: ['latino'], completo: true });
  assert.deepEqual(idiomasDePistas([pista('eng'), pista('und')]), { idiomas: ['ingles'], completo: false });
  assert.deepEqual(idiomasDePistas([pista('cze')]), { idiomas: [], completo: true });
  assert.equal(idiomasDePistas([pista('und')]), null);
  assert.equal(idiomasDePistas([]), null);
});

test('de cada torrent manda su vídeo más largo', () => {
  const mapa = leerRemuxdb([version(A, [pista('spa', 'Latino')], 7000), version(A, [pista('eng')], 60), { tracks: [pista('eng')], sources: [{ kind: 'nzb', torrent_info_hash: null }] }]);
  assert.deepEqual([...mapa], [[A, { idiomas: ['latino'], completo: true }]]);
  assert.equal(leerRemuxdb({ error: 'x' }).size, 0);
});

test('de TorrentClaw solo vale lo analizado, de la obra pedida', () => {
  const torrent = extra => ({ infoHash: A, languages: ['es-419'], scanStatus: 'success', audioTracks: [{ lang: 'es', title: 'Castellano' }], ...extra });
  const leer = (item, imdbId = 'tt1') => leerTorrentclaw({ results: [{ imdbId, torrents: [item] }] }, 'tt1');
  assert.deepEqual(leer(torrent()).get(A), { idiomas: ['castellano'], completo: true });
  // `languages` sale a veces del nombre: sin pistas leídas no es una prueba.
  assert.equal(leer(torrent({ scanStatus: 'dht_files', audioTracks: null })).size, 0);
  assert.equal(leer(torrent({ infoHash: undefined })).size, 0);
  assert.equal(leer(torrent(), 'tt2').size, 0);
});

test('el consultor está apagado si no se pide, y pregunta una vez por título', async () => {
  assert.deepEqual(crearConsultorAudio({ env: {} }).activas, []);
  const peticiones = [];
  const fetcher = async (url, { headers }) => {
    peticiones.push([url, headers]);
    if (url.includes('remuxdb')) return json([version(A, [pista('spa')]), version(B, [pista('spa', 'Latino')])]);
    return json({ results: [{ imdbId: 'tt1', torrents: [{ infoHash: A, scanStatus: 'success', audioTracks: [{ lang: 'es', title: 'Castellano' }] }, { infoHash: B, scanStatus: 'success', audioTracks: [{ lang: 'es', title: 'Castellano' }] }] }] });
  };
  const audio = crearConsultorAudio({ fetcher, env: { UMBRA_REMUXDB: '1', TORRENTCLAW_API_KEY: 'clave' } });
  assert.deepEqual(audio.activas, ['RemuxDB', 'TorrentClaw']);
  // La segunda concreta lo que la primera dejaba en «español», pero no la contradice.
  assert.deepEqual(await audio.deTorrent(A.toUpperCase(), { imdb: 'tt1' }), { idiomas: ['castellano'], completo: true, fuente: 'TorrentClaw' });
  assert.equal((await audio.deTorrent(B, { imdb: 'tt1' })).fuente, 'RemuxDB');
  assert.equal(await audio.deTorrent('c'.repeat(40), { imdb: 'tt1' }), null);
  assert.equal(peticiones.length, 2);
  assert.match(peticiones[0][0], /\/api\/media\/tt1\/versions$/);
  assert.match(peticiones[0][1]['X-Client-Id'], /^[0-9a-f-]{36}$/);
  assert.equal(peticiones[0][1].Authorization, undefined, 'la clave solo va a TorrentClaw');
  assert.equal(peticiones[1][0].includes('clave'), false, 'ni en la URL');
  await audio.deObra({ imdb: 'tt1', season: 2, episode: 3 });
  assert.match(decodeURIComponent(peticiones[2][0]), /tt1:2:3\/versions$/);
  assert.equal((await audio.deObra({ imdb: 'no-es-un-id' })).size, 0);
});

test('una fuente caída no detiene nada y se deja de consultar', async () => {
  let veces = 0;
  const audio = crearConsultorAudio({ fetcher: async () => { veces += 1; throw new Error('sin red'); }, env: { UMBRA_REMUXDB: '1' } });
  for (let n = 1; n <= 5; n++) assert.equal((await audio.deObra({ imdb: `tt${n}` })).size, 0);
  assert.equal(veces, 6, 'tres títulos con un reintento cada uno');
  assert.deepEqual(audio.resumen(), [{ fuente: 'RemuxDB', consultas: 3, fallos: 3, apagada: 'error de red' }]);
  // Sin cupo o con la clave mal no se insiste ni una vez.
  veces = 0;
  const sinCupo = crearConsultorAudio({ fetcher: async () => { veces += 1; return json('', 429); }, env: { TORRENTCLAW_API_KEY: 'k' } });
  await sinCupo.deObra({ imdb: 'tt1' });
  await sinCupo.deObra({ imdb: 'tt2' });
  assert.deepEqual([veces, sinCupo.resumen()[0].apagada], [1, 'cupo agotado']);
});

test('las grabaciones de cine se reconocen sin confundir la extensión ni el título', () => {
  for (const nombre of ['Deadpool-and-Wolverine-2024-DUAL-AUDiO-SPA-ENG-1080p-HDTS-H-264-DMnT', 'Peli 2024 1080p CAM', 'Peli.2024.HDCAM.x264', 'Peli.2024.TS.x264', 'Peli (2024) [TS-Screener]', 'Peli.2024.TELESYNC']) {
    assert.equal(esGrabacionDeCine([], nombre), true, nombre);
  }
  for (const nombre of ['Cam.2018.1080p.WEB-DL', 'video.1080p.ts', 'Peli.2020.1080p.DTS.BluRay', 'Peli.2020.DVDScr', 'Peli.2020.HDTV']) assert.equal(esGrabacionDeCine([nombre], nombre), false, nombre);
  assert.equal(esGrabacionDeCine(['Peli 2024/Peli.2024.HDTS.mkv'], 'Peli 2024 1080p'), true, 'también si solo lo dice el archivo');
});

test('«dual-lat» y «dual-cast» dicen qué español es', () => {
  assert.deepEqual(idiomasEn(['Krampus.2015.1080p-dual-lat.mp4']), ['latino']);
  assert.deepEqual(idiomasEn(['Krampus.2015.1080p-dual-cast.mp4']), ['castellano']);
  // El buscador filtra por idioma antes que el aportador: también tiene que verlo.
  assert.deepEqual(languagesOf('Breaking.Bad.S01E01.2008.WEB-DL.1080p-Dual-Lat'), ['latino']);
  assert.deepEqual(languagesOf('Breaking.Bad.S01E01.2008.WEB-DL.1080p-Dual-Cast'), ['castellano']);
});

// ── El buscador ─────────────────────────────────────────────────────────────

const ENV = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '1080p' };
const release = (infoHash, name, idioma, seeders = 50) => ({ infoHash, name, quality: '1080p', seeders, languages: [{ id: idioma }] });
/** `declarados` es lo que devuelve la búsqueda normal; `callados`, los que no dicen idioma. */
function buscador(declarados, callados = []) {
  const pedidos = [];
  const search = async (_input, _fetcher, { languages }) => {
    pedidos.push(languages);
    return { body: JSON.stringify({ ok: true, work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt1' }, torrents: languages.includes('unknown') ? callados : declarados }) };
  };
  return { search, pedidos };
}
const audioCon = (versiones, contar = () => {}) => crearConsultorAudio({ fetcher: async () => { contar(); return json(versiones); }, env: { UMBRA_REMUXDB: '1' } });

test('un release «completo» también se contrasta con el audio real; sin dato en las bases se queda y no hay segunda búsqueda', async () => {
  // Antes se confiaba en el nombre (variante + origen) sin preguntar: un
  // «Latino WEB-DL» que llevara solo inglés ganaba el sitio a un español de
  // verdad y ni se buscaban los que callan el idioma.
  let preguntas = 0;
  const { search, pedidos } = buscador([release(A, 'Peli 2020 1080p WEB-DL Latino', 'latino')]);
  assert.equal((await findTorrent(null, ENV, search, audioCon([], () => { preguntas += 1; }))).torrent.infoHash, A);
  assert.equal(pedidos.length, 1);
  assert.ok(preguntas >= 1);
});

test('entra el release que no dice su idioma y lleva audio latino comprobado', async () => {
  const { search, pedidos } = buscador([], [release(A, 'Peli 2020 1080p BluRay GRUPO', 'unknown', 500), release(B, 'Peli 2020 1080p WEB-DL OTRO', 'unknown', 20)]);
  const { torrent } = await findTorrent(null, ENV, search, audioCon([version(A, [pista('eng')]), version(B, [pista('spa', 'Latino'), pista('eng')])]));
  assert.equal(torrent.infoHash, B);
  assert.deepEqual(torrent.languages.map(item => item.id), ['latino', 'ingles']);
  assert.equal(torrent.audioSegun, 'RemuxDB');
  assert.equal(pedidos.length, 2);
  // Sin nada en español en la base no se gasta una segunda búsqueda.
  const otra = buscador([], [release(A, 'Peli 2020 1080p BluRay', 'unknown')]);
  await assert.rejects(findTorrent(null, ENV, otra.search, audioCon([version(A, [pista('eng')])])), error => error.motivo === 'sin_fuente');
  assert.equal(otra.pedidos.length, 1);
});

test('«Español» a secas se concreta, se descarta o se queda como estaba', async () => {
  const esp = release(A, 'Peli (2020) [Bluray 1080p][Esp]', 'espanol');
  const buscar = async versiones => (await findTorrent(null, ENV, buscador([esp]).search, audioCon(versiones))).torrent.languages.map(item => item.id);
  assert.deepEqual(await buscar([version(A, [pista('spa', 'Castellano')])]), ['castellano']);
  assert.deepEqual(await buscar([]), ['espanol']);
  assert.deepEqual(await buscar([version(A, [pista('eng'), pista('und')])]), ['espanol'], 'una pista muda puede ser la española');
  await assert.rejects(buscar([version(A, [pista('eng')])]), error => error.motivo === 'sin_fuente');
  // Y se prefiere otro que sí diga cuál es.
  const latino = release(B, 'Peli 2020 1080p BluRay Latino', 'latino', 6);
  assert.equal((await findTorrent(null, ENV, buscador([esp, latino]).search)).torrent.infoHash, B);
});

test('latino sin origen va antes que un origen con idioma dudoso, que queda de reserva', async () => {
  const latino = release(A, 'Peli 2020 1080p Latino', 'latino', 6);
  const dudoso = release(B, 'Peli 2020 1080p BluRay', 'espanol', 900);
  const { torrent, alternativas } = await findTorrent(null, ENV, buscador([dudoso, latino, release('c'.repeat(40), 'Peli 2020 1080p Latino x264', 'latino', 6), release('d'.repeat(40), 'Peli 2020 1080p Latino x265', 'latino', 6)]).search);
  assert.equal(torrent.languages[0].id, 'latino');
  assert.equal(alternativas[0].infoHash, B);

  for (const [archivo, elegido, envios] of [['Peli.2020.WEB-DL.mkv', A, 1], ['peli.mkv', B, 0]]) {
    const { fetcher, hecho } = red({ archivo });
    const { report } = await runAportarApi({
      fetcher, env: { ...COOKIE, UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Peli', UMBRA_ANIO: '2020' }, writeFile: () => {}, log: () => {}, uuid: () => 'k',
      findTorrentFn: async () => ({ torrent: latino, alternativas: [dudoso], candidates: 2, filters: {} })
    });
    assert.deepEqual([report.torrent.nombre, hecho.creados.length, hecho.envios], [(elegido === A ? latino : dudoso).name, 1, envios]);
  }
});

test('las grabaciones de cine no se eligen', async () => {
  const cine = release(A, 'Peli 2020 1080p HDTS Latino', 'latino', 900);
  await assert.rejects(findTorrent(null, ENV, buscador([cine]).search), error => error.motivo === 'grabacion_cine');
  assert.equal((await findTorrent(null, ENV, buscador([cine, release(B, 'Peli 2020 1080p WEB-DL Latino', 'latino', 6)]).search)).torrent.infoHash, B);
});

// ── La publicación y los borradores atrasados ───────────────────────────────

const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true"><a href="/perfil">Mi cuenta</a>
<form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form></body></html>`;
/** UMBRA y RemuxDB de mentira. Ninguna petición a RemuxDB puede llevar la cookie. */
function red({ archivo = 'peli.mkv', versiones = [], borrador = null } = {}) {
  const hecho = { creados: [], envios: 0, puts: [] };
  const fetcher = async (url, options = {}) => {
    const { hostname, pathname } = new URL(String(url));
    const body = options.body ? JSON.parse(options.body) : null;
    if (hostname !== 'umbra-lat.org') {
      assert.equal(options.headers.Cookie, undefined, 'la cookie no sale de UMBRA');
      return hostname.includes('remuxdb') ? json(versiones) : json({}, 404);
    }
    if (pathname === '/aportar') return json(PAGE);
    if (pathname === '/api/aportes/obras/buscar') return json({ results: [{ work_id: 7, title: 'Peli', year: '2020', kind: 'movie' }] });
    if (pathname === '/api/aportes/opciones') return json({ work: { id: 7, title: 'Peli', year: '2020', kind: 'movie', external_id: 'tt1' } });
    if (pathname === '/api/aportes/fuente/verificar') return json({ job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: archivo, size_bytes: 1000e9 }], metadata_verified: true } } });
    if (pathname === '/api/aportes/duplicados/comprobar') return json({});
    if (/\/submit$/.test(pathname)) { hecho.envios += 1; return json({ contribution: { id: 5, state: 'submitted' } }); }
    if (pathname === '/api/aportes/90') {
      if (options.method === 'PUT') { hecho.puts.push(body.payload.technical.audio); borrador = { ...borrador, revision: borrador.revision + 1, payload: body.payload }; }
      return json({ contribution: borrador });
    }
    if (pathname === '/api/aportes' && options.method === 'POST') { hecho.creados.push(body); return json({ contribution: { id: 5, revision: 1 } }); }
    if (pathname === '/api/aportes') return json({ contributions: borrador ? [{ id: 90, state: 'draft', revision: borrador.revision }] : [] });
    return json({}, 404);
  };
  return { fetcher, hecho };
}
const COOKIE = { UMBRA_COOKIE: '__Host-umbra=abc123def456; umbra_entrance_seen=1', UMBRA_REPORTE: 'x.json', UMBRA_REMUXDB: '1', UMBRA_IDIOMAS: 'castellano,latino,espanol' };
const publicar = async (nombre, idioma, opciones) => {
  const { fetcher, hecho } = red(opciones);
  const { report } = await runAportarApi({
    fetcher, env: { ...COOKIE, UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Peli', UMBRA_ANIO: '2020' }, writeFile: () => {}, log: () => {}, uuid: () => 'k',
    findTorrentFn: async () => ({ torrent: release(A, nombre, idioma), candidates: 1, filters: {}, obra: { titulo: 'Peli', anio: 2020, tipo: 'movie', imdb: 'tt1' } })
  });
  return { report, ...hecho, audio: (hecho.creados[0]?.payload || hecho.creados[0])?.technical?.audio?.map(({ language }) => language) };
};

test('publicar: con el idioma comprobado se envía; sin saber qué español es, queda en borrador', async () => {
  const claro = await publicar('Peli 2020 1080p WEB-DL', 'unknown', { versiones: [version(A, [pista('spa', 'Latino'), pista('eng')])] });
  assert.deepEqual([claro.audio, claro.envios], [['es', 'en'], 1]);
  assert.equal(claro.report.aportes[0].idioma_segun, 'RemuxDB');

  const dudoso = await publicar('Peli 2020 1080p WEB-DL [Esp]', 'espanol', { versiones: [version(A, [pista('spa'), pista('eng')])] });
  assert.deepEqual([dudoso.audio, dudoso.envios], [['unknown'], 0]);
  assert.equal(dudoso.report.borrador.id, 5);
  assert.match(dudoso.report.avisos.join(), /latino o castellano/);

  const ingles = await publicar('Peli 2020 1080p WEB-DL', 'unknown', { versiones: [version(A, [pista('eng')])] });
  assert.deepEqual([ingles.creados.length, ingles.report.motivo], [0, 'sin_idioma']);
  assert.match(ingles.report.aportes[0].resultado, /RemuxDB dice que el audio es ingles/);
});

test('aunque el nombre diga español, si la base de audio ve solo otro idioma no se aporta', async () => {
  const r = await publicar('Peli 2020 1080p WEB-DL Latino', 'latino', { versiones: [version(A, [pista('eng')])] });
  assert.deepEqual([r.creados.length, r.report.motivo], [0, 'sin_idioma'], 'un «Latino» que lleva solo inglés no se aporta');
  assert.match(r.report.aportes[0].resultado, /RemuxDB dice que el audio es ingles/);
  assert.equal(r.envios, 0);
  // Y un dual con español sí: el inglés no lo impide.
  const dual = await publicar('Peli 2020 1080p WEB-DL Latino', 'latino', { versiones: [version(A, [pista('eng'), pista('spa', 'Latino')])] });
  assert.deepEqual([dual.creados.length, dual.envios], [1, 1]);
});

test('el informe guarda por qué se descartó cada torrent', async () => {
  const { search } = buscador([
    release('a'.repeat(40), 'Peli 2020 1080p WEB-DL Ingles', 'ingles', 900),
    release('b'.repeat(40), 'Peli 2020 1080p WEB-DL Latino', 'latino', 6)
  ]);
  const { torrent, filters } = await findTorrent(null, ENV, search);
  assert.equal(torrent.infoHash, 'b'.repeat(40));
  assert.ok(filters.rechazados.some(item => item.reason === 'audio no español (ingles)'), JSON.stringify(filters.rechazados));
});

test('publicar: si el archivo es una grabación de cine no se crea nada', async () => {
  const { creados, report } = await publicar('Peli 2020 1080p Latino', 'latino', { archivo: 'Peli.2020.HDTS.mkv' });
  assert.deepEqual([creados.length, report.motivo], [0, 'grabacion_cine']);
});

const barrer = async ({ path, audio = 'unknown', versiones = [], barrido = {} }) => {
  const borrador = { id: 90, revision: 2, state: 'draft', payload: { work_id: 7, kind: 'version', source: { kind: 'torrent', identifier: A }, files: [{ path, mapping_confirmed: true }], technical: { source: 'WEB-DL', audio: [{ language: audio }] } } };
  const { fetcher, hecho } = red({ versiones, borrador });
  const { report } = await runAportarApi({ fetcher, env: { ...COOKIE, UMBRA_MODO: 'borradores' }, writeFile: () => {}, log: () => {}, barrido });
  return { ...hecho, resultado: report.borradores.enviados[0], en_espera: report.borradores.en_espera };
};

test('un borrador sin idioma se completa con el audio real', async () => {
  const path = 'Peli.2020.1080p.WEB-DL.mkv';
  const bien = await barrer({ path, versiones: [version(A, [pista('spa', 'Castellano')])] });
  assert.deepEqual([bien.puts, bien.envios], [[[{ language: 'es-ES' }]], 1]);
  assert.equal(bien.resultado.idioma, 'es-ES (RemuxDB)');
  const ingles = await barrer({ path, versiones: [version(A, [pista('eng')])] });
  // La resolución sí se rellena del nombre y se guarda; el audio sigue sin inventarse.
  assert.deepEqual([ingles.puts, ingles.envios], [[[{ language: 'unknown' }]], 0]);
  assert.match(ingles.resultado.ayuda, /RemuxDB dice que el audio es .*Inglés, sin español/);
  assert.match((await barrer({ path, versiones: [version(A, [pista('spa')])] })).resultado.ayuda, /latino o castellano/);
});

test('el castellano que se supuso de «Español» se comprueba, salvo que lo confirmes', async () => {
  const caso = { path: 'Peli.2020.1080p.WEB-DL.[Esp].mkv', audio: 'es-ES' };
  assert.deepEqual((await barrer(caso)).envios, 0);
  assert.deepEqual((await barrer({ ...caso, versiones: [version(A, [pista('spa', 'Latino')])] })).puts, [[{ language: 'es' }]]);
  assert.equal((await barrer({ ...caso, barrido: { confirmados: new Set([90]) } })).envios, 1);
});

test('un borrador atrasado de cine no se envía, y uno rechazado se repasa al haber otra fuente', async () => {
  const cine = await barrer({ path: 'Peli.2020.HDTS.Latino.mkv', audio: 'es' });
  assert.deepEqual([cine.envios, cine.resultado.bloqueado], [0, true]);
  const bloqueo = extra => ({ bloqueados: { 90: { revision: 2, fecha: new Date().toISOString(), ...extra } } });
  assert.equal((await barrer({ path: 'x.1080p.mkv', audio: 'es', barrido: bloqueo({ fuentes: 'v4+RemuxDB' }) })).en_espera, 1);
  assert.equal((await barrer({ path: 'x.1080p.mkv', audio: 'es', barrido: bloqueo({ fuentes: 'v3+RemuxDB' }) })).envios, 1, 'una versión anterior del bot lo vuelve a mirar');
  assert.equal((await barrer({ path: 'x.1080p.mkv', audio: 'es', barrido: bloqueo({ fuentes: 'v2+RemuxDB' }) })).envios, 1, 'el bot sabe más que cuando se rechazó');
  assert.equal((await barrer({ path: 'x.1080p.mkv', audio: 'es', barrido: bloqueo({}) })).envios, 1);
});
