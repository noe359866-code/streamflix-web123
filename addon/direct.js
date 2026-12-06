import { isIP } from 'node:net';
// Best-effort extraction of explicitly exposed media URLs; no remote scripts are executed.
const MAX_HTML = 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; TorrentPro/1.0)';
function safeUrl(raw, hosts) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? u : null;
  } catch { return null; }
}
async function readPage(fetcher, url, referer) {
  const response = await fetcher(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json', Referer: referer }, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_HTML) throw Error('Respuesta demasiado grande');
  const reader = response.body?.getReader();
  if (!reader) return '';
  let size = 0; const parts = [];
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_HTML) throw Error('Respuesta demasiado grande'); parts.push(value); }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(parts.map(p => Buffer.from(p))).toString('utf8');
}
// Decodes the common Dean Edwards packer format without evaluating remote JS.
function unpack(html) {
  const blocks = [];
  const pattern = /eval\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)\s*\{[\s\S]{0,2048}?\}\s*\(\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")\s*,\s*(\d{1,2})\s*,\s*(\d{1,4})\s*,\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")\s*\.split\(\s*['"]\|['"]\s*\)/g;
  const literal = s => s.slice(1, -1).replace(/\\(['"\\])/g, '$1');
  for (const m of html.matchAll(pattern)) {
    if (blocks.length >= 4) break;
    const radix = Number(m[2]), count = Number(m[3]), payload = literal(m[1]);
    if (radix < 2 || radix > 62 || count > 4096 || count * payload.length > 8 * 1024 * 1024) continue;
    const dictionary = literal(m[4]).split('|');
    const encode = n => { let out = ''; do { const d = n % radix; out = (d < 36 ? d.toString(36) : String.fromCharCode(d + 29)) + out; n = Math.floor(n / radix); } while (n); return out; };
    const replacements = new Map();
    for (let i = 0; i < count; i++) if (dictionary[i]) replacements.set(encode(i), dictionary[i]);
    blocks.push(payload.replace(/\b[\da-zA-Z]+\b/g, token => replacements.get(token) || token));
  }
  return blocks;
}
// Decode only URL-relevant escapes; never execute the page's JavaScript.
function decodeUrlText(text) {
  return text.replace(/\\u0026/gi, '&').replace(/\\u002f/gi, '/').replace(/\\u003a/gi, ':')
    .replace(/\\x26/gi, '&').replace(/\\x2f/gi, '/').replace(/\\x3a/gi, ':')
    .replace(/\\\//g, '/').replace(/&amp;|&#0*38;|&#x0*26;/gi, '&');
}
function mediaIn(html, base) {
  const text = decodeUrlText([html, ...unpack(html)].join('\n'));
  // Only quoted relative URLs are resolved: arbitrary text is not a media path.
  const absolute = text.match(/https?:\/\/[^\s"'\\<>]+\.(?:m3u8|mp4)(?:\?[^\s"'\\<>#]*)?/gi) || [];
  const relative = [...text.matchAll(/["']((?:\/\/|\/|\.\.?\/)[^\s"'\\<>]+\.(?:m3u8|mp4)(?:\?[^\s"'\\<>#]*)?)["']/gi)].map(m => m[1]);
  const result = [];
  for (const raw of [...absolute, ...relative]) {
    try {
      const u = new URL(raw, base);
      // Never return credentials or direct local/IP targets to clients.
      if (u.protocol !== 'https:' || u.username || u.password || u.port || isIP(u.hostname.replace(/^\[|\]$/g, '')) ||
          u.hostname === 'localhost' || u.hostname.endsWith('.localhost') || u.hostname.endsWith('.local') ||
          !/\.(m3u8|mp4)$/i.test(u.pathname)) continue;
      if (!result.includes(u.href)) result.push(u.href);
      if (result.length === 10) break;
    } catch {}
  }
  return result;
}
function frameUrls(html, base, allowedHost) {
  const found = [];
  for (const match of html.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) found.push(match[1]);
  const match = /<script\b[^>]*\bid\s*=\s*["']data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (match) { try { const data = JSON.parse(match[1]); for (const embed of data.embeds || []) if (typeof embed.url === 'string') found.push(embed.url); } catch {} }
  const hosts = ['vimeos.net', 'vimeus.net', new URL(allowedHost).hostname];
  const safe = [];
  for (const raw of found) {
    try {
      const url = new URL(decodeUrlText(raw), base).href;
      if (safeUrl(url, hosts) && !safe.includes(url)) safe.push(url);
      if (safe.length === 5) break;
    } catch {}
  }
  return safe;
}
async function extract(fetcher, pageUrl, allowedHost) {
  const html = await readPage(fetcher, pageUrl, `${allowedHost}/`);
  const urls = mediaIn(html, pageUrl).map(url => ({ url, referer: `${allowedHost}/` }));
  const settled = await Promise.allSettled(frameUrls(html, pageUrl, allowedHost).map(async frame => {
    const content = await readPage(fetcher, frame, `${allowedHost}/`);
    return mediaIn(content, frame).map(url => ({ url, referer: `${new URL(frame).origin}/` }));
  }));
  for (const item of settled) if (item.status === 'fulfilled') urls.push(...item.value);
  return urls;
}
export async function getDirectStreams(type, imdb, season, episode, config, fetcher = fetch, env = process.env) {
  if (!config.direct || !config.direct.length) return [];
  const jobs = [];
  if (config.direct.includes('vimeus') && env.VIMEUS_VIEW_KEY) {
    const u = new URL(`https://vimeus.net/e/${type === 'movie' ? 'movie' : 'serie'}`);
    u.searchParams.set('imdb', imdb); u.searchParams.set('view_key', env.VIMEUS_VIEW_KEY);
    if (type === 'series') { u.searchParams.set('se', season); u.searchParams.set('ep', episode); }
    jobs.push(extract(fetcher, u.href, u.origin));
  }
  if (config.direct.includes('videoapp') && env.TMDB_API_KEY) {
    jobs.push((async () => {
      const u = new URL(`https://api.themoviedb.org/3/find/${imdb}`);
      u.searchParams.set('external_source', 'imdb_id'); u.searchParams.set('api_key', env.TMDB_API_KEY);
      const res = await fetcher(u.href, { signal: AbortSignal.timeout(6000), redirect: 'error' });
      if (!res.ok) return [];
      const data = await res.json();
      const id = (type === 'movie' ? data.movie_results : data.tv_results)?.[0]?.id;
      if (!Number.isSafeInteger(id) || id <= 0) return [];
      const path = type === 'movie' ? `movie/${id}` : `tv/${id}/${season}/${episode}`;
      return extract(fetcher, `https://videoapp.zip/e/${path}`, 'https://videoapp.zip');
    })());
  }
  const settled = await Promise.allSettled(jobs);
  const seen = new Set();
  return settled.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(item => {
    const format = /\.m3u8$/i.test(new URL(item.url).pathname) ? 'hls' : 'mp4';
    if (!config.formats.includes(format) || seen.has(item.url)) return false;
    seen.add(item.url); return true;
  }).map(({ url, referer }) => ({ name: 'Torrent Pro', title: `Vídeo directo · ${/\.m3u8$/i.test(new URL(url).pathname) ? 'HLS' : 'MP4'}\nIdioma y calidad desconocidos`, url, behaviorHints: { proxyHeaders: { request: { Referer: referer } } } }));
}
