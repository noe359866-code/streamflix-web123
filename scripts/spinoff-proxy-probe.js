// Sonda temporal: comprueba si /streamproxy del worker de SpinFlix sirve HLS
// (control público) y si puede con un manifiesto firmado de Vimeos.
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROXY = 'https://lamoviebot.tvymas.workers.dev/streamproxy';
const CONTROL = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const EMBED = 'https://vimeos.net/embed-ehq3gk972hx0.html';
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function probe(label, url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const body = await response.text();
    say(label, `HTTP ${response.status}, ${response.headers.get('content-type') || 'sin tipo'}, ${body.length} chars, extm3u=${body.startsWith('#EXTM3U')}`);
    return body;
  } catch (error) {
    warn(label, `${error.name}: ${error.message}`);
    return '';
  }
}
function proxyUrl(url, referer) {
  return `${PROXY}?url=${encodeURIComponent(url)}${referer ? `&ref=${encodeURIComponent(referer)}` : ''}`;
}

await probe('Control público', proxyUrl(CONTROL, ''));

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  let master = '';
  page.on('request', request => {
    if (!master && /master\.m3u8(\?|$)/i.test(request.url())) master = request.url();
  });
  await page.goto(EMBED, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(10000);
  for (const selector of ['video', '.vjs-big-play-button', 'button[aria-label*="play" i]']) {
    try {
      const element = page.locator(selector).first();
      if (await element.count()) { await element.click({ timeout: 4000, force: true }); break; }
    } catch {}
  }
  await sleep(12000);
  if (!master) throw new Error('No se capturó master.m3u8 del embed');

  say('Manifiesto original', `${new URL(master).origin}${new URL(master).pathname} claves=${[...new URL(master).searchParams.keys()].join(',')}`);
  const body = await probe('Proxy con manifiesto', proxyUrl(master, EMBED));
  const bodyNoRef = await probe('Proxy sin ref', proxyUrl(master, ''));
  const manifest = body.startsWith('#EXTM3U') ? body : bodyNoRef.startsWith('#EXTM3U') ? bodyNoRef : '';
  if (manifest) {
    const lines = manifest.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    say('Primera URI', lines[0]?.slice(0, 140) || '(vacío)');
    const uri = lines[0] ? new URL(lines[0], `${PROXY}?url=${encodeURIComponent(master)}`).href : '';
    if (uri && uri.startsWith('http')) await probe('Primer segmento/variante', uri);
  } else {
    warn('Manifiesto vía proxy', 'El proxy no devolvió un manifiesto HLS.');
  }
} catch (error) {
  warn('Sonda proxy', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
