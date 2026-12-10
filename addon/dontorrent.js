import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { budgetMs, getRequestSignal } from './errors.js';
import { fetchUpstream } from './request.js';
import { isPublicHttpUrl } from './destinations.js';
import { createHash } from 'node:crypto';
import { decodeXml, htmlHref, htmlText, normalize } from './common.js';

/**
 * DonTorrent: web española (castellano) con ~31.000 películas y ~15.000 series.
 * Comparte motor con MejorTorrent, pero su buscador solo responde a POST /buscar
 * con el campo `valor`; el GET /buscar/<texto> devuelve 404.
 *
 * Flujo de una descarga:
 *   1. POST /buscar                → fichas /pelicula/<id>/<slug> y /serie/<id>/<id>/<slug>
 *   2. GET  ficha                  → a.protected-download[data-content-id][data-tabla]
 *                                    (o un ancla directa a .torrent)
 *   3. POST /api_validate_pow.php  → reto SHA-256 que se resuelve en local
 *   4. GET  .torrent               → parseTorrent() saca infoHash, tamaño y fileIdx
 *
 * Las fichas de serie muestran una tabla de episodios ("4x05 | Descargar | fecha")
 * donde cada fila lleva su propio enlace protegido. Hay un reto por episodio, así
 * que solo se resuelve el que interesa.
 */

const NOMBRE = 'DonTorrent';
const CLAVE = 'dontorrent';
const MAX_TORRENTS_POR_FICHA = 6;

// Mismo crack del reto que usa el propio sitio: sha256(reto + nonce) con N ceros iniciales.
export function resolucionPow(reto, dificultad = 3, maxIntentos = 2_000_000) {
  if (typeof reto !== 'string' || !reto) return null;
  const ceros = Math.max(1, Math.min(8, Number(dificultad) || 3));
  const objetivo = '0'.repeat(ceros);
  for (let nonce = 0; nonce < maxIntentos; nonce++) {
    if (createHash('sha256').update(`${reto}${nonce}`, 'utf8').digest('hex').startsWith(objetivo)) return nonce;
  }
  return null;
}

// En el camino HTTP el cálculo cede el event loop y tiene presupuesto de CPU propio.
// Un reto malicioso no puede bloquear todas las peticiones hasta agotar millones de hashes.
async function resolverPowAcotado(reto, dificultad) {
  if (typeof reto !== 'string' || !reto || reto.length > 256
    || !Number.isInteger(dificultad) || dificultad < 1 || dificultad > 6) throw new SyntaxError('Reto inválido');
  const objetivo = '0'.repeat(dificultad);
  const end = performance.now() + 500;
  const signal = getRequestSignal();
  for (let nonce = 0; nonce < 2_000_000; nonce++) {
    if (nonce % 512 === 0) {
      signal?.throwIfAborted();
      if (performance.now() >= end) return null;
      await yieldToEventLoop();
    }
    if (createHash('sha256').update(`${reto}${nonce}`, 'utf8').digest('hex').startsWith(objetivo)) return nonce;
  }
  return null;
}

