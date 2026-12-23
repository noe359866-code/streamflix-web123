import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  API, buildContributionPayload, buildFiles, buildTechnical, buildTrack, checkDuplicate, createDraft,
  describePayload, inspectSource, isBtih, loadWork, normalizeSource, planPack, qualityFromName, searchWorks, submitDraft, technicalLabels,
  updateDraft, apiRequest
} from '../addon/umbra-api.js';

const BTIH = 'a'.repeat(40);
const context = { base: 'https://umbra-lat.org', cookie: '__Host-umbra=abc', csrf: 'tok-1', userAgent: 'UA/1' };

function fakeFetch(handler) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const result = handler(url, options) || {};
    const body = result.body === undefined ? {} : result.body;
    return {
      status: result.status ?? 200,
      headers: { get: name => (result.headers || {})[name.toLowerCase()] ?? null },
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
    };
  };
  return { fetcher, calls };
}

test('normalizeSource acepta BTIH, magnet y rechaza lo demás', () => {
  assert.deepEqual(normalizeSource(BTIH.toUpperCase()), { kind: 'torrent', identifier: BTIH });
  assert.deepEqual(
    normalizeSource(`magnet:?xt=urn:btih:${BTIH}&dn=Peli`),
    { kind: 'torrent', identifier: BTIH }
  );
  // En base32 solo dentro de un magnet, como el asistente.
  const base32 = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U';
  assert.deepEqual(
    normalizeSource(`magnet:?xt=urn:btih:${base32}&dn=Peli`),
    { kind: 'torrent', identifier: '6162636465666768696a6b6c6d6e6f7071727374' }
  );
  assert.equal(normalizeSource(base32), null);
  assert.equal(normalizeSource('magnet:?xt=urn:btih:zzz'), null);
  assert.equal(normalizeSource('https://ejemplo/peli.torrent'), null);
  assert.equal(isBtih(BTIH), true);
  assert.equal(isBtih('abc'), false);
});

test('buildFiles excluye no-vídeos y deja un solo vídeo en películas', () => {
  const files = buildFiles([
    { path: 'Peli/peli.mkv', size_bytes: 100 },
    { path: 'Peli/otra.mkv', size_bytes: 200 },
    { path: 'Peli/leeme.nfo', size_bytes: 1 }
  ], { series: false });
  assert.equal(files.length, 3);
  assert.ok(files.every(file => file.excluded), 'con dos vídeos hay que elegir uno');
  assert.equal(files[2].exclusion_reason, 'Archivo no reproducible.');
  const solo = buildFiles([{ path: 'peli.mkv', size_bytes: 5 }]);
  assert.equal(solo[0].excluded, false);
  assert.equal(solo[0].mapping_confirmed, true);
  assert.equal(solo[0].ordering, 'aired');
  const serie = buildFiles([{ path: 's01e01.mkv', size_bytes: 5 }], { series: true });
  assert.equal(serie[0].mapping_confirmed, false);
});

test('buildTechnical normaliza números y desconocidos', () => {
  const technical = buildTechnical({
    resolution: '1080p', bitDepth: '10', frameRate: '', durationSeconds: '5400', evidence: ' comprobado ',
    audio: [{ language: 'ES' }], subtitles: [{ language: 'es', forced: true }]
  });
  assert.equal(technical.resolution, '1080p');
  assert.equal(technical.bit_depth, 10);
  assert.equal(technical.frame_rate, null);
  assert.equal(technical.duration_seconds, 5400);
  assert.equal(technical.container, 'unknown');
  assert.equal(technical.evidence, 'comprobado');
  assert.deepEqual(technical.audio, [
    { language: 'es', format: 'unknown', channels: 'unknown' }
  ]);
  assert.deepEqual(technical.subtitles, [{ language: 'es', track_kind: 'unknown', forced: true, accessibility: false }]);
  assert.equal(buildTrack({ language: '' }).language, 'unknown');
  assert.deepEqual(['es-ES', 'PT-br', 'es-419'].map(language => buildTrack({ language }).language), ['es-ES', 'pt-BR', 'es-419']);
});

