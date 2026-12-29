import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../addon/config.js';
import { sources } from '../addon/sources.js';
import { DEBRID_ADAPTERS, DEBRID_SERVICES, MAX_DEBRID_SEARCH_STREAMS, debridSearchCandidateLimit, enhanceStreamsWithDebrid, pickDebridFile, resetDebridUsageLimiter } from '../addon/debrid.js';
import { handleApiRequest } from '../addon/http.js';

const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);
const HASH_C = 'c'.repeat(40);
const HASH_D = 'd'.repeat(40);
const KEY = 'clave-de-prueba-123';

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' }
});

function torrentStream(hash, title = 'Example 2020 1080p Latino') {
  return { name: 'Magnetar', title, infoHash: hash };
}

/** Fetcher simulado: registra llamadas y responde según la ruta. */
function mockFetcher(handler) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const target = String(url);
    // fetchUpstream normaliza las cabeceras a minúsculas (Headers); se aliasa Authorization para comodidad.
    const headers = {};
    for (const [key, value] of Object.entries(options.headers || {})) headers[key.toLowerCase()] = value;
    if (headers.authorization) headers.Authorization = headers.authorization;
    calls.push({ url: target, method: options.method || 'GET', headers, body: options.body });
    return handler(target, { ...options, headers }, calls);
  };
  fetcher.calls = calls;
  return fetcher;
}

function torboxHandler({ cached = [HASH_A], fileId = 11 } = {}) {
  return (url, options) => {
    if (url.includes('checkcached')) {
      const body = JSON.parse(options.body);
      return jsonResponse({
        success: true,
        data: body.hashes.filter(hash => cached.includes(hash)).map(hash => ({
          name: 'Example 2020', size: 2000, hash, files: [{ name: 'Example 2020 1080p.mkv', size: 2000 }]
        }))
      });
    }
    if (url.includes('createtorrent')) return jsonResponse({ success: true, data: { torrent_id: 99, hash: HASH_A } });
    if (url.includes('mylist')) {
      return jsonResponse({
        success: true,
        data: [{ id: 99, hash: HASH_A, files: [{ id: fileId, name: 'Example 2020 1080p.mkv', size: 2000 }, { id: 12, name: 'Extras.mp4', size: 10 }] }]
      });
    }
    if (url.includes('requestdl')) return jsonResponse({ success: true, data: 'https://cdn.torbox.example/movie.mkv?tok=abc' });
    throw new Error(`Ruta inesperada: ${url}`);
  };
}

test('catálogo de servicios: los 12 conocidos, máx. 3 configurables', () => {
  assert.deepEqual(DEBRID_SERVICES.map(service => service.id), [
    'realdebrid', 'alldebrid', 'premiumize', 'torbox', 'debridlink', 'offcloud',
    'easydebrid', 'debrider', 'torrin', 'putio', 'seedr', 'pikpak'
  ]);
  for (const service of DEBRID_SERVICES) {
    assert.ok(service.name && service.tag && service.credential, service.id);
    assert.ok(DEBRID_ADAPTERS[service.id], `falta el adaptador ${service.id}`);
  }
  assert.equal(MAX_DEBRID_SEARCH_STREAMS, 100);
  assert.equal(debridSearchCandidateLimit(1), 20);
  assert.equal(debridSearchCandidateLimit(50), 100);
  assert.equal(debridSearchCandidateLimit(100), 100);
});

