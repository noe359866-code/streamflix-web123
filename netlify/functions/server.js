import serverless from 'serverless-http';
// Debe ser la primera importación de la aplicación: inicializa SHA, versión y
// contexto antes de que web-version.js y web-security.js se evalúen.
import './generated/deploy-meta.js';
import { handleWebApiRequest } from '../../addon/web-http.js';
import { securityHeadersFor } from '../../addon/web-security.js';
import { inboundRequestId } from '../../addon/http-shared.js';

/**
 * Netlify sirve los archivos de dist/ antes de invocar esta Function. Lo que
 * llega aquí es una API, una ruta addon retirada o un 404; no hay un segundo
 * servidor de estáticos ni una ruta pública del motor histórico.
 */
export async function handleNetlifyRequest(req, res) {
  const requestId = inboundRequestId(req);
  try {
    for (const [name, value] of Object.entries(securityHeadersFor(req))) res.setHeader?.(name, value);
    res.setHeader?.('X-Request-Id', requestId);
    if (await handleWebApiRequest(req, res, undefined, { requestId })) return;

    const method = req.method || 'GET';
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, {
        ...securityHeadersFor(req),
        Allow: 'GET, HEAD',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId
      });
      res.end('Method not allowed');
      return;
    }
    res.writeHead(404, {
      ...securityHeadersFor(req),
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId
    });
    res.end(method === 'HEAD' ? undefined : 'Not found');
  } catch (error) {
    console.error(error?.name || 'Error');
    if (!res.headersSent) {
      res.writeHead(500, { ...securityHeadersFor(req), 'Cache-Control': 'no-store', 'X-Request-Id': requestId });
    }
    if (!res.writableEnded) res.end('Internal server error');
  }
}

export const handler = serverless(handleNetlifyRequest);
