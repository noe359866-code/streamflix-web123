/**
 * Comprueba la identidad real de una instancia desplegada (Netlify o
 * Cloudflare Workers): versión, SHA, metadata estática y portada.
 *
 *   node scripts/live-version.js https://www.torrent-pro.top
 *   node scripts/live-version.js --expect-commit SHA URL
 *
 * Códigos: 0 = versión, SHA, metadata estático y portada coinciden; 10 = la
 * instancia responde pero está atrasada o no acredita el contenido; 20 = no se
 * pudo conocer el estado (URL ausente o error de red). No reintenta deploys.
 */
import { WEB_VERSION } from '../addon/web-version.js';
import { normalizeDeployRevision, sameDeployRevision } from '../addon/deploy-info.js';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const optionValue = name => {
  const index = args.indexOf(name);
  if (index === -1) return '';
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : '';
};
const expected = optionValue('--expect') || WEB_VERSION;
const rawExpectedRevision = optionValue('--expect-commit') || String(process.env.EXPECTED_COMMIT || '').trim();
const expectedRevision = normalizeDeployRevision(rawExpectedRevision);
const optionValues = new Set([optionValue('--expect'), optionValue('--expect-commit')]);
const explicitUrl = args.find(arg => !arg.startsWith('--') && !optionValues.has(arg)) || '';
const origin = explicitUrl || String(process.env.NETLIFY_URL || process.env.CLOUDFLARE_WORKER_URL || process.env.WEB_URL || '').trim();
const log = message => { if (!quiet) console.log(message); };
const finish = (code, message) => {
  if (message) console.log(message);
  process.exit(code);
};

if (rawExpectedRevision && !expectedRevision) finish(20, 'EXPECTED_COMMIT debe ser un SHA hexadecimal de 7 a 40 caracteres');
if (!origin) finish(20, 'sin URL: pasa la URL del despliegue o define NETLIFY_URL/CLOUDFLARE_WORKER_URL/WEB_URL');

class ResponseError extends Error {
  constructor(message, publicResponse = true) {
    super(message);
    this.publicResponse = publicResponse;
  }
}

async function request(pathname, accept = '*/*') {
  let response;
  try {
    const url = new URL(pathname, origin);
    url.searchParams.set('_', String(Date.now()));
    response = await fetch(url, {
      headers: { accept, 'cache-control': 'no-cache', pragma: 'no-cache' },
      signal: AbortSignal.timeout(10_000)
    });
  } catch (error) {
    throw new ResponseError(`no se pudo leer ${pathname} en ${origin}: ${error?.cause?.code || error?.name || 'error'}`, false);
  }
  const body = await response.text();
  if (!response.ok) throw new ResponseError(`${pathname} respondió HTTP ${response.status}`);
  return { response, body };
}

async function json(pathname) {
  const { body } = await request(pathname, 'application/json');
  try {
    return JSON.parse(body);
  } catch {
    throw new ResponseError(`${pathname} no devolvió JSON válido`);
  }
}

try {
  const health = await json('/health');
  if (health?.ok !== true) throw new ResponseError('/health respondió sin {"ok":true}');
  const liveVersion = String(health.version || '');
  if (!liveVersion) throw new ResponseError('/health no informa de versión');
  let liveRevision = normalizeDeployRevision(health.revision) || normalizeDeployRevision(health.commit);
  if (expectedRevision && !liveRevision) {
    const status = await json('/api/status');
    liveRevision = normalizeDeployRevision(status.revision) || normalizeDeployRevision(status.commit);
  }

  let staticRevision = '';
  let homeRevision = '';
  if (expectedRevision) {
    const metadata = await json('/deploy-revision.json');
    if (metadata?.ok !== true) throw new ResponseError('/deploy-revision.json no acredita un despliegue válido');
    staticRevision = normalizeDeployRevision(metadata.revision) || normalizeDeployRevision(metadata.commit);
    const { body: home } = await request('/', 'text/html');
    const marker = home.match(/<meta\s+name=["']magnetar-deploy-revision["']\s+content=["']([a-f0-9]{7,40})["'][^>]*>/i);
    homeRevision = normalizeDeployRevision(marker?.[1]);
    if (!home.includes('id="ts-form"') || !home.includes('Filtro de idioma fijo y estricto')) {
      throw new ResponseError('la portada no contiene el buscador web-only esperado');
    }
    if (/baby-beamup\.club/i.test(home)) {
      throw new ResponseError('la portada conserva URLs del antiguo host Beamup');
    }
    const socialImage = new URL('/images/torrent-pro-og.png', origin).href;
    const expectedSocialTags = [
      `<meta property="og:url" content="${new URL('/', origin).href}">`,
      `<meta property="og:image" content="${socialImage}">`,
      `<meta name="twitter:image" content="${socialImage}">`
    ];
    if (expectedSocialTags.some(tag => !home.includes(tag))) {
      throw new ResponseError(`la portada no publica Open Graph/Twitter con el origen ${origin}`);
    }
  }

  const sameVersion = liveVersion === expected;
  const sameRevision = !expectedRevision || sameDeployRevision(liveRevision, expectedRevision);
  const sameStatic = !expectedRevision || sameDeployRevision(staticRevision, expectedRevision);
  const sameHome = !expectedRevision || sameDeployRevision(homeRevision, expectedRevision);
  const same = sameVersion && sameRevision && sameStatic && sameHome;
  const revisionLabel = liveRevision || 'desconocido';
  log(`en vivo=${liveVersion} commit=${revisionLabel} estática=${staticRevision || '—'} portada=${homeRevision || '—'} esperada=${expected}${expectedRevision ? ` commit=${expectedRevision}` : ''} behind=${same ? 'no' : 'sí'} (${origin})`);
  finish(same ? 0 : 10, same ? '' : 'La instancia no acredita la versión, el SHA y el contenido esperados.');
} catch (error) {
  if (error instanceof ResponseError) finish(error.publicResponse ? 10 : 20, error.message);
  finish(20, `no se pudo comprobar ${origin}: ${error?.message || error}`);
}
