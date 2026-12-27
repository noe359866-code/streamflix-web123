/*
 * Adaptador entre la Fetch API de Cloudflare Workers (`Request`/`Response`)
 * y el `req`/`res` estilo Node que usa el motor (`handleWebApiRequest`,
 * `sendJsonPayload`, el limitador de entrada…).
 *
 * Solo se implementa la superficie que el grafo web realmente usa:
 * `method`, `url`, `headers`, `socket.remoteAddress/encrypted/destroyed`,
 * `aborted`, `once('aborted')` en la petición; `setHeader`, `writeHead`,
 * `end`, `headersSent`, `writableEnded`, `destroyed`, `once('close')` en la
 * respuesta. El aborto del cliente llega por `request.signal` y se traduce
 * a los mismos eventos que emitiría Node.
 */

function createEmitter() {
  const listeners = new Map();
  const add = (event, listener, once) => {
    if (typeof listener !== 'function') return;
    const list = listeners.get(event) || [];
    list.push({ listener, once });
    listeners.set(event, list);
  };
  return {
    on(event, listener) { add(event, listener, false); },
    once(event, listener) { add(event, listener, true); },
    emit(event, ...args) {
      const list = listeners.get(event);
      if (!list?.length) return;
      listeners.set(event, list.filter(entry => !entry.once));
      for (const { listener } of list) {
        try { listener(...args); } catch { /* un listener nunca rompe la respuesta */ }
      }
    }
  };
}

function headersToPlainObject(headers) {
  const plain = {};
  for (const [name, value] of headers.entries()) plain[name] = value;
  return plain;
}

function mergeHeaders(target, headers) {
  if (!headers) return;
  if (Array.isArray(headers)) {
    for (let i = 0; i + 1 < headers.length; i += 2) target[String(headers[i]).toLowerCase()] = String(headers[i + 1]);
    return;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || value === null) continue;
    target[String(name).toLowerCase()] = String(value);
  }
}

/**
 * Crea el par `req`/`res` para una petición Fetch. La IP del cliente sale de
 * `CF-Connecting-IP` (la escribe Cloudflare y no se puede suplantar tras el
 * proxy); sin ella el limitador de entrada queda exento, como con las
 * llamadas internas en Node.
 */
export function createShims(request) {
  const url = new URL(request.url);
  const reqEmitter = createEmitter();
  const resEmitter = createEmitter();

  const req = {
    method: request.method || 'GET',
    url: `${url.pathname}${url.search}`,
    headers: headersToPlainObject(request.headers),
    socket: {
      remoteAddress: request.headers.get('cf-connecting-ip') || '',
      encrypted: url.protocol === 'https:',
      destroyed: false
    },
    aborted: false,
    on: (event, listener) => reqEmitter.on(event, listener),
    once: (event, listener) => reqEmitter.once(event, listener)
  };

  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    _headers: {},
    _body: undefined,
    setHeader(name, value) {
      if (res.headersSent || value === undefined || value === null) return;
      res._headers[String(name).toLowerCase()] = String(value);
    },
    writeHead(status, headers) {
      if (res.headersSent) return;
      res.statusCode = Number(status) || 200;
      mergeHeaders(res._headers, headers);
      res.headersSent = true;
    },
    end(body) {
      if (res.writableEnded) return;
      res._body = body;
      res.writableEnded = true;
      resEmitter.emit('close');
    },
    on: (event, listener) => resEmitter.on(event, listener),
    once: (event, listener) => resEmitter.once(event, listener),
    toResponse() {
      const headers = new Headers();
      for (const [name, value] of Object.entries(res._headers)) headers.set(name, value);
      let body = res._body;
      if (body === undefined || body === null || body === '') body = null;
      // 204/205/304 no admiten cuerpo en la Fetch API.
      if ([204, 205, 304].includes(res.statusCode)) body = null;
      // `sendJsonPayload` ya devuelve el cuerpo comprimido y declara Content-Encoding.
      // Workers trata ese cuerpo como texto sin codificar por defecto y vuelve
      // a comprimirlo al serializar la respuesta (gzip dentro de gzip). La
      // opción manual indica que los bytes ya tienen esa codificación.
      const responseInit = { status: res.statusCode, headers };
      if (headers.has('content-encoding')) responseInit.encodeBody = 'manual';
      return new Response(body, responseInit);
    }
  };

  const onClientAbort = () => {
    if (req.aborted) return;
    req.aborted = true;
    req.socket.destroyed = true;
    res.destroyed = true;
    reqEmitter.emit('aborted');
    if (!res.writableEnded) resEmitter.emit('close');
  };
  if (request.signal) {
    if (request.signal.aborted) onClientAbort();
    else request.signal.addEventListener('abort', onClientAbort, { once: true });
  }

  return { req, res };
}
