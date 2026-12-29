import test from 'node:test';
import assert from 'node:assert/strict';
import { clasificaIdiomas, languagesOf } from '../addon/languages.js';
import { rankTorrents } from '../addon/umbra-aportar.js';
import { idiomasEn } from '../scripts/umbra-aportar-api.js';

// «El», «de», «it», «no» o «da» son códigos ISO de dos letras (griego, alemán,
// italiano, noruego, danés). Delante de la palabra «audio» el detector aceptaba
// cualquier código suelto, así que «El Protegido … Dual Audio» se leía como
// griego: el torrent se descartaba por «audio no español» y los borradores que
// sí pasaban declaraban pistas que el release no tiene.
const TITULOS_CON_PALABRA_CLAVE = [
  'El Protegido 2000 1080p WEB-DL Dual Audio',
  'El Padrino 1080p Audio',
  'De la nada 1080p Dual Audio',
  'It Follows 1080p Dual Audio',
  'He Never Died 1080p Dual Audio',
  'Da 5 Bloods 1080p Dual Audio',
  'No es pais para viejos 1080p Dual Audio'
];

test('un artículo del título no es una pista de audio', () => {
  const casos = {
    'El Protegido 1080p [Dual Audio]': 'unknown',
    'El Protegido 2000 1080p WEB-DL Dual Audio': 'unknown',
    'De la nada 1080p Dual Audio': 'unknown',
    'It Follows 1080p Dual Audio': 'unknown',
    'He Never Died 1080p Dual Audio': 'unknown',
    'Da 5 Bloods 1080p Dual Audio': 'unknown',
    'No es pais para viejos 1080p Dual Audio': 'unknown',
    'El Señor de los Anillos 1080p Audio Latino': 'latino'
  };
  for (const [nombre, esperado] of Object.entries(casos)) {
    assert.equal(languagesOf(nombre).join('+'), esperado, nombre);
  }
  // «El» sólo no inventa nada; tampoco el título comercial de una película.
  assert.deepEqual(languagesOf('El Protegido'), ['unknown']);
  assert.deepEqual(languagesOf('El'), ['unknown']);
});

test('los códigos sueltos siguen valiendo junto a «audio», en etiquetas y sin negación', () => {
  const casos = {
    'Example EN audio 1080p': 'ingles',
    'Peli 1080p Audio DE': 'aleman',
    'Peli 1080p [DE]': 'aleman',
    'Peli 2023 [1080p Ita Eng SubS SPA]': 'ingles+italiano',
    'Peli 1080p Sin audio DE': 'unknown',
    'Peli 1080p No audio IT': 'unknown'
  };
  for (const [nombre, esperado] of Object.entries(casos)) {
    assert.equal(languagesOf(nombre).join('+'), esperado, nombre);
  }
});

test('el aportador no descarta por «audio no español» un dual sin variante', () => {
  // La puerta del aporte: sólo se omite con la lista completa y sin español.
  for (const nombre of TITULOS_CON_PALABRA_CLAVE) {
    const ids = languagesOf(nombre);
    assert.equal(clasificaIdiomas(ids, { completo: true }), 'desconocido', nombre);
    assert.ok(!ids.some(id => id !== 'unknown'), `${nombre} → ${ids.join(', ')}`);
  }
});

test('el buscador del aportador no rechaza el título por un idioma inventado', () => {
  const torrent = nombre => ({
    name: nombre,
    infoHash: 'a'.repeat(40),
    quality: '1080p',
    seeders: 20,
    sizeBytes: 4_000_000_000,
    languages: languagesOf(nombre).filter(id => id !== 'unknown').map(id => ({ id }))
  });
  const { chosen, rejected } = rankTorrents([torrent('El Protegido 2000 1080p Dual Audio')], {
    languages: ['castellano', 'latino', 'espanol'],
    qualities: ['1080p', '2160p'],
    spanishOnly: true,
    requireLanguage: false,
    allowUnknownSeeders: true,
    max: 5
  });
  assert.deepEqual(rejected, []);
  assert.equal(chosen.length, 1);
});

test('idiomasEn lee los mismos nombres que el buscador y no añade pistas falsas', () => {
  assert.deepEqual(idiomasEn(['El Protegido 2000 1080p WEB-DL Dual Audio.mkv']), []);
  assert.deepEqual(idiomasEn(['El.Protegido.2000.1080p.WEB-DL.Dual.Latino-Castellano.mkv']).sort(), ['castellano', 'latino']);
  assert.deepEqual(idiomasEn(['El Protegido 2000 1080p Audio Latino.mkv']), ['latino']);
});

// El mismo fallo llegaba al cuerpo del aporte: el borrador declaraba una pista
// de griego (`el`) que el release no trae.
test('el borrador no declara pistas que el nombre del torrent no trae', async () => {
  const BTIH = 'c'.repeat(40);
  const page = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok"></head>
<body data-authenticated="true"><form action="/salir" method="post">
<input type="hidden" name="csrf_token" value="tok"></form></body></html>`;
  const fetcher = async (url, options = {}) => {
    const method = options.method || 'GET';
    const path = new URL(String(url)).pathname;
    const respond = (body) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    if (path === '/aportar') return { status: 200, headers: { get: () => 'text/html' }, text: async () => page };
    if (path === '/api/aportes/obras/buscar') return respond({ results: [{ id: 42, title: 'El protegido', year: 2000, kind: 'movie' }], has_more: false });
    if (path === '/api/aportes/fuente/verificar') {
      const files = [{ path: 'El Protegido 2000 1080p WEB-DL Dual Audio/peli.mkv', size_bytes: 1000e9 }];
      return respond({ job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files, metadata_verified: true } } });
    }
    if (path === '/api/aportes/duplicados/comprobar') return respond({});
    if (path === '/api/aportes' && method === 'POST') return respond({ contribution: { id: 5, revision: 1, state: 'draft' } });
    if (path === '/api/aportes/5/submit') return respond({ contribution: { id: 5, revision: 2, state: 'submitted' } });
    return { status: 404, headers: { get: () => null }, text: async () => '{"error":"not_found"}' };
  };
  const torrent = {
    torrent: { name: 'El Protegido 2000 1080p WEB-DL Dual Audio', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Latino' }] },
    candidates: 1,
    filters: { languages: ['latino'], qualities: ['1080p'] }
  };
  const { runAportarApi } = await import('../scripts/umbra-aportar-api.js');
  const result = await runAportarApi({
    fetcher,
    env: {
      UMBRA_COOKIE: '__Host-umbra=abc123; umbra_entrance_seen=1',
      UMBRA_TITULO: 'El protegido',
      UMBRA_ANIO: '2000',
      UMBRA_MODO: 'publicar',
      UMBRA_REPORTE: 'sin-archivo.json'
    },
    writeFile: () => {},
    log: () => {},
    findTorrentFn: async () => torrent
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.deepEqual(result.report.aporte.audio, ['es'], 'sólo el español que dice la etiqueta del torrent');
  assert.equal(result.report.aportes[0].resultado, 'enviado a revisión');
});
