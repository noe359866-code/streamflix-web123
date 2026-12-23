import test from 'node:test';
import assert from 'node:assert/strict';
import { clearCatalogCache } from '../addon/catalog.js';
import { otraSerie } from '../addon/series-title.js';
import { episodiosEstrenados, filtrarSerie, findTorrent, readSeries, runAportesEnLote } from '../scripts/umbra-aportar-api.js';
import { resumenMarkdown } from '../scripts/umbra-resumen.js';

const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true"><a href="/perfil">Mi cuenta</a>
<form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form></body></html>`;
const AHORA = Date.parse('2026-12-22T05:00:00Z');
const video = (season, episode, released = '2020-01-01T00:00:00Z') => ({ season, episode, released });

/**
 * Catálogo con `series` = `{ Nombre: [episodios de Cinemeta] }` y una UMBRA que
 * acepta todo. `releases(titulo, '1x02')` da los archivos del torrent, o `null`.
 */
function montar(series, releases, { maximo = '20', porSerie = '3', disco = {} } = {}) {
  clearCatalogCache();
  const nombres = Object.keys(series);
  const pedidos = [];
  let creados = 0;
  let archivos = [];
  const fetcher = async (url, options = {}) => {
    const { pathname, searchParams, hostname } = new URL(String(url));
    const r = (body, status = 200) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (pathname.includes('/catalog/series/')) return r({ metas: nombres.map((name, i) => ({ id: `tt000000${i + 1}`, name, year: '2020', type: 'series' })) });
    if (pathname.includes('/catalog/')) return r({ metas: [] });
    if (hostname.includes('cinemeta')) return r({ meta: { videos: series[nombres[Number(pathname.match(/tt0*(\d+)/)[1]) - 1]] } });
    if (pathname === '/aportar') return r(PAGE);
    if (pathname === '/api/aportes/obras/buscar') return r({ results: [{ work_id: nombres.indexOf(searchParams.get('q')) + 100, title: searchParams.get('q'), year: '2020', kind: 'series' }] });
    if (pathname === '/api/aportes/opciones') {
      const nombre = nombres[Number(searchParams.get('work_id')) - 100];
      return r({ work: { id: Number(searchParams.get('work_id')), title: nombre, kind: 'series' }, episodes: series[nombre].map((item, i) => ({ id: i + 1, ...item })) });
    }
    if (pathname === '/api/mapeo/sugerir') return r({ files: [] });
    if (pathname === '/api/aportes/fuente/verificar') return r({ job: { id: 9, state: 'complete', inspection: { id: 31, files: archivos.map(path => ({ path, size_bytes: 9e9 })) } } });
    if (pathname === '/api/aportes/duplicados/comprobar') return r({});
    if (pathname === '/api/aportes' && options.method === 'POST') { creados += 1; return r({ contribution: { id: creados, revision: 1 } }); }
    return r({}, 404);
  };
  const tanda = (ahora = AHORA) => {
    pedidos.length = 0;
    return runAportesEnLote({
      fetcher, log: () => {}, now: () => ahora, sleep: async () => {}, uuid: () => 'k',
      env: { UMBRA_COOKIE: '__Host-umbra=abc123def456; umbra_entrance_seen=1', UMBRA_MODO: 'auto', UMBRA_REPORTE: 'r.json', UMBRA_ESPERA_MS: '0', UMBRA_ESTADO: 'e.json', UMBRA_ENVIAR: '', UMBRA_MAX_APORTES: maximo, UMBRA_EPISODIOS: porSerie },
      writeFile: (path, content) => { disco[path] = content; }, readFile: path => disco[path] || '',
      findTorrentFn: async (_fetcher, env) => {
        const episodio = `${env.UMBRA_TEMPORADA || 1}x${String(env.UMBRA_EPISODIO || 1).padStart(2, '0')}`;
        pedidos.push(`${env.UMBRA_TITULO} ${episodio}`);
        archivos = releases(env.UMBRA_TITULO, episodio);
        if (archivos === 'averia') throw new Error('fallo inesperado');
        if (!archivos) throw Object.assign(new Error('Sin release en español.'), { motivo: 'sin_fuente' });
        return { torrent: { name: archivos[0], infoHash: 'b'.repeat(40), quality: '1080p', languages: [{ id: 'latino' }] }, candidates: 1, filters: {} };
      }
    });
  };
  return { tanda, pedidos, disco };
}
const suelto = (titulo, episodio) => [`${titulo}.${episodio}.1080p.WEB-DL.Latino.mkv`];

test('de Cinemeta salen los episodios estrenados, en orden y sin especiales', async () => {
  const videos = [video(2, 1), video(1, 2), video(1, 1), video(0, 1), video(2, 2, '2027-01-01T00:00:00Z'), { season: 2, episode: 3 }];
  const lista = await episodiosEstrenados(async () => ({ status: 200, text: async () => JSON.stringify({ meta: { videos } }) }), 'tt1', AHORA);
  assert.deepEqual(lista.map(item => `${item.season}x${item.episode}`), ['1x1', '1x2', '2x1']);
  await assert.rejects(episodiosEstrenados(async () => ({ status: 500, text: async () => '' }), 'tt1'));
});

test('una serie empezada sigue por donde iba y las largas no bloquean a las cortas', async () => {
  const larga = Array.from({ length: 40 }, (_, i) => video(1, i + 1));
  const { tanda, pedidos, disco } = montar({ Larga: larga, Corta: [video(1, 1), video(1, 2)] }, suelto);
  await tanda();
  assert.deepEqual(pedidos, ['Larga 1x01', 'Corta 1x01']);
  const { report } = await tanda(AHORA + 1000);
  assert.deepEqual(pedidos.sort(), ['Corta 1x02', 'Larga 1x02', 'Larga 1x03', 'Larga 1x04']);
  assert.deepEqual(report.resultados.map(item => item.episodio).sort(), ['1x02', '1x02', '1x03', '1x04']);
  assert.match(resumenMarkdown(report), /4 episodio\(s\) de 2 serie\(s\)[\s\S]*Larga 1x02/);
  await tanda(AHORA + 2000);
  assert.deepEqual(pedidos, ['Larga 1x05', 'Larga 1x06', 'Larga 1x07'], 'ni repite ni vuelve a la que terminó');
  assert.equal(readSeries(disco['e.json']).get('corta|2020').hechos.size, 2);
});

test('con un pack se dan por hechos todos sus episodios', async () => {
  const { tanda, pedidos } = montar({ Serie: [1, 2, 3, 4].map(n => video(1, n)) }, (titulo, episodio) => (episodio === '1x02'
    ? ['1x02', '1x03'].flatMap(item => suelto(titulo, item)) : suelto(titulo, episodio)));
  await tanda();
  await tanda(AHORA + 1000);
  assert.deepEqual(pedidos, ['Serie 1x02', 'Serie 1x04']);
});

test('sin release en español la serie se deja, y se reintenta a los días', async () => {
  const { tanda, pedidos } = montar({ Serie: Array.from({ length: 9 }, (_, i) => video(1, i + 1)) }, (titulo, episodio) => (episodio === '1x01' ? suelto(titulo, episodio) : null), { porSerie: '6' });
  await tanda();
  const { exitCode } = await tanda(AHORA + 1000);
  assert.deepEqual([exitCode, pedidos], [0, ['Serie 1x02', 'Serie 1x03', 'Serie 1x04']]);
  await tanda(AHORA + 2000);
  assert.deepEqual(pedidos, ['Serie 1x05', 'Serie 1x06', 'Serie 1x07']);
  await tanda(AHORA + 8 * 86_400_000);
  assert.equal(pedidos[0], 'Serie 1x02');
});

test('las series aportadas antes de llevar la cuenta se retoman en el 1x02, y con 0 no se tocan', async () => {
  const estado = () => ({ 'e.json': JSON.stringify({ hechas: ['serie|2020'] }) });
  const uno = montar({ Serie: [video(1, 1), video(1, 2)] }, suelto, { disco: estado() });
  await uno.tanda();
  assert.deepEqual(uno.pedidos, ['Serie 1x02']);
  const cero = montar({ Serie: [video(1, 1), video(1, 2)] }, suelto, { disco: estado(), porSerie: '0' });
  await cero.tanda();
  assert.deepEqual(cero.pedidos, []);
});

test('un título más largo es otra serie', () => {
  for (const [release, titulo] of [['Dragon Ball Super S01E60 720p [Castellano]', 'Dragon Ball'], ['Dragon.Ball.Z.1x05', 'Dragon Ball'], ['Fear.The.Walking.Dead.S01E01', 'The Walking Dead'], ['CSI Miami S01E01', 'CSI']]) assert.equal(otraSerie(release, titulo), true, release);
  for (const [release, titulo] of [
    ['Dragon Ball 1x60 Latino', 'Dragon Ball'], ['Chernobyl (2019) WEBDL S01E03 1080p LAT', 'Chernobyl'], ['[Grupo] Naruto - 012 [1080p]', 'Naruto'],
    ['Breaking.Bad.S05E14.2012.WEB-DL.1080p-Dual-Lat', 'Breaking Bad'], ['Loki - Temporada 1 [HDTV 720p][Cap.103]', 'Loki'], ["Marvel's Daredevil S01E02", 'Daredevil'],
    ['www.web.com - Dark S02E01', 'Dark'], ['Dark 2ª Temporada Capitulo 1', 'Dark'], ['Los Simpson 10x05', 'The Simpsons'], ['Station 19 S01E02', 'Station 19']
  ]) assert.equal(otraSerie(release, titulo), false, release);
});

test('el año separa dos series con el mismo nombre', () => {
  const work = { type: 'series', name: 'One Piece', year: 1999 };
  const filtrar = (nombres, pedido) => filtrarSerie(nombres.map(name => ({ name })), work, pedido).validos.map(item => item.name);
  const quinto = { season: 1, episode: 5, anioEpisodio: 1999 };
  assert.deepEqual(filtrar(['One.Piece.S01E05.2023.1080p', 'One Piece.S01E05.1080p', 'One Piece (1999) S01E05'], quinto), ['One Piece (1999) S01E05']);
  assert.deepEqual(filtrar(['One Piece.S01E05.1080p'], quinto), ['One Piece.S01E05.1080p']);
  // El año de un release puede ser el de su temporada.
  assert.deepEqual(filtrar(['One.Piece.S20E05.2019.1080p'], { season: 20, episode: 5, anioEpisodio: 2019 }), ['One.Piece.S20E05.2019.1080p']);
  // Sin saber cuándo se estrenó el episodio, el año no descarta.
  assert.deepEqual(filtrar(['One.Piece.S20E05.2019.1080p'], { season: 20, episode: 5 }).length, 1);
});

test('findTorrent pide el episodio y no elige otra serie', async () => {
  let consulta;
  const buscar = torrents => async input => { consulta = input; return { body: JSON.stringify({ ok: true, work: { type: 'series', name: 'Dragon Ball', year: 1986 }, torrents }) }; };
  const item = (name, i) => ({ name, infoHash: String(i).repeat(40), quality: '720p', seeders: 9, languages: [{ id: 'latino' }] });
  const env = { UMBRA_TITULO: 'Dragon Ball', UMBRA_TIPO: 'series', UMBRA_EPISODIO: '1x60', UMBRA_IDIOMAS: 'latino', UMBRA_CALIDADES: '720p' };
  const super60 = item('Dragon Ball Super S01E60 720p Latino', 1);
  assert.equal((await findTorrent(null, env, buscar([super60, item('Dragon Ball S01E60 720p Latino', 2)]))).torrent.infoHash, '2'.repeat(40));
  assert.deepEqual([consulta.season, consulta.episode], [1, 60]);
  await assert.rejects(findTorrent(null, env, buscar([super60])), { motivo: 'sin_fuente' });
});

test('un fallo suelto no pone en rojo la tanda automática, pero sí la mitad o más', async () => {
  const catalogo = Object.fromEntries(['Uno', 'Dos', 'Tres'].map(nombre => [nombre, [video(1, 1)]]));
  const con = averiados => montar(catalogo, (titulo, episodio) => (averiados.includes(titulo) ? 'averia' : suelto(titulo, episodio))).tanda();
  const una = await con(['Dos']);
  assert.equal(una.exitCode, 0);
  assert.match(una.report.avisos.join(' '), /1 de 3 aportes fallaron: «Dos»/);
  assert.match(resumenMarkdown(una.report), /1 con error/);
  assert.equal((await con(['Uno', 'Dos'])).exitCode, 1);
});
