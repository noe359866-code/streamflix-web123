import { collectResults, requireSearchPage } from '../provider-support.js';
import { PUBLIC_TRACKERS, hashOf, htmlText, magnetUri, matches, normalize, parseSize, sanitizeTrackers, text } from '../common.js';
import { seasonNumbers } from '../episodes.js';
import { readTorrent, selectVideoFile } from '../torrent-file.js';
import { animeReleaseMatches } from './anime.js';

// Frozen-Layer (frozen-layer.com) es un índice español de anime con subtítulos en español, activo
// desde 2002 y sin registro para descargar. **Su RSS no sirve**: `/descargas/feed` solo publica
// novedades con título y sinopsis, sin magnet, sin `infoHash`, sin tamaño y sin búsqueda. La tabla
// HTML del buscador sí trae el magnet de cada fila junto a fansub, fecha, tamaño y pares, así que el
// adaptador lee esa única página (`/buscar/descargas/<categoría>/<texto>?search=Buscar`) y no visita
// nunca la ficha ni los enlaces de descarga directa (que no tienen torrent).
// El catálogo es casi todo packs («Episodio 1 al 26»): un pack solo se ofrece si su `.torrent`
// contiene el archivo del episodio pedido, igual que AniRena y ACG.RIP. Nunca se inventa el hash ni
// el episodio.

export const FROZENLAYER_BASE = 'https://www.frozen-layer.com';
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 40;
// Cada pack exige leer su `.torrent` (una petición más): tres versiones del mismo episodio bastan.
const MAX_TORRENTS = 3;
// «Naruto Shippuuden - Película 7» no es el episodio 7 de «Naruto».
const MOVIE_ROW = /\bpel[ií]cula\b/i;
// Fila de un episodio o pack («Episodio 12», «Capítulo 4 al 9», «OVA 01 al 11»).
const EPISODE_ROW = /\b(?:episodio|ep\.?|cap[ií]tulo|cap|ova)\s*\.?\s*\d/i;
const RANGE_ROW = /\b(?:episodio|ep\.?|cap[ií]tulo|cap|ova)\s+(\d{1,4})\s+al\s+(\d{1,4})\b/i;
// La cabecera del título se compara token a token: solo se toleran los calificativos que no
// cambian de obra (una película derivada, por ejemplo).
const TITLE_QUALIFIERS = new Set(['movie', 'film', 'pelicula', 'ova', 'special', 'especial']);

function frozenLayerCount(value) {
  // La tabla escribe «???» cuando el tracker no informa de pares: eso no es un cero.
  const clean = String(value || '').trim();
  return /^\d{1,3}(?:[.,]\d{3})*$/.test(clean) ? Number(clean.replace(/[.,]/g, '')) : undefined;
}

// La celda del título es `td.tit` y contiene el enlace a la ficha; el resto de celdas trae el
// formato del vídeo («- h264»), que no forma parte del nombre.
export function frozenLayerRowTitle(row) {
  const titleCell = row.match(/<td\b[^>]*class\s*=\s*["'][^"']*\btit\b[^"']*["'][^>]*>([\s\S]*?)<\/td\s*>/i)?.[1];
  const fromCell = titleCell ? htmlText(titleCell.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] || '') : '';
  if (fromCell) return fromCell;
  // Sin `td.tit` (cambio de maquetación) se usa el enlace a la ficha, nunca «Ver detalles».
  for (const [, href, inner] of row.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!/\/descargas\/\d+-/.test(href)) continue;
    const title = htmlText(inner);
    if (!title || /^(?:ver detalles|descargar|informacion)/i.test(title)) continue;
    return title;
  }
  return '';
}