test('buildContributionPayload arma el cuerpo que espera la API', () => {
  const payload = buildContributionPayload({
    workId: 42,
    source: `magnet:?xt=urn:btih:${BTIH}`,
    files: buildFiles([{ path: 'peli.mkv', size_bytes: 10 }]),
    technical: buildTechnical({ resolution: '1080p' }),
    notes: 'Audio castellano comprobado',
    torrentInspectionId: '77'
  });
  assert.equal(payload.work_id, 42);
  assert.equal(payload.kind, 'version');
  assert.deepEqual(payload.source, { kind: 'torrent', identifier: BTIH });
  assert.equal(payload.torrent_inspection_id, 77);
  assert.equal(payload.notes, 'Audio castellano comprobado');
  // Una versión nueva no lleva target_version_id.
  assert.equal('target_version_id' in payload, false);
  assert.throws(() => buildContributionPayload({ source: BTIH }), /work_id/);
  assert.throws(() => buildContributionPayload({ workId: 1, kind: 'otro', source: BTIH }), /Tipo de aporte/);
  assert.throws(() => buildContributionPayload({ workId: 1, source: 'nada' }), /magnet o un BTIH/);
});

test('describePayload resume sin volcar el cuerpo entero', () => {
  const payload = buildContributionPayload({
    workId: 7, source: BTIH,
    files: [{ path: 'a.mkv', size_bytes: 100, excluded: false }, { path: 'b.nfo', size_bytes: 1, excluded: true }],
    technical: buildTechnical({ resolution: '720p', audio: [{ language: 'es' }] })
  });
  const summary = describePayload(payload);
  assert.deepEqual(summary.archivos, { total: 2, incluidos: 1, bytes: 100 });
  assert.deepEqual(summary.audio, ['es']);
  assert.equal(summary.fuente, BTIH);
  assert.equal(describePayload(null), null);
});

test('apiRequest manda cabeceras de sesión y traduce errores', async () => {
  const { fetcher, calls } = fakeFetch(() => ({ body: { ok: true } }));
  await apiRequest(fetcher, { ...context, path: API.contributions, method: 'POST', body: { a: 1 } });
  const call = calls[0];
  assert.equal(call.url, 'https://umbra-lat.org/api/aportes');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Cookie, '__Host-umbra=abc');
  assert.equal(call.options.headers['X-CSRF-Token'], 'tok-1');
  assert.equal(call.options.headers['Content-Type'], 'application/json');
  assert.equal(call.options.redirect, 'manual');
  assert.equal(call.options.body, '{"a":1}');

  const unauth = fakeFetch(() => ({ status: 401, body: { error: 'unauthorized' } }));
  await assert.rejects(apiRequest(unauth.fetcher, { ...context, path: API.contributions }), /sesión/i);

  const redirect = fakeFetch(() => ({ status: 302, headers: { location: '/acceso' }, body: '' }));
  await assert.rejects(apiRequest(redirect.fetcher, { ...context, path: API.contributions }), /redirigió/);

  const invalid = fakeFetch(() => ({ status: 422, body: { error: 'draft_invalid', message: 'Falta la resolución' } }));
  await assert.rejects(apiRequest(invalid.fetcher, { ...context, path: API.contributions }), /Falta la resolución/);
});

test('apiRequest espera lo que pide el sitio cuando se agota el cupo', async () => {
  const esperas = [];
  const sleep = async ms => { esperas.push(ms); };
  const respuestas = [{ status: 429, headers: { 'retry-after': '40' }, body: {} }, { status: 429, body: { retry_after_seconds: 5 } }, { body: { ok: true } }];
  const { fetcher, calls } = fakeFetch(() => respuestas.shift());
  const { data } = await apiRequest(fetcher, { ...context, path: API.verifySource, method: 'POST', body: { a: 1 }, sleep });
  assert.equal(data.ok, true);
  assert.deepEqual(esperas, [40_000, 5_000]);
  assert.deepEqual(calls.map(call => call.options.body), Array(3).fill('{"a":1}'));

  // Más de tres minutos no se espera, ni de una vez ni a trozos.
  const cupo = (segundos, message) => fakeFetch(() => ({ status: 429, body: { message, retry_after_seconds: segundos } }));
  const largo = cupo(3600, 'Vuelve en una hora.');
  await assert.rejects(apiRequest(largo.fetcher, { ...context, path: API.works, sleep }), error => error.status === 429 && /una hora/.test(error.message));
  assert.equal(largo.calls.length, 1);
  const insistente = cupo(60);
  await assert.rejects(apiRequest(insistente.fetcher, { ...context, path: API.works, sleep }), error => error.status === 429);
  assert.equal(insistente.calls.length, 4);
});

