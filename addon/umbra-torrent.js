/**
 * Motor pro de búsqueda y adquisición de torrents para UMBRA:
 *   - Búsqueda bilingüe de fichas en UMBRA (título original + títulos en español/latino
 *     obtenidos de IMDb/Wikidata con `loadTitleCandidates` cuando el título inglés no
 *     casa con el catálogo en español de UMBRA: p. ej. «The Housemaid» → «La Empleada»).
 *   - Salud de proveedores con cortacircuitos (circuit breaker) por tanda: si un
 *     proveedor lleva 3 fallos seguidos, deja de consultarse para no perder tiempo.
 *   - Veto de audio previo a la inspección: si RemuxDB/TorrentClaw ya confirmó que
 *     un torrent tiene pistas completas y NINGUNA es español, se descarta ANTES de
 *     gastar una llamada de `inspectSource` en UMBRA.
 *   - Puntuación enriquecida de releases: prioriza variante explícita (latino/castellano),
 *     origen declarado (WEB-DL/Blu-ray), resolución 2160p/1080p y packs de temporada.
 *   - Soporte de archivos `.torrent` locales (en `aportes.txt` o `UMBRA_TORRENT_ARCHIVO`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { LANGUAGE_BADGES, languagesOf, normalizarIdiomaUmbra } from './languages.js';
import { loadTitleCandidates } from './spanish.js';
import { loadWork, pickWork, searchWorks, selectWork } from './umbra-api.js';
import { ESPANOL, tieneVarianteExplicita } from './umbra-audio.js';
import { ORIGENES, deducirOrigen } from './umbra-release.js';
import { parseTorrent } from './torrent-file.js';

const ORIGEN_PESO = { 'Blu-ray': 4, 'WEB-DL': 4, WEBRip: 2, HDTV: 0, DVD: 0, Other: -4 };
const MAX_SEEDS_SANOS = 20;

/**
 * Control de salud de proveedores de torrents durante una tanda.
 * Corta temporalmente proveedores caídos tras `maxFallosSeguidos` fallos en la tanda.
 */
export function crearSaludFuentes({ omitir = [], debiles = [], maxFallosSeguidos = 3 } = {}) {
  const omitidas = new Set([...omitir, ...debiles].map(item => String(item || '').trim().toLowerCase()).filter(Boolean));
  const estado = new Map();
  const asegurar = nombre => {
    const key = String(nombre || '').trim().toLowerCase();
    if (!estado.has(key)) estado.set(key, { nombre: String(nombre || key), exitos: 0, espanol: 0, aprobables: 0, fallos: 0, seguidos: 0, cortada: omitidas.has(key) });
    return estado.get(key);
  };

  return {
    estaCortada(nombre) {
      const key = String(nombre || '').trim().toLowerCase();
      if (!key) return false;
      if (omitidas.has(key)) return true;
      const reg = estado.get(key);
      return Boolean(reg?.cortada);
    },
    filtrarProveedores(lista) {
      return (Array.isArray(lista) ? lista : []).filter(item => !this.estaCortada(item));
    },
    registrarResultado(nombre, { ok = false, espanol = false, completo = false, fallo = false } = {}) {
      const reg = asegurar(nombre);
      if (fallo && !ok) {
        reg.fallos += 1;
        reg.seguidos += 1;
        if (reg.seguidos >= maxFallosSeguidos) reg.cortada = true;
      } else {
        reg.seguidos = 0;
        if (ok) reg.exitos += 1;
        if (espanol) reg.espanol += 1;
        if (completo) reg.aprobables += 1;
      }
      return reg;
    },
    resumen() {
      const todos = [...estado.values()];
      return {
        evaluadas: todos.length,
        cortadas: todos.filter(r => r.cortada).map(r => ({ fuente: r.nombre, fallos: r.fallos, seguidos: r.seguidos })),
        efectivas: todos.filter(r => r.espanol > 0).map(r => ({ fuente: r.nombre, espanol: r.espanol, aprobables: r.aprobables })).sort((a, b) => b.aprobables - a.aprobables || b.espanol - a.espanol)
      };
    }
  };
}

