import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { getStreams } from '../addon/index.js';
import { packTraeTemporada, queryPacksEnEspanol } from '../addon/packs.js';

const benc = valor => {
  if (typeof valor === 'number') return `i${valor}e`;
  if (Array.isArray(valor)) return `l${valor.map(benc).join('')}e`;
  if (typeof valor === 'object') return `d${Object.keys(valor).sort().map(clave => benc(clave) + benc(valor[clave])).join('')}e`;
  return `${Buffer.byteLength(valor)}:${valor}`;
};
const pack = (name, archivos) => {
  const info = { name, 'piece length': 16384, pieces: 'x'.repeat(20), files: archivos.map(ruta => ({ length: 200_000_000 + ruta.length, path: ruta.split('/') })) };
  return { hash: createHash('sha1').update(benc(info)).digest('hex'), datos: Buffer.from(benc({ announce: 'udp://tracker.opentrackr.org:1337/announce', info })) };
};
const SIMPSON = pack('Los Simpson', ['Temporada 09/9x05.avi', 'Temporada 10/10x04.avi', 'Temporada 10/10x05.avi', 'Temporada 10/10x05.srt']);
const HD = pack('Temporada 10 HD', ['parte 1.mkv', 'parte 2.mkv']);
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

test('packTraeTemporada entiende los nombres reales', () => {
  for (const [nombre, dentro, fuera] of [
    ['Los Simpson Español latino temporadas 1-10', [1, 5, 10], [11]],
    ['Los Simpson - Español - Temporadas 1 a 10', [10], [12]],
    ['Los Simpsons Temporada 16 1080p Latino', [16], [1, 10]],
    ['Breaking Bad 1ª 2ª 3ª 4ª 5ª Temporadas', [1, 3, 5], [6]],
    ['La casa de papel 2018 2ª Temporada Completa [1080p WEB-DL]', [2], [1]],
    ['Aquí no hay quien viva Serie completa Castellano', [1, 4], []],
    ['Friends Temporada 5 HDTV 720p Castellano-Inglés', [5], [7, 72]],
    ['Friends Castellano', [], [1, 5]],
    ['Friends Temporada 5 Capítulo 3 Castellano', [], [5]],
    ['Friends S05E03 Castellano', [], [5]]
  ]) {
    for (const temporada of dentro) assert.equal(packTraeTemporada(nombre, temporada), true, `${nombre} · ${temporada}`);
    for (const temporada of fuera) assert.equal(packTraeTemporada(nombre, temporada), false, `${nombre} · ${temporada}`);
  }
});

test('un episodio que solo está en un pack en español se ofrece con su archivo', async () => {
  const consultas = [];
  const fetcher = async (url, options = {}) => {
    const { hostname, pathname } = new URL(url);
    if (hostname.includes('cinemeta')) return json({ meta: { name: 'The Simpsons', releaseInfo: '1989-' } });
    if (hostname === 'query.wikidata.org') return json({ results: { bindings: [{ original: { value: 'The Simpsons' }, titulo: { value: 'Los Simpson' } }] } });
    if (hostname === 'api.knaben.org') {
      const { query } = JSON.parse(options.body);
      consultas.push(query);
      return json({ hits: query !== 'Los Simpson temporada' ? [] : [
        { title: 'Los Simpson Espa&ntilde;ol latino temporadas 1-10', hash: SIMPSON.hash, bytes: 45e9, seeders: 8 },
        { title: 'Los Simpsons Temporada 10 Castellano', hash: HD.hash, bytes: 9e9, seeders: 5 },
        { title: 'Los Simpson temporada 10 Dublado', hash: 'c'.repeat(40), bytes: 9e9, seeders: 90 },
        { title: 'Los Simpson temporada 11 Latino', hash: 'd'.repeat(40), bytes: 9e9, seeders: 90 }
      ] });
    }
    const torrent = [SIMPSON, HD].find(({ hash }) => pathname.includes(hash.toUpperCase()));
    if (hostname.startsWith('itorrents.') && torrent) return new Response(torrent.datos);
    throw new Error(`fuera de la prueba: ${url}`);
  };
  const config = { providers: ['knaben', 'divxtotal'], qualities: ['2160p', '1080p', '720p', 'other'], languages: ['latino', 'castellano', 'espanol'], sort: 'seeders', limit: 10, srrdb: false };
  const streams = await getStreams('series', 'tt0096697:10:5', fetcher, config, {});
  // El segundo pack no dice qué archivo es cada episodio: no se ofrece a ciegas.
  assert.deepEqual(streams.map(({ infoHash, fileIdx }) => [infoHash, fileIdx]), [[SIMPSON.hash, 2]]);
  assert.match(streams[0].title, /Los Simpson Español latino temporadas 1-10 S10E05/);
  assert.equal(consultas.filter(query => query === 'Los Simpson temporada').length, 1);
  consultas.length = 0;
  await getStreams('series', 'tt0096697:10:5', fetcher, { ...config, providers: ['knaben'] }, {});
  assert.equal(consultas.some(query => /temporada$/.test(query)), false, 'sin webs españolas activas no se buscan packs');
});

test('un .torrent que no es el del pack no se usa', async () => {
  const buscar = async () => [{ name: 'Los Simpson temporada 10 Latino', hash: 'e'.repeat(40), seeders: 3 }];
  const fetcher = async url => (url.includes('itorrents') ? new Response(SIMPSON.datos) : json({}));
  assert.deepEqual(await queryPacksEnEspanol(fetcher, { imdb: '', meta: { name: 'Los Simpson' }, season: 10, episode: 5 }, buscar), []);
});

test('una caché lenta no frena el buscador y el pack sale la próxima vez', async () => {
  const buscar = async () => ['a', 'b'].map((letra, i) => ({ name: `Los Simpson temporada 10 Latino ${letra}`, hash: [SIMPSON, HD][i].hash, seeders: 9 - i }));
  let soltar;
  const espera = new Promise(resolve => { soltar = resolve; });
  let leyendo = 0;
  let maximo = 0;
  const pedidos = [];
  const fetcher = async url => {
    if (!url.includes('itorrents')) return json({});
    pedidos.push(url);
    maximo = Math.max(maximo, ++leyendo);
    await espera;
    leyendo -= 1;
    return new Response([SIMPSON, HD].find(({ hash }) => url.includes(hash.toUpperCase())).datos);
  };
  const pedir = async esperaMs => {
    let pendientes = 0;
    const items = await queryPacksEnEspanol(fetcher, { imdb: '', meta: { name: 'Los Simpson' }, season: 10, episode: 4 }, buscar, { esperaMs, alQuedarPendiente: () => { pendientes += 1; } });
    return { indices: items.map(item => item.fileIdx), pendientes };
  };
  assert.deepEqual(await pedir(20), { indices: [], pendientes: 2 });
  soltar();
  assert.deepEqual(await pedir(2000), { indices: [1], pendientes: 0 });
  assert.deepEqual([pedidos.length, maximo], [2, 1], 'cada pack se lee una vez, y de uno en uno');
});