test('parseConfig: acepta debrid [{s,k}] y rechaza duplicados, desconocidos, >3 y claves vacías', () => {
  const base = { qualities: ['2160p', '1080p', '720p', 'other'], languages: ['latino'], sort: 'seeders', limit: 10, region: 'NI', languageVersion: 2 };
  const encode = config => Buffer.from(JSON.stringify(config)).toString('base64url');

  const parsed = parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: KEY }, { s: 'realdebrid', k: 'otra' }] }), {});
  assert.deepEqual(parsed.debrid, [
    { service: 'torbox', apiKey: KEY },
    { service: 'realdebrid', apiKey: 'otra' }
  ]);

  assert.deepEqual(parseConfig(encode(base), {}).debrid, []);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: KEY }, { s: 'torbox', k: 'otra' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'inventado', k: KEY }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: '  ' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'torbox' }] }), {}), null);
  // Formato estricto: sin espacios internos ni controles; Seedr/PikPak exigen usuario:contraseña.
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: 'clave con espacios' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: 'clave\tcon\tcontroles' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'seedr', k: 'sin-dos-puntos' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'seedr', k: ':solo-contrasena' }] }), {}), null);
  assert.equal(parseConfig(encode({ ...base, debrid: [{ s: 'pikpak', k: 'solo-usuario:' }] }), {}), null);
  assert.deepEqual(
    parseConfig(encode({ ...base, debrid: [{ s: 'seedr', k: 'user@example.com:pass:con:puntos' }] }), {}).debrid,
    [{ service: 'seedr', apiKey: 'user@example.com:pass:con:puntos' }]
  );
  assert.equal(parseConfig(encode({
    ...base,
    debrid: [
      { s: 'torbox', k: KEY }, { s: 'premiumize', k: KEY },
      { s: 'alldebrid', k: KEY }, { s: 'offcloud', k: KEY }
    ]
  }), {}), null);
  // La clave viaja en el token: un token largo con clave válida sigue siendo aceptado.
  assert.ok(parseConfig(encode({ ...base, debrid: [{ s: 'torbox', k: 'x'.repeat(400) }] }), {}));
});

test('pickDebridFile: prefiere tamaño exacto, luego fileIdx, luego el vídeo mayor', () => {
  const files = [
    { name: 'a.mkv', size: 100 },
    { name: 'b.mp4', size: 300 },
    { name: 'c.txt', size: 999 }
  ];
  assert.equal(pickDebridFile(files, { size: 300 }).name, 'b.mp4');
  assert.equal(pickDebridFile(files, { fileIdx: 0 }).name, 'a.mkv');
  assert.equal(pickDebridFile(files, {}).name, 'b.mp4');
  assert.equal(pickDebridFile([], {}), null);
  assert.equal(pickDebridFile(null, {}), null);
});

test('Intelligent Debrid Search amplía la sonda y promueve un torrent cacheado fuera del cupo visible', async () => {
  resetDebridUsageLimiter();
  const fetcher = mockFetcher(torboxHandler({ cached: [HASH_B] }));
  const selected = [torrentStream(HASH_A, 'Example 2020 1080p Latino')];
  const searchStreams = [
    ...selected,
    torrentStream(HASH_B, 'Example 2020 1080p Latino · menos seeders')
  ];
  const result = await enhanceStreamsWithDebrid({
    streams: selected,
    searchStreams,
    candidates: [
      { hash: HASH_A, name: 'Example 2020 1080p Latino.mkv', size: 2000 },
      { hash: HASH_B, name: 'Example 2020 1080p Latino.mkv', size: 2000 }
    ],
    debrid: [{ service: 'torbox', apiKey: 'ids-torbox-key' }],
    fetcher
  });

  const probe = fetcher.calls.find(call => call.url.includes('checkcached'));
  assert.deepEqual(JSON.parse(probe.body).hashes.sort(), [HASH_A, HASH_B].sort());
  assert.equal(result[0].url, 'https://cdn.torbox.example/movie.mkv?tok=abc');
  assert.equal(result[1].infoHash, HASH_B, 'el hit cacheado desplaza al resultado no cacheado del cupo');
  assert.match(result[1].title, /\[TB\+\]/);
  resetDebridUsageLimiter();
});

