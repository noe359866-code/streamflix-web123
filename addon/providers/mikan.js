import { checkCancellation, isKnownNonAnimationMeta } from '../provider-support.js';
// Mikan Project (mikanani.me): tracker público chino especializado en anime. La búsqueda
// `GET /Home/Search?searchstr=<texto>` devuelve una tabla con el título, el tamaño y la fecha;
// el magnet está en `a[data-clipboard-text]` de la propia fila, así que una sola petición basta.
// No se descarga el `.torrent` de `/Download/…` ni se usa la cuenta que ofrece la web.
import {
  PUBLIC_TRACKERS, decodeXml, hashOf, htmlText, magnetUri, parseSize, safeBytes, sanitizeTrackers,
  text, urlWith
} from '../common.js';
import { filterAnimeItems } from './anime.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { endpoints, isAntiBotChallenge } from './support.js';

const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
// Comprobado con `Home/Search?searchstr=frieren`: 145 fragmentos de 20 resultados; el tope cubre
// búsquedas con series largas sin cortar la página a la mitad.
const MAX_PAGE_BYTES = 2_500_000;
const MAX_ITEMS = 60;
const MAX_TITLE = 400;
const ADULT_OR_NONVIDEO = /\b(?:hentai|jav|r-?18|18禁)\b|裏番|里番|成人向|無修正|无修正/i;

// CHT/CHS/简繁/[内封] describen subtítulos chinos, no doblaje: se anotan como [Sub Chinese]
// para que el filtro de idiomas no los cuente como audio chino (mismo criterio que DMHY).
export function mikanLanguageTags(name) {
  const value = String(name || '');
  const chineseSubs = /简[体體]|繁[体體]|简繁|繁簡|[内內]封|big5|\bgb\b|中字|[汉漢]化|双语|雙語/i.test(value);
  const chineseAudio = /国[语語配音]|國[语語配音]|中配|粤配|粵配|普通[话話]|\bchinese\s+(?:audio|dub(?:bed)?)\b/i.test(value);
  const japaneseAudio = /\b(?:japanese\s+audio|jp\s+audio)\b|日音|日语|日語/i.test(value);
  return mergeLanguageTags(
    chineseAudio ? '[Chinese]' : '',
    japaneseAudio ? '[Japanese]' : '',
    chineseSubs && !chineseAudio ? '[Sub Chinese]' : '',
    bracketLanguageTags(value)
  );
}

function cellText(markup) {
  return htmlText(decodeXml(markup)).replace(/\s+/g, ' ').trim();
}

export function parseMikanSearchHtml(html) {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  for (const [, row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    // El título y la ficha comparten el enlace `/Home/Episode/<40-hex>`; el magnet no está en él.
    const link = row.match(/<a\b[^>]*href=["'](?:https?:\/\/mikanani\.me)?\/Home\/Episode\/([a-f\d]{40})["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const name = cellText(link[2]).slice(0, MAX_TITLE);
    if (!name || ADULT_OR_NONVIDEO.test(name)) continue;
    // `a[data-clipboard-text]` («复制磁连») lleva el magnet completo con sus trackers.
    const rawMagnet = row.match(/data-clipboard-text=["']([^"']+)["']/i)?.[1]
      || row.match(/href=["'](magnet:\?[^"']+)["']/i)?.[1]
      || '';
    const magnet = rawMagnet.replace(/&amp;/g, '&');
    const hash = hashOf(magnet);
    if (!hash || seen.has(hash)) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(match => cellText(match[1]));
    // La tabla publica el tamaño («7.6GB») en una celda; la fecha (`2026/10/17 23:42`) en otra,
    // o solo en la ruta de descarga `/Download/<AAAAMMDD>/<hash>.torrent`.
    const sizeCell = cells.find(cell => /^\d[\d.,]*\s*(?:[KMGT]i?B|bytes?)$/i.test(cell)) || '';
    const size = safeBytes(parseSize(sizeCell));
    const dateCell = cells.find(cell => /\d{4}\/\d{1,2}\/\d{1,2}/.test(cell)) || '';
    const downloadDay = row.match(/\/Download\/(\d{4})(\d{2})(\d{2})\//i);
    let trackers = [];
    try { trackers = sanitizeTrackers(new URL(magnet).searchParams.getAll('tr')); } catch { /* magnet sin trackers */ }
    const languages = mikanLanguageTags(name);
    seen.add(hash);
    items.push({
      source: 'Mikan',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      // Mikan no publica seeders en la búsqueda (las definiciones de Jackett/Prowlarr fijan `1`):
      // no se inventan, se deja el campo ausente.
      ...(size > 0 ? { size } : {}),
      ...(downloadDay ? { date: `${downloadDay[1]}-${downloadDay[2]}-${downloadDay[3]}` } : dateCell ? { date: dateCell } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export function mikanBases(env = process.env) {
  const configured = String(env.MIKAN_BASE_URL || '').trim();
  const candidates = [/^https:\/\//i.test(configured) ? configured : '', endpoints.mikan].filter(Boolean);
  return [...new Set(candidates.map(value => { try { return new URL(value).origin; } catch { return ''; } }).filter(Boolean))];
}

export async function queryMikan(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  // Los índices de anime titulan «Obra - 02» o «【Grupo】Título [29-38]»: sin `SxxEyy` en la consulta.
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = mikanBases(env);
  if (!base) return [];
  const html = await text(fetcher, urlWith(`${base}/Home/Search`, { searchstr: search }), 'text/html, */*;q=0.8', 9000, { 'User-Agent': USER_AGENT }, MAX_PAGE_BYTES);
  if (isAntiBotChallenge(html)) throw new SyntaxError('Página de Mikan bloqueada');
  const rows = parseMikanSearchHtml(html);
  // La tabla de resultados siempre existe; sin filas y sin marca de búsqueda es un esquema roto.
  if (!rows.length && !/搜索结果|Search Results|没有找到|無結果|搜尋結果/i.test(html)) throw new SyntaxError('Página de búsqueda no reconocida');
  checkCancellation();
  // `filterAnimeItems` valida título, alias «/», secuelas, temporada («第N季») y episodio, y marca
  // como verificado lo que supera la validación de anime.
  return filterAnimeItems(rows, { type, meta, season, episode });
}
