// Sonda temporal: inspecciona cómo sirve el vídeo spinoff.link (SPA).
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? `?[${[...u.searchParams.keys()].join(',')}]` : ''}`;
  } catch { return String(url).slice(0, 120); }
}
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const requests = new Set();
const media = new Set();
const json = new Set();
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('request', request => {
    const url = request.url();
    if (/\.(m3u8|mp4)(\?|$)/i.test(url)) media.add(redact(url));
    if (requests.size < 60 && !/^data:|\.(png|jpe?g|webp|svg|gif|woff2?|ico|css)(\?|$)/i.test(url)) {
      requests.add(`${request.resourceType()} ${redact(url)}`);
    }
  });
  page.on('response', async response => {
    const type = (response.headers()['content-type'] || '').toLowerCase();
    if (!type.includes('json') || json.size >= 15) return;
    try {
      const data = JSON.parse(await response.text());
      const shape = Array.isArray(data) ? `array(${data.length})` : Object.keys(data).slice(0, 10).join(',');
      json.add(`${redact(response.url())} {${shape}}`);
    } catch {
      json.add(`${redact(response.url())} (json no parseable)`);
    }
  });

  await page.goto('https://spinoff.link/pelis/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(12000);
  say('Inicio', `${await page.title()} | ${page.url()}`);
  say('Texto', (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 320));

  for (const text of ['Más tarde', 'Volver', 'Ahora no', 'Cerrar']) {
    try {
      const element = page.getByText(text, { exact: false }).first();
      if (await element.count()) { await element.click({ timeout: 2500 }); await sleep(1200); say('Clic modal', text); }
    } catch {}
  }

  const dom = await page.evaluate(() => ({
    iframes: [...document.querySelectorAll('iframe')].map(frame => frame.src),
    videos: [...document.querySelectorAll('video')].map(video => ({ src: video.src, current: video.currentSrc, ready: video.readyState })),
    scripts: [...document.scripts].map(script => script.src).filter(Boolean).slice(0, 12),
    links: [...document.querySelectorAll('a[href]')].map(link => link.getAttribute('href')).filter(href => href && href.includes('#')).slice(0, 15),
    storage: Object.keys(localStorage).slice(0, 10),
    html: document.documentElement.outerHTML.length,
    mediaInDom: (document.documentElement.outerHTML.match(/https?:[^"'\\ ]+\.(?:m3u8|mp4)[^"'\\ ]*/g) || []).slice(0, 5).map(url => url.split('?')[0])
  }));
  say('DOM', JSON.stringify(dom).slice(0, 800));

  try {
    const poster = page.locator('a[href*="#/"] img, .poster img, img[src*="image.tmdb.org"]').first();
    if (await poster.count()) {
      await poster.click({ timeout: 3500 });
      await sleep(9000);
      say('Tras póster', `${page.url()} | frames=${page.frames().map(frame => redact(frame.url())).join(' | ')}`);
    } else {
      warn('Póster', 'No se encontró ningún póster clicable.');
    }
  } catch (error) {
    warn('Póster', `${error.name}: ${error.message}`);
  }

  for (const text of ['Reproducir', 'Play', 'Ver ahora']) {
    try {
      const element = page.getByText(text, { exact: false }).first();
      if (await element.count()) { await element.click({ timeout: 3000 }); await sleep(12000); say('Clic play', text); break; }
    } catch {}
  }
  say('Frames finales', page.frames().map(frame => redact(frame.url())).join(' | ') || '0');
  const videos = await page.evaluate(() => [...document.querySelectorAll('video')].map(video => ({
    src: (video.src || '').slice(0, 80),
    current: (video.currentSrc || '').slice(0, 80),
    ready: video.readyState
  }))).catch(() => []);
  say('Vídeos finales', JSON.stringify(videos).slice(0, 500));
  say('Peticiones', [...requests].slice(0, 24).join(' | '));
  say('Media', media.size ? [...media].join(' | ') : '0');
  say('JSON', [...json].slice(0, 10).join(' | ') || '0');
} catch (error) {
  warn('Sonda SpinFlix', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