test('Intelligent Debrid Search no amplía las altas de servicios sin sonda previa', async () => {
  resetDebridUsageLimiter();
  const addedMagnets = [];
  const fetcher = mockFetcher((url, options) => {
    if (url.includes('/transfers/add')) {
      addedMagnets.push(new URLSearchParams(options.body).get('url'));
      return jsonResponse({ transfer: { id: 3, status: 'COMPLETED' } });
    }
    if (url.includes('/files/list')) {
      return jsonResponse({ files: [{
        id: 9, name: 'Example 2020 1080p.mkv', size: 2000, hash: HASH_A,
        stream_url: 'https://cdn.putio.example/movie.mkv'
      }] });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    searchStreams: [torrentStream(HASH_A), torrentStream(HASH_B)],
    candidates: [
      { hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 },
      { hash: HASH_B, name: 'Example 2020 1080p.mkv', size: 2000 }
    ],
    debrid: [{ service: 'putio', apiKey: 'ids-putio-token' }],
    fetcher
  });

  assert.equal(addedMagnets.length, 1);
  assert.ok(addedMagnets[0].includes(HASH_A));
  assert.ok(!addedMagnets[0].includes(HASH_B), 'no añade resultados extra a la nube de Put.io');
  assert.equal(result[0].url, 'https://cdn.putio.example/movie.mkv');
  assert.equal(result[1].infoHash, HASH_A);
  resetDebridUsageLimiter();
});

test('TorBox: sonda de caché, enlace directo antepuesto, marca [TB+] y clave fuera de la salida', async () => {
  const fetcher = mockFetcher(torboxHandler());
  const diagnostics = {};
  const streams = [torrentStream(HASH_A), torrentStream(HASH_B, 'Example 2020 720p')];
  const result = await enhanceStreamsWithDebrid({
    streams,
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'torbox', apiKey: KEY }],
    fetcher,
    diagnostics
  });

  assert.equal(result.length, 3);
  assert.equal(result[0].name, 'TorBox');
  assert.equal(result[0].url, 'https://cdn.torbox.example/movie.mkv?tok=abc');
  assert.equal(result[0].behaviorHints.filename, 'Example 2020 1080p.mkv');
  assert.equal(result[0].behaviorHints.videoSize, 2000);
  assert.match(result[1].title, /\[TB\+\]/);
  assert.doesNotMatch(result[2].title, /\[TB\+\]/);
  assert.deepEqual(diagnostics.debrid.torbox, { cached: 1, resolved: 1 });
  assert.ok(!JSON.stringify(result).includes(KEY), 'la clave no debe aparecer en los streams');
  assert.ok(fetcher.calls.every(call => !call.url.includes(HASH_B) || call.url.includes('checkcached')));
  const auth = fetcher.calls.find(call => call.url.includes('checkcached')).headers.Authorization;
  assert.equal(auth, `Bearer ${KEY}`);
});

test('TorBox sin caché: no se crea el torrent ni se resuelve nada', async () => {
  const fetcher = mockFetcher(torboxHandler({ cached: [] }));
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'torbox', apiKey: KEY }],
    fetcher
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].url, undefined);
  assert.ok(!fetcher.calls.some(call => call.url.includes('createtorrent')));
});

test('Premiumize: cache/check marca y directdl resuelve sin almacenar', async () => {
  const fetcher = mockFetcher(url => {
    if (url.includes('cache/check')) return jsonResponse({ status: 'success', response: [true, false] });
    if (url.includes('transfer/directdl')) {
      return jsonResponse({
        status: 'success', location: 'https://www.premiumize.me/dl/movie',
        content: [{ path: 'Example 2020 1080p.mkv', size: 2000, link: 'https://cdn.premiumize.example/movie.mkv' }]
      });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A), torrentStream(HASH_B)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'premiumize', apiKey: KEY }],
    fetcher
  });
  assert.equal(result[0].url, 'https://cdn.premiumize.example/movie.mkv');
  assert.match(result[1].title, /\[PM\+\]/);
  assert.doesNotMatch(result[2].title, /\[PM\+\]/);
});

