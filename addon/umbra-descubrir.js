/**
 * Motor de descubrimiento inteligente de contenido para UMBRA.
 *
 * Combina tres estrategias complementarias (todas compatibles con `.umbra-estado.json`):
 *   1. Descubrimiento inverso desde fuentes españolas (Torrent-First): lee los últimos
 *      estrenos/auditados en español de CineCalidad (con IMDb y año) y los resuelve a
 *      fichas canónicas, garantizando que exista torrent español 1080p/4K real.
 *   2. Catálogos Cinemeta ampliados con cursores persistentes: además de `cm_top` y
 *      `cm_featured`, recorre `cm_year` (año actual y anterior) y animación, guardando
 *      el desplazamiento (`skip`) en disco para avanzar siempre hacia títulos nuevos.
 *   3. Filtrado de estrenos futuros y puntuación por prioridad: descarta películas/series
 *      aún no estrenadas (evita perder cupo en títulos de 2027 sin torrent) y ordena
 *      por frescura, nota IMDb, disponibilidad real y potencial de series.
 */
import { getCinemetaCatalog, getCinemetaYearCatalog } from './catalog.js';
import { getNuvioCatalog, getNuvioCatalogs } from './nuvio-catalogs.js';
import { cineCalidadBases, parseCineCalidadPosts } from './cinecalidad.js';
import { endpoints, json } from './providers/support.js';
import { lookupWebTitles } from './web-torrents.js';
import { esFechaFutura } from './umbra-release.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ANIOS_RE = /(?:19|20)\d{2}/;

const limpio = valor => String(valor ?? '').replace(/\s+/g, ' ').trim();

