import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  crearGobernadorCuota, debeSaltarPorCooldown, estadoCooldown, formatearEspera
} from '../addon/umbra-cuota.js';
import { crearCacheUmbra, diasBackoffSinTorrent } from '../addon/umbra-cache.js';
import { crearTelemetria, leerTelemetria } from '../addon/umbra-telemetria.js';
import {
  construirListasSmart, descubrirCandidatosSmart, descubrirDesdeFuentesEspanolas,
  leerCursores, puntuarCandidato, serializarCursores, yearInRangeSmart
} from '../addon/umbra-descubrir.js';
import { cineCalidadBases } from '../addon/cinecalidad.js';
import {
  buscarFichaUmbraBilingue, crearSaludFuentes, debeVetarPorAudioPrevio,
  esPackDeTemporada, inspeccionDesdeTorrentLocal, leerTorrentLocal,
  prepararCandidatosParaInspeccion, puntuarTorrentPro, resolverTitulosAlternativos
} from '../addon/umbra-torrent.js';
import {
  borradorEnBackoff, clasificarBorrador, debeCortarPaginacionBorradores,
  faltantesEnPayload, intentarCompletarOrigen
} from '../addon/umbra-borradores.js';
import { esFechaFutura, extraerTecnicaDeNombre } from '../addon/umbra-release.js';
import { tieneVarianteExplicita } from '../addon/umbra-audio.js';
import { construirTecnicaCompleta, extraerRateLimit, workExistingCoverage } from '../addon/umbra-api.js';
import { clasificaIdiomas, languagesOf } from '../addon/languages.js';
import { crearSesionGuardada, resolverCookieEnv, resolverCookieDetallada } from '../addon/umbra-sesion.js';
import { runDoctorUmbra, formatearDoctorMarkdown } from '../scripts/umbra-doctor.js';
import { resumirEstadoUmbra, formatearEstadoTexto, limpiarSinTorrent, reanudarCupo } from '../scripts/umbra-estado.js';
import { resumenMarkdown } from '../scripts/umbra-resumen.js';
import { runAportesEnLote, runAportarApi } from '../scripts/umbra-aportar-api.js';

const jsonResp = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: k => headers[k.toLowerCase()] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
});

// ── 1. Gobernador de cupo y cooldown persistente ─────────────────────────────

test('umbra-cuota lee cabeceras X-RateLimit, aplica ritmo adaptativo y persiste cooldown 429', async () => {
  const t0 = Date.parse('2026-12-25T10:00:00Z');
  let reloj = t0;
  const pausas = [];
  const gob = crearGobernadorCuota({
    maxLlamadas: 10,
    minPausaMs: 100,
    maxPausaMs: 500,
    now: () => reloj,
    sleep: async ms => { pausas.push(ms); reloj += ms; }
  });

  await gob.esperarTurno('catalogo');
  gob.registrarLlamada('catalogo', { remaining: 1, resetMs: 2000, retryAfterMs: 0 });
  await gob.esperarTurno('inspeccion');
  assert.ok(pausas.length >= 1, 'debe pausar cuando quedan pocas llamadas restantes');

  for (let i = 0; i < 9; i++) gob.registrarLlamada('inspeccion', { remaining: 0, resetMs: 5000, retryAfterMs: 3600_000 });
  assert.equal(gob.hayPresupuesto('catalogo'), false, 'alcanzado el tope de llamadas por tanda');

  const estado = { cupo_hasta: new Date(reloj + 3_600_000).toISOString(), cupo_motivo: '429' };
  const cd = estadoCooldown(estado, reloj + 60_000);
  assert.equal(cd.activo, true);
  assert.ok(cd.restanteMs > 0);
  assert.match(formatearEspera(cd.restanteMs), /59\s*min/);

  const salto = debeSaltarPorCooldown(estado, reloj + 60_000);
  assert.equal(salto.saltar, true);
  assert.equal(debeSaltarPorCooldown(estado, reloj + 60_000, { forzar: true }).saltar, false);
  assert.equal(debeSaltarPorCooldown(estado, reloj + 3_600_001).saltar, false, 'cooldown vencido permite reanudar');
});

test('extraerRateLimit interpreta Retry-After numérico y X-RateLimit-*', () => {
  const r1 = extraerRateLimit({ get: k => ({ 'retry-after': '120', 'x-ratelimit-remaining': '4', 'x-ratelimit-limit': '60' }[k.toLowerCase()] || null) });
  assert.equal(r1.retryAfterMs, 120_000);
  assert.equal(r1.remaining, 4);
  assert.equal(r1.limit, 60);
});