test('searchWorks y loadWork leen fichas del catálogo', async () => {
  const search = fakeFetch(() => ({ body: { results: [{ id: 42, title: 'El protegido' }], has_more: true } }));
  const found = await searchWorks(search.fetcher, context, { query: 'El protegido' });
  assert.equal(found.results[0].id, 42);
  assert.equal(found.more, true);
  assert.ok(search.calls[0].url.includes('/api/aportes/obras/buscar?q=El+protegido'));
  assert.ok(search.calls[0].url.includes('phase=fast'));
  await assert.rejects(searchWorks(search.fetcher, context, { query: '  ' }), /Falta el título/);

  const detail = fakeFetch(() => ({ body: { work: { id: 42, kind: 'movie' }, episodes: [], limits: { files: 500 } } }));
  const work = await loadWork(detail.fetcher, context, 42);
  assert.equal(work.work.id, 42);
  assert.equal(work.limits.files, 500);
  assert.ok(detail.calls[0].url.includes('work_id=42'));
});

test('inspectSource espera al trabajo y devuelve los archivos', async () => {
  let polls = 0;
  const { fetcher } = fakeFetch(url => {
    if (url.includes('/fuente/verificar')) return { body: { job: { id: 9, state: 'queued' } } };
    polls += 1;
    if (polls < 2) return { body: { job: { id: 9, state: 'running', queue_ahead: 2 } } };
    return { body: { job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files: [{ path: 'peli.mkv', size_bytes: 10 }], metadata_verified: true } } } };
  });
  const result = await inspectSource(fetcher, context, BTIH, { sleep: async () => {}, pollMs: 0 });
  assert.equal(result.inspectionId, 31);
  assert.equal(result.files.length, 1);
  assert.equal(result.verified, true);
  assert.deepEqual(result.states, ['running', 'complete']);
});

test('inspectSource acepta el resultado directo, sin trabajo que esperar', async () => {
  const { fetcher, calls } = fakeFetch(() => ({ body: { inspection: { id: 31, files: [{ path: 'peli.mkv', size_bytes: 10 }] } } }));
  const result = await inspectSource(fetcher, context, BTIH);
  assert.equal(result.inspectionId, 31);
  assert.equal(calls.length, 1);
});

test('technicalLabels rellena lo mismo que el asistente', () => {
  const video = (path, values, method = 'filename-labels-v1') => ({ path, technical_labels: { method, media_inspected: false, values } });
  const inspected = [
    video('a.mkv', { source: 'WEB-DL', video_codec: 'HEVC', dynamic_range: 'SDR', bit_depth: 10 }),
    video('b.mkv', { source: 'WEB-DL', video_codec: 'H.264', bit_depth: 10 }),
    video('muestra.mkv', { source: 'Blu-ray' })
  ];
  // Solo lo que comparten todos los vídeos incluidos.
  const files = [{ path: 'a.mkv' }, { path: 'b.mkv' }, { path: 'muestra.mkv', excluded: true }];
  const labels = technicalLabels(inspected, files);
  assert.deepEqual(labels, { source: 'WEB-DL', bit_depth: 10 });
  assert.deepEqual(technicalLabels(inspected, files.slice(2)), {});
  assert.deepEqual(technicalLabels([{ path: 'a.mkv' }, video('b.mkv', { source: 'WEB-DL' }, 'otro')], files), {});

  // El aporte dice qué leyó el sitio y qué se declara a mano.
  const base = { workId: 42, source: BTIH, files, labels };
  const payload = buildContributionPayload({ ...base, technical: buildTechnical({ labels, resolution: '1080p' }) });
  assert.equal(payload.technical.source, 'WEB-DL');
  assert.deepEqual(payload.technical_editing, {
    automatic: { source: { value: 'WEB-DL', method: 'filename-labels-v1' }, bit_depth: { value: 10, method: 'filename-labels-v1' } },
    manual: ['resolution']
  });
  const corregido = buildContributionPayload({ ...base, technical: buildTechnical({ labels, source: 'Blu-ray' }) });
  assert.deepEqual(corregido.technical_editing.manual, ['source']);
  assert.equal('technical_editing' in buildContributionPayload({ ...base, labels: {}, technical: buildTechnical() }), false);
});