test('Real-Debrid: solo resuelve si el torrent queda downloaded al instante', async () => {
  let infoCalls = 0;
  const fetcher = mockFetcher(url => {
    if (url.includes('/torrents/addMagnet')) return jsonResponse({ id: 55, uri: 'magnet:cached' });
    if (url.includes('/torrents/selectFiles/')) return jsonResponse({ id: 55 });
    if (url.includes('/torrents/info/')) {
      infoCalls++;
      return jsonResponse({
        status: 'downloaded',
        files: [{ id: 7, path: '/Example 2020 1080p.mkv', bytes: 2000, selected: 1 }],
        links: ['https://real-debrid.example/dl/1']
      });
    }
    if (url.includes('/unrestrict/link')) {
      return jsonResponse({ download: 'https://cdn.real-debrid.example/movie.mkv', filename: 'Example 2020 1080p.mkv', filesize: 2000 });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'realdebrid', apiKey: KEY }],
    fetcher
  });
  assert.equal(result[0].url, 'https://cdn.real-debrid.example/movie.mkv');
  assert.match(result[1].title, /\[RD\+\]/);
  assert.ok(infoCalls >= 2);
});

test('Real-Debrid sin descargar: no se inventa enlace ni marca', async () => {
  const fetcher = mockFetcher(url => {
    if (url.includes('/torrents/addMagnet')) return jsonResponse({ id: 55, uri: 'magnet:nuevo' });
    if (url.includes('/torrents/info/')) {
      return jsonResponse({ status: 'waiting_files', files: [{ id: 7, path: '/Example.mkv', bytes: 2000 }], links: [] });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'realdebrid', apiKey: KEY }],
    fetcher
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].url, undefined);
  assert.doesNotMatch(result[0].title, /\[RD\+\]/);
});

test('AllDebrid: upload con ready=false no resuelve; con ready=true desbloquea el enlace', async () => {
  const notReady = mockFetcher(url => {
    if (url.includes('/v4/magnet/upload')) {
      return jsonResponse({ status: 'success', data: { magnets: [{ id: 5, hash: HASH_A, ready: false, error: null }] } });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const skipped = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'alldebrid', apiKey: KEY }],
    fetcher: notReady
  });
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].url, undefined);

  const ready = mockFetcher(url => {
    if (url.includes('/v4/magnet/upload')) {
      return jsonResponse({ status: 'success', data: { magnets: [{ id: 5, hash: HASH_A, ready: true, error: null }] } });
    }
    if (url.includes('/v4/magnet/files')) {
      return jsonResponse({ status: 'success', data: { magnets: [{ files: [{ n: 'Example 2020 1080p.mkv', s: 2000, l: 'https://alldebrid.example/link' }] }] } });
    }
    if (url.includes('/v4/link/unlock')) {
      return jsonResponse({ status: 'success', data: { link: 'https://cdn.alldebrid.example/movie.mkv', filename: 'Example 2020 1080p.mkv', filesize: 2000, delayed: false } });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const resolved = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'alldebrid', apiKey: KEY }],
    fetcher: ready
  });
  assert.equal(resolved[0].url, 'https://cdn.alldebrid.example/movie.mkv');
  assert.match(resolved[1].title, /\[AD\+\]/);
});

