// Sonda temporal: comprueba si VideoAPI necesita cookies de sesión y si el
// parámetro cf= del iframe de vimeos.net devuelve una cáscara sin vídeo.
// No descarga ni reproduce contenido; solo lee HTML y cuenta URLs visibles.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const jar = new Map();

function absorb(response) {
  const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  for (const raw of list) {
    const pair = raw.split(';')[0];
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return list.length;
}
function cookieHeader() {
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}
async function get(url, extra = {}) {
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    ...(jar.size ? { Cookie: cookieHeader() } : {}),
    ...extra
  };
  const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const cookies = absorb(response);
  const body = await response.text();
  return { status: response.status, finalUrl: response.url, body, cookies };
}
function flags(body) {
  return {
    len: body.length,
    title: (body.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.trim().slice(0, 60) || '',
    media: (body.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)/gi) || []).length,
    ext: (body.match(/\.(?:m3u8|mp4)/gi) || []).length,
    iframes: (body.match(/<iframe\b/gi) || []).length,
    video: /<video\b/i.test(body),
    playerHints: /jwplayer|file\s*:|sources\s*:|hls\.js|hlsjs/i.test(body),
    packed: /eval\s*\(|atob\s*\(/i.test(body),
    dataAttrs: /data-option|data-embed|data-src/i.test(body),
    expired: /sesi[oó]n del reproductor expir[oó]|contenido no disponible/i.test(body),
    challenge: /captcha|just a moment|cf-chl-/i.test(body)
  };
}
function fmt(r) {
  const f = flags(r.body);
  return `HTTP ${r.status}, ${f.len} chars, title="${f.title}", iframes=${f.iframes}, media=${f.media}, .ext=${f.ext}, video=${f.video}, player=${f.playerHints}, packed=${f.packed}, data=${f.dataAttrs}, expirado=${f.expired}, reto=${f.challenge}`;
}
function iframeList(body, base) {
  const out = [];
  for (const m of body.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    try { out.push(new URL(m[1].replace(/&amp;/g, '&'), base).href); } catch {}
  }
  return out;
}
function redact(url) {
  try {
    const u = new URL(url);
    const keys = [...u.searchParams.keys()];
    return `${u.origin}${u.pathname}${keys.length ? `?[${keys.join(',')}]` : ''}`;
  } catch { return '(URL inválida)'; }
}
function say(title, message) {
  const clean = String(message).replace(/[\r\n]+/g, ' ').slice(0, 900);
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${clean}`);
}
function warn(title, message) {
  const clean = String(message).replace(/[\r\n]+/g, ' ').slice(0, 900);
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${clean}`);
}

try {
  const home = await get('https://videoapi.la/');
  say('Portada VideoAPI', `${fmt(home)}; cookies nuevas=${home.cookies}; jar=${jar.size}`);

  const first = await get('https://videoapi.la/e/movie/550', { Referer: 'https://videoapi.la/', Origin: 'https://videoapi.la' });
  say('Película 1', `${fmt(first)}; cookies nuevas=${first.cookies}; redirect=${first.finalUrl !== 'https://videoapi.la/e/movie/550' ? first.finalUrl : 'no'}`);

  const second = await get('https://videoapi.la/e/movie/550', { Referer: 'https://videoapi.la/', Origin: 'https://videoapi.la' });
  say('Película 2 (recarga)', `${fmt(second)}; cookies nuevas=${second.cookies}; jar=${jar.size}`);

  const frames = [...new Set([...iframeList(first.body, first.finalUrl), ...iframeList(second.body, second.finalUrl)])].slice(0, 2);
  if (!frames.length) {
    warn('Iframes', 'La página de VideoAPI no expone ningún iframe en el HTML servido.');
  }
  for (const [index, frame] of frames.entries()) {
    say(`Iframe ${index + 1}`, redact(frame));
    const withToken = await get(frame, { Referer: 'https://videoapi.la/', Origin: 'https://videoapi.la' });
    say(`Iframe ${index + 1} tal cual`, `${fmt(withToken)}; cookies nuevas=${withToken.cookies}`);

    try {
      const u = new URL(frame);
      if (u.searchParams.has('cf')) {
        u.searchParams.delete('cf');
        const without = await get(u.href, { Referer: 'https://videoapi.la/', Origin: 'https://videoapi.la' });
        say(`Iframe ${index + 1} sin cf`, `${fmt(without)}; cookies nuevas=${without.cookies}`);
      }
    } catch {}
  }
} catch (error) {
  warn('Sonda VideoAPI', `${error.name}: ${error.message}; causa=${error.cause?.code || 'sin causa'}`);
}