test('una muestra que el sitio excluye no convierte la película en un lote', () => {
  const inspected = [
    { path: 'Peli.2020.1080p/peli.mkv', size_bytes: 900 },
    { path: 'Peli.2020.1080p/Sample/peli-sample.mkv', size_bytes: 9, excluded: true, exclusion_reason: 'Muestra.' }
  ];
  assert.equal(planPack(inspected).modo, 'unico');
  const [peli, muestra] = buildFiles(inspected);
  assert.equal(peli.excluded, false);
  assert.deepEqual([muestra.excluded, muestra.exclusion_reason], [true, 'Muestra.']);
});

test('inspectSource informa de las fuentes sin metadatos', async () => {
  const { fetcher } = fakeFetch(() => ({ body: { job: { id: 3, state: 'unavailable', retry_after_seconds: 30 } } }));
  await assert.rejects(inspectSource(fetcher, context, BTIH, { sleep: async () => {} }), /metadatos/);
});

test('el flujo de escritura usa los cuerpos que espera el sitio', async () => {
  const store = [];
  const { fetcher, calls } = fakeFetch((url, options) => {
    store.push({ url, method: options.method, body: options.body });
    if (url.endsWith('/api/aportes') && options.method === 'POST') return { body: { contribution: { id: 5, revision: 1, state: 'draft' } } };
    if (url.endsWith('/api/aportes/5') && options.method === 'PUT') return { body: { contribution: { id: 5, revision: 2 } } };
    if (url.endsWith('/api/aportes/5/submit')) return { body: { contribution: { id: 5, revision: 3, state: 'submitted' } } };
    if (url.includes('/duplicados/comprobar')) return { body: { duplicate: 'Ya existe una versión con esta fuente.' } };
    return { status: 404, body: { error: 'not_found' } };
  });
  const payload = buildContributionPayload({
    workId: 42, source: BTIH, files: buildFiles([{ path: 'peli.mkv', size_bytes: 10 }]),
    technical: buildTechnical({ resolution: '1080p' }), torrentInspectionId: 31
  });

  assert.equal(await checkDuplicate(fetcher, context, payload), 'Ya existe una versión con esta fuente.');
  const created = await createDraft(fetcher, context, payload, { requestKey: 'clave-1' });
  assert.equal(created.contribution.id, 5);
  const createBody = JSON.parse(store[1].body);
  assert.equal(createBody.request_key, 'clave-1');
  assert.equal(createBody.work_id, 42);

  const updated = await updateDraft(fetcher, context, 5, payload, 1);
  assert.equal(updated.revision, 2);
  const putBody = JSON.parse(store[2].body);
  assert.equal(putBody.revision, 1);
  assert.equal(putBody.payload.work_id, 42);

  const submitted = await submitDraft(fetcher, context, 5, 2);
  assert.equal(submitted.state, 'submitted');
  assert.equal(JSON.parse(store[3].body).revision, 2);
  // La comprobación de duplicados no lleva notas ni pistas técnicas.
  const duplicateBody = JSON.parse(store[0].body);
  assert.equal('notes' in duplicateBody, false);
  assert.equal('technical' in duplicateBody, false);
  assert.deepEqual(Object.keys(duplicateBody.files[0]).sort(), ['episodes', 'excluded', 'path', 'size_bytes']);
  assert.ok(calls.every(call => call.options.headers['X-CSRF-Token'] === 'tok-1' || call.options.method === 'GET'));
});

