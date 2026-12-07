import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  buscarDonTorrent,
  descargasParaEpisodio,
  esDestinoPublico,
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

test('DonTorrent: en una ficha de serie el pack y los enlaces de episodio no se mezclan', async () => {
  const ficha = parseDonTorrentFicha(await fixture('dontorrent-serie-pack.html'), `${BASE}/serie/1/1/La-edad-dorada-4-Temporada`);
  assert.equal(ficha.porEpisodio.length, 2);
  // El pack de temporada es el único enlace "suelto"; la navegación (contacto, aviso legal) se descarta.
  assert.deepEqual(ficha.sueltos.map(d => d.torrentUrl), [`${BASE}/descargas/pack-4x01-4x02.torrent`]);
  // Un capítulo que la ficha no publica no debe reutilizar el enlace de otro capítulo ni el pack.
  assert.deepEqual(descargasParaEpisodio(ficha, { type: 'series', season: 4, episode: 9 }), []);
  assert.equal(descargasParaEpisodio(ficha, { type: 'series', season: 4, episode: 1 }).length, 1);
});

test('DonTorrent: un enlace de descarga directa no arrastra el enlace de navegación de la ficha', async () => {
  const html = `<h1>Descargar Película Año 2025 Torrent Gratis</h1><p><b>Formato:</b> MicroHD-1080p</p>
    <a href="/pelicula/999/Otra" download>Descargar otra ficha</a>
    <a href="https://dontorrent.bargains/aviso-legal" download>Aviso</a>
    <a href="https://cdn.example.com/peli-2025.torrent" download>Descargar</a>`;
  const ficha = parseDonTorrentFicha(html, `${BASE}/pelicula/1/Pelicula`);
  assert.deepEqual(ficha.sueltos.map(d => d.torrentUrl), ['https://cdn.example.com/peli-2025.torrent']);
  assert.equal(ficha.year, 2025);
});

test('DonTorrent: la ficha publica el título original y sin él no se encontraría la serie', async () => {
  // DonTorrent titula en español ("La edad dorada"); Stremio pide en inglés ("The Gilded Age").
  const ficha = parseDonTorrentFicha(await fixture('dontorrent-serie.html'), `${BASE}/serie/131877/131877/La-edad-dorada-4-Temporada`);
  assert.equal(ficha.originalTitle, 'The Gilded Age');
  // El pack .torrent tampoco lleva el título español ni el inglés, así que la ficha es la única pista.
  const fichaSinOriginal = await fixture('dontorrent-serie.html');
  assert.ok(fichaSinOriginal.includes('Título original'));
});

test('DonTorrent: el episodio resuelto apunta al archivo correcto dentro del pack', async () => {
  const { packTorrent } = await import('./helpers/bencode.js');
  const { parseTorrent } = await import('../addon/torrent-file.js');
  const { selectVideoFile } = await import('../addon/torrent-file.js');
  const pack = packTorrent(['La.edad.dorada.S04E01.1080p.mkv', 'La.edad.dorada.S04E02.1080p.mkv']);
  const torrent = parseTorrent(pack);
  assert.equal(torrent.files.length, 2);
  assert.equal(selectVideoFile(torrent, { type: 'series', season: 4, episode: 2 }).fileIdx, 1);
  assert.equal(selectVideoFile(torrent, { type: 'series', season: 4, episode: 9 }), null);
});

test('DonTorrent: un dominio aparcado no se confunde con una búsqueda vacía', async () => {
  const resp = html => ({ ok: true, status: 200, text: async () => html });
  const buscarCon = html => buscarDonTorrent(async () => resp(html), BASE, 'dune');

  // Búsqueda legítima sin resultados: [] y el dominio se da por bueno (no debe rotar).
  assert.deepEqual(await buscarCon('<p>Has buscado por <b>Título</b> con el valor <b>zzz</b>.</p><p>Sin resultados</p>'), []);
  // Dominio caducado/aparcado: debe fallar para que withSiteFallback pruebe el siguiente.
  await assert.rejects(() => buscarCon('<html><body><h1>This domain is for sale</h1></body></html>'), /no parece DonTorrent/);
  // La página real sí pasa el filtro y devuelve sus filas.
  const real = await buscarCon(await fixture('dontorrent-busqueda.html'));
  assert.ok(real.length >= 3);
});

test('DonTorrent: la URL de descarga que devuelve el servidor no puede apuntar a la red interna', () => {
  // La respuesta del PoW dicta a dónde ir: si se aceptara tal cual, seria un SSRF.
  for (const interna of ['http://169.254.169.254/latest/meta-data/', 'http://localhost:3000/', 'http://127.0.0.1/',
    'http://10.0.0.5/x.torrent', 'http://192.168.1.10/x.torrent', 'http://[::1]/', 'http://172.16.0.1/', 'file:///etc/passwd',
    'http://[::ffff:127.0.0.1]/', 'http://metadata.google.internal/x']) {
    assert.equal(esDestinoPublico(interna), false, interna);
  }
  for (const publica of [`${BASE}/descarga/987002.torrent`, 'https://cdn.dontorrent.gs/x.torrent']) {
    assert.equal(esDestinoPublico(publica), true, publica);
  }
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