export function parseFrozenLayerListHtml(html) {
  const items = [];
  const seen = new Set();
  for (const [, row] of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const rawMagnet = (row.match(/href\s*=\s*["'](magnet:\?[^"']+)["']/i)?.[1] || '').replace(/&amp;/g, '&');
    const hash = hashOf(rawMagnet);
    // Las filas de descarga directa no traen magnet: no aportan ningún stream.
    if (!hash || seen.has(hash)) continue;
    const name = frozenLayerRowTitle(row);
    if (!name || name.length > 190) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => htmlText(match[1]));
    const sizeIndex = cells.findIndex(cell => /^\d[\d.,]*\s*[KMGT]i?B(?![a-z0-9])/i.test(cell));
    const size = sizeIndex >= 0 ? parseSize(cells[sizeIndex].match(/^\d[\d.,]*\s*[KMGT]i?B/i)[0]) : 0;
    // Los pares van justo después del tamaño; si el tracker no los informa, la fila no inventa el valor.
    const seeders = sizeIndex >= 0 ? frozenLayerCount(cells[sizeIndex + 1]) : undefined;
    let magnetTrackers = [];
    let fileName = '';
    try {
      const magnet = new URL(rawMagnet);
      magnetTrackers = magnet.searchParams.getAll('tr');
      fileName = magnet.searchParams.get('dn') || '';
      // El `dn` llega codificado dos veces («%255BKnF%255D…»): una segunda pasada lo deja legible.
      try { fileName = decodeURIComponent(fileName); } catch { /* conservar tal cual */ }
    } catch { /* magnet sin parámetros: se queda con el hash */ }
    const torrentHref = row.match(/href\s*=\s*["']([^"']*\/descargas\/(\d+)\.torrent)["']/i)?.[1];
    let torrentUrl = '';
    if (torrentHref) {
      try {
        const url = new URL(torrentHref, FROZENLAYER_BASE);
        if (url.origin === FROZENLAYER_BASE) torrentUrl = url.toString();
      } catch { /* href inválido */ }
    }
    seen.add(hash);
    items.push({
      hash,
      name,
      magnetTrackers,
      fileName,
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(torrentUrl ? { torrentUrl } : {})
    });
    if (items.length >= MAX_ITEMS * 2) break;
  }
  return items;
}

// La tabla titula «<Anime> - Episodio N» / «<Anime> - Película»: la obra es la parte anterior al
// guion, sin el año entre paréntesis.
export function frozenLayerAnimeTitle(name) {
  const head = String(name || '').split(/\s+[-–]\s+/)[0];
  return normalize(head.replace(/\b(?:19|20)\d{2}\b/g, ' '));
}

function sameAnime(title, name) {
  const wanted = normalize(String(title || '').replace(/\b(?:19|20)\d{2}\b/g, ' ')).split(' ').filter(Boolean);
  const head = frozenLayerAnimeTitle(name).split(' ').filter(Boolean);
  if (!wanted.length || head.length < wanted.length) return false;
  for (let index = 0; index < wanted.length; index++) if (head[index] !== wanted[index]) return false;
  return head.slice(wanted.length).every(token => TITLE_QUALIFIERS.has(token));
}