// ── 2. Caché persistente y backoff escalonado ────────────────────────────────

test('umbra-cache guarda obras, inspecciones, duplicados y aplica backoff escalonado', () => {
  let reloj = Date.parse('2026-12-25T00:00:00Z');
  const cache = crearCacheUmbra({ now: () => reloj });

  cache.setObra('dune|2021', { workId: 42, titulo: 'Dune', anio: 2021 });
  assert.equal(cache.getObra('dune|2021')?.workId, 42);

  cache.setInspeccion('a'.repeat(40), { inspectionId: 7, files: [{ path: 'Dune.mkv', size_bytes: 1000 }] });
  assert.equal(cache.getInspeccion('a'.repeat(40))?.inspectionId, 7);

  cache.setDuplicado('42:hash:1080p', true, 'ya existe #99');
  assert.equal(cache.getDuplicado('42:hash:1080p')?.duplicado, true);

  // Backoff escalonado: estreno reciente espera 2 días; clásico antiguo espera 5–7 días.
  assert.ok(diasBackoffSinTorrent({ anio: 2026, ahora: reloj, motivo: 'sin_fuente' }) <= 3);
  assert.ok(diasBackoffSinTorrent({ anio: 1960, ahora: reloj, motivo: 'sin_fuente' }) >= 5);

  cache.setSinTorrent('viejo|1960', { motivo: 'sin_fuente', dias: 5 });
  assert.ok(cache.getSinTorrent('viejo|1960'));
  reloj += 6 * 86_400_000;
  assert.equal(cache.getSinTorrent('viejo|1960'), null, 'expira al pasar el plazo');

  const serial = cache.serializar();
  const recargada = crearCacheUmbra({ raw: serial, now: () => reloj });
  assert.equal(recargada.estadisticas().obras, 1);
  assert.equal(recargada.estadisticas().inspecciones, 1);
});

// ── 3. Telemetría, ranking de proveedores y cuello de botella ────────────────

test('umbra-telemetria clasifica proveedores, detecta fuentes débiles y diagnostica cuellos de botella', () => {
  const tel = crearTelemetria();
  tel.registrarFuente('cinecalidad', { busquedas: 10, espanol: 8, completo: 5, exito: 5, fallo: 0 });
  tel.registrarFuente('muerta', { busquedas: 8, espanol: 0, completo: 0, exito: 0, fallo: 6 });
  tel.registrarResultado({ origen: 'cola', enviado: true, borrador: true });
  tel.registrarResultado({ origen: 'auto', omitido: true, motivo: 'sin_fuente' });
  tel.registrarResultado({ origen: 'auto', omitido: true, motivo: 'sin_fuente' });
  tel.registrarResultado({ origen: 'auto', omitido: true, motivo: 'sin_fuente' });
  tel.registrarFinTanda({ duracionMs: 60_000, apiLlamadas: 30, ahorrosCache: 12, cupoHit: false, sesionOk: true, borradoresEnviados: 1 });

  const ranking = tel.rankingProveedores();
  assert.equal(ranking[0].nombre, 'cinecalidad');
  assert.ok(ranking[0].tasaEspanol >= 0.8);
  assert.deepEqual(tel.proveedoresDebiles(), ['muerta']);

  const cuello = tel.cuelloDeBotella();
  assert.equal(cuello.motivo, 'sin_fuente');
  assert.ok(cuello.consejo.length > 20);

  const relectura = leerTelemetria(tel.serializar());
  assert.equal(relectura.totales.tandas, 1);
  assert.equal(relectura.totales.ahorrosCache, 12);
});

// ── 4. Descubrimiento inteligente y fuentes hispanas ─────────────────────────

