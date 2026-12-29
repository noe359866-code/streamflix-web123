import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  categoriaDeLlamada, crearGobernadorCuota, cupoDelServidor, normalizarReset
} from '../addon/umbra-cuota.js';
import { crearCacheUmbra } from '../addon/umbra-cache.js';
import { runAportesEnLote, writeAutoState } from '../scripts/umbra-aportar-api.js';

const BTIH = 'c'.repeat(40);
const COOKIE = '__Host-umbra=abc123def456; umbra_entrance_seen=1';
const silencio = () => {};

const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true"><a href="/perfil">Mi cuenta</a>
<form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form></body></html>`;

const TORRENT = {
  torrent: { name: 'El.Protegido.2000.1080p.WEB-DL.Castellano.mkv', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Castellano' }] },
  candidates: 1,
  filters: {}
};

const respuesta = (status, body) => ({
  status,
  headers: { get: () => null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
});

/** Red de UMBRA mínima: sesión, búsqueda de ficha, inspección, duplicados, borrador y envío. */
function redUmbra() {
  const llamadas = [];
  const fetcher = async (url, options = {}) => {
    const metodo = options.method || 'GET';
    const ruta = new URL(String(url)).pathname;
    if (new URL(String(url)).hostname === 'umbra-lat.org') llamadas.push({ ruta, metodo });
    if (ruta === '/aportar') return respuesta(200, PAGE);
    if (ruta === '/api/aportes/obras/buscar') {
      return respuesta(200, { results: [{ id: 42, work_id: 42, title: 'El protegido', year: 2000, kind: 'movie' }], has_more: false });
    }
    if (ruta === '/api/aportes/fuente/verificar') {
      return respuesta(200, {
        job: {
          id: 9, state: 'complete',
          inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files: [{ path: 'Peli/peli.mkv', size_bytes: 1000e9 }], metadata_verified: true }
        }
      });
    }
    if (ruta === '/api/aportes/duplicados/comprobar') return respuesta(200, {});
    if (ruta === '/api/aportes' && metodo === 'POST') return respuesta(200, { contribution: { id: 5, revision: 1, state: 'draft' } });
    if (ruta === '/api/aportes/5/submit') return respuesta(200, { contribution: { id: 5, revision: 2, state: 'submitted' } });
    return respuesta(404, { error: 'not_found' });
  };
  return { fetcher, llamadas };
}

const envBase = {
  UMBRA_COOKIE: COOKIE, UMBRA_COLA: 'aportes.txt', UMBRA_TITULO: 'El protegido', UMBRA_ANIO: '2000',
  UMBRA_ESPERA_MS: '0', UMBRA_PACING_MS: '0', UMBRA_REPORTE: 'informe.json', UMBRA_ESTADO: 'estado.json'
};

const discoDe = inicial => {
  const disco = { ...inicial };
  return {
    disco,
    writeFile: (ruta, contenido) => { disco[ruta] = contenido; },
    readFile: ruta => disco[ruta] || ''
  };
};

// ── 1. Clasificación del gasto por ruta y método ─────────────────────────────

test('cada llamada cae en el cubo de cupo que le toca, según ruta y método', () => {
  // Escrituras de verdad: crear, guardar y enviar el borrador.
  assert.equal(categoriaDeLlamada('/api/aportes', 'POST'), 'escritura');
  assert.equal(categoriaDeLlamada('/api/aportes/24024', 'PUT'), 'escritura');
  assert.equal(categoriaDeLlamada('/api/aportes/24024', 'DELETE'), 'escritura');
  assert.equal(categoriaDeLlamada('/api/aportes/24024/submit', 'POST'), 'escritura');
  // Barrido: listar y leer los propios borradores.
  assert.equal(categoriaDeLlamada('/api/aportes', 'GET'), 'borradores');
  assert.equal(categoriaDeLlamada('/api/aportes/24024', 'GET'), 'borradores');
  // Comprobar duplicados valida la fuente antes de gastar el aporte.
  assert.equal(categoriaDeLlamada('/api/aportes/duplicados/comprobar', 'POST'), 'inspeccion');
  assert.equal(categoriaDeLlamada('/api/aportes/fuente/verificar', 'POST'), 'inspeccion');
  assert.equal(categoriaDeLlamada('/api/aportes/torrent/trabajos/9', 'GET'), 'inspeccion');
  // Catálogo y sesión.
  assert.equal(categoriaDeLlamada('/api/aportes/obras/buscar', 'GET'), 'catalogo');
  assert.equal(categoriaDeLlamada('/api/aportes/obras/5/episodios/actualizar', 'POST'), 'catalogo');
  assert.equal(categoriaDeLlamada('/api/mapeo/sugerir', 'POST'), 'catalogo');
  assert.equal(categoriaDeLlamada('/api/sesion', 'GET'), 'sesion');
  assert.equal(categoriaDeLlamada('/aportar', 'GET'), 'sesion');
});

test('el flujo de publicar se apunta como escritura y no como barrido', async () => {
  const red = redUmbra();
  const { disco, writeFile, readFile } = discoDe({ 'aportes.txt': 'El protegido | 2000 |' });
  const result = await runAportesEnLote({
    fetcher: red.fetcher,
    env: { ...envBase, UMBRA_MODO: 'publicar' },
    writeFile, readFile, log: silencio,
    findTorrentFn: async () => TORRENT,
    uuid: () => 'clave-cupo'
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.ok(disco['informe.json'], 'la tanda escribe su informe');
  const { porCategoria } = result.report.cuota;
  // Crear el borrador y enviarlo son dos escrituras; antes la primera se
  // contaba en `borradores` (el cubo del barrido) y el informe culpaba a esa
  // categoría del gasto real.
  assert.ok(porCategoria.escritura >= 2, `escritura: ${porCategoria.escritura}`);
  assert.equal(porCategoria.borradores, 0);
  assert.ok(porCategoria.inspeccion >= 2, 'inspección y comprobación de duplicados cuentan como inspección');
  assert.equal(porCategoria.sesion, 1);
});

// ── 2. Cupo declarado por el sitio ───────────────────────────────────────────

test('normalizarReset entiende ISO, epoch y segundos restantes', () => {
  const ahora = Date.parse('2026-12-29T10:00:00Z');
  assert.equal(normalizarReset('2030-01-01T00:00:00Z', ahora), Date.parse('2030-01-01T00:00:00Z'));
  assert.equal(normalizarReset(1_800_000_000, ahora), 1_800_000_000_000, 'epoch en segundos');
  assert.equal(normalizarReset(1_800_000_000_000, ahora), 1_800_000_000_000, 'epoch en milisegundos');
  assert.equal(normalizarReset(3600, ahora), ahora + 3_600_000, 'segundos que faltan');
  assert.equal(normalizarReset(null, ahora), null);
  assert.equal(normalizarReset('mañana', ahora), null);
});

test('cupoDelServidor recorta el presupuesto, detecta el agotamiento y caduca la ventana', () => {
  const ahora = Date.parse('2026-12-29T10:00:00Z');
  const reset = new Date(ahora + 3 * 3_600_000).toISOString();

  assert.equal(cupoDelServidor({}, ahora).conocido, false, 'sin datos no hay cupo conocido');

  const holgado = cupoDelServidor({ cupo_restante: 40, cupo_limite: 500, cupo_reset: reset }, ahora, { maxLlamadas: 220 });
  assert.equal(holgado.conocido, true);
  assert.equal(holgado.reserva, 22, 'reserva del 10 % del presupuesto');
  assert.equal(holgado.presupuesto, 18, '40 restantes menos la reserva');
  assert.equal(holgado.agotado, false);
  assert.equal(holgado.hasta, null);

  const seco = cupoDelServidor({ cupo_restante: 3, cupo_reset: reset }, ahora);
  assert.equal(seco.agotado, true);
  assert.equal(seco.presupuesto, 0);
  assert.equal(seco.hasta, reset);
  assert.match(seco.motivo, /3 llamada/);

  // Sin fecha de renovación no se puede saber si el dato sigue vigente.
  const sinReset = cupoDelServidor({ cupo_restante: 1 }, ahora);
  assert.equal(sinReset.conocido, false);
  assert.equal(sinReset.presupuesto, null);
  assert.equal(sinReset.agotado, false);
  assert.match(sinReset.motivo, /renovación/);

  // Ventana a punto de renovarse: se sondea en vez de perder la tanda entera.
  const enMinutos = cupoDelServidor({ cupo_restante: 0, cupo_reset: new Date(ahora + 2 * 60_000).toISOString() }, ahora);
  assert.equal(enMinutos.agotado, false);
  assert.equal(enMinutos.presupuesto, 5);

  // Ventana vencida: el dato guardado ya no dice nada del cupo de ahora.
  const viejo = cupoDelServidor({ cupo_restante: 0, cupo_reset: new Date(ahora - 60_000).toISOString() }, ahora);
  assert.equal(viejo.conocido, false);
  assert.match(viejo.motivo, /venció/);

  // Un `reset` a un mes vista no es creíble: no se deja una semana sin aportar.
  const lejano = cupoDelServidor({ cupo_restante: 0, cupo_reset: new Date(ahora + 30 * 86_400_000).toISOString() }, ahora);
  assert.equal(lejano.conocido, false);
  assert.equal(lejano.agotado, false);
});

test('sin cabeceras de límite, el sitio no ha dicho «quedan 0 llamadas»', async () => {
  const { extraerRateLimit } = await import('../addon/umbra-api.js');
  // `get` devuelve null para toda cabecera ausente, que es lo normal en UMBRA.
  assert.equal(extraerRateLimit({ get: () => null }), null);
  assert.equal(extraerRateLimit({ get: () => '' }), null);
  // Y con el gobernador eso ya no dispara la pausa máxima en cada llamada.
  const pausas = [];
  const gob = crearGobernadorCuota({ maxLlamadas: 50, minPausaMs: 250, maxPausaMs: 750, sleep: async ms => pausas.push(ms) });
  await gob.esperarTurno('catalogo');
  gob.registrarLlamada('catalogo', extraerRateLimit({ get: () => null }));
  await gob.esperarTurno('catalogo');
  assert.equal(gob.resumen().cupoRestante, null);
  assert.deepEqual(pausas, [250, 250], 'ritmo normal, no el máximo por un cupo inexistente');
});

test('el gobernador arranca con el cupo guardado y lo devuelve para la próxima tanda', () => {
  const ahora = Date.parse('2026-12-29T10:00:00Z');
  const reset = new Date(ahora + 3_600_000).toISOString();

  const seco = crearGobernadorCuota({
    maxLlamadas: 220, now: () => ahora, sleep: async () => {},
    state: { cupo_restante: 0, cupo_limite: 500, cupo_reset: reset }
  });
  assert.equal(seco.hayPresupuesto('catalogo'), false);
  assert.equal(seco.motivoSinPresupuesto(), 'servidor');
  assert.equal(seco.resumen().agotado_por, 'servidor');

  const estado = {};
  const gob = crearGobernadorCuota({ maxLlamadas: 220, now: () => ahora, sleep: async () => {}, state: estado });
  gob.registrarLlamada('catalogo', { remaining: 120, limit: 500, reset: Math.floor((ahora + 7_200_000) / 1000) });
  const guardado = gob.serializarServidor();
  assert.equal(guardado.cupo_restante, 120);
  assert.equal(guardado.cupo_limite, 500);
  assert.equal(guardado.cupo_reset, new Date(ahora + 7_200_000).toISOString(), 'epoch en segundos → ISO');
  assert.equal(estado.cupo_restante, 120, 'se vuelca en el estado de la tanda');
  // Ese JSON es el que lee la tanda siguiente.
  const escrito = JSON.parse(writeAutoState(new Set(), new Map(), [], guardado));
  assert.equal(escrito.cupo_restante, 120);
  assert.equal(escrito.cupo_limite, 500);
  assert.equal(escrito.cupo_reset, guardado.cupo_reset);
});

test('writeAutoState no inventa cupo cuando no lo hay', () => {
  const estado = JSON.parse(writeAutoState(new Set(), new Map(), []));
  assert.equal('cupo_restante' in estado, false);
  assert.equal('cupo_reset' in estado, false);
});

test('la tanda se salta sin gastar peticiones si UMBRA declaró el cupo agotado', async () => {
  const ahora = Date.now();
  const estado = JSON.stringify({ cupo_restante: 2, cupo_limite: 500, cupo_reset: new Date(ahora + 2 * 3_600_000).toISOString() });
  const red = redUmbra();
  const { writeFile, readFile } = discoDe({ 'estado.json': estado });
  const result = await runAportesEnLote({
    fetcher: red.fetcher,
    env: { ...envBase, UMBRA_MODO: 'auto', UMBRA_PRO: '1' },
    writeFile, readFile, log: silencio,
    findTorrentFn: async () => TORRENT
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.cupo?.saltada, true);
  assert.equal(result.report.cupo?.fuente, 'servidor');
  assert.equal(result.report.cuota?.llamadas, 0);
  assert.deepEqual(red.llamadas, [], 'no se toca UMBRA');
});

test('el presupuesto de la tanda se recorta a lo que declara el sitio', async () => {
  const ahora = Date.now();
  const estado = JSON.stringify({ cupo_restante: 60, cupo_limite: 500, cupo_reset: new Date(ahora + 3 * 3_600_000).toISOString() });
  const red = redUmbra();
  const { writeFile, readFile } = discoDe({ 'estado.json': estado });
  const result = await runAportesEnLote({
    fetcher: red.fetcher,
    env: { ...envBase, UMBRA_MODO: 'auto', UMBRA_PRO: '1', UMBRA_DESCUBRIR: 'clasico' },
    writeFile, readFile, log: silencio,
    findTorrentFn: async () => TORRENT
  });
  // 60 restantes − 22 de reserva = 38; el tope configurado (220) no manda aquí.
  assert.equal(result.report.cuota.presupuesto_tanda, 38);
  assert.equal(result.report.cuota.limite, 38);
  assert.equal(result.report.cuota.servidor?.restante, 60);
  assert.equal(result.report.cupo, undefined, 'no se salta la tanda: aún hay margen');
});

// ── 3. Backoff «sin torrent» escalonado ─────────────────────────────────────

test('el backoff sin torrent cuenta los intentos y escala', () => {
  const caché = crearCacheUmbra();
  assert.equal(caché.getSinTorrent('dune|2021'), null);
  caché.setSinTorrent('dune|2021', { motivo: 'sin_fuente', dias: 3 });
  assert.equal(caché.getSinTorrent('dune|2021').intentos, 1);
  caché.setSinTorrent('dune|2021', { motivo: 'sin_fuente', dias: 3 });
  assert.equal(caché.getSinTorrent('dune|2021').intentos, 2, 'el segundo fallo se acumula');
  caché.setSinTorrent('dune|2021', { motivo: 'sin_idioma', dias: 5, intentos: 4 });
  const guardado = caché.getSinTorrent('dune|2021');
  assert.equal(guardado.intentos, 4, 'se puede fijar a mano');
  assert.equal(guardado.motivo, 'sin_idioma');
  // El contador sobrevive a la serialización que va a `.umbra-estado.json`.
  const recargada = crearCacheUmbra({ raw: caché.serializar() });
  assert.equal(recargada.getSinTorrent('dune|2021').intentos, 4);
});

// ── 4. Lo que ven el panel, el resumen y el doctor ──────────────────────────

test('el panel de estado muestra el cupo del sitio y --reanudar-cupo lo borra', async () => {
  const { resumirEstadoUmbra, formatearEstadoTexto, reanudarCupo } = await import('../scripts/umbra-estado.js');
  const ahora = Date.parse('2026-12-29T10:00:00Z');
  const estadoObj = {
    cupo_restante: 40, cupo_limite: 500,
    cupo_reset: new Date(ahora + 3 * 3_600_000).toISOString()
  };
  const resumen = resumirEstadoUmbra(estadoObj, { now: () => ahora });
  assert.equal(resumen.cupo.servidor.conocido, true);
  assert.equal(resumen.cupo.servidor.presupuesto, 18, '40 restantes menos la reserva del 10 %');
  const texto = formatearEstadoTexto(resumen);
  assert.match(texto, /UMBRA declaró 40 llamada\(s\) restantes de 500/);

  const { estado } = reanudarCupo(estadoObj);
  assert.equal('cupo_restante' in estado, false);
  assert.equal('cupo_limite' in estado, false);
  assert.equal('cupo_reset' in estado, false);
  assert.equal(estado.cupo_hasta, null);
});

test('el resumen del PR dice el cupo declarado y por qué se cortó la tanda', async () => {
  const { resumenMarkdown } = await import('../scripts/umbra-resumen.js');
  const md = resumenMarkdown({
    generado: '2026-12-29T10:00:00Z', resultados: [], pedidos: 12,
    detenido_por_presupuesto: { motivo: 'servidor', llamadas_api: 37, limite: 38, cupo_restante: 22, pendientes: 9, aportes_hechos: 3 },
    cuota: {
      llamadas: 37, ahorradasCache: 4, presupuesto_tanda: 38,
      servidor: { conocido: true, restante: 22, limite: 500, reset: '2026-12-29T13:00:00Z' },
      porCategoria: { sesion: 1, catalogo: 12, inspeccion: 18, escritura: 6, borradores: 0 }
    }
  });
  assert.match(md, /UMBRA declaró el cupo agotado/);
  assert.match(md, /Cupo que declara UMBRA: 22 llamada\(s\) restantes de 500 · presupuesto de esta tanda 38/);
  assert.match(md, /Reparto: .*inspeccion 18/);
});

test('UMBRA_FORZAR_TANDA=1 ignora el cupo guardado y la pausa', async () => {
  const ahora = Date.now();
  const estado = JSON.stringify({
    cupo_restante: 0, cupo_limite: 500, cupo_reset: new Date(ahora + 2 * 3_600_000).toISOString(),
    cupo_hasta: new Date(ahora + 2 * 3_600_000).toISOString(), cupo_motivo: '429'
  });
  const red = redUmbra();
  const disco = discoConEstado(estado);
  const result = await runAportesEnLote({
    fetcher: red.fetcher,
    env: { ...envBase, UMBRA_MODO: 'publicar', UMBRA_PRO: '1', UMBRA_FORZAR_TANDA: '1' },
    writeFile: disco.writeFile, readFile: disco.readFile, log: silencio,
    findTorrentFn: async () => TORRENT, uuid: () => 'clave-forzada'
  });
  assert.equal(result.report.cupo, undefined, 'no se salta la tanda');
  assert.ok(red.llamadas.length > 0, 'se habla con UMBRA aunque el estado diga que no queda cupo');
  assert.ok(result.report.resultados.length >= 1);
});

function discoConEstado(estado) {
  const disco = { 'estado.json': estado, 'aportes.txt': 'El protegido | 2000 |' };
  return {
    disco,
    writeFile: (ruta, contenido) => { disco[ruta] = contenido; },
    readFile: ruta => disco[ruta] || ''
  };
}
