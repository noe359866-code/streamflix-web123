import http from 'node:http';
import { manifest, getStreams, parseConfig } from './addon/index.js';
import { DEFAULT_REGION, getPlatformCatalog, platformCatalogs } from './addon/platforms.js';
import { cinemetaCatalogs, getCinemetaCatalog, isCinemetaCatalog } from './addon/catalog.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const UPSTREAM = 'https://v3-cinemeta.strem.io';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    // Stremio pide las páginas siguientes como `.../id/skip=20.json` y añade el extra también en
    // `?skip=20`; la ruta tiene que aceptar las dos formas o «Ver todo» se queda en 20 títulos.
    const catalogRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?catalog\/(movie|series)\/([^/]+?)(?:\/skip=(\d+))?\.json$/);
    if (catalogRoute) {
      const [, token, type, catalogId, pathSkip] = catalogRoute;
      const config = token ? parseConfig(token) : undefined;
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Cache-Control': 'public, max-age=900' };
      if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, headers); res.end(); return; }
      if (token && !config) { res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: 'Configuración inválida' })); return; }
      const skip = Number(pathSkip ?? url.searchParams.get('skip') ?? 0);
      const match = catalogId.match(/^watch_(movie|series)_(\d+)$/);
      let metas = [];
      try {
        // Las listas propias (CinemaMeta) no necesitan credenciales y responden siempre.
        metas = isCinemetaCatalog(type, catalogId)
          ? await getCinemetaCatalog(type, catalogId, skip, fetch, url.searchParams.get('genre'))
          : match && match[1] === type
            ? await getPlatformCatalog(type, match[2], config?.region ?? DEFAULT_REGION, skip)
            : [];
      } catch { metas = []; }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ metas }));
      return;
    }

    // Configuración codificada en la ruta: Stremio resuelve streams relativos al manifiesto.
    const addonRoute = url.pathname.match(/^\/(?:([A-Za-z0-9_-]+)\/)?(manifest\.json|stream\/(movie|series)\/([^/]+)\.json)$/);
    if (addonRoute) {
      const [, token, resource, type, rawId] = addonRoute;
      const config = token ? parseConfig(token) : undefined;
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Cache-Control': 'public, max-age=300' };
      if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, headers); res.end(); return; }
      if (token && !config) { res.writeHead(400, { ...headers, 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: 'Configuración inválida' })); return; }
      const forwardedProtocol = req.headers['x-forwarded-proto']?.split(',')[0].trim();
      const protocol = forwardedProtocol === 'https' ? 'https:' : 'http:';
      const logo = `${protocol}//${url.host}/images/torrent-pro-icon.png`;
      let body = {
        ...manifest,
        logo,
        catalogs: [...cinemetaCatalogs(), ...(await platformCatalogs(config?.region ?? DEFAULT_REGION))],
        ...(token ? { behaviorHints: { ...manifest.behaviorHints, configurationRequired: false } } : {})
      };
      if (resource !== 'manifest.json') {
        let id;
        try { id = decodeURIComponent(rawId); } catch { id = ''; }
        const streams = await getStreams(type, id, fetch, config);
        body = {
          streams: streams.length
            ? [{ name: 'Torrent Pro', title: '☕ Apóyanos en Ko-fi', externalUrl: 'https://ko-fi.com/torrentpro' }, ...streams]
            : streams
        };
      }
      res.writeHead(200, resource !== 'manifest.json' ? { ...headers, 'Cache-Control': 'no-store' } : headers);
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
      return;
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, service: 'streamflix-web', uptime: process.uptime() }));
      return;
    }

    // Proxy opcional del catálogo (evita problemas de CORS en algunos navegadores)
    if (url.pathname.startsWith('/api/cinemeta/')) {
      const apiPath = url.pathname.slice('/api/cinemeta'.length);
      const allowed = /^\/(catalog|meta|stream)\//.test(apiPath) && !apiPath.includes('..');
      if (!allowed) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Ruta no permitida' }));
        return;
      }
      try {
        const upstream = await fetch(UPSTREAM + apiPath, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000)
        });
        const body = await upstream.text();
        res.writeHead(upstream.status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': upstream.ok ? 'public, max-age=300' : 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(body);
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'No se pudo conectar al catálogo' }));
      }
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    if (/^\/(?:[A-Za-z0-9_-]+\/)?configure\/?$/.test(pathname)) pathname = '/addon.html';

    const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);

    // Path traversal guard: only serve inside public/
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let data;
    try {
      data = await readFile(filePath);
    } catch {
      // SPA fallback: any unknown route serves the shell
      try {
        data = await readFile(path.join(PUBLIC_DIR, 'index.html'));
      } catch {
        res.writeHead(500);
        res.end('Internal server error');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME['.html'],
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(req.method === 'HEAD' ? undefined : data);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end('Internal server error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`StreamFlix corriendo en http://${HOST}:${PORT}`);
});
