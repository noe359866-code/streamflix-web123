// Sonda temporal: busca el backend y la forma de entrega del vídeo en /pelis/.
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
const popups = [];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  await context.route('**/*', route => noise.test(route.request().url()) ? route.abort() : route.continue());
  context.on('page', popup => {
    popups.push(redact(popup.url()));
    popup.on('request', request => {
      if (/\.(m3u8|mp4)(\?|$)/i.test(request.url())) media.add(redact(request.url()));
    });
  });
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
    await page.goto('https://spinoff.link/pelis/#/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(6000);
  }
  try {
    const name = page.locator('input').first();
    if (await name.count()) await name.fill('Probe');
    const create = page.getByText('Crear perfil', { exact: false }).first();
    if (await create.count()) await create.click({ timeout: 3000 });
    await sleep(8000);
  } catch (error) {
    warn('Perfil', `${error.name}: ${error.message}`);
  }

  const cache = await page.evaluate(() => {
    const out = {};
    for (const key of Object.keys(localStorage)) {
      const raw = localStorage.getItem(key) || '';
      try {
        const data = JSON.parse(raw);
        const sample = Array.isArray(data) ? data[0] : data;
        const keys = sample && typeof sample === 'object' ? Object.keys(sample).slice(0, 18) : [];
        out[key] = `${Array.isArray(data) ? `array(${data.length})` : 'obj'} len=${raw.length} keys=${keys.join(',')}`;
      } catch { out[key] = `text(${raw.length})`; }
    }
    return out;
  });
  say('Caché', JSON.stringify(cache).slice(0, 800));

  const codeInfo = await page.evaluate(() => {
    const code = [...document.scripts].filter(script => !script.src).map(script => script.textContent).join('\n');
    const urls = [...new Set([...code.matchAll(/https?:\/\/[^\s"'`)<]+/g)].map(match => match[0]))].slice(0, 15);
    const patterns = ['/peliculas', '/series', '/animes', '/api/', 'm3u8', 'iframe', 'embed', 'reproducir', 'servidor', 'player', 'video'];
    return {
      inline: code.length,
      urls: urls.map(url => { try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return url.slice(0, 80); } }),
      found: patterns.filter(pattern => code.toLowerCase().includes(pattern))
    };
  });
  say('JS inline', JSON.stringify(codeInfo).slice(0, 800));

  const indexInfo = await page.evaluate(() => {
    const raw = localStorage.getItem('sf_cache___index') || '';
    const urls = [...new Set([...raw.matchAll(/https?:\/\/[^\s"'\\]+/g)].map(match => { try { const u = new URL(match[0]); return `${u.origin}${u.pathname}`; } catch { return match[0].slice(0, 70); } }))].slice(0, 10);
    let keys = [];
    try { const data = JSON.parse(raw); const sample = Array.isArray(data) ? data[0] : data; keys = sample && typeof sample === 'object' ? Object.keys(sample) : []; } catch {}
    return { len: raw.length, keys: keys.slice(0, 18), urls };
  });
  say('Índice', JSON.stringify(indexInfo).slice(0, 800));

  const play = page.locator('button:visible', { hasText: /reproducir/i }).first();
  if (await play.count()) {
    await play.click({ timeout: 4000 });
    say('Clic play', 'visible');
  } else {
    warn('Clic play', 'No hay botón Reproducir visible.');
  }
  await sleep(6000);
  say('Texto tras play', (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 420));
  say('URL tras play', page.url());

  for (const text of ['Servidor', 'Opción', 'Latino', 'Español', '1080p', 'Ver']) {
    try {
      const option = page.locator('button:visible', { hasText: new RegExp(text, 'i') }).first();
      if (await option.count()) { await option.click({ timeout: 2500 }); say('Clic opción', text); await sleep(8000); break; }
    } catch {}
  }

  say('Frames', page.frames().map(frame => redact(frame.url())).join(' | ') || '0');
  say('Popups', popups.join(' | ') || '0');
  const videos = await page.evaluate(() => [...document.querySelectorAll('video')].map(video => ({
    src: (video.src || '').slice(0, 90),
    current: (video.currentSrc || '').slice(0, 90),
    ready: video.readyState
  }))).catch(() => []);
  say('Vídeos', JSON.stringify(videos).slice(0, 500));
  say('Peticiones', [...requests].filter(item => !/google|gstatic|fonts|jsdelivr|cloudflare|tmdb|image\.tmdb/i.test(item)).slice(0, 24).join(' | ') || '0');
  say('Media', media.size ? [...media].join(' | ') : '0');
} catch (error) {
  warn('Sonda SpinFlix', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
