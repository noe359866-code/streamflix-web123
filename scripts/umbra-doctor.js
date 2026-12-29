#!/usr/bin/env node
/**
 * Diagnóstico operativo del Aportador UMBRA Pro (`npm run umbra:doctor`).
 *
 * Comprueba entorno, sesión (sin exponer cookies ni CSRF), estado del cupo,
 * memoria/caché persistente, telemetría/cuellos de botella y conectividad real
 * con UMBRA y las fuentes externas.
 *
 *   node scripts/umbra-doctor.js [--json] [--sin-red] [--profundo]
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetch as runtimeFetch } from 'undici';
import { DEFAULT_UMBRA_BASE, normalizeUmbraBase, detectSession, findCsrfToken } from '../addon/umbra-aportar.js';
import { extraerRateLimit, esRetoCloudflare } from '../addon/umbra-api.js';
import { crearSesionGuardada, resolverCookieDetallada } from '../addon/umbra-sesion.js';
import { credencialesDe } from '../addon/umbra-login.js';
import { hasTmdbCredentials } from '../addon/platforms.js';
import { STREMIO_ADDON_PROVIDERS, avisoDeInstancia, stremioBase } from '../addon/providers/stremio-addon.js';
import { crearCacheUmbra } from '../addon/umbra-cache.js';
import { cupoDelServidor, estadoCooldown, formatearEspera } from '../addon/umbra-cuota.js';
import { crearTelemetria } from '../addon/umbra-telemetria.js';
import { parseQueue } from './umbra-aportar-api.js';

const COOKIE_SESION = '__Host-umbra';
// Título canario de las sondas profundas: una película que todas las fuentes
// de torrents tienen, para ver si de verdad devuelven info-hash.
const CANARIO_ADDON = 'tt1160419';
const MIN_NODE = [18, 17, 0];

function parseCookiePares(header) {
  const map = new Map();
  for (const parte of String(header || '').split(';')) {
    const idx = parte.indexOf('=');
    if (idx <= 0) continue;
    map.set(parte.slice(0, idx).trim(), parte.slice(idx + 1).trim());
  }
  return map;
}

function versionNodeOk(version = process.versions.node) {
  const partes = String(version).replace(/^v/, '').split('.').map(n => Number(n) || 0);
  for (let i = 0; i < MIN_NODE.length; i++) {
    if (partes[i] > MIN_NODE[i]) return true;
    if (partes[i] < MIN_NODE[i]) return false;
  }
  return true;
}

function archivoInfo(readFile, path) {
  try {
    const texto = readFile(path);
    if (texto === undefined || texto === null) return { existe: false };
    return { existe: true, bytes: Buffer.byteLength(String(texto), 'utf8') };
  } catch {
    return { existe: false };
  }
}

async function sondaHttp(fetcher, url, { timeoutMs = 6000, headers = {} } = {}) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetcher(url, { method: 'GET', redirect: 'manual', headers, signal: ctrl?.signal });
    return { ok: true, status: Number(res?.status) || 0, headers: res?.headers, body: typeof res?.text === 'function' ? await res.text().catch(() => '') : '' };
  } catch (error) {
    return { ok: false, error: String(error?.message || 'sin conexión').slice(0, 140) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Ejecuta el diagnóstico completo del Aportador UMBRA Pro.
 * Nunca incluye ni imprime valores de cookies ni tokens CSRF.
 */
