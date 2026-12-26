import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crearConsultorAudio } from '../addon/umbra-audio.js';
import { averiguarOrigen, leerVersiones } from '../addon/umbra-origen.js';
import { parseCineCalidadMovieHtml } from '../addon/cinecalidad.js';
import { findTorrent, runAportarApi } from '../scripts/umbra-aportar-api.js';

const A = 'a'.repeat(40);
let serie = 0;
/** Una versión con la forma de RemuxDB. */
const copia = (filename, duration, { hash = String(++serie).padStart(40, '0'), codec = 'h264', bits = 8e6, size = 5e9 + ++serie, cortes = [], audio = [] } = {}) => ({
  content_hash: `c${++serie}`, size, duration, bitrate: bits + 6e5, chapters: cortes.map(start_time => ({ start_time })),
  tracks: [{ kind: 'video', codec, width: 1920, bit_rate: bits }, { kind: 'audio', bit_rate: 6e5, language: 'spa', title: 'Latino' }, ...audio],
  sources: [{ kind: 'torrent', filename, torrent_info_hash: hash }]
});
const varias = (marca, duration, n, opciones) => Array.from({ length: n }, (_, i) => copia(`Peli.2020.1080p.${marca}-G${serie}${i}.mkv`, duration, opciones));
const DISCO = () => varias('BluRay.x264', 7200.5, 4);
const WEB = () => [copia('Peli.2020.1080p.AMZN.WEB-DL.H.264-A.mkv', 7188, { bits: 9e6 }), copia('Peli.2020.1080p.NF.WEB-DL.H.264-B.mkv', 7188.02, { bits: 6e6 }), copia('Peli.2020.1080p.WEB-DL.H.264-C.mkv', 7188, { bits: 5e6 })];
const de = (propia, otras, extra) => averiguarOrigen(leerVersiones([propia, ...otras]), { hash: A, ...extra });
const muda = (duracion, opciones) => copia('Peli.2020.1080p-dual-lat.mp4', duracion, { hash: A, ...opciones });

test('la duración dice si una copia sale del disco o de streaming', () => {
  const todas = [...DISCO(), ...WEB()];
  assert.equal(de(muda(7200.48), todas).origen, 'Blu-ray');
  assert.match(de(muda(7200.48), todas).segun, /4 copias/);
  assert.equal(de(muda(7188), todas).familia, 'web');
  assert.equal(de(muda(7150), todas), null, 'no dura como ninguna');
  assert.equal(de(muda(7200.5), DISCO().slice(0, 2)), null, 'dos copias son pocas');
  assert.equal(de(muda(7200.5), [...DISCO(), ...varias('WEB-DL', 7200.5, 3)]), null, 'no se ponen de acuerdo');
  assert.equal(averiguarOrigen(leerVersiones(todas), { hash: A }), null, 'nadie ha leído este torrent');
  assert.deepEqual([averiguarOrigen(), leerVersiones({ error: 'x' }), leerVersiones([null])[0].origen], [null, [], '']);
});

test('WEB-DL, WEBRip o sin decidir, según el vídeo', () => {
  assert.equal(de(muda(7188, { bits: 6.01e6 }), WEB()).origen, 'WEB-DL', 'el mismo vídeo que otro WEB-DL');
  assert.equal(de(muda(7188, { bits: 2e6 }), WEB()).origen, 'WEBRip', 'pesa mucho menos que cualquier original');
  assert.equal(de(muda(7188, { bits: 6e6, codec: 'hevc' }), WEB()).origen, 'WEBRip', 'convertido a otro códec');
  assert.equal(de(copia('Peli.2020.1080p.h265.10bit.mkv', 7188, { hash: A, bits: 7e6 }), WEB()).origen, 'WEBRip', 'su nombre dice que está recodificado');
  const { origen, familia } = de(muda(7188, { bits: 7e6 }), WEB());
  assert.deepEqual([origen, familia], ['', 'web'], 'entre medias no se elige');
});

test('los capítulos no deciden solos, pero desmienten', () => {
  const cortes = [300, 900, 1700, 2500, 4000];
  assert.equal(de(muda(7100, { cortes }), varias('BluRay', 7200, 4, { cortes })), null);
  assert.equal(de(muda(7188, { cortes }), [...WEB(), ...varias('BluRay', 7200, 4, { cortes })]), null);
});