test('Seedr: transfer/magnet + carpeta + redirect 302 al CDN', async () => {
  const fetcher = mockFetcher((url, options) => {
    if (url.includes('/rest/transfer/magnet')) {
      assert.match(options.headers.Authorization, /^Basic /);
      return jsonResponse({ result: true, user_torrent_id: 42 });
    }
    if (url.includes('/rest/torrent/42')) return jsonResponse({ torrent: { name: 'Example 2020', progress: 100, folder_id: 7 } });
    if (url.includes('/rest/folder/7')) return jsonResponse({ files: [{ id: 9, name: 'Example 2020 1080p.mkv', size: 2000 }] });
    if (url.includes('/rest/file/9')) {
      return new Response(null, { status: 302, headers: { location: 'https://cdn.seedr.example/movie.mkv' } });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await DEBRID_ADAPTERS.seedr.resolve(
    { hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 },
    'user@example.com:secreto',
    fetcher
  );
  assert.equal(result.url, 'https://cdn.seedr.example/movie.mkv');
  assert.equal(result.filename, 'Example 2020 1080p.mkv');
});

test('PikPak: login con captcha, alta por URL y enlace desde medias', async () => {
  const seen = [];
  const fetcher = mockFetcher((url, options) => {
    seen.push({ url, body: String(options.body || '') });
    if (url.includes('/v1/shield/captcha/init')) return jsonResponse({ captcha_token: 'cap-token', expires_in: 120 });
    if (url.includes('/v1/auth/signin')) {
      assert.match(String(options.body), /client_id=YNxT9w7GMdWvEOKa/);
      return jsonResponse({ access_token: 'acc-token', sub: 'user-1', expires_in: 3600 });
    }
    if (url.includes('/drive/v1/files') && options.method === 'POST') {
      return jsonResponse({ task: { id: 'task-1', file_id: 'folder-1', phase: 'PHASE_TYPE_COMPLETE' } });
    }
    if (url.includes('parent_id=folder-1')) {
      return jsonResponse({ files: [{ id: 'file-1', name: 'Example 2020 1080p.mkv', size: '2000' }] });
    }
    if (url.includes('/drive/v1/files/file-1')) {
      return jsonResponse({ medias: [{ link: { url: 'https://cdn.pikpak.example/movie.mkv', expires: 9999999999 } }] });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await DEBRID_ADAPTERS.pikpak.resolve(
    { hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 },
    'user@example.com:secreto',
    fetcher
  );
  assert.equal(result.url, 'https://cdn.pikpak.example/movie.mkv');
  assert.ok(seen.some(call => call.url.includes('captcha/init')), 'debe pedir captcha');
  assert.ok(seen.some(call => call.url.includes('/v1/auth/signin')), 'debe iniciar sesión');
});

test('Put.io: solo resuelve archivos de este torrent (hash o tamaño exacto), nunca otro archivo de la cuenta', async () => {
  const hint = { hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 };
  const handler = files => (url, options) => {
    if (url.includes('/transfers/add')) return jsonResponse({ transfer: { id: 3, status: 'COMPLETED' } });
    if (url.includes('/files/list')) return jsonResponse({ files });
    if (url.includes('/files/9/url')) return jsonResponse({ url: 'https://cdn.putio.example/movie.mkv' });
    throw new Error(`Ruta inesperada: ${url}`);
  };

  // Hash coincidente: se resuelve ese archivo.
  const byHash = await DEBRID_ADAPTERS.putio.resolve(hint, 'token-putio', mockFetcher(handler([
    { id: 8, name: 'Otra cosa.mp4', size: 9999, hash: HASH_B },
    { id: 9, name: 'Example 2020 1080p.mkv', size: 2000, hash: HASH_A }
  ])));
  assert.equal(byHash.url, 'https://cdn.putio.example/movie.mkv');

  // Sin hash coincidente pero con tamaño exacto (la API puede no devolver el BTIH): se resuelve ese.
  const bySize = await DEBRID_ADAPTERS.putio.resolve(hint, 'token-putio', mockFetcher(handler([
    { id: 9, name: 'Example 2020 1080p.mkv', size: 2000 }
  ])));
  assert.equal(bySize.url, 'https://cdn.putio.example/movie.mkv');

  // Ni hash ni tamaño: no se ofrece un archivo ajeno de la cuenta.
  const unrelated = await DEBRID_ADAPTERS.putio.resolve(hint, 'token-putio', mockFetcher(handler([
    { id: 8, name: 'Otra cosa.mp4', size: 9999, hash: HASH_B }
  ])));
  assert.equal(unrelated, null);

  // Transferencia aún descargando: tampoco se resuelve.
  const downloading = await DEBRID_ADAPTERS.putio.resolve(hint, 'token-putio', mockFetcher(url => {
    if (url.includes('/transfers/add')) return jsonResponse({ transfer: { id: 3, status: 'DOWNLOADING' } });
    throw new Error(`Ruta inesperada: ${url}`);
  }));
  assert.equal(downloading, null);
});

test('si un servicio devuelve una URL con la clave embebida, el enlace se descarta y no aparece en ningún stream', async () => {
  const fetcher = mockFetcher(url => {
    if (url.includes('/transfers/add')) return jsonResponse({ transfer: { id: 3, status: 'COMPLETED' } });
    if (url.includes('/files/list')) {
      return jsonResponse({
        files: [{
          id: 9, name: 'Example 2020 1080p.mkv', size: 2000, hash: HASH_A,
          stream_url: `https://put.io/v2/files/9/download?oauth_token=${KEY}`
        }]
      });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'putio', apiKey: KEY }],
    fetcher
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].url, undefined);
  assert.ok(!JSON.stringify(result).includes(KEY), 'la clave no debe aparecer en la salida');
  assert.doesNotMatch(result[0].title, /\[PU\+\]/);
});

test('un servicio caído no rompe los torrents: quedan tal cual y se anota en diagnostics', async () => {
  const fetcher = mockFetcher(() => jsonResponse({ success: false, error: 'unauthorized' }, 401));
  const diagnostics = {};
  const streams = [torrentStream(HASH_A)];
  const result = await enhanceStreamsWithDebrid({
    streams,
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'torbox', apiKey: KEY }],
    fetcher,
    diagnostics
  });
  assert.equal(result.length, streams.length);
  assert.equal(result[0], streams[0]);
  assert.equal(result[0].url, undefined);
  assert.ok(diagnostics.debrid.torbox.error);
  assert.ok(!JSON.stringify(diagnostics).includes(KEY));
});

test('sin debrid configurado no se llama a ningún servicio', async () => {
  const fetcher = mockFetcher(torboxHandler());
  const streams = [torrentStream(HASH_A)];
  const result = await enhanceStreamsWithDebrid({ streams, candidates: [], debrid: [], fetcher });
  assert.equal(result, streams);
  assert.equal(fetcher.calls.length, 0);
});

test('integración en sources(): el enlace debrid encabeza los torrents y la marca va en el título', async () => {
  const fetcher = mockFetcher((url, options) => {
    if (url.includes('api.knaben.org')) {
      return jsonResponse({
        hits: [{
          title: 'Example 2020 1080p Latino', hash: HASH_A,
          magnetUrl: `magnet:?xt=urn:btih:${HASH_A}`, bytes: 2000, liveSeeders: 7
        }]
      });
    }
    return torboxHandler()(url, options);
  });
  const meta = { name: 'Example', year: 2020 };
  const config = {
    providers: ['knaben'], qualities: ['2160p', '1080p', '720p', 'other'],
    languages: ['latino'], sort: 'seeders', limit: 50, streamStyle: 'classic',
    debrid: [{ service: 'torbox', apiKey: KEY }]
  };
  const diagnostics = {};
  const result = await sources(fetcher, 'movie', 'tt1234567', meta, undefined, undefined, config, () => {}, diagnostics);
  const direct = result.find(stream => stream.url);
  assert.ok(direct, 'debe haber un stream con url directa debrid');
  assert.equal(direct.url, 'https://cdn.torbox.example/movie.mkv?tok=abc');
  assert.equal(result[0], direct);
  const torrent = result.find(stream => stream.infoHash === HASH_A);
  assert.ok(torrent);
  assert.match(torrent.title, /\[TB\+\]/);
  assert.ok(!JSON.stringify(result).includes(KEY));
});

test('integración IDS en sources(): encuentra caché fuera del límite configurado y la promueve', async () => {
  resetDebridUsageLimiter();
  const fetcher = mockFetcher((url, options) => {
    if (url.includes('api.knaben.org')) {
      return jsonResponse({ hits: [
        {
          title: 'Example 2020 1080p Latino', hash: HASH_A,
          magnetUrl: `magnet:?xt=urn:btih:${HASH_A}`, bytes: 2000, liveSeeders: 100
        },
        {
          title: 'Example 2020 1080p Latino', hash: HASH_B,
          magnetUrl: `magnet:?xt=urn:btih:${HASH_B}`, bytes: 2000, liveSeeders: 2
        }
      ] });
    }
    return torboxHandler({ cached: [HASH_B] })(url, options);
  });
  const config = {
    providers: ['knaben'], qualities: ['1080p'], languages: ['latino'],
    sort: 'seeders', limit: 1, streamStyle: 'classic',
    debrid: [{ service: 'torbox', apiKey: 'ids-source-torbox-key' }]
  };
  const result = await sources(fetcher, 'movie', 'tt1234567', { name: 'Example', year: 2020 }, undefined, undefined, config);
  const probe = fetcher.calls.find(call => call.url.includes('checkcached'));
  assert.ok(probe, 'debe comprobar la caché de los candidatos ampliados');
  assert.deepEqual(JSON.parse(probe.body).hashes.sort(), [HASH_A, HASH_B].sort());
  const direct = result.find(stream => stream.url);
  assert.ok(direct);
  const cachedTorrent = result.find(stream => stream.infoHash === HASH_B);
  assert.ok(cachedTorrent, 'el resultado cacheado debe entrar aunque limit=1');
  assert.match(cachedTorrent.title, /\[TB\+\]/);
  assert.equal(result.some(stream => stream.infoHash === HASH_A), false);
  resetDebridUsageLimiter();
});

test('límite por credencial: tras 30 mejoras/minuto ese servicio deja de llamarse y se anota RATE_LIMITED', async () => {
  resetDebridUsageLimiter();
  const fetcher = mockFetcher(torboxHandler({ cached: [] }));
  const uniqueKey = 'clave-solo-para-el-limite';
  let lastDiagnostics = {};
  for (let i = 0; i < 31; i++) {
    lastDiagnostics = {};
    await enhanceStreamsWithDebrid({
      streams: [torrentStream(HASH_A)],
      candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
      debrid: [{ service: 'torbox', apiKey: uniqueKey }],
      fetcher,
      diagnostics: lastDiagnostics
    });
  }
  assert.deepEqual(lastDiagnostics.debrid.torbox, { error: 'RATE_LIMITED' });
  const callsAfterLimit = fetcher.calls.length;
  await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'torbox', apiKey: uniqueKey }],
    fetcher
  });
  assert.equal(fetcher.calls.length, callsAfterLimit, 'superado el límite no debe llamarse al servicio');
  resetDebridUsageLimiter();
});