test('planPack reconoce las cinco formas de una fuente', async () => {
  const { episodeOf, planPack, scoreVideoFile } = await import('../addon/umbra-api.js');
  assert.deepEqual(episodeOf('Serie/S01E03.mkv'), { season: 1, episode: 3 });
  assert.deepEqual(episodeOf('Serie/1x07 [1080p].mkv'), { season: 1, episode: 7 });
  assert.deepEqual(episodeOf('Serie/Temporada 2 Episodio 5.mkv'), { season: 2, episode: 5 });
  assert.equal(episodeOf('Peli (1999).mkv'), null);

  assert.equal(planPack([{ path: 'p.mkv', size_bytes: 1 }]).modo, 'unico');
  const serie = planPack([{ path: 'S/s01e01.mkv' }, { path: 'S/s01e02.mkv' }]);
  assert.equal(serie.modo, 'serie');
  assert.deepEqual(serie.grupos.map(grupo => grupo.episodios[0]), [{ season: 1, episode: 1 }, { season: 1, episode: 2 }]);
  assert.equal(planPack([{ path: 'P/p.CD1.mkv' }, { path: 'P/p.CD2.mkv' }]).modo, 'partes');
  const lote = planPack([{ path: 'Pack/A (2001)/a.mkv' }, { path: 'Pack/B (2002)/b.mkv' }]);
  assert.equal(lote.modo, 'lote-peliculas');
  assert.deepEqual(lote.grupos.map(grupo => grupo.titulo), ['A (2001)', 'B (2002)']);
  const multi = planPack([
    { path: 'P/p.480p.mkv', size_bytes: 700 },
    { path: 'P/p.1080p.mkv', size_bytes: 8000 },
    { path: 'P/sample.mkv', size_bytes: 60 }
  ]);
  assert.equal(multi.modo, 'multiples-versiones');
  assert.equal(multi.grupos[0].archivos[0], 'P/p.1080p.mkv');
  assert.ok(scoreVideoFile({ path: 'a.1080p.mkv' }) > scoreVideoFile({ path: 'a.480p.mkv' }));
  assert.ok(scoreVideoFile({ path: 'a/sample.mkv' }) < 0);
  assert.equal(planPack([]).modo, 'vacio');
});

test('buildFiles respeta la inclusión explícita y los episodios', async () => {
  const { buildFiles } = await import('../addon/umbra-api.js');
  const files = buildFiles(
    [{ path: 'S/s01e01.mkv', size_bytes: 1 }, { path: 'S/s01e02.mkv', size_bytes: 1 }, { path: 'S/s01e09.mkv', size_bytes: 1 }],
    { series: true, include: new Set(['S/s01e01.mkv']), episodesByPath: new Map([['S/s01e01.mkv', [{ season: 1, episode: 1, episode_id: 11 }]]]) }
  );
  const [first, second] = files;
  assert.equal(first.excluded, false);
  assert.equal(first.mapping_confirmed, true);
  assert.deepEqual(first.episodes, [{ season: 1, episode: 1, episode_id: 11 }]);
  assert.equal(second.excluded, true);
  assert.equal(second.mapping_confirmed, false);
  assert.match(second.exclusion_reason, /Episodio/);
});

test('releaseTitle limpia el nombre del release y saca el año', async () => {
  const { releaseTitle } = await import('../addon/umbra-api.js');
  assert.deepEqual(releaseTitle('El.Protegido.2000.1080p.Castellano.mkv'), { titulo: 'El Protegido', anio: 2000 });
  assert.deepEqual(releaseTitle('[Subs] Kimi no Na wa 2004 1080p BluRay'), { titulo: 'Kimi no Na wa', anio: 2004 });
  assert.deepEqual(releaseTitle('Dune Part Two (2024) 2160p WEB-DL DDP5.1 Atmos'), { titulo: 'Dune Part Two', anio: 2024 });
  assert.deepEqual(releaseTitle('Sin.Anio.720p'), { titulo: 'Sin Anio', anio: null });
});

test('T01XE01 también dice temporada y episodio', async () => {
  const { episodeOf } = await import('../addon/umbra-api.js');
  assert.deepEqual(episodeOf('PR3S1D3NTS 4T W4R ESP 1080 T01XE01.mkv'), { season: 1, episode: 1 });
  assert.deepEqual(episodeOf('Show.T02xE05.1080p.mkv'), { season: 2, episode: 5 });
  // No rompe lo de siempre.
  assert.deepEqual(episodeOf('Example 1x02.mkv'), { season: 1, episode: 2 });
  assert.deepEqual(episodeOf('Fool.Night.S01E01.2026.mkv'), { season: 1, episode: 1 });
});

// ── Mapeo de episodios ──────────────────────────────────────────────────────