test('el mismo archivo con otro nombre lo dice, salvo que se contradigan', () => {
  assert.equal(de(muda(7000, { size: 4e9 }), [copia('Peli.BDRip.mkv', 7000, { size: 4e9 })], { bytes: 4e9 }).origen, 'Blu-ray');
  assert.equal(de(muda(7000, { size: 4e9 }), [copia('a.BDRip.mkv', 7000, { size: 4e9 }), copia('b.WEB-DL.mkv', 7000, { size: 4e9 })], { bytes: 4e9 }), null);
  assert.equal(averiguarOrigen([], { hash: A, ficha: { nombre: 'Peli 2020 1080p WEB-DL', tipo: '' } }).segun, 'TorrentClaw, otro nombre del mismo archivo');
  assert.equal(averiguarOrigen([], { hash: A, ficha: { nombre: 'Peli 2020 HDCAM', tipo: 'bluray' } }), null);
  assert.equal(averiguarOrigen([], { hash: A, ficha: { nombre: 'Peli 2020', tipo: 'bluray' } }).origen, 'Blu-ray');
  assert.equal(de(muda(7188), WEB(), { ficha: { nombre: 'Peli', tipo: 'bluray' } }), null, 'la duración lo desmiente');
});

const respuesta = body => ({ status: 200, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const claw = extra => ({ results: [{ imdbId: 'tt1', torrents: [{ infoHash: A, rawTitle: 'Peli 1080p latino', sourceType: null, sizeBytes: 2e9, scanStatus: 'success', videoInfo: { codec: 'hevc', width: 1920, duration: 7188.01 }, ...extra }] }] });

test('lo que TorrentClaw ha medido se compara con las copias de RemuxDB', async () => {
  const consultar = async (torrent, obra = { imdb: 'tt1' }) => {
    const peticiones = [];
    const consultor = crearConsultorAudio({
      env: { UMBRA_REMUXDB: '1', TORRENTCLAW_API_KEY: 'k' },
      fetcher: async url => { peticiones.push(url); return respuesta(url.includes('remuxdb') ? WEB() : claw(torrent)); }
    });
    await consultor.deObra(obra);
    const hallado = await consultor.origenDe(A.toUpperCase(), obra);
    assert.equal(peticiones.length, 2, 'el origen no gasta más peticiones');
    return hallado;
  };
  assert.equal((await consultar({})).origen, 'WEBRip');
  assert.equal(await consultar({ scanStatus: 'dht_files' }), null, 'sin analizar no hay medidas');
  // La duración de un pack no es la del episodio que se compara.
  assert.equal(await consultar({ episode: null }, { imdb: 'tt1', season: 1, episode: 2 }), null);
  assert.equal((await consultar({ episode: 2 }, { imdb: 'tt1', season: 1, episode: 2 })).origen, 'WEBRip');
});

// ── El bot ──────────────────────────────────────────────────────────────────

const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok"></head><body data-authenticated="true"><a href="/perfil">x</a><form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok"></form></body></html>`;
const NOMBRE = 'Peli.2020.1080p-dual-lat.mp4';
function red(versiones, { borrador = null, externo = 'tt1' } = {}) {
  const hecho = { creados: [], puts: [], envios: 0 };
  const obra = { id: 7, work_id: 7, title: 'Peli', year: '2020', kind: 'movie', external_id: externo };
  const fetcher = async (url, options = {}) => {
    const { hostname, pathname } = new URL(String(url));
    const body = options.body ? JSON.parse(options.body) : null;
    if (hostname.includes('remuxdb')) return respuesta(pathname.includes('tt1/') ? versiones : []);
    if (hostname.includes('cinemeta')) return { ...respuesta({}), ok: true, json: async () => ({ metas: [{ id: 'tt1', imdb_id: 'tt1', type: 'movie', name: 'Peli', releaseInfo: '2020' }] }), text: async () => JSON.stringify({ metas: [{ id: 'tt1', imdb_id: 'tt1', type: 'movie', name: 'Peli', releaseInfo: '2020' }] }) };
    if (pathname === '/aportar') return respuesta(PAGE);
    if (pathname === '/api/aportes/obras/buscar') return respuesta({ results: [obra] });
    if (pathname === '/api/aportes/opciones') return respuesta({ work: obra });
    if (pathname === '/api/aportes/fuente/verificar') return respuesta({ job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: NOMBRE, size_bytes: 5e9 }], metadata_verified: true } } });
    if (pathname === '/api/aportes/duplicados/comprobar') return respuesta({});
    if (/\/submit$/.test(pathname)) { hecho.envios += 1; return respuesta({ contribution: { id: 5, state: 'submitted' } }); }
    if (pathname === '/api/aportes/90') {
      if (options.method === 'PUT') { hecho.puts.push(body.payload.technical.source); borrador = { ...borrador, revision: 3, payload: body.payload }; }
      return respuesta({ contribution: borrador });
    }
    if (pathname === '/api/aportes' && options.method === 'POST') { hecho.creados.push((body.payload || body).technical.source); return respuesta({ contribution: { id: 5, revision: 1 } }); }
    if (pathname === '/api/aportes') return respuesta({ contributions: borrador ? [{ id: 90, state: 'draft', revision: 2 }] : [] });
    return { ...respuesta({}), status: 404 };
  };
  return { fetcher, hecho };
}
const ENV = { UMBRA_COOKIE: '__Host-umbra=abc123def456; umbra_entrance_seen=1', UMBRA_REPORTE: 'x.json', UMBRA_REMUXDB: '1', UMBRA_IDIOMAS: 'castellano,latino,espanol' };
const correr = async (versiones, env, opciones) => {
  const { fetcher, hecho } = red(versiones, opciones);
  const { report } = await runAportarApi({ fetcher, env: { ...ENV, ...env }, writeFile: () => {}, log: () => {}, uuid: () => 'k' });
  return { ...hecho, report };
};

test('un magnet que no dice su origen se publica con el averiguado', async () => {
  const magnet = { UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Peli', UMBRA_ANIO: '2020', UMBRA_MAGNET: `magnet:?xt=urn:btih:${A}&dn=${NOMBRE}` };
  // Con el id de IMDb en la ficha o buscándolo por el título.
  for (const externo of ['tt1', '555']) {
    const { creados, envios, report } = await correr([muda(7200.5), ...DISCO()], magnet, { externo });
    assert.deepEqual([creados, envios], [['Blu-ray'], 1], report.error);
    assert.match(report.aportes[0].origen_segun, /dura lo mismo que 4 copias/);
  }
  const nadie = await correr([], magnet);
  assert.deepEqual([nadie.creados, nadie.report.motivo], [[], 'sin_origen']);
  const dudoso = await correr([muda(7188, { bits: 7e6 }), ...WEB()], magnet);
  assert.deepEqual([dudoso.creados, dudoso.report.motivo], [[], 'sin_origen']);
  assert.match(dudoso.report.aportes[0].resultado, /streaming, pero no se sabe si es WEB-DL o WEBRip/);
});

test('un borrador sin origen se completa y se envía', async () => {
  const borrador = () => ({ id: 90, revision: 2, state: 'draft', payload: { work_id: 7, kind: 'version', source: { kind: 'torrent', identifier: A }, files: [{ path: NOMBRE, size_bytes: 5e9, mapping_confirmed: true }], technical: { source: 'unknown', audio: [{ language: 'es' }] } } });
  const bien = await correr([muda(7200.5), ...DISCO()], { UMBRA_MODO: 'borradores' }, { borrador: borrador() });
  assert.deepEqual([bien.puts, bien.envios], [['Blu-ray'], 1]);
  assert.match(bien.report.borradores.enviados[0].origen, /^Blu-ray \(dura lo mismo/);
  const mal = await correr([], { UMBRA_MODO: 'borradores' }, { borrador: borrador() });
  // La resolución del nombre sí se guarda; el origen sigue sin inventarse y no se envía.
  assert.deepEqual([mal.puts, mal.envios], [['unknown'], 0]);
  const dudoso = await correr([muda(7188, { bits: 7e6 }), ...WEB()], { UMBRA_MODO: 'borradores' }, { borrador: borrador() });
  assert.match(dudoso.report.borradores.enviados[0].ayuda, /WEB-DL o WEBRip/);
});

test('el buscador prefiere el release cuyo origen se puede averiguar', async () => {
  const release = (infoHash, seeders) => ({ infoHash, name: 'Peli 2020 1080p Latino', quality: '1080p', seeders, languages: [{ id: 'latino' }] });
  const search = async () => ({ body: JSON.stringify({ ok: true, work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt1' }, torrents: [release('b'.repeat(40), 900), release(A, 6)] }) });
  const consultor = crearConsultorAudio({ env: ENV, fetcher: async () => respuesta([muda(7200.5), ...DISCO()]) });
  const { torrent } = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'latino', UMBRA_CALIDADES: '1080p' }, search, consultor);
  assert.deepEqual([torrent.infoHash, torrent.origen], [A, 'Blu-ray']);
});

test('CineCalidad no se inventa que un 1080p sea Blu-ray', () => {
  const { directMagnets } = parseCineCalidadMovieHtml(`<a href="magnet:?xt=urn:btih:${A}">Descargar 1080p</a>`);
  assert.equal(directMagnets[0].quality, '1080p');
});
