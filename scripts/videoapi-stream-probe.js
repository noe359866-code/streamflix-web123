// Sonda temporal: mide la vida del token del manifiesto y qué cabeceras exige.
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? `?[${[...u.searchParams.keys()].join(',')}]` : ''}`;
  } catch { return String(url).slice(0, 120); }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function probe(label, url, headers) {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const body = await response.text();
    const kind = body.startsWith('#EXTM3U') ? 'EXTM3U' : body.slice(0, 40).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    say(label, `HTTP ${response.status}, ${response.headers.get('content-type') || 'sin tipo'}, ${body.length} chars, ${kind}`);
    return response.status;
  } catch (error) {
    warn(label, `${error.name}: ${error.message}`);
    return 0;
  }
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  let master = '';
  let headers = {};
  let segment = '';
  let segmentHeaders = {};

  page.on('request', request => {
    const url = request.url();
    if (!master && /master\.m3u8(\?|$)/i.test(url)) {
      master = url;
      headers = { ...request.headers() };
      say('Token capturado', `x-xvs-playback=${String(headers['x-xvs-playback'] || '').length} chars; otras=${Object.keys(headers).filter(k => k.startsWith('x-')).join(',') || 'ninguna'}`);
    }
    if (!segment && /\.ts(\?|$)/i.test(url)) {
      segment = url;
      segmentHeaders = { ...request.headers() };
    }
  });

  await page.goto('https://videoapi.la/e/movie/550', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(12000);
  for (const selector of ['video', '.vjs-big-play-button', 'button[aria-label*="play" i]', '.play']) {
    try {
      const element = page.locator(selector).first();
      if (await element.count()) { await element.click({ timeout: 4000, force: true }); break; }
    } catch {}
  }
  await page.waitForTimeout(8000);

  if (!master) throw new Error('No se capturó master.m3u8');

  const withoutGuard = { ...headers };
  delete withoutGuard['x-xvs-playback'];
  const onlyGuard = { 'user-agent': headers['user-agent'] || UA, 'x-xvs-playback': headers['x-xvs-playback'] };

  say('URL', redact(master));
  await probe('t+0 con guard', master, headers);
  await probe('t+0 sin guard', master, withoutGuard);
  await probe('t+0 solo guard', master, onlyGuard);
  await wait(25000);
  await probe('t+25 con guard', master, headers);
  await wait(35000);
  await probe('t+60 con guard', master, headers);
  if (segment) await probe('t+60 segmento con guard', segment, segmentHeaders);
} catch (error) {
  warn('Sonda', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
