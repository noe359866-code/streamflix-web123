// Sonda temporal: inspecciona cómo sirve el vídeo la sección /pelis/ de spinoff.link.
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
const noise = /disable-devtool|googlesyndication|doubleclick|adtrafficquality|cloudflareinsights|google-analytics|googletagmanager/i;

const requests = new Set();
const media = new Set();
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  await context.route('**/*', route => noise.test(route.request().url()) ? route.abort() : route.continue());
  const page = await context.newPage();
  page.on('request', request => {
    const url = request.url();
    if (noise.test(url)) return;
    if (/\.(m3u8|mp4)(\?|$)/i.test(url)) media.add(redact(url));
    if (requests.size < 50) requests.add(`${request.resourceType()} ${redact(url)}`);
  });

  await page.goto('https://spinoff.link/pelis/#/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(6000);
  if (!page.url().includes('/pelis')) {
    say('Redirección', `${page.url()} → volviendo a /pelis/`);
    await page.goto('https://spinoff.link/pelis/#/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(6000);
  }
  say('Entrada', `${await page.title()} | ${page.url()}`);
  say('Texto entrada', (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 260));

  try {
    const name = page.locator('input').first();
    if (await name.count()) { await name.fill('Probe'); }
    const create = page.getByText('Crear perfil', { exact: false }).first();
    if (await create.count()) { await create.click({ timeout: 3000 }); say('Clic', 'Crear perfil'); }
    await sleep(8000);
  } catch (error) {
    warn('Perfil', `${error.name}: ${error.message}`);
  }

  say('Tras perfil', `${await page.title()} | ${page.url()}`);
  say('Texto tras perfil', (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300));

  const info = await page.evaluate(() => ({
    scripts: [...document.scripts].map(script => script.src).filter(Boolean).slice(0, 20),
    links: [...document.querySelectorAll('a[href]')].map(link => link.getAttribute('href')).filter(href => href && href.includes('#')).slice(0, 12),
    storage: Object.keys(localStorage).slice(0, 10),
    iframes: [...document.querySelectorAll('iframe')].map(frame => frame.src.slice(0, 120)).slice(0, 5),
    images: [...document.querySelectorAll('img[src*="image.tmdb.org"]')].slice(0, 3).map(image => image.src)
  }));
  say('Info', JSON.stringify(info).slice(0, 800));

  try {
    const poster = page.locator('img[src*="image.tmdb.org"]').first();
    if (await poster.count()) {
      await poster.click({ timeout: 3500 });
      await sleep(9000);
      say('Tras póster', `${page.url()} | texto=${(await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    } else {
      warn('Póster', 'No hay imágenes de TMDB clicables.');
    }
  } catch (error) {
    warn('Póster', `${error.name}: ${error.message}`);
  }

  for (const text of ['Reproducir', 'Ver ahora', 'Play']) {
    try {
      const element = page.getByText(text, { exact: false }).first();
      if (await element.count()) { await element.click({ timeout: 3000 }); say('Clic play', text); await sleep(15000); break; }
    } catch {}
  }

  say('Frames', page.frames().map(frame => redact(frame.url())).join(' | ') || '0');
  const videos = await page.evaluate(() => [...document.querySelectorAll('video')].map(video => ({
    src: (video.src || '').slice(0, 90),
    current: (video.currentSrc || '').slice(0, 90),
    ready: video.readyState
  }))).catch(() => []);
  say('Vídeos', JSON.stringify(videos).slice(0, 500));
  say('Peticiones', [...requests].slice(0, 26).join(' | '));
  say('Media', media.size ? [...media].join(' | ') : '0');
} catch (error) {
  warn('Sonda SpinFlix', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