const EPISODIOS = [
  { id: 101, season: 1, episode: 1, absolute_number: 1 }, { id: 102, season: 1, episode: 2, absolute_number: 2 },
  { id: 201, season: 2, episode: 1, absolute_number: 3 }
];

/** Mapea `rutas` con un catálogo y unas propuestas del sitio dados. */
async function mapear(rutas, { sugeridos = [], catalogo = EPISODIOS, nuevos = null, estado = 200, ...opciones } = {}) {
  const { mapSeriesFiles } = await import('../addon/umbra-api.js');
  const llamadas = [];
  const fetcher = async (url, { body } = {}) => {
    const { pathname } = new URL(String(url));
    llamadas.push({ pathname, body: body && JSON.parse(body) });
    const r = (status, data) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(data) });
    if (pathname === '/api/aportes/opciones') return r(200, { work: { id: 7, title: 'Serie', kind: 'series' }, episodes: catalogo });
    if (pathname === '/api/mapeo/sugerir') return r(estado, estado === 200 ? { files: sugeridos } : { error: 'fallo' });
    if (pathname.endsWith('/episodios/actualizar')) return r(200, { episodes: nuevos || catalogo });
    return r(404, {});
  };
  const files = rutas.map(path => ({ path, size_bytes: 10 }));
  const mapa = await mapSeriesFiles(fetcher, { base: 'https://umbra.test', csrf: 't', userAgent: 'ua' }, { workId: 7, files, ...opciones });
  return { mapa, llamadas, ids: Object.fromEntries([...mapa.episodios].map(([ruta, lista]) => [ruta, lista.map(item => item.episode_id)])) };
}

test('el mapeo usa la propuesta firme del sitio y completa con el nombre', async () => {
  const { mapa, llamadas, ids } = await mapear(['raro.mkv', 'S01E02.mkv'], {
    sugeridos: [{ path: 'raro.mkv', confidence: 'candidate', warnings: [], episodes: [{ season: 1, episode: 1 }] }]
  });
  assert.deepEqual(ids, { 'raro.mkv': [101], 'S01E02.mkv': [102] });
  assert.deepEqual([mapa.por_sitio, mapa.por_nombre], [1, 1]);
  assert.deepEqual(llamadas.find(item => item.pathname === '/api/mapeo/sugerir').body, {
    work_id: 7, files: ['raro.mkv', 'S01E02.mkv'].map(path => ({ path, size_bytes: 10, duration_seconds: null }))
  });
});

test('si el sitio avisa de una duda, el episodio no se confirma', async () => {
  const { mapa, ids } = await mapear(['S01E01.mkv'], {
    sugeridos: [{ path: 'S01E01.mkv', confidence: 'candidate', warnings: ['La numeración no coincide'], episodes: [{ season: 1, episode: 1 }] }]
  });
  assert.deepEqual(ids, {});
  assert.match(mapa.fuera[0].motivo, /La numeración no coincide/);
});

test('sin propuestas del sitio basta el nombre; sin sesión se detiene', async () => {
  const { mapa, ids } = await mapear(['video.mkv'], { estado: 500, nombre: 'Serie.S02E01.1080p' });
  assert.deepEqual(ids, { 'video.mkv': [201] }, 'con un solo vídeo vale el nombre del torrent');
  assert.equal(mapa.avisos.length, 1);
  await assert.rejects(mapear(['S01E01.mkv'], { estado: 401 }));
});

test('la numeración absoluta no pisa la temporada que dice el nombre', async () => {
  assert.deepEqual((await mapear(['Anime - 03.mkv'])).ids, { 'Anime - 03.mkv': [201] });
  // S05E02 no existe en la ficha: no es el segundo episodio de la serie.
  assert.deepEqual((await mapear(['Serie S05E02.mkv'])).ids, {});
  assert.deepEqual((await mapear(['Season 5/Episode 02.mkv'])).ids, {});
});

test('dos archivos del mismo episodio: gana la mejor calidad, y si empatan ninguno', async () => {
  assert.deepEqual((await mapear(['S01E01.720p.mkv', 'S01E01.1080p.mkv'])).ids, { 'S01E01.1080p.mkv': [101] });
  const empate = await mapear(['S01E01.a.mkv', 'S01E01.b.mkv', 'S01E02.mkv']);
  assert.deepEqual(empate.ids, { 'S01E02.mkv': [102] });
  assert.equal(empate.mapa.fuera.length, 2);
});

