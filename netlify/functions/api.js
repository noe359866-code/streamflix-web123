/**
 * Función de Netlify: mismo manejador que Vercel, otro contrato.
 *
 * Netlify invoca con `(event, context)` y espera `{ statusCode, headers, body,
 * isBase64Encoded }`; Vercel entrega `(req, res)` con `writeHead`/`end`. Este
 * adaptador emula el segundo sobre el primero y reutiliza `api/index.js`, así
 * las dos plataformas ejecutan exactamente el mismo código de aplicación:
 * conserva IP de cliente para el rate limit, entrega el cuerpo POST (webhook
 * Ko-fi), expone `headersSent`/`writableEnded` reales y trata `isBase64Encoded`
 * de la petición como lo que es: la codificación del cuerpo de entrada.
 */
import vercelHandler from '../../api/index.js';

const MAX_EVENT_BODY_BYTES = 64 * 1024;

const toHeaders = headers => {
  const result = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (value === undefined || value === null) continue;
    result[String(name).toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return result;
};

function requestTarget(event) {
  // `rawUrl` conserva la ruta original incluso si un redirect la reescribió a
  // `/.netlify/functions/api/...`; solo se acepta ruta relativa de mismo origen.
  try {
    if (event.rawUrl) {
      const raw = new URL(String(event.rawUrl));
      if (['https:', 'http:'].includes(raw.protocol) && raw.pathname.startsWith('/')) return `${raw.pathname}${raw.search}`;
    }
  } catch { /* usar path + rawQuery */ }
  const path = typeof event.path === 'string' && event.path.startsWith('/') ? event.path : '/';
  return `${path}${event.rawQuery ? `?${event.rawQuery}` : ''}`;
}

function clientAddress(headers) {
  // Cabecera escrita por el borde de Netlify; X-Forwarded-For solo como respaldo
  // cuando el evento llega sin ella (p. ej. pruebas o emulador local).
  const direct = String(headers['x-nf-client-connection-ip'] || '').trim();
  if (direct) return direct;
  return String(headers['x-forwarded-for'] || '').split(',')[0].trim() || undefined;
}

function requestBody(event) {
  if (event.body === undefined || event.body === null || event.body === '') return undefined;
  const buffer = event.isBase64Encoded ? Buffer.from(String(event.body), 'base64') : Buffer.from(String(event.body), 'utf8');
  if (buffer.length > MAX_EVENT_BODY_BYTES) {
    const error = new Error('Payload demasiado grande');
    error.code = 'PAYLOAD_TOO_LARGE';
    throw error;
  }
  return buffer;
}

export async function handler(event = {}) {
  const headers = toHeaders(event.headers);
  const method = String(event.httpMethod || 'GET').toUpperCase();
  let incoming;
  try {
    incoming = requestBody(event);
  } catch {
    return {
      statusCode: 413,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify({ error: 'Payload too large' }),
      isBase64Encoded: false
    };
  }

  const remoteAddress = clientAddress(headers);
  const req = {
    method,
    url: requestTarget(event),
    headers,
    ...(incoming !== undefined ? { body: incoming } : {}),
    socket: remoteAddress ? { remoteAddress } : {},
    connection: remoteAddress ? { remoteAddress } : {},
    on() {},
    once() {},
    async *[Symbol.asyncIterator]() { if (incoming !== undefined) yield incoming; }
  };

  let statusCode = 200;
  let sent = false;
  let ended = false;
  let responseHeaders = {};
  const chunks = [];

  const res = {
    get statusCode() { return statusCode; },
    set statusCode(code) { if (Number.isInteger(code)) statusCode = code; },
    get headersSent() { return sent; },
    get writableEnded() { return ended; },
    setHeader(name, value) { if (!sent) responseHeaders[String(name).toLowerCase()] = value; },
    getHeader(name) { return responseHeaders[String(name).toLowerCase()]; },
    removeHeader(name) { delete responseHeaders[String(name).toLowerCase()]; },
    writeHead(code, values) {
      statusCode = code;
      sent = true;
      if (values) responseHeaders = { ...responseHeaders, ...toHeaders(values) };
      return res;
    },
    write(chunk) {
      if (chunk !== undefined && chunk !== null && !ended) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      return true;
    },
    end(payload) {
      if (ended) return res;
      if (payload !== undefined && payload !== null) chunks.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8'));
      sent = true;
      ended = true;
      return res;
    }
  };

  await vercelHandler(req, res);
  // Toda la API responde texto (JSON). En HEAD nunca se devuelve cuerpo y la
  // bandera `isBase64Encoded` de salida no depende de cómo vino la petición.
  const body = Buffer.concat(chunks).toString('utf8');
  return {
    statusCode,
    headers: responseHeaders,
    body: method === 'HEAD' ? '' : body,
    isBase64Encoded: false
  };
}
