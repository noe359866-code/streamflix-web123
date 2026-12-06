// Sonda temporal: carga VideoAPI en Chromium y registra si el reproductor
// pide algún manifiesto HLS o MP4. No descarga ni reproduce el vídeo.
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? '?[...]' : ''}`;
  } catch { return String(url).slice(0, 140); }
}
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}

const media = new Set();
const responses = new Set();
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('request', request => {
    const url = request.url();
    if (/\.(m3u8|mp4)(\?|$)/i.test(url)) media.add(url);
  });
  page.on('response', response => {
    const type = (response.headers()['content-type'] || '').toLowerCase();
    const url = response.url();
    if (type.includes('mpegurl') || type.includes('video/') || /\.(m3u8|mp4|ts|m4s)(\?|$)/i.test(url)) {
      responses.add(`${response.status()} ${type || 'sin tipo'} ${redact(url)}`);
    }
  });

  await page.goto('https://videoapi.la/e/movie/550', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(12000);
  say('Frames', page.frames().map(frame => redact(frame.url())).join(' | ') || '0');

  const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  say('Texto visible', text.slice(0, 320) || '(vacío)');

  for (const selector of ['video', 'button[aria-label*="play" i]', '.vjs-big-play-button', '.play']) {
    try {
      const element = page.locator(selector).first();
      if (await element.count()) {
        await element.click({ timeout: 4000, force: true });
        say('Clic', selector);
        break;
      }
    } catch {}
  }
  await page.waitForTimeout(12000);

  const collect = async frame => frame.evaluate(() => [...document.querySelectorAll('video')].map(video => ({
    src: video.currentSrc || video.src || '',
    ready: video.readyState,
    paused: video.paused,
    error: video.error?.code ?? null
  })));
  for (const frame of page.frames()) {
    try {
      const videos = await collect(frame);
      if (videos.length) say('Vídeos', `${redact(frame.url())}: ${JSON.stringify(videos).slice(0, 500)}`);
    } catch {}
  }

  say('Peticiones media', media.size ? [...media].slice(0, 8).map(redact).join(' | ') : '0');
  say('Respuestas media', responses.size ? [...responses].slice(0, 8).join(' | ') : '0');
} catch (error) {
  warn('Navegador', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