test('refresca el catálogo solo si se pide y falta el episodio', async () => {
  const nuevos = [...EPISODIOS, { id: 301, season: 3, episode: 1 }];
  assert.deepEqual((await mapear(['S03E01.mkv'], { nuevos, actualizar: true })).ids, { 'S03E01.mkv': [301] });
  const refresca = ({ llamadas }) => llamadas.some(item => item.pathname.endsWith('/episodios/actualizar'));
  assert.equal(refresca(await mapear(['S03E01.mkv'], { nuevos })), false, 'un simulacro no toca la ficha');
  assert.equal(refresca(await mapear(['S01E01.mkv'], { actualizar: true })), false);
});

// ── Series largas ───────────────────────────────────────────────────────────

const temporada = (season, total, id = season * 1000) => Array.from({ length: total }, (_, i) => ({ id: id + i + 1, season, episode: i + 1 }));

test('el catálogo decide si «Capítulo 120» es el 120 o el 1x20', async () => {
  const ruta = 'Novela/Temporada 1/Capitulo 120.mkv';
  assert.deepEqual((await mapear([ruta], { catalogo: temporada(1, 150) })).ids, { [ruta]: [1120] });
  assert.deepEqual((await mapear([ruta], { catalogo: temporada(1, 24) })).ids, { [ruta]: [1020] });
  // Entre corchetes las webs españolas escriben temporada y episodio: con los dos posibles, nadie adivina.
  const corchetes = 'Novela/Temporada 1/Novela [Cap.120].mkv';
  assert.deepEqual((await mapear([corchetes], { catalogo: temporada(1, 150) })).ids, {});
});

test('sin numeración absoluta en la ficha, se cuenta por temporadas si van seguidas', async () => {
  const rutas = ['Naruto 012.mkv', 'Naruto 035.mkv'];
  const catalogo = [...temporada(1, 20), ...temporada(2, 30)];
  assert.deepEqual((await mapear(rutas, { catalogo })).ids, { 'Naruto 012.mkv': [1012], 'Naruto 035.mkv': [2015] });
  // Con un hueco la cuenta saldría corrida: solo queda la primera temporada.
  assert.deepEqual((await mapear(rutas, { catalogo: catalogo.filter(item => item.id !== 1005) })).ids, { 'Naruto 012.mkv': [1012] });
});

test('«4K» y «UHD» no cambian la resolución que dice el nombre', () => {
  const casos = { 'Peli UHD BDRip 1080p': '1080p', 'Peli 4K Remastered 1080p': '1080p', 'Peli 4K HDR': '2160p', 'Peli 2160p': '2160p', 'Peli 4K 480p': 'other' };
  for (const [nombre, esperado] of Object.entries(casos)) assert.equal(qualityFromName(nombre), esperado, nombre);
});

test('inspectSource aguanta un corte suelto, pero no una avería', async () => {
  const inspeccionar = fallos => {
    let sondeos = 0;
    const { fetcher } = fakeFetch(url => {
      if (url.includes('/fuente/verificar')) return { body: { job: { id: 9, state: 'queued' } } };
      if (sondeos++ < fallos) { if (sondeos === 1) throw new TypeError('fetch failed'); return { status: 502 }; }
      return { body: { job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: 'peli.mkv', size_bytes: 10 }] } } } };
    });
    return inspectSource(fetcher, context, BTIH, { sleep: async () => {}, pollMs: 0 });
  };
  assert.equal((await inspeccionar(3)).inspectionId, 31);
  await assert.rejects(inspeccionar(4));
});

test('planPack ve una saga aunque las películas estén en la misma carpeta', () => {
  const saga = planPack([{ path: 'Matrix/Matrix.1999.1080p.mkv', size_bytes: 8 }, { path: 'Matrix/Matrix.Reloaded.2003.1080p.mkv', size_bytes: 12 }]);
  assert.equal(saga.modo, 'lote-peliculas');
  assert.equal(saga.grupos.length, 2);
  assert.match(saga.grupos[1].titulo, /Reloaded \(2003\)/);
  assert.equal(planPack([{ path: 'M/Matrix.1999.1080p.mkv', size_bytes: 8 }, { path: 'M/Matrix.1999.2160p.mkv', size_bytes: 12 }]).modo, 'multiples-versiones');
});

