import { feedItems } from '../feed.js';
import { checkCancellation, isKnownNonAnimationMeta } from '../provider-support.js';
import {
  PUBLIC_TRACKERS, decodeXml, hashOf, magnetUri, parseSize, safeBytes, sanitizeTrackers,
  text, urlWith, xmlAttribute, xmlText
} from '../common.js';
import { bracketLanguageTags, mergeLanguageTags } from '../language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './support.js';
import { filterAnimeItems } from './anime.js';

// DMHY / 動漫花園 (share.dmhy.org): RSS público de anime con el magnet en
// `<enclosure url="magnet:?xt=urn:btih:…"/>`, sin necesidad de abrir fichas ni
// descargar `.torrent`. `sort_id=2` es 動畫; nunca se pide `31` (季度全集, packs
// de temporada) ni categorías de manga, música, juegos o adultos.
// El RSS no publica seeders y habitualmente tampoco bytes: no se inventa ninguno.
const USER_AGENT = 'Magnetar/1.0 (Magnetar Stremio addon)';
const ANIME_SORT_ID = '2';
const MAX_ITEMS = 60;
const MAX_TITLE = 400;
const ALLOWED_CATEGORY = /^(?:2|7|動畫|动画|anime|raw)$/i;
const BLOCKED_CATEGORY = /季度全集|漫[画畫]|音[乐樂]|遊[戏戲]|游戏|同人|日[剧劇]|特[摄攝]|裏番|里番|18|成人|hentai|jav|book|comic|music|audio|game|software/i;
const ADULT_OR_NONVIDEO = /\b(?:hentai|jav|r-?18|18禁|ost|soundtrack)\b|裏番|里番|成人向/i;
// Rangos y packs de temporada no identifican un episodio suelto verificable.
const BATCH_TITLE = /季度全集|全集|合集|打包|\b(?:complete\s+)?batch\b|(?<![\d.])\d{1,3}\s*[-~–—]\s*\d{1,3}(?![\d.])/i;

export function dmhyLanguageTags(name) {
  const value = String(name || '');
  // CHT/CHS/简繁/BIG5/GB/内封 describen subtítulos chinos (normalmente sobre audio
  // japonés), NO doblaje: se anotan como subtítulo para que no filtren como audio chino.
  const chineseSubs = /\[(?:cht|chs)(?:\s*(?:&|\/|\+)\s*(?:cht|chs))?\]|简[体體]|繁[体體]|简繁|繁簡|[内內]封|big5|\bgb\b|中字|[汉漢]化/i.test(value);
  const chineseAudio = /国[语語配音]|國[语語配音]|中配|粤配|粵配|普通[话話]|\bchinese\s+(?:audio|dub(?:bed)?)\b/i.test(value);
  const japaneseAudio = /\b(?:japanese\s+audio|jp\s+audio)\b|日音/i.test(value);
  return mergeLanguageTags(
    chineseAudio ? '[Chinese]' : '',
    japaneseAudio ? '[Japanese]' : '',
    chineseSubs && !chineseAudio ? '[Sub Chinese]' : '',
    bracketLanguageTags(value)
  );
}

function enclosureOf(block) {
  for (const [, attrs] of String(block).matchAll(/<(?:[\w.-]+:)?enclosure\b([^>]*)\/?\s*>/gi)) {
    const url = xmlAttribute(attrs, 'url');
    if (/^magnet:\?/i.test(url)) return { url, length: safeBytes(xmlAttribute(attrs, 'length')) };
  }
  return null;
}

export function parseDmhyRss(xml) {
  const items = [];
  const seen = new Set();
  for (const block of feedItems(xml)) {
    const category = decodeXml(xmlText(block, 'category')).trim();
    if (category && (!ALLOWED_CATEGORY.test(category) || BLOCKED_CATEGORY.test(category))) continue;
    const name = decodeXml(xmlText(block, 'title')).replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_TITLE || ADULT_OR_NONVIDEO.test(name)) continue;
    const enclosure = enclosureOf(block);
    const rawMagnet = (enclosure?.url || decodeXml(block.match(/magnet:\?[^\s"'<>)\]]+/i)?.[0] || '')).trim();
    const hash = hashOf(rawMagnet);
    if (!hash || seen.has(hash)) continue;
    // No conviene heredar un `dn` recortado o con entidades del feed: el título validado es `name`.
    // Sin `length` en `<enclosure>`, muchos aportes declaran MediaInfo «File size : 412 MiB» en la descripción.
    const mediaInfoSize = xmlText(block, 'description').match(/File\s+size\s*:\s*([\d.,]+\s*[KMGT]i?B)\b/i)?.[1] || '';
    const size = enclosure?.length || parseSize(xmlText(block, 'size')) || parseSize(mediaInfoSize);
    const languages = dmhyLanguageTags(name);
    seen.add(hash);
    items.push({
      source: 'DMHY',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export function dmhyBases(env = process.env) {
  return httpsMirrorUrls(env.DMHY_BASE_URL, [endpoints.dmhy]);
}

export async function queryDmhy(fetcher, type, meta, season, episode, query, env = process.env) {
  if (!meta || isKnownNonAnimationMeta(meta)) return [];
  const search = String(query || meta?.name || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!search) return [];
  const [base] = dmhyBases(env);
  if (!base) return [];
  const url = urlWith(`${base}/topics/rss/rss.xml`, { keyword: search, sort_id: ANIME_SORT_ID, team_id: '0', order: 'date-desc' });
  const body = await text(fetcher, url, 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8', 8000, { 'User-Agent': USER_AGENT });
  if (isAntiBotChallenge(body) || !/<rss\b[\s>]/i.test(body) || !/<\/rss\s*>/i.test(body) || !/<channel\b[\s>]/i.test(body)) {
    throw new SyntaxError('Respuesta DMHY inválida');
  }
  checkCancellation();
  const candidates = parseDmhyRss(body).filter(item => type !== 'series' || !BATCH_TITLE.test(item.name));
  // `filterAnimeItems` comprueba título/alias «/», secuelas («Obra 2», «II»),
  // temporada (incluida «第N季») y episodio, y marca como verificado lo validado.
  return filterAnimeItems(candidates, { type, meta, season, episode });
}
