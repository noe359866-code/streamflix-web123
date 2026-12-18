import { checkCancellation, requireSearchPage, selectDetailRows } from './provider-support.js';
// BTSOW: índice público de la DHT. La búsqueda `GET /search/<texto>` lista filas con el hash en la
// ruta de la ficha (`/magnet/detail/<40-hex>`), el tamaño y la fecha, pero **sin** el magnet completo.
// El magnet se lee de la ficha `/magnet/detail/<hash>`, que además repite el tamaño real y los ficheros.
// No se descarga ningún `.torrent` ni se usa el botón «Convert» del sitio.
import { ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, hashOf, magnetUri, parseSize, safeBytes, sanitizeTrackers, text } from './common.js';

export const BTSOW_BASES = ['https://btsow.yachts', 'https://btsow.com'];
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const MAX_ITEMS = 60;
const MAX_DETAILS = 10;
// Los títulos intercalan espacios de ancho cero (`\u200b`) y marcan la coincidencia con `_…_`.
const ZERO_WIDTH = /[\u200b-\u200f\u2060\ufeff]/g;
// El índice está copado por material para adultos y lo mezcla incluso en búsquedas normales
// («138GB SEX PACK … severance»): se descarta antes de comparar títulos.
const ADULT_EXTRA = /\b(?:sex|erotic|swinger)\b/i;
const isAdult = name => ADULT_RELEASE_TITLE.test(name) || ADULT_EXTRA.test(name);
const DATE_AND_SIZE = /Size:\s*([\d.,]+\s*(?:[KMGT]i?B|bytes?))\s*\/\s*Convert Date:\s*(\d{4}-\d{2}-\d{2})/i;

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

export function cleanBtsowTitle(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    // Las entidades se decodifican **antes** de quitar los espacios de ancho cero: el sitio los
    // publica como `&#8203;` y también como el carácter literal.
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (token, name) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? token;
      const code = name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : token;
    })
    .replace(ZERO_WIDTH, '')
    // `_…_` marca la coincidencia resaltada y los nombres de fichero usan `_` entre palabras:
    // ambos casos se leen igual como separador, y luego se quita el espacio antes de la puntuación
    // para no dejar «Severance .S01E09».
    .replace(/_/g, ' ')
    .replace(/\s+([.,;:!?)\]])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBtsowSearchHtml(html) {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  // No se depende de clases CSS concretas: cada resultado se reconoce por su enlace a la ficha.
  // El bloque de un resultado va desde su enlace hasta el siguiente, y ahí se buscan tamaño y fecha.
  const anchors = [...source.matchAll(/<a\b[^>]*href=["'][^"']*\/magnet\/detail\/([a-f\d]{40})["'][^>]*>([\s\S]*?)<\/a>/gi)];
  for (let index = 0; index < anchors.length; index += 1) {
    const [, rawHash, label] = anchors[index];
    const hash = hashOf(rawHash);
    if (!hash || seen.has(hash)) continue;
    const start = anchors[index].index;
    const end = index + 1 < anchors.length ? anchors[index + 1].index : source.length;
    const name = cleanBtsowTitle(label).slice(0, 250);
    if (!name) continue;
    const meta = source.slice(start, end).match(DATE_AND_SIZE);
    const size = meta ? safeBytes(parseSize(meta[1])) : 0;
    seen.add(hash);
    items.push({ hash, name, ...(size > 0 ? { size } : {}), ...(meta?.[2] ? { date: meta[2] } : {}) });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

/** Lee el magnet y el tamaño real de la ficha `/magnet/detail/<hash>`. */
export function parseBtsowDetail(html) {
  const value = String(html || '');
  const rawMagnet = value.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1]
    || value.match(/["'](magnet:\?xt=urn:btih:[a-f\d]{40}[^"']*)["']/i)?.[1]
    || '';
  const hash = hashOf(rawMagnet.replace(/&amp;/g, '&'));
  if (!hash) return null;
  // «Content Size 3107.53MB» (la etiqueta puede ir seguida de etiquetas de marcado).
  const label = value.search(/Content Size|内容大小|文件大小/i);
  const sizeText = label >= 0 ? value.slice(label, label + 200).match(/([\d.,]+\s*(?:[KMGT]i?B|bytes?))/i)?.[1] || '' : '';
  let trackers = [];
  try { trackers = sanitizeTrackers(new URL(rawMagnet.replace(/&amp;/g, '&')).searchParams.getAll('tr')); } catch { /* magnet sin trackers */ }
  return { hash, trackers, size: safeBytes(parseSize(sizeText)) };
}

export function btsowBases(env = process.env) {
  const configured = String(env.BTSOW_BASE_URL || '').trim();
  const candidates = [/^https:\/\//i.test(configured) ? configured : '', ...BTSOW_BASES].filter(Boolean);
  return [...new Set(candidates.map(value => { try { return new URL(value).origin; } catch { return ''; } }).filter(Boolean))];
}

export async function queryBtsow(fetcher, type, meta, season, episode, query, env = process.env) {
  const search = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const headers = { 'User-Agent': USER_AGENT };
  const bases = btsowBases(env);
  let lastError = null;
  for (const base of bases) {
    let rows;
    try {
      const html = await text(fetcher, `${base}/search/${encodeURIComponent(search)}`, 'text/html, */*;q=0.8', 9000, headers, 2_200_000);
      if (/just a moment|checking your browser|cf-chl|ddos-guard|安全验证/i.test(html.slice(0, 4000))) throw new SyntaxError('Página de BTSOW bloqueada');
      rows = parseBtsowSearchHtml(html);
      requireSearchPage(html, rows.length > 0, /搜索结果|暂无结果|没有找到|No results/i);
    } catch (error) {
      checkCancellation();
      lastError = error;
      continue;
    }
    checkCancellation();
    // El título/año/episodio se valida antes de abrir fichas: una fila descartada no mejora con su ficha.
    const wanted = selectDetailRows(rows, { type, query: search, meta, season, episode, maxDetails: MAX_DETAILS })
      .filter(row => !isAdult(row.name));
    if (!wanted.length) return [];
    const collected = await Promise.allSettled(wanted.map(async row => {
      const body = await text(fetcher, `${base}/magnet/detail/${row.hash}`, 'text/html, */*;q=0.8', 9000, headers, 1_500_000);
      const detail = parseBtsowDetail(body);
      // La ficha debe confirmar el BTIH de la fila; no fabricar un magnet con el
      // hash de la lista si el enlace real apunta a otro torrent.
      if (!detail || detail.hash !== row.hash) return null;
      const size = detail.size || row.size;
      return {
        source: 'BTSOW',
        name: row.name,
        hash: row.hash,
        magnet: magnetUri(row.hash, row.name, sanitizeTrackers([...detail.trackers, ...PUBLIC_TRACKERS])),
        ...(size > 0 ? { size } : {})
      };
    }));
    checkCancellation();
    const items = collected.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    // Si ninguna ficha entregó magnet, la fuente está fallando: no se devuelve un vacío falso.
    if (!items.length) {
      const failed = collected.find(result => result.status === 'rejected');
      throw failed?.reason || new SyntaxError('Fichas de BTSOW no reconocidas');
    }
    return items;
  }
  throw lastError || new SyntaxError('BTSOW sin espejos');
}