const intEnv = (env, name, fallback = null, min = 1) => {
  const raw = String(env?.[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min ? value : fallback;
};

export function yearInRangeSmart(year, env, ahora = Date.now()) {
  const min = intEnv(env, 'UMBRA_ANIO_MIN', 1913) ?? 1913;
  const rawMax = intEnv(env, 'UMBRA_ANIO_MAX', 2037) ?? 2037;
  const tsBase = typeof ahora === 'number' && ahora < 10_000_000_000 ? Date.UTC(ahora, 0, 1) : Number(ahora);
  const currentYear = new Date(tsBase).getUTCFullYear();
  // Si el usuario deja el tope amplio por defecto (2037), no se cuelan años futuros irreales.
  const effectiveMax = rawMax >= 2037 && Number.isFinite(currentYear) ? Math.min(rawMax, currentYear + 1) : rawMax;
  const value = Number(year);
  if (!Number.isFinite(value) || value <= 0) return true;
  return value >= Math.min(min, effectiveMax) && value <= Math.max(min, effectiveMax);
}

/**
 * Puntuación de prioridad de un candidato (mayor = más probabilidades de aportarse
 * bien y más valor para UMBRA).
 */
export function puntuarCandidato(item, { ahora = Date.now() } = {}) {
  const currentYear = new Date(ahora).getUTCFullYear();
  const anio = Number(item?.anio) || null;
  const rating = Number(item?.imdbRating) || null;
  const tipo = String(item?.tipo || '').toLowerCase();
  const generos = Array.isArray(item?.generos) ? item.generos.map(g => String(g).toLowerCase()) : [];
  let score = Number(item?.baseScore) || 0;

  // Disponibilidad real demostrada (Torrent-First desde webs en español)
  if (item?.origen === 'torrent-first') score += 55;
  else if (item?.origen === 'reciente') score += 25;
  // Barrido de años: no compite con los estrenos, pero sí por delante del top
  // genérico, que es lo que ya se aportó en tandas anteriores.
  else if (item?.origen === 'anio') score += 12;

  // Frescura: lo reciente tiene mucho mejor disponibilidad de doblaje y huecos en UMBRA
  if (anio) {
    if (anio === currentYear) score += 24;
    else if (anio === currentYear - 1) score += 18;
    else if (anio >= currentYear - 3) score += 10;
    else if (anio < 1980) score -= 4;
    score += 8;
  }

  // Nota IMDb: prioriza cine y series que la gente quiere ver y aportar
  if (rating !== null && Number.isFinite(rating)) {
    if (rating >= 7.5) score += 24;
    else if (rating >= 6.5) score += 18;
    else if (rating >= 5.5) score += 8;
    else if (rating < 4.0) score -= 12;
  }

  // Las series permiten packs completos de temporada y varios episodios por aporte
  if (tipo === 'series') score += 14;

  // Animación / Anime / géneros con alta demanda en español
  if (generos.includes('animation')) score += 12;
  if (generos.includes('sci-fi') || generos.includes('fantasy') || generos.includes('thriller') || generos.includes('crime')) score += 5;
  if (item?.imdb && /^tt\d+$/.test(item.imdb)) score += 8;

  return score;
}

// Catálogos de Nuvio (TMDB) que aportan títulos con IMDb. Se piden como `nuvio:<id>`
// y se mezclan con los de Cinemeta en el modo `smart`.
export const NUVIO_SMART_CATALOGS = Object.freeze([
  ['movie', 'trending-movies'], ['series', 'trending-series'],
  ['movie', 'popular-movies'], ['series', 'popular-series'],
  ['movie', 'critically-acclaimed-movies'], ['series', 'critically-acclaimed-series'],
  ['movie', 'netflix-movies'], ['series', 'netflix-series'],
  ['movie', 'disney-plus-movies'], ['series', 'disney-plus-series'],
  ['movie', 'prime-video-movies'], ['series', 'prime-video-series']
]);
const NUVIO_PREFIX = 'nuvio:';

/** Una página de un catálogo, sea de Cinemeta o de Nuvio. */
export async function paginaDeCatalogo(lista, fetcher) {
  if (String(lista.id).startsWith(NUVIO_PREFIX)) {
    // Nuvio expone sus catálogos con un ID local (hash), así que se busca por el ID de origen.
    const sourceId = lista.id.slice(NUVIO_PREFIX.length);
    const catalogos = await getNuvioCatalogs(fetcher);
    const catalogo = catalogos.find(item => item.type === lista.type && item.sourceId === sourceId);
    if (!catalogo) return [];
    const searchParams = new URLSearchParams({ skip: String(lista.skip) });
    const metas = await getNuvioCatalog(lista.type, catalogo.id, '', searchParams, fetcher);
    return Array.isArray(metas) ? metas : [];
  }
  // `cm_year` acepta cualquier año: los antiguos no están en el manifiesto de
  // Stremio (30 años), pero Cinemeta los publica igual.
  if (lista.id === 'cm_year') return getCinemetaYearCatalog(lista.type, lista.genre, lista.skip, fetcher);
  return getCinemetaCatalog(lista.type, lista.id, lista.skip, fetcher, lista.genre);
}

/**
 * Años que puede barrer el descubrimiento: todo el rango configurado menos los
 * dos últimos, que ya cubre la fuente «reciente» (`cm_year` actual y anterior).
 *
 * Sin esto el aportador solo ve los tops de siempre: una película de 1994 solo
 * entraba si estaba en un top, en Nuvio o si alguien la pedía a mano.
 */
export function aniosDelBarrido(env, ahora = Date.now()) {
  const actual = new Date(ahora).getUTCFullYear();
  const min = Math.max(1900, intEnv(env, 'UMBRA_ANIO_MIN', 1913) ?? 1913);
  const max = Math.min(actual, intEnv(env, 'UMBRA_ANIO_MAX', actual) ?? actual);
  const anios = [];
  for (let anio = max; anio >= min; anio--) {
    if (anio <= actual - 2) anios.push(anio);
  }
  return anios;
}

/**
 * Elige qué años se barren en esta tanda: primero los que nunca se tocaron y,
 * entre ellos, los más recientes (más probable que tengan torrent en español).
 * Un año cuyo cursor vuelve a 0 con un ciclo más (catálogo agotado) se va al
 * final de la rotación, así que con el tiempo se recorre todo el rango.
 */
export function seleccionarAnios(env, cursores = new Map(), { ahora = Date.now(), limite = null } = {}) {
  const tope = limite ?? (intEnv(env, 'UMBRA_ANIOS_POR_TANDA', 3, 0) ?? 3);
  if (!tope) return [];
  const estado = anio => cursores.get(`movie:cm_year:${anio}`) || { skip: 0, ciclos: 0 };
  return aniosDelBarrido(env, ahora)
    .sort((a, b) => {
      const ca = estado(a);
      const cb = estado(b);
      return (ca.ciclos - cb.ciclos) || (ca.skip - cb.skip) || (b - a);
    })
    .slice(0, tope);
}

/** Construye la lista de catálogos Cinemeta para modo `smart` (amplia, fresca y diversa). */
export function construirListasSmart(env, { ahora = Date.now(), modo = 'smart', cursores = new Map() } = {}) {
  const currentYear = new Date(ahora).getUTCFullYear();
  const { min, max } = (() => {
    const a = intEnv(env, 'UMBRA_ANIO_MIN', 1913) ?? 1913;
    const b = intEnv(env, 'UMBRA_ANIO_MAX', 2037) ?? 2037;
    return { min: Math.min(a, b), max: Math.max(a, b) };
  })();
  const modoRaw = String(env?.UMBRA_FUENTES || modo || 'smart').trim().toLowerCase();
  const incluirYear = modoRaw !== 'clasico';
  const incluirAnime = modoRaw === 'smart' || modoRaw === 'smart-full';
  const incluirGeneros = modoRaw === 'smart-full';

  const fuentes = [];
  // 1. Estrenos recientes del año en curso y anterior (máxima probabilidad de torrent español 1080p/4K)
  if (incluirYear) {
    for (const anio of [currentYear, currentYear - 1]) {
      if (anio >= min && anio <= max) {
        fuentes.push({ type: 'movie', id: 'cm_year', genre: String(anio), origen: 'reciente' });
        fuentes.push({ type: 'series', id: 'cm_year', genre: String(anio), origen: 'reciente' });
      }
    }
  }
  // 2. Populares y destacados base
  fuentes.push(
    { type: 'movie', id: 'cm_top', genre: null, origen: 'popular' },
    { type: 'series', id: 'cm_top', genre: null, origen: 'popular' },
    { type: 'movie', id: 'cm_featured', genre: null, origen: 'destacado' },
    { type: 'series', id: 'cm_featured', genre: null, origen: 'destacado' }
  );
  // 2b. Catálogos de Nuvio (no aplican al modo `clasico`, que solo usa Cinemeta).
  if (incluirYear) {
    for (const [type, id] of NUVIO_SMART_CATALOGS) fuentes.push({ type, id: `${NUVIO_PREFIX}${id}`, genre: null, origen: 'nuvio' });
  }
  // 3. Animación (doblajes en español muy frecuentes y alto valor en UMBRA)
  if (incluirAnime) {
    fuentes.push(
      { type: 'movie', id: 'cm_top', genre: 'Animation', origen: 'anime' },
      { type: 'series', id: 'cm_top', genre: 'Animation', origen: 'anime' }
    );
  }
  // 3b. Barrido de años antiguos: dos fuentes por año (películas y series) de
  // los años que toquen según la rotación de cursores. `UMBRA_ANIOS_POR_TANDA=0`
  // lo apaga y deja el descubrimiento como estaba.
  if (incluirYear) {
    for (const anio of seleccionarAnios(env, cursores, { ahora })) {
      fuentes.push({ type: 'movie', id: 'cm_year', genre: String(anio), origen: 'anio' });
      fuentes.push({ type: 'series', id: 'cm_year', genre: String(anio), origen: 'anio' });
    }
  }
  // 4. Géneros adicionales en modo `smart-full`
  if (incluirGeneros) {
    for (const genre of ['Action', 'Sci-Fi', 'Thriller', 'Crime', 'Comedy']) {
      fuentes.push({ type: 'movie', id: 'cm_top', genre, origen: 'genero' });
      fuentes.push({ type: 'series', id: 'cm_top', genre, origen: 'genero' });
    }
  }
  return fuentes;
}

/** Clave única del cursor de un catálogo para persistir `skip` entre tandas. */
export function claveCursor({ type, id, genre = null }) {
  return `${type}:${id}:${genre || ''}`;
}

export function leerCursores(raw) {
  const out = new Map();
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const skip = Number(v.skip);
    if (Number.isInteger(skip) && skip >= 0) {
      out.set(k, { skip, ciclos: Number(v.ciclos) || 0, actualizado: String(v.actualizado || '') });
    }
  }
  return out;
}

export function serializarCursores(cursores) {
  const obj = {};
  for (const [k, v] of cursoorsEntries(cursores)) {
    obj[k] = { skip: Number(v.skip) || 0, ciclos: Number(v.ciclos) || 0, actualizado: String(v.actualizado || '') };
  }
  return obj;
}

const cursoorsEntries = map => (map instanceof Map ? map.entries() : Object.entries(map || {}));

/** `Promise.all` con tope de concurrencia, conservando el orden de entrada. */
async function mapConConcurrencia(items, concurrencia, fn) {
  const lista = Array.isArray(items) ? items : [];
  const resultados = new Array(lista.length);
  let indice = 0;
  const trabajadores = Array.from({ length: Math.max(1, Math.min(concurrencia, lista.length || 1)) }, async () => {
    while (indice < lista.length) {
      const actual = indice;
      indice += 1;
      resultados[actual] = await fn(lista[actual], actual);
    }
  });
  await Promise.all(trabajadores);
  return resultados;
}

/**
 * Descubrimiento inverso (Torrent-First): consulta los últimos estrenos auditados en
 * CineCalidad (que ya publica títulos en español con IMDb y año) para alimentar la
 * cola automática con títulos donde EXISTE un torrent español real en 1080p/4K.
 */
export async function descubrirDesdeFuentesEspanolas(fetcher, env, { exclude = new Set(), limit = 12, ahora = Date.now(), paginas = 2 } = {}) {
  if (String(env?.UMBRA_TORRENT_FIRST ?? '1').trim() === '0') return [];
  const bases = cineCalidadBases(env);
  const base = bases[0] || endpoints.cinecalidad;
  if (!base) return [];
  const vistos = new Set(exclude);
  const candidatos = [];
  try {
    // Dos páginas (60 estrenos): con una sola, en cuanto se aportan los 30
    // primeros Torrent-First dejaba de aportar candidatos para siempre.
    const paginasPedidas = Math.max(1, Math.min(3, Number(paginas) || 2));
    const paginasData = await mapConConcurrencia(
      Array.from({ length: paginasPedidas }, (_, i) => i + 1),
      2,
      async pagina => {
        try {
          const url = new URL(`${base}/wp-json/wp/v2/posts?per_page=30&page=${pagina}&orderby=date&order=desc&_fields=id,slug,link,title,content`);
          return await json(fetcher, url.href, { headers: { 'User-Agent': UA } });
        } catch {
          return null;
        }
      }
    );
    const posts = paginasData.flatMap(data => (data ? parseCineCalidadPosts(data, base) : []));
    // Los que no traen IMDb se resuelven en paralelo (4 a la vez): antes era
    // una petición secuencial por estreno.
    const conImdb = await mapConConcurrencia(posts, 4, async post => {
      const titulo = limpio(post.title);
      const anio = Number(post.year) || null;
      if (!titulo || !yearInRangeSmart(anio, env) || esFechaFutura(anio, ahora)) return null;
      const clave = `${titulo.toLowerCase()}|${anio || ''}`;
      let imdb = /^tt\d+$/.test(String(post.imdbId || '')) ? post.imdbId : null;
      if (!imdb) {
        try {
          const lookup = JSON.parse((await lookupWebTitles(new URLSearchParams({ q: titulo, type: 'movie' }), fetcher, env)).body);
          const match = (lookup?.titles || []).find(item => /^tt\d+$/.test(String(item?.imdbId || item?.id || ''))
            && (!anio || !item?.year || Math.abs(Number(item.year) - anio) <= 1));
          if (match) imdb = String(match.imdbId || match.id);
        } catch { /* se mantiene sin imdb; el buscador lo resolverá después */ }
      }
      return { titulo, anio, clave, imdb };
    });
    for (const hallado of conImdb) {
      if (candidatos.length >= limit) break;
      if (!hallado || vistos.has(hallado.clave)) continue;
      vistos.add(hallado.clave);
      const item = {
        titulo: hallado.titulo,
        anio: hallado.anio,
        clave: hallado.clave,
        tipo: 'movie',
        imdb: hallado.imdb,
        released: hallado.anio ? String(hallado.anio) : '',
        imdbRating: null,
        generos: [],
        fuente: 'cinecalidad',
        origen: 'torrent-first',
        baseScore: 0
      };
      item.score = puntuarCandidato(item, { ahora });
      candidatos.push(item);
    }
  } catch {
    // Si CineCalidad no responde en este turno, el resto de catálogos sigue sin interrumpirse.
  }
  return candidatos;
}

/**
 * Descubrimiento inteligente combinado:
 *  - Torrent-First desde webs en español (si `UMBRA_TORRENT_FIRST != 0`)
 *  - Catálogos Cinemeta ampliados (`cm_year`, `cm_top`, `cm_featured`, `Animation`)
 *    con cursores persistentes (`cursores`) y filtro de no estrenados (`esFechaFutura`).
 *  - Intercalado equilibrado entre películas y series, ordenado por puntuación.
 */
export async function descubrirCandidatosSmart(fetcher, env, {
  exclude = new Set(),
  limit = 20,
  paginas = 8,
  cursores = new Map(),
  alVer = () => {},
  ahora = Date.now(),
  incluirTorrentFirst = String(env?.UMBRA_TORRENT_FIRST ?? '1').trim() !== '0'
} = {}) {
  const vistos = new Set(exclude);
  const torrentFirst = [];
  if (incluirTorrentFirst && limit > 0) {
    const cupoTf = Math.max(2, Math.ceil(limit * 0.3));
    const hallados = await descubrirDesdeFuentesEspanolas(fetcher, env, { exclude: vistos, limit: cupoTf, ahora });
    for (const item of hallados) {
      if (vistos.has(item.clave)) continue;
      vistos.add(item.clave);
      alVer({ titulo: item.titulo, anio: item.anio, clave: item.clave, tipo: item.tipo, imdb: item.imdb });
      torrentFirst.push(item);
    }
  }

  // Si Torrent-First ya llenó el cupo, devolvemos de inmediato sin pedir páginas extra.
  if (torrentFirst.length >= limit) {
    return { candidatos: torrentFirst.slice(0, limit), torrentFirst: torrentFirst.length, cursoresLeidos: 0, descartadosFuturos: 0, anios: [] };
  }

  const faltan = limit - torrentFirst.length;
  // Pide un colchón (2.5x) para poder ordenar por calidad/nota/frescura y elegir lo mejor.
  const objetivoPool = Math.min(Math.max(faltan * 3, faltan + 12), 120);
  const aniosBarridos = seleccionarAnios(env, cursores, { ahora });
  const defs = construirListasSmart(env, { ahora, cursores });
  let listas = defs.map(def => {
    const ck = claveCursor(def);
    const cur = cursores.get(ck) || { skip: 0, ciclos: 0, actualizado: '' };
    return { ...def, ck, skip: cur.skip, ciclos: cur.ciclos, fallos: 0, ids: new Set(), recorridas: 0 };
  });

  const poolPeliculas = [];
  const poolSeries = [];
  let descartadosFuturos = 0;
  let paginasLeidas = 0;

  for (let ronda = 0; ronda < paginas && listas.length && (poolPeliculas.length + poolSeries.length) < objetivoPool; ronda++) {
    // Las páginas de una ronda se piden en paralelo (Cinemeta/Nuvio no cuentan
    // para el cupo de UMBRA): antes era una petición secuencial por lista y la
    // ronda tardaba minutos. El procesado sigue en orden de lista.
    const paginasRonda = await mapConConcurrencia(listas, 6, async lista => {
      if ((poolPeliculas.length + poolSeries.length) >= objetivoPool) return { lista, omitida: true };
      try {
        const items = await paginaDeCatalogo(lista, fetcher);
        return { lista, items };
      } catch (error) {
        return { lista, error };
      }
    });
    const siguen = [];
    for (const { lista, items, error, omitida } of paginasRonda) {
      if (omitida) {
        siguen.push(lista);
        continue;
      }
      if (error || !Array.isArray(items)) {
        lista.fallos += 1;
        lista.skip += 50;
        if (lista.fallos < 2) siguen.push(lista);
        continue;
      }
      paginasLeidas += 1;
      lista.fallos = 0;
      const nuevos = items.filter(item => item?.id && !lista.ids.has(item.id));
      if (!nuevos.length) {
        // Fin de la lista: reinicia el cursor a 0 con un ciclo más para la siguiente tanda.
        if (lista.skip > 0) {
          cursores.set(lista.ck, { skip: 0, ciclos: lista.ciclos + 1, actualizado: new Date(ahora).toISOString() });
        }
        continue;
      }
      for (const item of items) if (item?.id) lista.ids.add(item.id);
      lista.skip += items.length;
      lista.recorridas += 1;
      cursores.set(lista.ck, { skip: lista.skip, ciclos: lista.ciclos, actualizado: new Date(ahora).toISOString() });
      siguen.push(lista);

      for (const item of items) {
        const titulo = limpio(item?.name);
        const released = limpio(item?.releaseInfo || item?.released || item?.year || '');
        const anio = Number(released.match(ANIOS_RE)?.[0]) || null;
        if (!titulo || !yearInRangeSmart(anio, env)) continue;
        const clave = `${titulo.toLowerCase()}|${anio || ''}`;
        alVer({ titulo, anio, clave, tipo: lista.type, imdb: item.id });
        if (vistos.has(clave)) continue;
        if (esFechaFutura(released, ahora)) {
          descartadosFuturos += 1;
          continue;
        }
        vistos.add(clave);
        const candidato = {
          titulo,
          anio,
          clave,
          tipo: lista.type,
          imdb: item.id,
          released,
          imdbRating: item.imdbRating ? Number(item.imdbRating) : null,
          generos: Array.isArray(item.genres) ? item.genres : (lista.genre && !/^\d{4}$/.test(lista.genre) ? [lista.genre] : []),
          fuente: `${lista.type}:${lista.id}${lista.genre ? `:${lista.genre}` : ''}`,
          origen: lista.origen,
          baseScore: 0
        };
        candidato.score = puntuarCandidato(candidato, { ahora });
        if (lista.type === 'series') poolSeries.push(candidato);
        else poolPeliculas.push(candidato);
      }
    }
    listas = siguen;
  }

  poolPeliculas.sort((a, b) => b.score - a.score);
  poolSeries.sort((a, b) => b.score - a.score);

  // Mezcla equilibrada películas / series + Torrent-First al frente
  const resto = [];
  let pi = 0;
  let si = 0;
  let turnos = 0;
  while (resto.length < faltan && (pi < poolPeliculas.length || si < poolSeries.length)) {
    const prefiereSerie = turnos % 2 === 1 && si < poolSeries.length;
    if (!prefiereSerie && pi < poolPeliculas.length) resto.push(poolPeliculas[pi++]);
    else if (si < poolSeries.length) resto.push(poolSeries[si++]);
    else if (pi < poolPeliculas.length) resto.push(poolPeliculas[pi++]);
    turnos += 1;
  }

  const combinados = [...torrentFirst, ...resto].slice(0, limit);
  return {
    candidatos: combinados,
    torrentFirst: torrentFirst.length,
    cursoresLeidos: paginasLeidas,
    descartadosFuturos,
    anios: aniosBarridos
  };
}