/** Títulos alternativos (original + español/latino) de una obra vía IMDb/Wikidata. */
export async function resolverTitulosAlternativos(fetcher, imdb, { name = '', year = null } = {}) {
  if (typeof fetcher !== 'function') return [];
  try {
    const titles = await loadTitleCandidates(fetcher, imdb, { name: String(name || ''), year: Number(year) || null });
    return (Array.isArray(titles) ? titles : []).map(t => String(t || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Busca la ficha en UMBRA de forma bilingüe y con caché persistente:
 *   1) Usa la caché si ya se resolvió este título/IMDb en los últimos 14 días.
 *   2) Busca por título/IMDb/TMDb en UMBRA (`fast` y `complete` si está pendiente).
 *   3) Si no coincide o coincide débilmente (`sin_ficha` o `por === 'anio'`), pide los
 *      títulos en español/latino a IMDb/Wikidata (`loadTitleCandidates`) y vuelve a
 *      buscar en UMBRA («The Housemaid» → «La Empleada», «Red Queen» → «Reina roja»…).
 */
export async function buscarFichaUmbraBilingue(umbra, publico, context, criterio, env, { cache = null, cuota = null, escribe = false } = {}) {
  const { titulo, anio = null, tipo = null, imdb = null, tmdb = null } = criterio;
  const cacheKey = imdb ? `imdb:${imdb}` : tmdb ? `tmdb:${tmdb}` : `tit:${String(titulo || '').toLowerCase()}|${anio || ''}|${tipo || ''}`;
  if (cache?.getObra && !criterio.ignorarCache) {
    const guardada = cache.getObra(cacheKey);
    if (guardada && Number(guardada.work?.work_id) > 0) {
      cuota?.registrarAhorroCache?.(1);
      return { work: guardada.work, por: guardada.por || 'cache', nueva: false, search: { results: [guardada.work], warnings: [] }, titulosProbados: [], desdeCache: true };
    }
    // Negativo reciente: la búsqueda bilingüe completa cuesta hasta 8 llamadas
    // de catálogo. Si hace poco no había ficha, no se repite en esta tanda.
    if (cache?.getSinFicha) {
      const sinFicha = cache.getSinFicha(cacheKey);
      if (sinFicha) {
        cuota?.registrarAhorroCache?.(1);
        return {
          work: null, por: null, nueva: false,
          error: `No hay una ficha de UMBRA que coincida con «${titulo}»${anio ? ` (${anio})` : ''} (sin ficha reciente en caché).`,
          search: { results: [], warnings: [] }, titulosProbados: [String(titulo || '').trim()].filter(Boolean), desdeCache: true, sinFichaCache: true
        };
      }
    }
  }

  const intentarQuery = async (query, phase) => {
    cuota?.registrarLlamada?.('catalogo');
    const search = await searchWorks(umbra, context, { query, phase });
    const validas = search.results.filter(work => {
      const min = Number(env?.UMBRA_ANIO_MIN) || 1913;
      const max = Number(env?.UMBRA_ANIO_MAX) || 2037;
      const y = Number(work.year);
      return !Number.isFinite(y) || y <= 0 || (y >= min && y <= max);
    });
    return { search, validas, ...pickWork(validas, criterio) };
  };

  const probarTitulo = async query => {
    let hallazgo = await intentarQuery(query, 'fast');
    if (hallazgo.search.pending && (!hallazgo.work || hallazgo.por === 'anio')) {
      const completa = await intentarQuery(query, 'complete');
      if (completa.search.results.length) hallazgo = completa;
    }
    return hallazgo;
  };

  const titulosProbados = [String(titulo || '').trim()].filter(Boolean);
  let mejor = await probarTitulo(titulo);

  // Si no hubo coincidencia fuerte (ni por id ni por título), probamos título original y alternativos en español/latino.
  if ((!mejor.work || mejor.por === 'anio') && titulosProbados.length) {
    const directos = [String(criterio.tituloOriginal || '').trim()].filter(t => t && !titulosProbados.some(p => p.toLowerCase() === t.toLowerCase()));
    const remotos = publico ? await resolverTitulosAlternativos(publico, imdb, { name: titulo, year: anio }) : [];
    const extras = [...new Set([...directos, ...remotos])].filter(t => t && !titulosProbados.some(p => p.toLowerCase() === t.toLowerCase())).slice(0, 3);
    for (const alt of extras) {
      titulosProbados.push(alt);
      try {
        const otro = await probarTitulo(alt);
        // Prioriza coincidencia por id o por título exacto sobre año solo.
        if (otro.work && (!mejor.work || (mejor.por === 'anio' && otro.por !== 'anio'))) {
          mejor = { ...otro, por: otro.por === 'titulo' && alt !== titulo ? 'titulo_es' : otro.por };
          if (mejor.por === 'id' || mejor.por === 'titulo' || mejor.por === 'titulo_es') break;
        }
      } catch (error) {
        if (error?.session || error?.cf || error?.status === 429) throw error;
      }
    }
  }

  let ficha = mejor.work;
  if (ficha && mejor.nueva && escribe) {
    cuota?.registrarLlamada?.('catalogo');
    ficha = await selectWork(umbra, context, ficha);
  }
  if (ficha && Number(ficha.work_id) > 0) {
    // También las recién elegidas (`nueva`): antes no se guardaban y la tanda
    // siguiente volvía a buscarlas desde cero.
    cache?.setObra?.(cacheKey, { work: ficha, por: mejor.por });
    cache?.limpiarSinFicha?.(cacheKey);
  } else if (!ficha && !criterio.ignorarCache) {
    // Sin ficha tras probar título + alternativos: se apunta para no repetir
    // la búsqueda completa en la próxima tanda (TTL corto: UMBRA incorpora obras).
    cache?.setSinFicha?.(cacheKey, { motivo: 'sin_ficha' });
  }
  return { ...mejor, work: ficha, titulosProbados, desdeCache: false };
}

/**
 * Veto previo a la inspección de UMBRA:
 * Si la base de audio real (RemuxDB / TorrentClaw) ya leyó las pistas de ESTE
 * info-hash y están completas (`completo: true`) y NINGUNA es español, se descarta
 * antes de gastar una llamada de `POST /api/aportes/fuente/verificar`.
 */
export function debeVetarPorAudioPrevio(item, datoAudio, { soloEspanol = true } = {}) {
  if (!soloEspanol || !datoAudio || !datoAudio.completo) return { vetar: false, motivo: '' };
  const idiomas = Array.isArray(datoAudio.idiomas) ? datoAudio.idiomas : [];
  const tieneEs = idiomas.some(id => ESPANOL.includes(id));
  if (!tieneEs) {
    const lista = idiomas.length ? idiomas.join(', ') : 'otro idioma';
    return { vetar: true, motivo: `audio real confirmado no español (${lista}, según ${datoAudio.fuente || 'base de audio'})` };
  }
  return { vetar: false, motivo: '' };
}

/**
 * Puntuación avanzada de un torrent candidato para UMBRA (mayor = mejor).
 * Prioriza: variante explícita (latino/castellano), origen declarado, resolución,
 * salud de seeders y completitud para envío directo sin dejar borradores cojos.
 */
export function puntuarTorrentPro(item, { exigente = false } = {}) {
  const langsDeclarados = (item?.languages || [])
    .map(l => normalizarIdiomaUmbra(l?.id) || normalizarIdiomaUmbra(l?.label) || String(l?.id || l?.label || l).toLowerCase())
    .filter(Boolean);
  const langsNombre = item?.name ? languagesOf(item.name).filter(id => id !== 'unknown') : [];
  const langs = [...new Set([...langsDeclarados, ...langsNombre])];
  const origen = deducirOrigen([], item?.name) || item?.origen || '';
  const tieneOrigenBueno = origen === 'WEB-DL' || origen === 'Blu-ray';
  const resolucion = String(item?.quality || '').toLowerCase();
  const tieneResBuena = resolucion === '2160p' ? 2 : resolucion === '1080p' ? 1 : 0;
  const varianteExplicita = tieneVarianteExplicita(langs) ? 5 : langs.includes('espanol') ? 2 : 0;
  const origenPts = tieneOrigenBueno ? 4 : origen === 'WEBRip' ? 1 : origen === 'Other' ? -6 : 0;
  const verificadoPts = item?.origenSegun || item?.audioSegun ? 2 : 0;
  const packPts = item?.isSeasonPack ? 4 : 0;
  const seeds = Math.min(Number(item?.seeders) || 0, MAX_SEEDS_SANOS) * 0.25;
  const calidadAudioPts = item?.audioQuality === 'lossless' ? 1 : 0;
  const nota = varianteExplicita + origenPts + verificadoPts + packPts + tieneResBuena + calidadAudioPts;
  const completoParaPublicar = varianteExplicita === 5 && (tieneOrigenBueno || origen === 'WEBRip');
  if (exigente && !completoParaPublicar) return -100;
  return nota * 10 + seeds;
}

/** Clasifica si un torrent parece un pack completo de temporada (para series). */
export function esPackDeTemporada(item) {
  const nombre = String(item?.name || '');
  if (item?.isSeasonPack) return true;
  return /(?<![a-z0-9])(?:temporada|season|temp)[\s._-]*\d{1,2}(?![a-z0-9])(?![\s._-]*[eex]\d)/i.test(nombre)
    || /(?<![a-z0-9])s\d{1,2}[\s._-]*(?:complete|completa|pack|\[)/i.test(nombre)
    || /\b(?:pack\s+de\s+temporada|temporada\s+completa|season\s+pack|complete\s+season)\b/i.test(nombre);
}

/**
 * Lee un archivo `.torrent` local desde disco y devuelve un objeto compatible con
 * `runAportarApi` (sin depender de trackers ni de pares en el enjambre).
 */
export function leerTorrentLocal(ruta, readBuf = p => readFileSync(p)) {
  const limpia = String(ruta || '').trim();
  if (!limpia || !/\.torrent$/i.test(limpia)) return null;
  if (!existsSync(limpia) && readBuf === readFileSync) return null;
  const parsed = parseTorrent(readBuf(limpia));
  const rutas = parsed.files.map(f => f.path);
  const nombres = [parsed.name, ...rutas];
  const calidad = nombres.map(n => {
    if (/\b2160p\b/i.test(n)) return '2160p';
    if (/\b1080[pi]\b/i.test(n)) return '1080p';
    if (/\b720p\b/i.test(n)) return '720p';
    return '';
  }).find(Boolean) || 'other';
  const idiomas = [...new Set([parsed.name, ...rutas].flatMap(n => languagesOf(n).filter(id => id !== 'unknown')))]
    .map(id => ({ id, label: LANGUAGE_BADGES[id] || id }));
  return {
    parsed,
    magnet: parsed.magnet,
    torrent: {
      name: parsed.name,
      infoHash: parsed.infoHash,
      quality: calidad,
      languages: idiomas,
      sizeBytes: parsed.size,
      seeders: null,
      local: true
    }
  };
}

/** Convierte un `.torrent` local parseado en el formato de inspección de UMBRA. */
export function inspeccionDesdeTorrentLocal(parsed) {
  return {
    inspectionId: null,
    source: { kind: 'torrent', identifier: parsed.infoHash },
    files: parsed.files.map(f => ({ path: f.path, size_bytes: f.length, excluded: false })),
    states: ['local'],
    verified: true,
    local: true
  };
}

/**
 * Filtra candidatos antes de inspeccionar en UMBRA aplicando:
 *   1) Veto de audio previo (RemuxDB / TorrentClaw)
 *   2) Corte de grabaciones de cine / mala calidad
 *   3) Orden enriquecido (`puntuarTorrentPro`)
 */
export function prepararCandidatosParaInspeccion(candidatos, { audioObra = null, soloEspanol = true } = {}) {
  const vetados = [];
  const aptos = [];
  for (const item of Array.isArray(candidatos) ? candidatos : []) {
    const hash = String(item?.infoHash || '').toLowerCase();
    const datoAudio = audioObra instanceof Map ? audioObra.get(hash) : null;
    const veto = debeVetarPorAudioPrevio(item, datoAudio, { soloEspanol });
    if (veto.vetar) {
      vetados.push({ item, motivo: veto.motivo });
      continue;
    }
    aptos.push(item);
  }
  aptos.sort((a, b) => puntuarTorrentPro(b) - puntuarTorrentPro(a));
  return { aptos, vetados };
}

export { ORIGENES };
