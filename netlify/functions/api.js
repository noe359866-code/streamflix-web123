/**
 * Función de Netlify: mismo manejador que Vercel, otro contrato.
 *
 * Netlify invoca con el evento `(event, context)` y espera
 * `{ statusCode, headers, body, isBase64Encoded }`; Vercel entrega `(req, res)`
 * con `writeHead`/`end`. Este adaptador emula el segundo sobre el primero y
 * reutiliza `api/index.js`, así las dos plataformas ejecutan exactamente el
 * mismo código de aplicación (y el mismo `__path` de los rewrites).
 */
import vercelHandler from '../../api/index.js';

const toHeaders = headers => {
  const result = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (value === undefined || value === null) continue;
    result[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return result;
};

const toBody = (payload, encoding) => {
  if (payload === undefined || payload === null) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload === 'object' && typeof payload.toString === 'function' && !ArrayBuffer.isView(payload)) return String(payload);
  const buffer = Buffer.from(payload);
  return encoding === 'binary' ? buffer.toString('base64') : buffer.toString('utf8');
};

export async function handler(event) {
  const headers = toHeaders(event.headers);
  // Netlify entrega la ruta original; las redirecciones mandan `__path` como
  // cualquier otro query string, que es justo lo que espera `resolveRequestUrl`.
  const query = event.rawQuery ? `?${event.rawQuery}` : '';
  const req = {
    method: (event.httpMethod || 'GET').toUpperCase(),
    url: `${event.path || '/'}${query}`,
    headers,
    socket: {},
    on() {},
    once() {}
  };

  let statusCode = 200;
  let responseHeaders = {};
  let body;

  const res = {
    get headersSent() { return false; },
    get writableEnded() { return body !== undefined; },
    setHeader(name, value) { responseHeaders[String(name).toLowerCase()] = value; },
    writeHead(code, values) {
      statusCode = code;
      if (values) responseHeaders = { ...responseHeaders, ...toHeaders(values) };
      return res;
    },
    end(payload) {
      if (payload !== undefined) body = payload;
      return res;
    }
  };

  await vercelHandler(req, res);
  return {
    statusCode,
    headers: responseHeaders,
    body: toBody(body, event.isBase64Encoded ? 'binary' : 'utf8'),
    ...(event.httpMethod === 'HEAD' ? {} : {}),
    isBase64Encoded: false
  };
}