test('umbra-descubrir evita años futuros, puntúa mejor lo reciente y descubre en fuentes hispanas', async () => {
  assert.equal(yearInRangeSmart(2026, { UMBRA_ANIO_MIN: '1913', UMBRA_ANIO_MAX: '2037' }, 2026), true);
  assert.equal(yearInRangeSmart(2035, { UMBRA_ANIO_MIN: '1913', UMBRA_ANIO_MAX: '2037' }, 2026), false, 'descarta años futuros lejanos');
  assert.equal(yearInRangeSmart(1995, { UMBRA_ANIO_MIN: '1913', UMBRA_ANIO_MAX: '2037' }, 2026), true);

  const pReciente = puntuarCandidato({ titulo: 'Estreno', anio: 2025, tipo: 'movie' }, { ahora: Date.parse('2026-12-25T00:00:00Z') });
  const pAntiguo = puntuarCandidato({ titulo: 'Clásico oscuro', anio: 1950, tipo: 'movie' }, { ahora: Date.parse('2026-12-25T00:00:00Z') });
  assert.ok(pReciente > pAntiguo);

  const baseCc = (cineCalidadBases({ UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2026' })[0] || 'https://www.cinecalidad.am').replace(/\/$/, '');
  const fuentesEsp = await descubrirDesdeFuentesEspanolas(
    async url => {
      if (String(url).includes('wp-json')) {
        return jsonResp(200, [{
          id: 1,
          slug: 'robot-salvaje-2024',
          link: `${baseCc}/pelicula/robot-salvaje-2024/`,
          title: { rendered: 'Robot Salvaje (2024)' },
          content: { rendered: '<a href="https://www.imdb.com/title/tt29623480/">IMDb</a>' }
        }]);
      }
      return jsonResp(200, { titles: [] });
    },
    { UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2026' },
    { limit: 5, ahora: Date.parse('2026-12-25T00:00:00Z') }
  );
  assert.equal(fuentesEsp.length, 1);
  assert.equal(fuentesEsp[0].titulo, 'Robot Salvaje');

  const listas = construirListasSmart({ UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2026' }, 2026);
  assert.ok(listas.length >= 4);

  const cursores = leerCursores({ top_movie: { skip: 2 } });
  assert.equal(cursores.get('top_movie').skip, 2);
  cursores.get('top_movie').skip = 3;
  assert.equal(serializarCursores(cursores).top_movie.skip, 3);

  const smart = await descubrirCandidatosSmart(
    async () => jsonResp(200, { metas: [{ id: 'tt1234567', name: 'Película Smart', releaseInfo: '2025' }] }),
    { UMBRA_ANIO_MIN: '2000', UMBRA_ANIO_MAX: '2026', UMBRA_DESCUBRIR_FUENTES_ES: '0' },
    { exclude: new Set(), limit: 3, ahora: Date.parse('2026-12-25T00:00:00Z') }
  );
  assert.ok(smart.candidatos.length >= 1);
  assert.equal(smart.candidatos[0].imdb, 'tt1234567');
});

// ── 5. Torrents Pro: bilingüe, veto temprano, salud de fuentes y .torrent local ─

test('umbra-torrent resuelve títulos alternativos, busca ficha bilingüe y veta audio no español', async () => {
  const alts = await resolverTitulosAlternativos(
    async () => jsonResp(200, { titles: ['The Housemaid', 'La Empleada'] }),
    'tt1234567',
    { name: 'The Housemaid', year: 2025 }
  );
  assert.ok(Array.isArray(alts));

  let llamadas = 0;
  const mockFetcher = async url => {
    llamadas += 1;
    if (String(url).includes('Proxies')) {
      return jsonResp(200, { results: [{ work_id: 912, title: 'Proxies', year: 2025, kind: 'movie', imdb_id: 'tt1234567' }] });
    }
    return jsonResp(200, { results: [] });
  };
  const hallazgo = await buscarFichaUmbraBilingue(
    mockFetcher,
    mockFetcher,
    { base: 'https://umbra-lat.org', cookie: 'x=1', csrf: 'tok' },
    { titulo: 'En nombre de otro', tituloOriginal: 'Proxies', imdb: 'tt1234567', tipo: 'movie' },
    { UMBRA_ANIO_MIN: '1913', UMBRA_ANIO_MAX: '2037' }
  );
  assert.equal(hallazgo?.work?.id ?? hallazgo?.work?.work_id, 912);
  assert.ok(llamadas >= 2);

  const salud = crearSaludFuentes();
  assert.equal(salud.estaCortada('torrentclaw'), false);
  for (let i = 0; i < 4; i++) salud.registrarResultado('torrentclaw', { fallo: true });
  assert.equal(salud.estaCortada('torrentclaw'), true);

  assert.equal(esPackDeTemporada({ name: 'Show.S01.Complete.1080p.Latino' }), true);
  assert.equal(esPackDeTemporada({ name: 'Peli.2024.1080p.WEB-DL.mkv' }), false);

  const hashNoEsp = '1'.repeat(40);
  const hashEsp = '2'.repeat(40);
  const audioObra = new Map([
    [hashNoEsp, { idiomas: ['ingles'], completo: true, fuente: 'RemuxDB' }],
    [hashEsp, { idiomas: ['latino'], completo: true, fuente: 'RemuxDB' }]
  ]);
  assert.equal(debeVetarPorAudioPrevio({ infoHash: hashNoEsp }, { idiomas: ['ingles'], completo: true, fuente: 'RemuxDB' }, { soloEspanol: true }).vetar, true);
  const prep = prepararCandidatosParaInspeccion(
    [{ infoHash: hashNoEsp, name: 'Peli 2024 1080p' }, { infoHash: hashEsp, name: 'Peli 2024 1080p Latino' }],
    { audioObra, soloEspanol: true }
  );
  assert.equal(prep.aptos.length, 1);
  assert.equal(prep.aptos[0].infoHash, hashEsp);
  assert.equal(prep.vetados.length, 1);
  assert.ok(puntuarTorrentPro({ name: 'Peli.2024.1080p.WEB-DL.DDP5.1.HDR.Latino-AC3', quality: '1080p', seeders: 40, languages: [{ id: 'latino' }] }) > puntuarTorrentPro({ name: 'Peli.2024.1080p.Latino', quality: '1080p', seeders: 40, languages: [{ id: 'latino' }] }));
});

// ── 6. Borradores Pro: faltantes, clasificación, rescate y corte temprano ────

test('umbra-borradores detecta faltantes, clasifica, rescata origen y corta paginación temprano', async () => {
  assert.deepEqual(faltantesEnPayload({ errors: { source: ['requerido'], audio: ['falta idioma'] } }).sort(), ['idioma', 'origen', 'resolucion']);
  assert.deepEqual(faltantesEnPayload({ technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'es' }] } }), []);
  assert.equal(debeCortarPaginacionBorradores(2, { pagina: 3 }), true);
  assert.equal(debeCortarPaginacionBorradores(2, { pagina: 3, maxSeguidasVacias: 4 }), false);
  const cacheRescate = crearCacheUmbra();
  cacheRescate.setRescateBorrador(55, { revision: 2, motivo: 'sin_origen' });
  assert.equal(borradorEnBackoff(55, 2, cacheRescate), true);
  assert.equal(borradorEnBackoff(55, 3, cacheRescate), false);

  const clasif = clasificarBorrador({
    id: 55,
    revision: 2,
    payload: {
      work_id: 10,
      source: { kind: 'torrent', identifier: 'a'.repeat(40) },
      files: [{ path: 'Peli.2023.1080p.WEB-DL.Latino.mkv', size_bytes: 4_000_000_000, excluded: false }],
      technical: { resolution: '1080p', source: 'unknown', audio: [{ language: 'es' }] }
    }
  });
  assert.ok(Array.isArray(clasif.faltas));

  const rescate = await intentarCompletarOrigen({
    work_id: 10,
    source: { kind: 'torrent', identifier: 'b'.repeat(40) },
    files: [{ path: 'Peli.2023.1080p.WEB-DL.Latino.mkv', size_bytes: 4_000_000_000, excluded: false }],
    technical: { resolution: '1080p', source: 'unknown', audio: [{ language: 'es' }] }
  }, { releaseNombre: 'Peli.2023.1080p.WEB-DL.Latino' });
  assert.equal(rescate.ok, true);
  assert.equal(rescate.payload.technical.source, 'WEB-DL');
});

// ── 7. Mejoras en release, audio, languages, api y sesion ────────────────────

test('umbra-release, languages, audio, api y sesion incorporan las mejoras Pro', () => {
  assert.equal(esFechaFutura('Peli.2030.1080p.WEB-DL', 2026), true);
  assert.equal(esFechaFutura('Peli.2024.1080p.WEB-DL', 2026), false);

  const tec = extraerTecnicaDeNombre(['Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.HDR10Plus.DV.DDP5.1.Atmos-SGF.mkv'], 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.HDR10Plus.DV.DDP5.1.Atmos-SGF');
  assert.equal(tec.container, 'mkv');
  assert.ok(tec.dynamic_range && tec.dynamic_range !== 'unknown');
  assert.equal(tec.audio_channels, '5.1');
  assert.equal(tec.release_group, 'SGF');

  const tCompleta = construirTecnicaCompleta({
    labels: { resolution: '2160p', source: 'Blu-ray', video_codec: 'HEVC' },
    incluidos: ['Dune.2024.2160p.BluRay.x265.10bit.HDR-SGF.mkv'],
    releaseName: 'Dune.2024.2160p.BluRay.x265.10bit.HDR-SGF',
    audio: [{ language: 'es-ES', format: 'unknown', channels: 'unknown' }]
  });
  assert.equal(tCompleta.resolution, '2160p');
  assert.equal(tCompleta.release_group, 'SGF');

  assert.equal(clasificaIdiomas(['eng', 'spa']), 'espanol');
  assert.equal(clasificaIdiomas(['eng'], { completo: true }), 'no_espanol');
  assert.ok(languagesOf('Peli.2024.1080p.Dual-Cast').includes('castellano'));
  assert.ok(languagesOf('Peli.2024.1080p.Dual-Lat').includes('latino'));
  assert.equal(tieneVarianteExplicita(['latino']), true);
  assert.equal(tieneVarianteExplicita(['castellano']), true);
  assert.equal(tieneVarianteExplicita(['espanol']), false);

  const cob = workExistingCoverage({
    work: { kind: 'movie', versions: [{ resolution: '1080p', audio: [{ language: 'es-ES' }] }] }
  });
  assert.deepEqual(cob.calidades, ['1080p']);
  assert.deepEqual(cob.audios, ['es-es']);
  assert.equal(cob.tieneVersiones, true);

  const dir = mkdtempSync(join(tmpdir(), 'umbra-sesion-'));
  try {
    const rutaCookie = join(dir, 'cookie.txt');
    writeFileSync(rutaCookie, '__Host-umbra=secreto123; umbra_entrance_seen=1\n', { mode: 0o600 });
    assert.match(resolverCookieEnv({ UMBRA_COOKIE_FILE: rutaCookie }), /__Host-umbra=secreto123/);
    const res = resolverCookieDetallada({ UMBRA_COOKIE_FILE: rutaCookie });
    assert.equal(res.fuente, 'UMBRA_COOKIE_FILE');
    assert.match(res.cookie, /__Host-umbra=secreto123/);

    const rutaSesion = join(dir, 'sesion.json');
    const sg = crearSesionGuardada({ env: { UMBRA_SESION: rutaSesion, UMBRA_COOKIE_FILE: rutaCookie } });
    const map = new Map([['__Host-umbra', 'secreto123']]);
    assert.equal(sg.guardar(map), true);
    sg.recuperar(map);
    const est = sg.estado();
    assert.equal(est.sellada, true);
    assert.equal(est.porCaducar, false);
    assert.equal(typeof est.diasRestantes, 'number');
    assert.equal(JSON.stringify(est).includes('secreto123'), false, 'nunca expone el secreto');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── 8. Doctor, Estado y Resumen Pro ──────────────────────────────────────────

test('umbra-doctor diagnostica entorno, cookie enmascarada, cupo, caché y red sin filtrar secretos', async () => {
  const secreto = 'SECRETO_SUPER_LARGO_987654321';
  const estadoObj = {
    cupo_hasta: '2026-12-25T12:00:00Z',
    cupo_motivo: '429 test',
    cache: { obras: { 'dune|2021': { workId: 1 } }, sinTorrent: { 'x|1990': { hasta: '2026-12-27T00:00:00Z', motivo: 'sin_fuente' } } },
    telemetria: { totales: { tandas: 2, enviados: 5, llamadasApi: 40, ahorrosCache: 9 } }
  };
  const archivos = {
    'aportes.txt': 'Dune | 2021 |\nEl protegido | 2000 |\n',
    '.umbra-estado.json': JSON.stringify(estadoObj)
  };
  const fetcher = async url => {
    if (String(url).includes('umbra-lat.org/aportar')) {
      return jsonResp(200, '<meta name="csrf-token" content="tok123"><body data-authenticated="true"><form action="/salir"></form></body>');
    }
    return jsonResp(200, { ok: true });
  };

  const doc = await runDoctorUmbra({
    env: { UMBRA_COOKIE: `__Host-umbra=${secreto}; umbra_entrance_seen=1` },
    readFile: p => archivos[p],
    fetcher,
    now: () => Date.parse('2026-12-25T10:00:00Z')
  });

  assert.equal(doc.ok, true);
  assert.equal(doc.estado, 'aviso'); // aviso por cooldown activo
  assert.equal(doc.cupo.activo, true);
  assert.equal(doc.cache.obras, 1);
  assert.equal(doc.red.umbra.sesion_activa, true);
  const texto = formatearDoctorMarkdown(doc);
  assert.match(texto, /Doctor UMBRA Pro/);
  assert.equal(JSON.stringify(doc).includes(secreto), false, 'el doctor jamás filtra la cookie');
  assert.equal(texto.includes(secreto), false);
});

test('umbra-estado resume memoria, cupo, proveedores y permite limpiar sinTorrent y reanudar cupo', () => {
  const ahora = Date.parse('2026-12-25T10:00:00Z');
  const estadoObj = {
    hechas: ['dune|2021', 'serie|2020'],
    series: { 'serie|2020': { titulo: 'Serie', anio: 2020, imdb: 'tt1', hechos: ['1x1'] } },
    aplazadas: { 'vieja|1990': '2026-12-28T00:00:00Z', 'lista|2000': '2026-12-15T00:00:00Z' },
    pendientes: [{ id: 7, revision: 1, titulo: 'Dune' }],
    cupo_hasta: '2026-12-25T12:00:00Z',
    cupo_motivo: '429',
    cache: { sinTorrent: { 'a|1980': { hasta: '2026-12-28T00:00:00Z', motivo: 'sin_fuente' } } }
  };
  const res = resumirEstadoUmbra(estadoObj, { now: () => ahora });
  assert.equal(res.aportes.total_hechas, 2);
  assert.equal(res.borradores.pendientes, 1);
  assert.equal(res.aplazadas.activas, 1);
  assert.equal(res.aplazadas.vencidas_listas, 1);
  assert.equal(res.sin_torrent.activos, 1);
  assert.equal(res.cupo.activo, true);
  assert.match(formatearEstadoTexto(res), /Estado del Aportador UMBRA Pro/);

  const { estado: sinSt, borrados } = limpiarSinTorrent(estadoObj);
  assert.equal(borrados, 1);
  assert.deepEqual(sinSt.cache.sinTorrent, {});

  const { estado: sinCupo } = reanudarCupo(estadoObj);
  assert.equal(sinCupo.cupo_hasta, null);
});

test('umbra-resumen incluye diagnósticos Pro cuando existen sin romper informes clásicos', () => {
  const md = resumenMarkdown({
    generado: '2026-12-25T10:00:00Z',
    cuota: { llamadas: 42, ahorrosCache: 11, pausasRitmo: 3 },
    telemetria: {
      cuello_de_botella: { motivo: 'sin_fuente', consejo: 'Activa descubrimiento inteligente.' },
      proveedores_top: [{ nombre: 'CineCalidad', tasaEspanol: 0.85 }]
    },
    borradores: { rescatados: 2, enviados: [] },
    resultados: []
  });
  assert.match(md, /API UMBRA: 42 llamada\(s\) · 11 ahorrada\(s\) por caché/);
  assert.match(md, /2 rescatado\(s\) de falta de origen/);
  assert.match(md, /Diagnóstico Pro:/);
  assert.match(md, /CineCalidad/);
});

// ── 9. Integración end-to-end Pro: salto por cooldown y .torrent local ───────

test('runAportesEnLote con UMBRA_PRO=1 salta sin tocar la red si el cooldown persistido sigue activo', async () => {
  let llamadasRed = 0;
  const t0 = Date.parse('2026-12-25T10:00:00Z');
  const estadoPrevio = JSON.stringify({
    version: 2,
    hechas: [],
    cupo_hasta: new Date(t0 + 3 * 3_600_000).toISOString(),
    cupo_motivo: '429 anterior'
  });
  const escritos = {};
  const res = await runAportesEnLote({
    env: {
      UMBRA_PRO: '1',
      UMBRA_MODO: 'auto-publicar',
      UMBRA_ESTADO: '.umbra-estado.json',
      UMBRA_RESPETAR_CUPO: '1',
      UMBRA_COOKIE: '__Host-umbra=abc; umbra_entrance_seen=1'
    },
    readFile: p => (p === '.umbra-estado.json' ? estadoPrevio : ''),
    writeFile: (p, c) => { escritos[p] = c; },
    fetcher: async () => { llamadasRed += 1; return jsonResp(200, {}); },
    now: () => t0
  });
  assert.equal(res.exitCode, 0);
  assert.equal(llamadasRed, 0, 'no debe gastar ni una sola petición durante el cooldown');
  assert.equal(res.report.cupo.saltada, true);
  assert.match(res.report.cupo.pausado_hasta, /^2026-12-25T13:00:00/);
});

test('runAportarApi acepta un archivo .torrent local real vía UMBRA_TORRENT_ARCHIVO sin llamar a /fuente/verificar', async () => {
  // Construimos un archivo .torrent bencode mínimo válido (un solo vídeo de película).
  const info = {
    name: Buffer.from('Peli.2023.1080p.WEB-DL.Latino.mkv'),
    length: 2_000_000_000,
    'piece length': 262144,
    pieces: Buffer.alloc(20)
  };
  const benc = val => {
    if (Buffer.isBuffer(val)) return `${val.length}:`.length ? Buffer.concat([Buffer.from(`${val.length}:`), val]) : Buffer.alloc(0);
    if (typeof val === 'number') return Buffer.from(`i${val}e`);
    if (Array.isArray(val)) return Buffer.concat([Buffer.from('l'), ...val.map(benc), Buffer.from('e')]);
    const pares = Object.entries(val).sort(([a], [b]) => a.localeCompare(b));
    return Buffer.concat([Buffer.from('d'), ...pares.flatMap(([k, v]) => [benc(Buffer.from(k)), benc(v)]), Buffer.from('e')]);
  };
  const rawTorrent = benc({ announce: Buffer.from('https://tracker.example/announce'), info });

  const dir = mkdtempSync(join(tmpdir(), 'umbra-tor-'));
  const ruta = join(dir, 'pelicula.torrent');
  writeFileSync(ruta, rawTorrent);
  const urls = [];
  try {
    const res = await runAportarApi({
      env: {
        UMBRA_MODO: 'simulacro',
        UMBRA_TITULO: 'Peli',
        UMBRA_ANIO: '2023',
        UMBRA_MAGNET: 'magnet:?xt=urn:btih:cccccccccccccccccccccccccccccccccccccccc&dn=Peli.2023.1080p.WEB-DL.Latino',
        UMBRA_TORRENT_ARCHIVO: ruta,
        UMBRA_PACK: 'informar',
        UMBRA_COOKIE: '__Host-umbra=abc; umbra_entrance_seen=1'
      },
      writeFile: () => {},
      uuid: () => 'req-1',
      fetcher: async (url, opts = {}) => {
        const u = String(url);
        urls.push(u);
        const method = (opts.method || 'GET').toUpperCase();
        if (u.endsWith('/aportar')) return jsonResp(200, '<meta name="csrf-token" content="csrf1"><body data-authenticated="true"><form action="/salir"></form></body>');
        if (u.includes('/obras/buscar')) return jsonResp(200, { results: [{ work_id: 55, title: 'Peli', year: 2023, kind: 'movie' }] });
        if (u.includes('/duplicados/comprobar')) return jsonResp(200, { duplicate: '' });
        if (u.includes('/fuente/verificar')) throw new Error('no debe llamar /fuente/verificar cuando hay .torrent local');
        return jsonResp(200, {});
      }
    });
    assert.equal(res.exitCode, 0, res.error);
    assert.equal(urls.some(u => u.includes('/fuente/verificar')), false);
    assert.equal(res.report.borrador ?? null, null, 'simulacro no escribe borrador');
    assert.equal(res.report.aporte.imagen.resolucion, '1080p');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runAportarApi con UMBRA_BORRAR_DUPLICADOS=1 borra el borrador recién creado si /submit responde duplicado', async () => {
  const borrados = [];
  const res = await runAportarApi({
    env: {
      UMBRA_MODO: 'publicar',
      UMBRA_WORK_ID: '88',
      UMBRA_TITULO: 'Dune',
      UMBRA_ANIO: '2021',
      UMBRA_ORIGEN_TECNICO: 'WEB-DL',
      UMBRA_MAGNET: `magnet:?xt=urn:btih:${'d'.repeat(40)}&dn=Dune.2021.1080p.WEB-DL.Latino`,
      UMBRA_BORRAR_DUPLICADOS: '1',
      UMBRA_PACK: 'informar',
      UMBRA_COOKIE: '__Host-umbra=abc; umbra_entrance_seen=1'
    },
    writeFile: () => {},
    uuid: () => 'req-dup',
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      const m = (opts.method || 'GET').toUpperCase();
      if (u.endsWith('/aportar')) return jsonResp(200, '<meta name="csrf-token" content="csrf1"><body data-authenticated="true"><form action="/salir"></form></body>');
      if (u.includes('/api/sesion')) return jsonResp(200, { user: { id: 1 } });
      if (u.includes('/opciones')) return jsonResp(200, { work: { id: 88, title: 'Dune', year: 2021, kind: 'movie' }, episodes: [] });
      if (u.includes('/fuente/verificar')) return jsonResp(200, { inspection: { id: 9, files: [{ path: 'Dune.2021.1080p.WEB-DL.Latino.mkv', size_bytes: 4_000_000_000, excluded: false, technical_labels: { method: 'filename-labels-v1', values: { resolution: '1080p', source: 'WEB-DL' } } }] } });
      if (u.includes('/duplicados/comprobar')) return jsonResp(200, { duplicate: '' });
      if (m === 'POST' && u.endsWith('/api/aportes')) return jsonResp(201, { contribution: { id: 512, revision: 1, state: 'draft' } });
      if (m === 'POST' && u.includes('/api/aportes/512/submit')) return jsonResp(409, { error: 'Este aporte (#24024) ya existe' });
      if (m === 'DELETE' && u.endsWith('/api/aportes/512')) { borrados.push(512); return jsonResp(200, { ok: true }); }
      return jsonResp(200, {});
    }
  });
  assert.equal(res.exitCode, 0, res.error);
  assert.deepEqual(borrados, [512]);
  assert.match(res.report.avisos.join(' '), /duplicado.*se borró automáticamente/i);
});


test('umbra-doctor sondea los addons de Stremio y distingue el perfil perdido del vacío normal', async () => {
  const fetcher = async raw => {
    const url = String(raw);
    if (url.endsWith('/manifest.json')) return jsonResp(200, { version: '9.9.9', resources: [{ name: 'stream' }] });
    if (url.includes('latinobox')) return jsonResp(200, { streams: [{ name: 'LatinoBox ⛔ Cuenta Suspendida', title: '⛔ Tu usuario ha sido bloqueado por el administrador.', externalUrl: 'https://latinobox.daleplay.biz/comunidad' }] });
    if (url.includes('meteor')) return jsonResp(200, { streams: [] });
    return jsonResp(200, { streams: [{ infoHash: 'a'.repeat(40), name: 'ok', title: 'Dune 2021 2160p' }] });
  };
  const doc = await runDoctorUmbra({ env: { UMBRA_COOKIE: '__Host-umbra=cookie-1234' }, readFile: () => undefined, fetcher, profundo: true });
  assert.equal(doc.red.addons.length, 12, 'los doce addons de Stremio entran en la sonda');
  const porId = Object.fromEntries(doc.red.addons.map(addon => [addon.id, addon]));
  assert.equal(porId.torrentio.estado, 'ok');
  assert.equal(porId.torrentio.torrents, 1);
  assert.equal(porId.torrentio.version, '9.9.9');
  assert.equal(porId.latinobox.estado, 'aviso');
  assert.match(porId.latinobox.aviso, /bloqueado/);
  assert.match(porId.latinobox.detalle, /solo devuelve su aviso/);
  assert.equal(porId.meteor.estado, 'aviso');
  assert.equal(porId.meteor.torrents, 0);
  const texto = formatearDoctorMarkdown(doc);
  assert.match(texto, /Addons de Stremio/);
  assert.match(texto, /Addon LatinoBox/);
  assert.equal(JSON.stringify(doc).includes('cookie-1234'), false);

  // `off` apaga el addon sin consultarlo.
  const apagado = await runDoctorUmbra({ env: { UMBRA_COOKIE: '__Host-umbra=cookie-1234', TORRENTIO_BASE_URL: 'off' }, readFile: () => undefined, fetcher, profundo: true });
  assert.equal(apagado.red.addons.find(addon => addon.id === 'torrentio').estado, 'apagado');
  assert.ok(apagado.red.addons.filter(addon => addon.estado !== 'apagado').every(addon => addon.id !== 'torrentio'));
});
