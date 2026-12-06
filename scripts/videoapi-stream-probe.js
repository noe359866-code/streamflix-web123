// Sonda temporal: captura la URL real del manifiesto desde el reproductor y
// comprueba si se puede consumir fuera de la sesión del navegador.
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? `?[${[...u.searchParams.keys()].join(',')}]` : ''}`;
  } catch { return String(url).slice(0, 140); }
}
function sameSite(url) {
  try {
    const host = new URL(url).hostname;
    return ['vimeos.net', 'videoapi.la'].some(base => host === base || host.endsWith(`.${base}`));
  } catch { return false; }
}
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function cleanManifest(text) {
  return text.replace(/(URI|https?:\/\/[^\s"']+)\?[^\s"']*/g, '$1?[...]');
}

const requests = new Set();
const jsonInfo = [];
let master = '';
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('request', request => {
    const url = request.url();
    if (!sameSite(url)) return;
    if (requests.size < 40) requests.add(`${request.resourceType()} ${redact(url)}`);
    if (/master\.m3u8(\?|$)/i.test(url)) master = url;
  });
  page.on('response', async response => {
    const type = (response.headers()['content-type'] || '').toLowerCase();
    if (!type.includes('json') || !sameSite(response.url()) || jsonInfo.length >= 10) return;
    try {
      const data = JSON.parse(await response.text());
      const shape = Array.isArray(data) ? `array(${data.length})` : Object.keys(data).slice(0, 8).join(',');
      jsonInfo.push(`${redact(response.url())} {${shape}}`);
    } catch {
      jsonInfo.push(`${redact(response.url())} (json no parseable)`);
    }
  });

  await page.goto('https://videoapi.la/e/movie/550', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(15000);
  for (const selector of ['video', '.vjs-big-play-button', 'button[aria-label*="play" i]', '.play']) {
    try {
      const element = page.locator(selector).first();
      if (await element.count()) { await element.click({ timeout: 4000, force: true }); say('Clic', selector); break; }
    } catch {}
  }
  await page.waitForTimeout(12000);

  say('Peticiones del reproductor', [...requests].slice(0, 18).join(' | ') || '0');
  say('Respuestas JSON', jsonInfo.join(' | ') || '0');
  if (!master) {
    warn('Manifiesto', 'No se capturó ningún master.m3u8.');
  } else {
    const u = new URL(master);
    say('Manifiesto', `${u.origin}${u.pathname} keys=${[...u.searchParams.keys()].join(',')} longitudes=${[...u.searchParams.values()].map(v => v.length).join(',')}`);

    for (const [label, headers] of [
      ['Manifiesto sin cabeceras', {}],
      ['Manifiesto con Referer', { Referer: 'https://vimeos.net/', Origin: 'https://vimeos.net', 'User-Agent': UA }]
    ]) {
      try {
        const response = await fetch(master, { headers, signal: AbortSignal.timeout(15000) });
        const body = await response.text();
        say(label, `HTTP ${response.status}, ${response.headers.get('content-type') || 'sin tipo'}, ${body.length} chars, variantes=${(body.match(/\.m3u8/gi) || []).length}, segmentos=${(body.match(/\.ts/gi) || []).length}`);
        if (response.ok) say(`${label} muestra`, cleanManifest(body).slice(0, 260));
      } catch (error) {
        warn(label, `${error.name}: ${error.message}`);
      }
    }

    try {
      const response = await context.request.get(master, { timeout: 15000 });
      const body = await response.text();
      say('Manifiesto con sesión del navegador', `HTTP ${response.status()}, ${response.headers()['content-type'] || 'sin tipo'}, ${body.length} chars`);
    } catch (error) {
      warn('Manifiesto con sesión', `${error.name}: ${error.message}`);
    }
  }

  const frame = page.frames().find(item => /vimeos\.net\/embed-/.test(item.url()));
  if (frame) {
    try {
      const info = await frame.evaluate(() => ({
        scripts: [...document.scripts].map(script => script.src || '(inline)'),
        inline: [...document.scripts].filter(script => !script.src).map(script => script.text.length),
        html: document.documentElement.outerHTML.length
      }));
      say('Iframe', `html=${info.html} chars, scripts=${JSON.stringify(info.scripts).slice(0, 300)}, inline=${info.inline.join('/')}`);
      for (const source of info.scripts.filter(item => item !== '(inline)').slice(0, 2)) {
        try {
          const response = await context.request.get(source, { timeout: 15000 });
          const text = await response.text();
          const hit = text.match(/[^\s"'`]{0,50}(?:m3u8|hls2|\/api\/)[^\s"'`]{0,50}/);
          say('JS del iframe', `${redact(source)} HTTP ${response.status()}, ${text.length} chars, pista=${hit ? hit[0].replace(/\?[^"'`\s]*/g, '?[...]') : 'ninguna'}`);
        } catch (error) {
          warn('JS del iframe', `${error.name}: ${error.message}`);
        }
      }
    } catch (error) {
      warn('Iframe', `${error.name}: ${error.message}`);
    }
  }
} catch (error) {
  warn('Navegador', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