function atributo(tag, nombre) {
  const match = tag.match(new RegExp(`\\b${nombre}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match ? decodeXml(match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
}

function baseSerie(titulo) {
  return String(titulo || '')
    .replace(/\s*[-–]\s*\d{1,2}\s*ª?\s*temporada\b.*$/i, '')
    .replace(/\s*\((?:19|20)\d{2}\)\s*$/,'')
    .replace(/\s*\[[^\]]*\]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function anioDe(texto) {
  const anio = Number(String(texto || '').match(/\b((?:19|20)\d{2})\b/)?.[1]);
  return anio >= 1900 && anio <= 2100 ? anio : undefined;
}

/**
 * Resultados de la búsqueda (respuesta de POST /buscar).
 * Se aceptan las dos formas conocidas del motor: fichas con clase
 * `text-decoration-none` y anclas desnudas a /pelicula/ o /serie/.
 */
export function parseDonTorrentBusqueda(html, base = 'https://dontorrent.bargains') {
  const raw = String(html || '');
  let origen = base;
  try { origen = new URL(base).origin; } catch { /* base inválida */ }
  const filas = [];
  const vistos = new Set();
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = htmlHref(match[1]);
    if (!href) continue;
    let url;
    try { url = new URL(decodeXml(href), origen); } catch { continue; }
    if (url.origin !== origen) continue;
    const tipo = url.pathname.match(/^\/(pelicula|serie)\/\d+\//i)?.[1]?.toLowerCase();
    if (!tipo) continue;
    if (vistos.has(url.pathname)) continue;
    const texto = htmlText(match[2]);
    const calidad = texto.match(/\((4K(?:-UHD)?|[0-9]{3,4}[pi]|(?:MicroHD|BluRay|BDremux|DVDRip|HDRip|HDTV|WEB-?DL|WEBRip)(?:-[0-9]{3,4}[pi])?)\)\s*$/i)?.[1] || '';
    const titulo = (calidad ? texto.slice(0, texto.lastIndexOf('(')) : texto).trim()
      || decodeURIComponent(url.pathname.split('/').pop() || '').replace(/-+/g, ' ').trim();
    if (titulo.length < 2) continue;
    vistos.add(url.pathname);
    filas.push({
      title: titulo,
      quality: calidad || (/\b4k\b/i.test(titulo) ? '4K' : ''),
      category: tipo === 'pelicula' ? 'movie' : 'series',
      year: anioDe(url.pathname.split('/').pop()) || anioDe(titulo),
      url: `${origen}${url.pathname}`
    });
  }
  return filas;
}

function etiquetaEpisodio(celdas, texto) {
  const candidatos = [...celdas, texto].filter(Boolean);
  const par = candidatos.map(c => c.match(/(\d{1,2})\s*[xX]\s*(\d{1,3})/)).find(Boolean);
  if (!par) return null;
  return { pairs: [{ season: Number(par[1]), episode: Number(par[2]) }], isRange: false };
}

/** Extrae enlaces de descarga (protegidos por PoW o directos) de una ficha. */
function enlacesDeDescarga(html, base) {
  const protegidos = [];
  const directos = [];
  const vistos = new Set();
  for (const match of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const tag = match[1];
    const texto = htmlText(match[2]);
    const href = htmlHref(tag);
    const contentId = atributo(tag, 'data-content-id');
    const tabla = atributo(tag, 'data-tabla');
    const esBoton = /descargar|descarga/i.test(texto) || /protected-download/i.test(atributo(tag, 'class'));
    if (contentId && tabla && !vistos.has(`p:${contentId}:${tabla}`)) {
      vistos.add(`p:${contentId}:${tabla}`);
      protegidos.push({ contentId, tabla, text: texto });
      continue;
    }
    if (!esBoton || !href) continue;
    let url;
    try { url = new URL(decodeXml(href), base); } catch { continue; }
    // Descartar navegación interna (fichas, contacto, aviso legal): solo valen descargas.
    if (!isPublicHttpUrl(url) || /\/(?:pelicula|serie|contacto|aviso|dmca|dominios|ayuda|tor)\b/i.test(url.pathname)) continue;
    if (!/(?:\.torrent|descarg|download|bajar)|\/torrents?\//i.test(url.href)) continue;
    if (vistos.has(`d:${url.href}`)) continue;
    vistos.add(`d:${url.href}`);
    directos.push({ href: url.href, text: texto });
  }
  return { protegidos, directos };
}

/**
 * Ficha de DonTorrent.
 * - Película: un botón Descargar + año/formato en el cuerpo.
 * - Serie: tabla de episodios; cada fila aporta su propio enlace.
 */
export function parseDonTorrentFicha(html, url = 'https://dontorrent.bargains/') {
  const raw = String(html || '');
  let origen = 'https://dontorrent.bargains';
  try { origen = new URL(url).origin; } catch { /* base inválida */ }
  const esSerie = /\/serie\//i.test(String(url));
  // Título original explícito de la ficha ("Título original: The Gilded Age") y, si falta,
  // el <h1> despojado del "Descargar … por torrent".
  const tituloOriginalExplicito = htmlText(raw.match(/T[íi]tulo\s+original\s*:?\s*(?:<[^<>]*>\s*)*([^<\n]{2,160})/i)?.[1] || '')
    .replace(/\s*[\(\[].*$/, '')
    .trim();
  const originalTitle = tituloOriginalExplicito || htmlText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '')
    .replace(/^descargar\s+/i, '')
    .replace(/\s+(?:por\s+torrent|torrent(?:\s+gratis)?).*$/i, '')
    .replace(/\s+(?:a[ñn]o|yo)\s+\d{4}.*$/i, '')
    .trim();
  // El año se busca dentro de una misma celda/etiqueta: cruzar `>` leería basura de otra fila.
  const anio = anioDe(raw.match(/\b(?:A[ñn]o|Estreno|Fecha)\s*:?\s*(?:<[^<>]*>\s*)*((?:19|20)\d{2})\b/i)?.[1])
    || anioDe(raw.match(/\/year\/((?:19|20)\d{2})\b/i)?.[1])
    || anioDe(originalTitle.match(/\b((?:19|20)\d{2})\b/)?.[1]) || undefined;
  const calidad = htmlText(raw.match(/\b(?:Formato|Calidad)\s*:\s*(?:<[^<>]*>\s*)*([^<]{1,40})/i)?.[1] || '').trim();

  // Descargas asociadas a un episodio concreto (filas de la tabla de la ficha de serie).
  const porEpisodio = [];
  const sueltos = [];
  const idsDeFilas = new Set();
  for (const fila of raw.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const celdas = [...fila[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map(m => htmlText(m[1]));
    const etiqueta = etiquetaEpisodio(celdas, '');
    if (!etiqueta) continue;
    const { protegidos, directos } = enlacesDeDescarga(fila[1], origen);
    for (const item of protegidos) {
      idsDeFilas.add(`p:${item.contentId}:${item.tabla}`);
      porEpisodio.push({ ...etiqueta, ...item, torrentUrl: null });
    }
    for (const item of directos) {
      idsDeFilas.add(`d:${item.href}`);
      porEpisodio.push({ ...etiqueta, ...item, contentId: null, tabla: null, torrentUrl: item.href });
    }
  }
  // Escaneo global: en una ficha de serie solo interesan los enlaces que NO pertenecen a una fila,
  // es decir, el pack de temporada o el enlace de la ficha. Los de episodio ya viven en porEpisodio.
  const general = enlacesDeDescarga(raw, origen);
  for (const item of general.protegidos) {
    if (idsDeFilas.has(`p:${item.contentId}:${item.tabla}`)) continue;
    sueltos.push({ ...item, torrentUrl: null });
  }
  for (const item of general.directos) {
    if (idsDeFilas.has(`d:${item.href}`)) continue;
    sueltos.push({ ...item, contentId: null, tabla: null, torrentUrl: item.href });
  }

  return {
    type: esSerie ? 'series' : 'movie',
    originalTitle,
    year: anio,
    quality: calidad,
    porEpisodio,
    sueltos: sueltos.slice(0, MAX_TORRENTS_POR_FICHA)
  };
}

/**
 * Descargas de la ficha que corresponden al episodio pedido (o todas si es película).
 * Para series solo se aceptan coincidencias exactas de temporada y episodio: si la ficha
 * no publica ese capítulo, se devuelve vacío en vez de arriesgar el capítulo de al lado
 * (el filtro de título de quien llama no detectaría ese error, porque el nombre es el mismo).
 */
export function descargasParaEpisodio(ficha, { type, season, episode }) {
  if (type !== 'series') return ficha.sueltos.slice(0, MAX_TORRENTS_POR_FICHA);
  return ficha.porEpisodio.filter(d =>
    d.pairs?.[0]?.season === season && d.pairs?.[0]?.episode === episode);
}

async function json(fetcher, url, init, timeoutMs) {
  const response = await fetchUpstream(fetcher, url, { ...init, signal: AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs))) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 200_000) throw new Error('Respuesta demasiado grande');
  return JSON.parse(body);
}

/**
 * Resuelve un enlace protegido: pide reto, lo resuelve en local y devuelve la URL del .torrent.
 * Es el mismo baile que hace la web desde el navegador (generate → nonce → validate).
 */
export async function resolverDescargaProtegida(fetcher, origen, fichaUrl, { contentId, tabla }, { timeoutMs = 5000 } = {}) {
  const api = new URL('/api_validate_pow.php', origen).href;
  const cabeceras = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    Referer: fichaUrl,
    Origin: origen,
    'X-Requested-With': 'XMLHttpRequest'
  };
  const generar = await json(fetcher, api, {
    method: 'POST',
    headers: cabeceras,
    body: JSON.stringify({ action: 'generate', content_id: Number.parseInt(contentId, 10), tabla })
  }, timeoutMs);
  if (!generar?.success || !generar.challenge) throw new Error(generar?.error || 'sin reto');
  const nonce = await resolverPowAcotado(generar.challenge, Number(generar.difficulty ?? 3));
  if (nonce === null) throw new Error('reto no resuelto');
  const validar = await json(fetcher, api, {
    method: 'POST',
    headers: cabeceras,
    body: JSON.stringify({ action: 'validate', challenge: generar.challenge, nonce })
  }, timeoutMs);
  if (!validar?.success || !validar.download_url) throw new Error(validar?.error || 'sin descarga');
  let destino = String(validar.download_url).trim();
  if (destino.startsWith('//')) destino = `https:${destino}`;
  else if (!/^https?:\/\//i.test(destino)) destino = new URL(destino, origen).href;
  // La URL la dicta el servidor: se acepta solo http(s) público y nunca una dirección interna,
  // para que una respuesta manipulada no convierta el addon en un proxy hacia la red local.
  return esDestinoPublico(destino) ? destino : null;
}

// Filtro sintáctico de enlaces. El transporte comprueba además cada redirección
// y resuelve DNS con validación en el socket (no basta con mirar el texto del host).
export const esDestinoPublico = isPublicHttpUrl;

/** Busca en DonTorrent y devuelve las fichas candidatas que casan con el título. */
export async function buscarDonTorrent(fetcher, base, termino, { timeoutMs = 6000 } = {}) {
  const cuerpo = new URLSearchParams({ valor: termino }).toString();
  const response = await fetchUpstream(fetcher, `${base}/buscar`, {
    method: 'POST',
    signal: AbortSignal.timeout(Math.max(1, budgetMs(timeoutMs))),
    headers: {
      Accept: 'text/html, */*;q=0.8',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: `${base}/`
    },
    body: cuerpo
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.text();
  if (typeof html !== 'string' || html.length > 2_000_000) throw new Error('Respuesta demasiado grande');
  // Los dominios de DonTorrent caducan y a veces quedan aparcados sirviendo un 200 genérico. Como
  // una búsqueda sin resultados también es [], sin esta señal la rotación de dominios no se activaría.
  if (!esDonTorrent(html)) throw new Error('dominio no parece DonTorrent');
  return parseDonTorrentBusqueda(html, base);
}

// Señal estructural de una página de DonTorrent: su buscador siempre responde a la consulta con
// este texto propio, incluso cuando no hay resultados. Un dominio aparcado o caducado no lo tiene.
function esDonTorrent(html) {
  return /Has buscado por/i.test(html)
    || /Se han encontrado\b/i.test(html)
    || /<form\b[^>]*(?:action=["'][^"']*\/buscar["']|name=["']valor["'])/i.test(html);
}

export const dontorrent = { provider: CLAVE, name: NOMBRE, baseSerie, normalize };