export async function runDoctorUmbra(options = {}) {
  const env = options.env || process.env;
  const fetcher = options.fetcher || runtimeFetch;
  const now = options.now || Date.now;
  const sinRed = Boolean(options.sinRed);
  const profundo = Boolean(options.profundo);
  const cwd = options.cwd || process.cwd();
  const readFile = options.readFile || (path => {
    try { return existsSync(path) ? readFileSync(path, 'utf8') : undefined; } catch { return undefined; }
  });

  const baseUrl = normalizeUmbraBase(String(env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE).trim()) || DEFAULT_UMBRA_BASE;
  const estadoPath = String(env.UMBRA_ESTADO || '.umbra-estado.json').trim() || '.umbra-estado.json';
  const sesionPath = String(env.UMBRA_SESION || '.umbra-sesion.json').trim() || '.umbra-sesion.json';
  const colaPath = String(env.UMBRA_COLA ?? 'aportes.txt').trim();
  const enviarPath = String(env.UMBRA_ENVIAR ?? '.umbra-enviar').trim();

  const recomendaciones = [];
  const chequeos = [];

  const anotar = (nombre, estado, detalle) => chequeos.push({ nombre, estado, detalle });

  // 1. Node y dependencias
  const nodeVer = String(options.nodeVersion || process.versions.node);
  const nodeOk = versionNodeOk(nodeVer);
  anotar('Node.js', nodeOk ? 'ok' : 'error', `v${nodeVer} (requerido >= ${MIN_NODE.join('.')})`);
  if (!nodeOk) recomendaciones.push(`Actualiza Node.js a ${MIN_NODE.join('.')} o superior.`);

  // 2. Archivos de trabajo locales
  const colaTexto = colaPath ? (readFile(colaPath) ?? '') : '';
  const colaEntradas = colaTexto ? parseQueue(colaTexto).length : 0;
  const estadoRaw = readFile(estadoPath);
  let estadoObj = {};
  let estadoValido = true;
  if (estadoRaw) {
    try { estadoObj = JSON.parse(estadoRaw); } catch { estadoValido = false; }
  }
  anotar(
    'Cola de aportes',
    colaEntradas > 0 ? 'ok' : 'aviso',
    colaPath ? `${colaPath}: ${colaEntradas} título(s) en cola` : 'cola desactivada (UMBRA_COLA vacío)'
  );
  if (!colaEntradas && colaPath && !String(env.UMBRA_TITULO || '').trim()) {
    recomendaciones.push(`Añade títulos en ${colaPath} o usa UMBRA_MODO=auto-publicar para descubrimiento automático.`);
  }
  anotar(
    'Estado persistente',
    estadoRaw && !estadoValido ? 'error' : 'ok',
    !estadoRaw ? `${estadoPath}: aún no existe (se creará en la primera tanda)` : !estadoValido ? `${estadoPath}: JSON ilegible` : `${estadoPath}: ${Buffer.byteLength(estadoRaw, 'utf8')} bytes`
  );
  if (!estadoValido) recomendaciones.push(`Revisa ${estadoPath}: el JSON está corrupto; puedes respaldarlo y regenerarlo.`);

  // 3. Sesión y cookie (siempre enmascarada, nunca expone el valor real)
  const resCookie = resolverCookieDetallada(env, readFile);
  const cookieTexto = resCookie.cookie || '';
  const cookiesMap = parseCookiePares(cookieTexto);
  const sesionGuardada = crearSesionGuardada({ env, leer: readFile, ahora: now });
  sesionGuardada.recuperar(cookiesMap);
  const estSesion = sesionGuardada.estado();
  const cookieActual = [...cookiesMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ') || cookieTexto;
  const tieneCookieSesion = Boolean(cookiesMap.get(COOKIE_SESION)?.trim());

  let sesionDetalle = 'sin cookie configurada';
  let sesionEstado = 'aviso';
  if (estSesion.sellada) {
    sesionDetalle = `sesión renovada guardada (${estSesion.dias} d, ${estSesion.diasRestantes} d restantes)`;
    sesionEstado = estSesion.caducada ? 'error' : estSesion.porCaducar ? 'aviso' : 'ok';
  }
  if (cookieTexto) {
    sesionDetalle = tieneCookieSesion
      ? `cookie en ${resCookie.fuente} (con ${COOKIE_SESION})${estSesion.sellada ? ` + sesión renovada (${estSesion.dias} d)` : ''}`
      : `cookie en ${resCookie.fuente} SIN ${COOKIE_SESION}`;
    sesionEstado = !tieneCookieSesion ? 'error' : estSesion.caducada ? 'error' : estSesion.porCaducar ? 'aviso' : 'ok';
    if (!tieneCookieSesion) recomendaciones.push(`La cookie en ${resCookie.fuente} no contiene ${COOKIE_SESION}: vuelve a copiarla del navegador en umbra-lat.org.`);
  } else if (!estSesion.sellada) {
    sesionDetalle = 'sin UMBRA_COOKIE, UMBRA_COOKIE_FILE ni sesión guardada';
    sesionEstado = 'aviso';
    recomendaciones.push('Define UMBRA_COOKIE (o UMBRA_COOKIE_FILE / UMBRA_SESION_CLAVE + .umbra-sesion.json) para publicar aportes.');
  }
  // La cuenta permite renovar la cookie sin copiarla a mano cada 7 días.
  const cuenta = credencialesDe(env);
  if (cuenta.configuradas) {
    sesionDetalle = `${sesionDetalle} · cuenta configurada (renueva sola si caduca)`;
    anotar('Renovación con la cuenta', 'ok', 'UMBRA_USUARIO y UMBRA_CLAVE están definidos: se inicia sesión sola cuando la cookie caduca');
  } else {
    anotar('Renovación con la cuenta', 'aviso', cuenta.faltan.join(' y ') === 'UMBRA_USUARIO y UMBRA_CLAVE'
      ? 'sin cuenta: cuando la cookie caduque habrá que copiarla a mano'
      : `faltan ${cuenta.faltan.join(' y ')}: sin las dos no se puede renovar la sesión sola`);
    recomendaciones.push('Para que el bot renueve la cookie solo, define los secretos UMBRA_USUARIO y UMBRA_CLAVE (Settings → Secrets and variables → Actions).');
  }
  anotar('Credenciales UMBRA', sesionEstado, sesionDetalle);
  if (estSesion.aviso) recomendaciones.push(estSesion.aviso);

  // TMDb es opcional: mejora fichas y traduce ID de TMDb a IMDb, pero el
  // barrido de años del descubrimiento va por Cinemeta y no la necesita.
  const tmdbConfigurada = hasTmdbCredentials(env);
  anotar('Credencial TMDb', tmdbConfigurada ? 'ok' : 'aviso', tmdbConfigurada
    ? 'configurada (fichas completas y TMDb ↔ IMDb)'
    : 'sin configurar: el catálogo de portada y la búsqueda solo por ID de TMDb no funcionan');
  if (!tmdbConfigurada) recomendaciones.push('Opcional: añade el secreto TMDB_READ_ACCESS_TOKEN (o TMDB_API_KEY) para fichas completas y buscar por ID de TMDb.');

  // 4. Cupo UMBRA
  const cooldown = estadoCooldown(estadoObj, now());
  if (cooldown.activo) {
    anotar('Cupo UMBRA', 'aviso', `en pausa hasta ${cooldown.hasta} (${formatearEspera(cooldown.restanteMs)} restantes; ${cooldown.motivo})`);
    recomendaciones.push(`UMBRA pidió esperar ${formatearEspera(cooldown.restanteMs)}. No lances tandas hasta ${cooldown.hasta} (o usa UMBRA_FORZAR_TANDA=1).`);
  } else if (cooldown.vencido) {
    anotar('Cupo UMBRA', 'ok', `pausa anterior vencida (${cooldown.hasta}); listo para nuevas tandas`);
  } else {
    anotar('Cupo UMBRA', 'ok', 'sin pausa activa registrada');
  }
  // Lo que el sitio declaró (`X-RateLimit-*`) y que la próxima tanda usará como
  // presupuesto: si se agotó, el aportador se salta la ejecución.
  const cupoServidor = cupoDelServidor(estadoObj, now());
  if (cupoServidor.conocido) {
    anotar(
      'Cupo declarado por UMBRA',
      cupoServidor.agotado ? 'aviso' : 'ok',
      `${cupoServidor.restante} llamada(s) restantes${cupoServidor.limite ? ` de ${cupoServidor.limite}` : ''} · reserva ${cupoServidor.reserva} · renueva ${cupoServidor.reset}${cupoServidor.agotado ? ' · la tanda se salta hasta entonces' : ''}`
    );
    if (cupoServidor.agotado) recomendaciones.push(`UMBRA declaró el cupo agotado hasta ${cupoServidor.reset}: la próxima tanda se salta sola (o usa UMBRA_FORZAR_TANDA=1).`);
  } else if (cupoServidor.restante !== null) {
    anotar('Cupo declarado por UMBRA', 'ok', `${cupoServidor.restante} llamada(s) guardada(s); ${cupoServidor.motivo || 'no se aplica a la próxima tanda'}`);
  }

  // 5. Caché y memoria Pro
  const cache = crearCacheUmbra({ raw: estadoObj.cache, now });
  const statsCache = cache.estadisticas();
  const rescatesCount = Object.keys(estadoObj.cache?.rescates || {}).length;
  anotar(
    'Memoria y caché Pro',
    'ok',
    `${statsCache.obras} obras · ${statsCache.inspecciones} inspecciones · ${statsCache.duplicados} duplicados · ${statsCache.sinTorrent} sinTorrent · ${statsCache.audio} audios · ${rescatesCount} rescates (${statsCache.aciertos} aciertos / ${statsCache.fallos} fallos)`
  );

  // 6. Telemetría y cuello de botella
  const telemetria = crearTelemetria({ raw: estadoObj.telemetria, now });
  const resumenTel = telemetria.resumen();
  const cuello = resumenTel.cuelloDeBotella;
  const ultimaTanda = resumenTel.ultimasTandas?.at(-1) || null;
  const cuelloEstado = ['sesion', 'cloudflare'].includes(cuello?.motivo) ? 'error' : cuello?.motivo === 'limite' ? 'aviso' : 'ok';
  anotar(
    'Telemetría y cuello de botella',
    cuelloEstado,
    `${resumenTel.totales.tandas} tanda(s) registrada(s)${ultimaTanda ? ` · última: ${ultimaTanda.enviados + ultimaTanda.borradores} ok / ${ultimaTanda.errores} err` : ''} · diagnóstico: ${cuello?.consejo || 'sin datos'}`
  );
  if (cuello?.motivo && cuello?.consejo) recomendaciones.push(cuello.consejo);

  // 7. Sondas de red (opcional)
  const red = { ejecutada: !sinRed, umbra: null, fuentes: [], addons: [] };
  if (!sinRed) {
    const cabecerasUmbra = {
      accept: 'text/html,application/json;q=0.9',
      'user-agent': 'Mozilla/5.0 (compatible; UmbraProDoctor/1.0)',
      ...(cookieActual ? { cookie: cookieActual } : {})
    };
    let rAportar;
    try {
      rAportar = await sondaHttp(fetcher, `${baseUrl}/aportar`, { headers: cabecerasUmbra });
      if (!rAportar.ok) {
        red.umbra = { ok: false, error: rAportar.error };
        anotar('Conectividad UMBRA', 'error', `no responde ${baseUrl}/aportar (${rAportar.error})`);
        recomendaciones.push(`Comprueba conectividad o bloqueo de red hacia ${baseUrl}.`);
      } else if (rAportar.status === 429) {
        const rl = extraerRateLimit(rAportar.headers);
        red.umbra = { ok: false, status: 429, retryAfterMs: rl?.retryAfterMs || 0 };
        anotar('Conectividad UMBRA', 'aviso', `HTTP 429 (cupo agotado${rl?.retryAfterMs ? `; pide esperar ${formatearEspera(rl.retryAfterMs)}` : ''})`);
        recomendaciones.push('UMBRA está aplicando rate limit (429): espera a que se reponga el cupo.');
      } else if (rAportar.status === 403 && esRetoCloudflare({ status: 403, headers: rAportar.headers }, rAportar.body)) {
        red.umbra = { ok: false, status: 403, cloudflare: true };
        anotar('Conectividad UMBRA', 'error', 'Cloudflare bloqueó la petición (403 challenge)');
        recomendaciones.push('Cloudflare está pidiendo reto anti-bot: espera o renueva la sesión desde el navegador.');
      } else if ([301, 302, 303, 307, 308].includes(rAportar.status)) {
        red.umbra = { ok: false, status: rAportar.status, redirect: rAportar.headers?.get?.('location') || '' };
        anotar('Conectividad UMBRA', cookieActual ? 'error' : 'aviso', `redirección ${rAportar.status} (sesión no iniciada o caducada)`);
        if (cookieActual) recomendaciones.push('La cookie de UMBRA fue redirigida al acceso: ha caducado; copia una nueva desde el navegador.');
      } else {
        const sesionLeida = detectSession(rAportar.body);
        const csrfLeido = findCsrfToken(rAportar.body) || '';
        const tieneSesion = Boolean(sesionLeida.autenticada || csrfLeido);
        red.umbra = { ok: rAportar.status >= 200 && rAportar.status < 400, status: rAportar.status, sesion_activa: tieneSesion, csrf: Boolean(csrfLeido) };
        if (tieneSesion) {
          anotar('Conectividad UMBRA', 'ok', `HTTP ${rAportar.status} · sesión activa · CSRF ${csrfLeido ? 'presente' : 'ausente'}`);
        } else if (cookieActual) {
          anotar('Conectividad UMBRA', 'aviso', `HTTP ${rAportar.status} · la página no mostró sesión (comprueba /api/sesion o renueva cookie)`);
        } else {
          anotar('Conectividad UMBRA', 'aviso', `HTTP ${rAportar.status} · sitio accesible, sin cookie de sesión`);
        }
      }
    } catch (error) {
      red.umbra = { ok: false, error: String(error?.message || 'fallo') };
      anotar('Conectividad UMBRA', 'error', red.umbra.error);
    }

    // Fuentes externas (ligeras y en paralelo)
    const fuentes = [
      { nombre: 'RemuxDB', url: 'https://remuxdb.cloutide.com/api/health', activo: String(env.UMBRA_REMUXDB ?? '1') !== '0' },
      { nombre: 'CineCalidad', url: 'https://www.cinecalidad.am/', activo: true },
      { nombre: 'DonTorrent', url: 'https://dontorrent.land/', activo: true }
    ];
    const resultadosFuentes = await Promise.all(fuentes.filter(f => f.activo).map(async fuente => {
      const r = await sondaHttp(fetcher, fuente.url, { timeoutMs: 5000, headers: { 'user-agent': 'Mozilla/5.0' } });
      const ok = r.ok && r.status > 0 && r.status < 500;
      return { nombre: fuente.nombre, ok, status: r.status || null, error: r.error || null };
    }));
    red.fuentes = resultadosFuentes;
    for (const rf of resultadosFuentes) {
      anotar(`Fuente ${rf.nombre}`, rf.ok ? 'ok' : 'aviso', rf.ok ? `HTTP ${rf.status}` : `sin respuesta (${rf.error || `HTTP ${rf.status}`})`);
    }
    // Addons de Stremio: son los que aportan torrents por info-hash. El
    // manifiesto se comprueba siempre (barato); con `--profundo` se pide además
    // el título canario, que es lo único que distingue «vivo» de «vivo pero sin
    // perfil» (LatinoBox y Meteor responden 200 con un aviso y ningún torrent).
    const addons = Object.entries(STREMIO_ADDON_PROVIDERS).map(([id, spec]) => {
      const base = stremioBase(spec, env);
      // Solo el origen: algunos perfiles llevan un token opaco en la ruta y no
      // tiene por qué acabar en el informe ni en el JSON del doctor.
      let origen = null;
      try { origen = base ? new URL(base).origin : null; } catch { origen = null; }
      return { id, nombre: spec.source, envVar: spec.urlEnv, base, origen, propio: Boolean(String(env?.[spec.urlEnv] || '').trim() && base) };
    });
    const sondas = await Promise.all(addons.map(async addon => {
      const ficha = { id: addon.id, nombre: addon.nombre, origen: addon.origen, perfil_propio: addon.propio, manifiesto: false, version: null, torrents: null, aviso: null, estado: 'ok', detalle: '' };
      if (!addon.base) return { ...ficha, estado: 'apagado', detalle: `sin URL válida (${addon.envVar}=off?)` };
      const r = await sondaHttp(fetcher, `${addon.base}/manifest.json`, { timeoutMs: 6000, headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!r.ok || !(r.status > 0 && r.status < 400)) {
        return { ...ficha, estado: 'error', detalle: `manifiesto sin respuesta (${r.error || `HTTP ${r.status}`})` };
      }
      let manifiesto = null;
      try { manifiesto = JSON.parse(r.body); } catch { manifiesto = null; }
      const salida = { ...ficha, manifiesto: true, version: manifiesto?.version || null, detalle: `HTTP ${r.status}` };
      if (manifiesto && !JSON.stringify(manifiesto.resources ?? '').includes('stream')) {
        return { ...salida, estado: 'aviso', detalle: 'el manifiesto no declara streams' };
      }
      if (!profundo) return salida;
      const canario = await sondaHttp(fetcher, `${addon.base}/stream/movie/${CANARIO_ADDON}.json`, { timeoutMs: 9000, headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!canario.ok || !(canario.status > 0 && canario.status < 400)) {
        return { ...salida, estado: 'error', detalle: `la búsqueda de prueba no responde (${canario.error || `HTTP ${canario.status}`})` };
      }
      let datos = null;
      try { datos = JSON.parse(canario.body); } catch { datos = null; }
      const torrents = (String(canario.body || '').match(/"infoHash"\s*:/g) || []).length;
      const aviso = datos ? avisoDeInstancia(datos) : null;
      const estado = aviso ? 'aviso' : torrents > 0 ? 'ok' : 'aviso';
      const detalle = aviso ? `solo devuelve su aviso: ${aviso}` : torrents > 0 ? `${torrents} torrent(s) en la búsqueda de prueba` : 'ningún torrent en la búsqueda de prueba';
      return { ...salida, torrents, aviso, estado, detalle };
    }));
    red.addons = sondas;
    const activos = sondas.filter(addon => addon.estado !== 'apagado');
    const flojos = activos.filter(addon => addon.estado !== 'ok');
    if (activos.length) {
      anotar('Addons de Stremio', flojos.length ? 'aviso' : 'ok', `${activos.length - flojos.length} de ${activos.length} responden${profundo ? ' con torrents' : ' su manifiesto'}${flojos.length ? ` · a revisar: ${flojos.map(addon => addon.nombre).join(', ')}` : ''}`);
      for (const flojo of flojos) anotar(`Addon ${flojo.nombre}`, flojo.estado === 'error' ? 'error' : 'aviso', flojo.detalle);
      if (flojos.length && flojos.every(addon => addon.estado === 'error')) {
        recomendaciones.push('Ningún addon de Stremio respondió: mira la conectividad del entorno (en local puede ser un corte de red; en Actions, un bloqueo del runner) antes de tocar sus perfiles.');
      } else if (flojos.length) {
        recomendaciones.push(`Addons de Stremio sin torrents (${flojos.map(addon => addon.nombre).join(', ')}): ponles otro perfil con su variable *_BASE_URL o quítalos con el valor off.`);
      }
    }
    const apagados = sondas.filter(addon => addon.estado === 'apagado');
    if (apagados.length) anotar('Addons de Stremio apagados', 'ok', apagados.map(addon => `${addon.nombre} (off)`).join(', '));
  }

  const hayError = chequeos.some(c => c.estado === 'error');
  const hayAviso = chequeos.some(c => c.estado === 'aviso');
  const estadoGlobal = hayError ? 'error' : hayAviso ? 'aviso' : 'ok';

  return {
    ok: !hayError,
    estado: estadoGlobal,
    generado: new Date(now()).toISOString(),
    base_url: baseUrl,
    cwd: resolve(cwd),
    archivos: {
      cola: colaPath ? { ruta: colaPath, ...archivoInfo(readFile, colaPath), entradas: colaEntradas } : { existe: false, entradas: 0 },
      estado: { ruta: estadoPath, ...archivoInfo(readFile, estadoPath) },
      sesion: { ruta: sesionPath, ...archivoInfo(readFile, sesionPath) },
      enviar: { ruta: enviarPath, ...archivoInfo(readFile, enviarPath) }
    },
    sesion: {
      fuente_cookie: resCookie.fuente,
      tiene_cookie_sesion: tieneCookieSesion,
      cuenta: { configurada: cuenta.configuradas, faltan: cuenta.faltan },
      tmdb: { configurada: tmdbConfigurada },
      sesion_guardada: estSesion.sellada ? { ruta: estSesion.ruta, desde: estSesion.desde, dias: estSesion.dias, diasRestantes: estSesion.diasRestantes, porCaducar: estSesion.porCaducar, caducada: estSesion.caducada } : null
    },
    cupo: { ...cooldown, servidor: cupoServidor },
    cache: statsCache,
    telemetria: resumenTel,
    chequeos,
    recomendaciones: [...new Set(recomendaciones)],
    red
  };
}

export function formatearDoctorMarkdown(result) {
  const iconos = { ok: '✔', aviso: '⚠', error: '✖' };
  const lineas = [
    `# Doctor UMBRA Pro · ${result.estado.toUpperCase()}`,
    `Generado: ${result.generado} · Base: ${result.base_url}`,
    '',
    ...result.chequeos.map(c => `${iconos[c.estado] || '·'} **${c.nombre}**: ${c.detalle}`),
    ''
  ];
  if (result.recomendaciones.length) {
    lineas.push('## Recomendaciones', ...result.recomendaciones.map(r => `- ${r}`), '');
  } else {
    lineas.push('Todo en orden para la próxima tanda.', '');
  }
  return lineas.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.includes('--ayuda')) {
    console.log('Uso: node scripts/umbra-doctor.js [--json] [--sin-red] [--profundo]\n\n  --sin-red    No hace peticiones (solo entorno, sesión, cupo y caché)\n  --profundo   Además del manifiesto, prueba los addons de Stremio con un título real');
    process.exit(0);
  }
  const res = await runDoctorUmbra({
    sinRed: args.includes('--sin-red') || args.includes('--offline'),
    profundo: args.includes('--profundo')
  });
  if (args.includes('--json')) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(formatearDoctorMarkdown(res));
  }
  process.exit(res.ok ? 0 : 1);
}