test('defensa en profundidad: más de 3 servicios o duplicados en la llamada directa se recortan a 3', async () => {
  resetDebridUsageLimiter();
  const fetcher = mockFetcher(() => jsonResponse({ success: false, error: 'unauthorized' }, 401));
  const diagnostics = {};
  const result = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [
      { service: 'torbox', apiKey: 'k-torbox' },
      { service: 'torbox', apiKey: 'k-torbox-repetida' },
      { service: 'premiumize', apiKey: 'k-premiumize' },
      { service: 'realdebrid', apiKey: 'k-real' },
      { service: 'alldebrid', apiKey: 'k-all' },
      { service: 'offcloud', apiKey: 'k-off' }
    ],
    fetcher,
    diagnostics
  });
  assert.equal(result.length, 1);
  assert.deepEqual(Object.keys(diagnostics.debrid).sort(), ['premiumize', 'realdebrid', 'torbox']);
  resetDebridUsageLimiter();
});

test('HTTP: los streams con debrid configurado se sirven no-store y sin la clave en el cuerpo', async () => {
  resetDebridUsageLimiter();
  const fetcher = mockFetcher((url, options) => {
    if (url.includes('cinemeta')) return jsonResponse({ meta: { name: 'Example', year: 2020 } });
    if (url.includes('api.knaben.org')) {
      return jsonResponse({
        hits: [{
          title: 'Example 2020 1080p Latino', hash: HASH_A,
          magnetUrl: `magnet:?xt=urn:btih:${HASH_A}`, bytes: 2000, liveSeeders: 7
        }]
      });
    }
    if (url.includes('torbox.app')) return torboxHandler()(url, options);
    // El resto de fuentes responde vacío válido para que la respuesta no sea «degradada»:
    // así el no-store solo puede venir de la configuración debrid.
    return jsonResponse({ hits: [], results: [], torrents: [], data: [], response: [] });
  });
  const base = { qualities: ['2160p', '1080p', '720p', 'other'], languages: ['latino'], sort: 'seeders', limit: 50, region: 'NI', languageVersion: 2 };
  const encode = config => Buffer.from(JSON.stringify(config)).toString('base64url');
  async function request(path) {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    await handleApiRequest({ url: path, method: 'GET', headers: { host: 'example.test' } }, res, fetcher);
    return res;
  }

  const plain = await request(`/${encode(base)}/stream/movie/tt1234567.json`);
  assert.equal(plain.status, 200);
  // Sin debrid no afirmamos s-maxage aquí: con 49 fuentes simuladas la respuesta puede salir
  // degradada (no-store) por otras fuentes. Lo que sí garantiza el código con debrid es
  // no-store siempre, aunque ninguna fuente falle (ver createStreamResponse en http.js).

  const withDebrid = await request(`/${encode({ ...base, debrid: [{ s: 'torbox', k: KEY }] })}/stream/movie/tt1234567.json`);
  assert.equal(withDebrid.status, 200);
  assert.equal(withDebrid.headers['Cache-Control'], 'no-store');
  const body = JSON.parse(withDebrid.body);
  assert.ok(body.streams.some(stream => stream.url === 'https://cdn.torbox.example/movie.mkv?tok=abc'));
  assert.ok(!withDebrid.body.includes(KEY));
  resetDebridUsageLimiter();
});

