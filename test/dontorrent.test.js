import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  descargasParaEpisodio,
  parseDonTorrentBusqueda,
  parseDonTorrentFicha,
  resolucionPow,
  resolverDescargaProtegida
} from '../addon/dontorrent.js';
import { getStreams } from '../addon/index.js';

const BASE = 'https://dontorrent.bargains';
const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

// .torrent mínimo válido para el decodificador bencode del proyecto.
function torrentUnArchivo(nombre, longitud) {
  const info = `d6:lengthi${longitud}e4:name${Buffer.byteLength(nombre)}:${nombre}12:piece lengthi16384e6:pieces20:${'a'.repeat(20)}e`;
  return Buffer.concat([
    Buffer.from('d4:info'),
    Buffer.from(info, 'utf8'),
    Buffer.from('e')
  ]);
}

function respuesta(cuerpo, { status = 200, json = false } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(),
    json: async () => (typeof cuerpo === 'string' ? JSON.parse(cuerpo) : cuerpo),
    text: async () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
    arrayBuffer: async () => (Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(String(cuerpo)))
  };
}

test('DonTorrent: la búsqueda descarta anclas ajenas y separa la calidad del título', async () => {
  const filas = parseDonTorrentBusqueda(await fixture('dontorrent-busqueda.html'), BASE);
  assert.equal(filas.length, 4);
  assert.deepEqual(filas[0], {
    title: 'Mother Mary',
    quality: 'BluRay-1080p',
    category: 'movie',
    year: undefined,
    url: `${BASE}/pelicula/31347/Mother-Mary`
  });
  assert.equal(filas[2].category, 'series');
  assert.equal(filas[2].quality, 'HDTV');
});

test('DonTorrent: ficha de película con un enlace protegido y metadatos', async () => {
  const ficha = parseDonTorrentFicha(await fixture('dontorrent-pelicula.html'), `${BASE}/pelicula/31347/Mother-Mary`);
  assert.equal(ficha.type, 'movie');
  assert.equal(ficha.year, 2026);
  assert.equal(ficha.quality, 'BluRay-1080p');
  assert.equal(ficha.originalTitle, 'Mother Mary');
  assert.deepEqual(ficha.sueltos.map(d => d.contentId), ['31347']);
  assert.equal(ficha.sueltos[0].tabla, 'peliculas');
});

test('DonTorrent: la ficha de serie empareja cada fila con su episodio', async () => {
  const ficha = parseDonTorrentFicha(await fixture('dontorrent-serie.html'), `${BASE}/serie/131877/131877/La-edad-dorada-4-Temporada`);
  assert.equal(ficha.type, 'series');
  assert.equal(ficha.porEpisodio.length, 3);
  const descarga = descargasParaEpisodio(ficha, { type: 'series', season: 4, episode: 2 });
  assert.equal(descarga.length, 1);
  assert.equal(descarga[0].contentId, '987002');
  // Un episodio que la ficha no publica no debe devolver descargas de otro capítulo.
  assert.deepEqual(descargasParaEpisodio({ ...ficha, sueltos: [] }, { type: 'series', season: 4, episode: 9 }), []);
});

test('DonTorrent: el reto SHA-256 se resuelve en local con la dificultad indicada', () => {
  const reto = 'reto-de-prueba-' + Date.now();
  for (const dificultad of [2, 3]) {
    const nonce = resolucionPow(reto, dificultad);
    assert.equal(typeof nonce, 'number');
    assert.ok(createHash('sha256').update(`${reto}${nonce}`, 'utf8').digest('hex').startsWith('0'.repeat(dificultad)));
  }
  assert.equal(resolucionPow('', 3), null);
});

test('DonTorrent: resolverDescargaProtegida hace generate → validate y normaliza la URL', async () => {
  const llamadas = [];
  const fetcher = async (url, init) => {
    const cuerpo = JSON.parse(init.body);
    llamadas.push({ url, accion: cuerpo.action });
    if (cuerpo.action === 'generate') return respuesta({ success: true, challenge: 'ch', difficulty: 2 });
    return respuesta({ success: true, download_url: '//cdn.example.com/a.torrent' });
  };
  const destino = await resolverDescargaProtegida(fetcher, BASE, `${BASE}/pelicula/1/x`, { contentId: '1', tabla: 'peliculas' });
  assert.equal(destino, 'https://cdn.example.com/a.torrent');
  assert.deepEqual(llamadas.map(l => l.accion), ['generate', 'validate']);
  assert.ok(llamadas.every(l => l.url === `${BASE}/api_validate_pow.php`));

  const fallo = async (url, init) => (JSON.parse(init.body).action === 'generate'
    ? respuesta({ success: false, error: 'sin cupo' })
    : respuesta({}));
  await assert.rejects(resolverDescargaProtegida(fallo, BASE, `${BASE}/pelicula/1/x`, { contentId: '1', tabla: 'peliculas' }), /sin cupo/);
});

test('DonTorrent: getStreams devuelve un stream con magnet del .torrent resuelto por PoW', async () => {
  const torrent = torrentUnArchivo('Mother.Mary.2026.1080p.BluRay.mkv', 900 * 1024 * 1024);
  const infoHash = createHash('sha1')
    .update(torrent.subarray(torrent.indexOf('4:infod') + 6, torrent.length - 1))
    .digest('hex');
  const busqueda = await fixture('dontorrent-busqueda.html');
  const ficha = await fixture('dontorrent-pelicula.html');

  const fetcher = async (url, init = {}) => {
    const destino = String(url);
    if (destino.includes('cinemeta')) return respuesta({ meta: { name: 'Mother Mary', year: '2026' } });
    if (destino.includes('imdb.com')) return respuesta('<html><body>sin akas</body></html>');
    if (destino.endsWith('/buscar')) return respuesta(busqueda);
    if (destino.includes('/pelicula/31347/')) return respuesta(ficha);
    if (destino.includes('api_validate_pow.php')) {
      const cuerpo = JSON.parse(init.body);
      if (cuerpo.action === 'generate') return respuesta({ success: true, challenge: 'ch', difficulty: 2 });
      return respuesta({ success: true, download_url: `${BASE}/descarga/31347.torrent` });
    }
    if (destino.endsWith('/descarga/31347.torrent')) return respuesta(torrent);
    return respuesta('', { status: 404 });
  };

  const streams = await getStreams('movie', 'tt1234567', fetcher, {
    providers: ['dontorrent'], qualities: ['1080p', '720p', '2160p', 'other'], languages: ['castellano', 'unknown'], sort: 'seeders', limit: 10
  });

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Torrent Pro');
  assert.ok(streams[0].title.includes('Mother Mary') && streams[0].title.includes('DonTorrent'));
  assert.equal(streams[0].infoHash, infoHash);
  assert.ok(Array.isArray(streams[0].sources) && streams[0].sources.some(s => s.startsWith('tracker:')));
});