test('releaseTitle no confunde un número del título con el año', async () => {
  const { releaseTitle, planPack } = await import('../addon/umbra-api.js');
  const leer = nombre => Object.values(releaseTitle(nombre));
  assert.deepEqual(leer('Blade.Runner.2049.2017.1080p.BluRay'), ['Blade Runner 2049', 2017]);
  assert.deepEqual(leer('Blade Runner 2049 (2017) 2160p'), ['Blade Runner 2049', 2017]);
  assert.deepEqual(leer('Blade Runner 2049 1080p'), ['Blade Runner 2049', null], 'aún no ha llegado 2049');
  assert.deepEqual(leer('2001 A Space Odyssey 1968 1080p'), ['2001 A Space Odyssey', 1968]);
  assert.deepEqual(leer('1917.2019.1080p.WEB-DL'), ['1917', 2019]);
  assert.deepEqual(leer('2012 1080p BluRay'), ['2012', null]);
  assert.deepEqual(leer('Wonder Woman 1984 2020 1080p'), ['Wonder Woman 1984', 2020]);
  assert.deepEqual(leer('Serie (2010-2014) 1080p'), ['Serie', 2010]);
  // Dos copias de la misma película no son un lote.
  const copias = ['Blade Runner 2049 (2017) 1080p.mkv', 'Blade Runner 2049 2017 2160p.mkv'].map(path => ({ path, size_bytes: 9e9 }));
  assert.equal(planPack(copias).modo, 'multiples-versiones');
});

test('un corte suelto se repite, pero nunca una escritura que pudo llegar', async () => {
  const con = async (fallos, opciones) => {
    const { fetcher, calls } = fakeFetch(() => {
      const fallo = fallos.shift();
      if (fallo === 'red') throw new TypeError('fetch failed');
      return fallo ? { status: fallo } : { body: { ok: true } };
    });
    const esperas = [];
    const result = await apiRequest(fetcher, { ...context, path: API.contributions, sleep: async ms => { esperas.push(ms); }, ...opciones }).catch(error => error);
    return [result.data?.ok === true, calls.length, esperas.length];
  };
  assert.deepEqual(await con(['red', 502]), [true, 3, 2]);
  assert.deepEqual(await con([503, 503, 503]), [false, 3, 2]);
  assert.deepEqual(await con([500]), [false, 1, 0]);
  assert.deepEqual(await con(['red'], { method: 'POST', body: {} }), [false, 1, 0]);
  assert.deepEqual(await con([502], { method: 'PUT', body: {} }), [false, 1, 0]);
});

test('un corte al crear el borrador se repite con la misma clave', async () => {
  const { createDraft } = await import('../addon/umbra-api.js');
  let veces = 0;
  const { fetcher, calls } = fakeFetch(() => (++veces === 1 ? { status: 504 } : { body: { contribution: { id: 5, revision: 1 }, replayed: true } }));
  const { contribution } = await createDraft(fetcher, { ...context, sleep: async () => {} }, { work_id: 1 }, { requestKey: 'k' });
  assert.equal(contribution.id, 5);
  assert.deepEqual(calls.map(call => JSON.parse(call.options.body).request_key), ['k', 'k']);
});

test('solo un reto de Cloudflare cuenta como tal, no cualquier página de error', async () => {
  const pedir = respuesta => apiRequest(fakeFetch(() => respuesta).fetcher, { ...context, path: API.contributions, sleep: async () => {} }).catch(error => error);
  assert.equal((await pedir({ status: 403, body: '<!doctype html><title>Just a moment...</title>' })).cf, true);
  assert.equal((await pedir({ status: 403, headers: { 'cf-mitigated': 'challenge' }, body: '' })).cf, true);
  assert.equal((await pedir({ status: 404, body: '<html><script src="/cdn-cgi/challenge-platform/x.js"></script></html>' })).cf, undefined);
  assert.equal((await pedir({ status: 403, body: { error: 'Attention required: no puedes editarlo.' } })).cf, undefined);
});