export function frozenLayerPackRange(name) {
  const match = String(name || '').match(RANGE_ROW);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

// El pack se acepta solo si declara el rango que contiene el episodio y la temporada no lo contradice.
function packContains(row, season, episode) {
  const range = frozenLayerPackRange(row.name);
  if (!range || range[0] > episode || range[1] < episode) return false;
  const declared = seasonNumbers(row.name);
  return declared.length ? declared.includes(Number(season)) : Number(season) === 1;
}

// La consulta del addon llega como «Título S02E05»: el buscador del sitio es textual sobre el
// título y los fansubs no usan «SxxExx», así que la etiqueta solo estorba.
export function frozenLayerKeywords(value) {
  return String(value || '')
    .replace(/\bS\d{1,2}[\s._-]*E\d{1,3}\b/gi, ' ')
    .replace(/[\\/:*?"<>|#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

// La ficha no publica la resolución en la tabla, pero el nombre real del archivo (magnet `dn`)
// casi siempre la lleva: se usa solo como etiqueta informativa del stream.
export function frozenLayerResolution(...values) {
  for (const value of values) {
    const raw = String(value || '');
    const explicit = raw.match(/\b(2160|1080|720|576|480|360)[pi]\b/i);
    if (explicit) return `${explicit[1]}p`;
    const dimensions = raw.match(/\b(\d{3,4})x(\d{3,4})\b/);
    if (dimensions) {
      const height = Math.min(Number(dimensions[1]), Number(dimensions[2]));
      if (height >= 360 && height <= 2160) return `${height}p`;
    }
  }
  return '';
}

function frozenLayerItem(row, extra = {}) {
  const trackers = sanitizeTrackers([...row.magnetTrackers, ...(extra.torrent?.trackers || []), ...PUBLIC_TRACKERS]);
  const resolution = frozenLayerResolution(row.name, row.fileName);
  const name = resolution && !/\b(?:2160|1080|720|576|480|360)[pi]\b/i.test(row.name)
    ? `${row.name} [${resolution}]`
    : row.name;
  const size = Number(extra.size ?? row.size) || 0;
  const totalSize = Number(extra.totalSize) || 0;
  return {
    source: 'Frozen-Layer',
    name,
    hash: row.hash,
    magnet: magnetUri(row.hash, row.name, trackers),
    // En series, el título y el episodio ya se comprobaron aquí (y en packs, el archivo elegido dentro
    // del `.torrent`): la numeración de los fansubs no pasa el filtro genérico `matches`.
    ...(extra.verified ? { verified: true } : {}),
    // La web es de fansubs con subtítulos en español y audio japonés; no se anuncia español de audio.
    languages: '[Japanese]',
    ...(size > 0 ? { size } : {}),
    ...(totalSize > size * 1.05 ? { totalSize } : {}),
    ...(row.seeders !== undefined ? { seeders: row.seeders } : {}),
    ...(Number.isInteger(extra.fileIdx) && extra.fileIdx >= 0 ? { fileIdx: extra.fileIdx } : {})
  };
}

export async function queryFrozenLayer(fetcher, type, meta, season, episode, query) {
  const search = frozenLayerKeywords(query || meta?.name);
  if (!search) return [];
  // Una sola petición para la lista: el magnet está en la propia fila, no en la ficha.
  const html = await text(
    fetcher,
    `${FROZENLAYER_BASE}/buscar/descargas/anime/${encodeURIComponent(search)}?search=Buscar`,
    'text/html, application/xhtml+xml;q=0.9, */*;q=0.8',
    8000,
    { 'User-Agent': USER_AGENT }
  );
  if (!/frozen-layer/i.test(html)) throw new SyntaxError('HTML de Frozen-Layer inválido');
  const rows = parseFrozenLayerListHtml(html);
  // «Buscando … en descargas» aparece también sin resultados: un vacío real no se confunde con una
  // página de error o de mantenimiento.
  requireSearchPage(html, rows.length > 0, /buscando\b|b[uú]squeda de descargas/i);
  if (type === 'movie') {
    return rows
      .filter(row => !EPISODE_ROW.test(row.name)
        && sameAnime(meta.name, row.name) && matches(meta.name, row.name, 'movie', 0, 0, meta.year))
      .slice(0, MAX_ITEMS)
      .map(row => frozenLayerItem(row));
  }
  const own = rows.filter(row => !MOVIE_ROW.test(row.name) && sameAnime(meta.name, row.name));
  const singles = own.filter(row => animeReleaseMatches(meta.name, row.name, 'series', season, episode, meta.year));
  const packs = own.filter(row => packContains(row, season, episode))
    .sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1))
    .slice(0, MAX_TORRENTS);
  const items = singles.slice(0, MAX_ITEMS).map(row => frozenLayerItem(row, { verified: true }));
  if (packs.length) {
    const jobs = packs.map(async row => {
      if (!row.torrentUrl) return [];
      // El pack no se ofrece sin localizar el archivo del episodio: si no aparece, no hay stream.
      const torrent = await readTorrent(fetcher, row.torrentUrl);
      if (torrent.infoHash !== row.hash) return [];
      const selection = selectVideoFile(torrent, { type, season, episode });
      if (!selection) return [];
      return [frozenLayerItem(row, { verified: true, size: selection.size, totalSize: torrent.size, fileIdx: selection.fileIdx, torrent })];
    });
    // Con episodios sueltos ya resueltos, un fallo de los packs no debe tirar los buenos; sin ellos,
    // el fallo se propaga para que se registre como error y no como búsqueda vacía.
    if (items.length) {
      try { items.push(...await collectResults(jobs)); } catch { /* packs descartados, sueltos conservados */ }
    } else {
      items.push(...await collectResults(jobs));
    }
  }
  return items.slice(0, MAX_ITEMS);
}
