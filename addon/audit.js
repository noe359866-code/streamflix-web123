import { createHash } from 'node:crypto';

/*
 * Auditoría externa: una línea JSON por evento en stdout/stderr del proceso.
 * La plataforma (Vercel, un colector de logs, etc.) puede reenviarlas a un
 * sistema externo; aquí no se hace ninguna llamada de red.
 *
 * Privacidad: nunca se registran IPs en claro, tokens de configuración,
 * URLs completas ni queries. Solo campos de una lista cerrada, con la IP
 * transformada en un hash truncado (con sal opcional del servidor).
 */
const ALLOWED_FIELDS = new Set([
  'requestId',
  'category',
  'status',
  'limit',
  'remaining',
  'retryAfterMs',
  'rateLimitMode',
  'errorName',
  'method',
  'routeType',
  'tokenConfigured',
  'storeErrors',
  'fallbackUses'
]);

export function hashIpForAudit(ip, salt = '') {
  const value = String(ip || '');
  if (!value) return '';
  return createHash('sha256').update(`${salt}\0${value}`).digest('hex').slice(0, 16);
}

function sanitizeValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 64);
  return undefined;
}

export function createAuditLogger({ sink = console, salt = process.env.AUDIT_IP_SALT || '', enabled = process.env.AUDIT_LOG !== 'off' } = {}) {
  const emit = (event, fields = {}) => {
    if (!enabled || !sink?.log) return;
    const record = {
      ts: new Date().toISOString(),
      level: 'audit',
      service: 'streamflix-web',
      event: String(event || 'audit').slice(0, 64)
    };
    if (fields.ip) record.ipHash = hashIpForAudit(fields.ip, salt);
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'ip' || !ALLOWED_FIELDS.has(key)) continue;
      const clean = sanitizeValue(value);
      if (clean !== undefined) record[key] = clean;
    }
    sink.log(JSON.stringify(record));
  };
  emit.enabled = enabled;
  return emit;
}

let defaultLogger;
export function getAuditLogger() {
  if (!defaultLogger) defaultLogger = createAuditLogger();
  return defaultLogger;
}
