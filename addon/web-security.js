const HSTS_HEADER = 'Strict-Transport-Security';
const HSTS_VALUE = 'max-age=31536000';

// En desarrollo el visor de vista previa embebe la app en un iframe; en
// producción (NODE_ENV=production) se mantiene el bloqueo total.
const EMBED_PREVIEW = process.env.NODE_ENV !== 'production';
const FRAME_ANCESTORS = EMBED_PREVIEW
  ? "'self' https://*.e2b.app https://arena.ai https://*.arena.ai"
  : "'none'";

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  ...(EMBED_PREVIEW ? {} : { 'X-Frame-Options': 'DENY' }),
  'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; media-src 'self'; font-src 'self'; frame-src 'none'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors ${FRAME_ANCESTORS}`
};

/** ¿La petición llegó cifrada? El proxy indica el protocolo original. */
export function isSecureRequest(req) {
  if (req?.socket?.encrypted === true) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

/**
 * Cabeceras de seguridad por petición. HSTS se envía solo cuando el cliente ya
 * habló HTTPS y el despliegue es de producción; las previews no fijan una
 * política de un año en el navegador de quien revisa los cambios.
 */
export function securityHeadersFor(req, env = process.env) {
  const headers = { ...SECURITY_HEADERS };
  if (env.NODE_ENV === 'production' && isSecureRequest(req)) headers[HSTS_HEADER] = HSTS_VALUE;
  return headers;
}
