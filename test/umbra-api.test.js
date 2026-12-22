import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  API, buildContributionPayload, buildFiles, buildTechnical, buildTrack, checkDuplicate, createDraft,
  describePayload, inspectSource, isBtih, loadWork, normalizeSource, searchWorks, submitDraft, updateDraft, apiRequest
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
    { language: 'es', format: '', channels: '', track_kind: 'main', forced: false, accessibility: false }
  ]);
  assert.equal(technical.subtitles[0].forced, true);
  assert.equal(buildTrack({ language: '' }).language, 'unknown');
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
