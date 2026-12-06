// Sonda temporal: captura el manifiesto en el navegador y trata de repetir la
// petición inmediatamente con las mismas cabeceras para entender el 403.
import { chromium } from 'playwright';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? `?[${[...u.searchParams.keys()].join(',')}]` : ''}`;
  } catch { return String(url).slice(0, 140); }
}
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function replayHeaders(all) {
  const headers = {};
  for (const [key, value] of Object.entries(all)) {
    if (['host', 'content-length', 'connection', 'accept-encoding', 'cookie'].includes(key)) continue;
    headers[key] = value;
  }
  return headers;
}
function bodySnippet(body) {
  return body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || '(vacío)';
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] });
try {
  const context = await browser.newContext({ userAgent: UA, locale: 'es-ES', viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  let master = '';
  let replayed = false;

  page.on('request', request => {
    const url = request.url();
    if (master || !/master\.m3u8(\?|$)/i.test(url)) return;
    master = url;
    const headers = replayHeaders(request.headers());
    say('Cabeceras del manifiesto', Object.keys(headers).join(',') || '(ninguna)');
    void (async () => {
      try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
        const body = await response.text();
        say('Replay inmediato Node', `HTTP ${response.status}, ${response.headers.get('content-type') || 'sin tipo'}, ${body.length} chars, cuerpo="${bodySnippet(body)}"`);
      } catch (error) {
        warn('Replay inmediato Node', `${error.name}: ${error.message}`);
      }
      try {
        const response = await context.request.get(url, { headers, timeout: 15000 });
        const body = await response.text();
        say('Replay inmediato contexto', `HTTP ${response.status()}, ${response.headers()['content-type'] || 'sin tipo'}, ${body.length} chars, cuerpo="${bodySnippet(body)}"`);
      } catch (error) {
        warn('Replay inmediato contexto', `${error.name}: ${error.message}`);
      }
    })();
  });

  page.on('response', async response => {
    const type = (response.headers()['content-type'] || '').toLowerCase();
    if (type.includes('mpegurl')) say('Manifiesto en navegador', `HTTP ${response.status()} ${type} ${redact(response.url())}`);
    if (type.includes('json') && /videoapi\.la\/_\/r/.test(response.url())) {
      try {
        const data = JSON.parse(await response.text());
        say('Respuesta _/r', `ok=${data.ok} event=${data.event} claim=${String(data.claim || '').length} chars, claim_source=${data.claim_source}, consume=${data.consume_after_seconds}, max=${data.max_position_seconds}`);
      } catch {}
    }
  });

  page.on('request', request => {
    if (replayed || !/\.ts(\?|$)/i.test(request.url())) return;
    replayed = true;
    const headers = replayHeaders(request.headers());
    void (async () => {
      try {
        const response = await fetch(request.url(), { headers, signal: AbortSignal.timeout(15000) });
        const body = await response.text();
        say('Replay segmento', `HTTP ${response.status}, ${response.headers.get('content-type') || 'sin tipo'}, ${body.length} chars, cuerpo="${bodySnippet(body)}"`);
      } catch (error) {
        warn('Replay segmento', `${error.name}: ${error.message}`);
      }
    })();
  });

  await page.goto('https://videoapi.la/e/movie/550', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(12000);
  for (const selector of ['video', '.vjs-big-play-button', 'button[aria-label*="play" i]', '.play']) {
    try {
      const element = page.locator(selector).first();
      if (await element.count()) { await element.click({ timeout: 4000, force: true }); break; }
    } catch {}
  }
  await page.waitForTimeout(12000);

  if (master) {
    say('Manifiesto capturado', `${redact(master)} claves=${[...new URL(master).searchParams.keys()].join(',')}`);
    try {
      const fresh = await context.newPage();
      const response = await fresh.goto(master, { waitUntil: 'commit', timeout: 20000 });
      say('Manifiesto en pestaña nueva', `HTTP ${response.status()}, ${response.headers()['content-type'] || 'sin tipo'}`);
      await fresh.close();
    } catch (error) {
      warn('Manifiesto en pestaña nueva', `${error.name}: ${error.message}`);
    }
  } else {
    warn('Manifiesto', 'No se capturó master.m3u8.');
  }
} catch (error) {
  warn('Navegador', `${error.name}: ${error.message}`);
} finally {
  await browser.close();
}