test('un enlace desbloqueado ofrece «Ver en la web» de la obra en la web', async t => {
  const KEY = 'a'.repeat(32);
  const fetcher = mockFetcher(url => {
    if (url.includes('/v4/magnet/upload')) {
      return jsonResponse({ status: 'success', data: { magnets: [{ id: 5, hash: HASH_A, ready: true, error: null }] } });
    }
    if (url.includes('/v4/magnet/files')) {
      return jsonResponse({ status: 'success', data: { magnets: [{ files: [{ n: 'Example 2020 1080p.mkv', s: 2000, l: 'https://alldebrid.example/link' }] }] } });
    }
    if (url.includes('/v4/link/unlock')) {
      return jsonResponse({ status: 'success', data: { link: 'https://cdn.alldebrid.example/movie.mkv', filename: 'Example 2020 1080p.mkv', filesize: 2000, delayed: false } });
    }
    throw new Error(`Ruta inesperada: ${url}`);
  });
  const webUrl = 'https://torrent-pro.top/search?type=movie&imdb=tt0133093';
  const resolved = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'alldebrid', apiKey: KEY }],
    fetcher,
    webUrl
  });
  assert.equal(resolved[0].url, 'https://cdn.alldebrid.example/movie.mkv');
  assert.equal(resolved[0].description, `[Ver en la web](${webUrl})`);
  // Sin URL web válida no se inventa enlace.
  const plain = await enhanceStreamsWithDebrid({
    streams: [torrentStream(HASH_A)],
    candidates: [{ hash: HASH_A, name: 'Example 2020 1080p.mkv', size: 2000 }],
    debrid: [{ service: 'alldebrid', apiKey: KEY }],
    fetcher,
    webUrl: 'javascript:alert(1)'
  });
  assert.equal(plain[0].description, undefined);
});
