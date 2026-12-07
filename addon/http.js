import { manifest, getStreams, parseConfig } from './index.js';
import { DEFAULT_REGION, getPlatformCatalog, platformCatalogs } from './platforms.js';
import { cinemetaCatalogs, getCinemetaCatalog, isCinemetaCatalog } from './catalog.js';

const UPSTREAM = 'https://v3-cinemeta.strem.io';
const API_MOUNT_PATHS = new Set(['/api/index', '/api/index.js']);

function firstHeader(value) {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value.split(',')[0].trim() : '';
}

function readRewrittenPath(url) {
  const search = url.search;
  if (search.length > 1) {
    for (const part of search.slice(1).split('&')) {
      const eq = part.indexOf('=');
      const key = eq === -1 ? part : part.slice(0, eq);
      if (key === '__path') {
        const value = eq === -1 ? '' : part.slice(eq + 1);
        try {
          return decodeURIComponent(value);
        } catch {
          return url.searchParams.get('__path');
        }
      }
    }
  }
  return null;
}

export function resolveRequestUrl(req) {
  const forwardedProtocol = firstHeader(req.headers?.['x-forwarded-proto']).toLowerCase();
  const protocol = forwardedProtocol === 'https' ? 'https:' : 'http:';
  const rawHost = firstHeader(req.headers?.['x-forwarded-host']) || firstHeader(req.headers?.host) || 'localhost';
  let url;
  try {
    url = new URL(req.url || '/', `${protocol}//${rawHost}`);
  } catch {
    url = new URL(req.url || '/', `${protocol}//localhost`);
  }

  // En Vercel, las reglas de `rewrites` envían las rutas dinámicas a `/api/index`
  // pasando la ruta original en `__path`, ya que la plataforma puede entregar la ruta de destino.
  if (API_MOUNT_PATHS.has(url.pathname)) {
    const rewritten = readRewrittenPath(url);
    if (rewritten && rewritten.startsWith('/') && !rewritten.startsWith('//') && !/[\\\r\n]/.test(rewritten)) {
      const safePath = rewritten.replace(/\?/g, '%3F').replace(/#/g, '%23');
      try {
        const target = new URL(safePath, url.origin);
        if (target.origin === url.origin) {
          for (const [key, value] of url.searchParams.entries()) {
            if (key === '__path') continue;
            target.searchParams.append(key, value);
          }
          return target;
        }
      } catch {
        // Deja `/api/index` sin modificar para responder 404 de forma segura.
      }
    }
  }

  return url;
}

export async function handleApiRequest(req, res, fetcher = fetch) {
  const url = resolveRequestUrl(req);
  const method = req.method || 'GET';

  // Stremio pide las páginas siguientes como `.../id/skip=20.json` y añade el extra también en
  // `?skip=20`; la ruta tiene que aceptar las dos formas o «Ver todo» se queda en 20 títulos.
  const catalogRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?catalog\/(movie|series)\/([^/]+?)(?:\/skip=(\d+))?\.json$/);
  if (catalogRoute) {
    const [, token, type, catalogId, pathSkip] = catalogRoute;
    const config = token ? parseConfig(token) : undefined;
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': 'public, max-age=900'
    };
    if (method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, headers); res.end(); return true; }
    if (token && !config) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Configuración inválida' }));
      return true;
    }
    const skip = Number(pathSkip ?? url.searchParams.get('skip') ?? 0);
    const match = catalogId.match(/^watch_(movie|series)_(\d+)$/);
    let metas = [];
    try {
      // Las listas propias (CinemaMeta) no necesitan credenciales y responden siempre.
      metas = isCinemetaCatalog(type, catalogId)
        ? await getCinemetaCatalog(type, catalogId, skip, fetcher, url.searchParams.get('genre'))
        : match && match[1] === type
          ? await getPlatformCatalog(type, match[2], config?.region ?? DEFAULT_REGION, skip, fetcher)
          : [];
    } catch { metas = []; }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({ metas }));
    return true;
  }

  // Configuración codificada en la ruta: Stremio resuelve streams relativos al manifiesto.
  const addonRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?(manifest\.json|stream\/(movie|series)\/([^/]+)\.json)$/);
  if (addonRoute) {
    const [, token, resource, type, rawId] = addonRoute;
    const config = token ? parseConfig(token) : undefined;
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Cache-Control': 'public, max-age=300'
    };
    if (method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return true; }
    if (!['GET', 'HEAD'].includes(method)) { res.writeHead(405, headers); res.end(); return true; }
    if (token && !config) {
      res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Configuración inválida' }));
      return true;
    }
    let body;
    if (resource === 'manifest.json') {
      const logo = `${url.protocol}//${url.host}/images/torrent-pro-icon.png`;
      body = {
        ...manifest,
        logo,
        catalogs: [...cinemetaCatalogs(), ...(await platformCatalogs(config?.region ?? DEFAULT_REGION, fetcher))],
        ...(token ? { behaviorHints: { ...manifest.behaviorHints, configurationRequired: false } } : {})
      };
    } else {
      let id;
      try { id = decodeURIComponent(rawId); } catch { id = ''; }
      const streams = await getStreams(type, id, fetcher, config);
      body = {
        streams: streams.length
          ? [{ name: 'Torrent Pro', title: '☕ Apóyanos en Ko-fi', externalUrl: 'https://ko-fi.com/torrentpro' }, ...streams]
          : streams
      };
    }
    res.writeHead(200, resource !== 'manifest.json' ? { ...headers, 'Cache-Control': 'no-store' } : headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify(body));
    return true;
  }

  if (url.pathname === '/health') {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, headers);
      res.end();
      return true;
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : JSON.stringify({ ok: true, service: 'streamflix-web', uptime: process.uptime() }));
    return true;
  }

  // Proxy opcional del catálogo (evita problemas de CORS en algunos navegadores)
  if (url.pathname.startsWith('/api/cinemeta/')) {
    const baseHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...baseHeaders, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
      res.end();
      return true;
    }
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    const apiPath = url.pathname.slice('/api/cinemeta'.length);
    let decodedApiPath = apiPath;
    try { decodedApiPath = decodeURIComponent(apiPath); } catch { decodedApiPath = ''; }
    const allowed = Boolean(decodedApiPath)
      && /^\/(catalog|meta|stream)\//.test(apiPath)
      && !apiPath.includes('..')
      && !decodedApiPath.includes('..')
      && !decodedApiPath.includes('\\');
    if (!allowed) {
      res.writeHead(400, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Ruta no permitida' }));
      return true;
    }
    try {
      const upstream = await fetcher(UPSTREAM + apiPath, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      });
      const body = await upstream.text();
      res.writeHead(upstream.status, {
        ...baseHeaders,
        'Cache-Control': upstream.ok ? 'public, max-age=300' : 'no-store'
      });
      res.end(method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(502, { ...baseHeaders, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'No se pudo conectar al catálogo' }));
    }
    return true;
  }

  return false;
}
