import { checkCancellation } from './provider-support.js';
import { classifyError, getRequestSignal } from './errors.js';
import { PUBLIC_TRACKERS, asciiSlug, hashOf, htmlText, magnetUri, sanitizeTrackers, text } from './common.js';
import { bracketLanguageTags, mergeLanguageTags } from './language-codes.js';
import { endpoints, httpsMirrorUrls, isAntiBotChallenge, magnetTrackerList } from './providers/support.js';
import { looseSize } from './torrentsome.js';

// 52BT: índice público de magnets que publica el infoHash directamente en el
// enlace `/hash/<40-hex>` de cada `article.resource-card` (título, categoría y
// tamaño en `div.meta`), sin abrir fichas. No publica seeders reales: no se copia
// el «1» fijo que rellenan otros scrapers y queda `undefined`.
// Su subdominio rota en `*.529075.xyz` / `*.529076.xyz`: `BT52_BASE_URL` o
// `BT52_BASE_URLS` (separadas por comas) permite actualizarlo sin desplegar código.
const USER_AGENT = 'StreamFlix/1.0 (Torrent Pro Stremio addon)';
const MAX_ITEMS = 60;
const MAX_TITLE = 300;
const MAX_BASES = 2;
// cat=1 (Film & Television), sort=2 (created), página 1, interfaz en inglés.
const VIDEO_CATEGORY = /video|film|movie|tv|television|影视|視頻|视频|电影|電影|电视|電視|剧集|劇集|动漫|動漫/i;
const NON_VIDEO_CATEGORY = /audio|music|image|photo|document|book|archive|app|software|game|other|adult|xxx|音[乐樂]|音频|音頻|图[片库]|圖片|文档|文檔|[图书書]|[压缩壓縮]|软件|軟[件體]|游戏|遊戲|其他|成人|福利/i;
const ADULT_TITLE = /\b(?:jav|hentai|r-?18|18禁|xxx)\b|成人|无码|無碼|有码|有碼|里番|裏番/i;

export function bt52LanguageTags(name) {
  const value = String(name || '');
  // Que el índice sea chino NO implica audio chino: solo se etiqueta lo declarado.
  const chineseAudio = /国[语語配音]|國[语語配音]|中配|粤配|粵配|\bchinese\s+(?:audio|dub(?:bed)?)\b/i.test(value);
  const chineseSubs = /中字|内嵌中|內嵌中|简字|簡字|繁字|[内內]封字幕/i.test(value);
  return mergeLanguageTags(
    chineseAudio ? '[Chinese]' : '',
    chineseSubs && !chineseAudio ? '[Sub Chinese]' : '',
    bracketLanguageTags(value)
  );
}

export function parse52BtHtml(html) {
  const source = String(html || '');
  const starts = [...source.matchAll(/<article\b[^>]*class=["'][^"']*\bresource-card\b[^"']*["'][^>]*>/gi)];
  const items = [];
  const seen = new Set();
  for (let i = 0; i < starts.length && items.length < MAX_ITEMS; i++) {
    const from = starts[i].index;
    const to = i + 1 < starts.length ? starts[i + 1].index : source.length;
    const card = source.slice(from, to);
    // Nunca se visita `/hash/...`: solo se extrae el BTIH de 40 hex del atributo.
    const anchor = card.match(/<a\b[^>]*href=["'](?:https?:\/\/[^/"'\s]+)?\/hash\/([a-f\d]{40})(?:[/?#][^"']*)?["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const hash = hashOf(anchor[1]);
    if (!hash || seen.has(hash)) continue;
    const inner = anchor[2];
    const category = htmlText(inner.match(/<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '').replace(/[【】\[\]]/g, '').trim();
    if (category && (NON_VIDEO_CATEGORY.test(category) || !VIDEO_CATEGORY.test(category))) continue;
    const name = htmlText(inner.replace(/<span\b[^>]*>[\s\S]*?<\/span>/gi, ' ')).replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_TITLE || ADULT_TITLE.test(name)) continue;
    const meta = card.match(/<div\b[^>]*class=["'][^"']*\bmeta\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || card;
    const sizeText = htmlText(meta).match(/(?:Size|大小|文件大小)\s*[：:]\s*(\d[\d.,]*\s*[kmgt]i?b?)/i)?.[1] || '';
    const size = looseSize(sizeText);
    const rawMagnet = card.match(/magnet:\?[^\s"'<>]+/i)?.[0]?.replace(/&amp;/g, '&') || '';
    const languages = bt52LanguageTags(name);
    seen.add(hash);
    items.push({
      source: '52BT',
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...magnetTrackerList(rawMagnet), ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(languages ? { languages } : {})
    });
  }
  return items;
}

export function bt52Bases(env = process.env) {
  const list = String(env.BT52_BASE_URLS || env.BT52_BASE_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  if (list.length) {
    const valid = [];
    for (const candidate of list) {
      for (const origin of httpsMirrorUrls(candidate, [])) if (!valid.includes(origin)) valid.push(origin);
    }
    return valid.slice(0, 3);
  }
  return httpsMirrorUrls('', endpoints.bt52).slice(0, MAX_BASES);
}

export async function query52Bt(fetcher, type, query, env = process.env) {
  // En series se busca por título: muchos hashes solo declaran «Obra S01» y el
  // episodio exacto se exige después en `matches`/`selectStreams`.
  const search = String(query || '').replace(/\bS\d{1,2}E\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const slug = asciiSlug(search, { maxLength: 90 });
  const bases = bt52Bases(env);
  if (!slug || !bases.length) return [];
  let lastError = null;
  for (const base of bases) {
    checkCancellation();
    const url = `${base}/search-${encodeURIComponent(slug)}-1-2-1.html?lang=en`;
    try {
      const body = await text(fetcher, url, 'text/html, */*;q=0.8', 8000, { 'User-Agent': USER_AGENT });
      if (isAntiBotChallenge(body) || /Internal Server Error/i.test(body.slice(0, 5000))) {
        throw new SyntaxError('52BT devolvió desafío o error interno');
      }
      const items = parse52BtHtml(body);
      // Solo una página reconocible de 52BT puede contar como vacío válido: un HTML
      // de mantenimiento, parking o JSON inesperado es un fallo y pasa al siguiente espejo.
      const recognizable = items.length > 0
        || (/52bt/i.test(body) && /(?:no\s+(?:results|resources)|nothing found|暂无|暫無|没有找到|沒有找到|resource-(?:list|grid|empty)|search-[a-z0-9%._-]+-\d+-\d+-\d+\.html)/i.test(body));
      if (!recognizable) throw new SyntaxError('Página de búsqueda 52BT no reconocida');
      checkCancellation();
      return items;
    } catch (error) {
      const kind = classifyError(error).code;
      // Sin presupuesto o cancelado no se prueba otro espejo; tampoco se sustituye un 429 por un 500.
      if (kind === 'UPSTREAM_TIMEOUT' || getRequestSignal()?.aborted) throw error;
      if (classifyError(lastError).code !== 'RATE_LIMITED' || kind === 'RATE_LIMITED') lastError = error;
    }
  }
  throw lastError || new Error('52BT no disponible');
}
