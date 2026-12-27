import { undiciModule } from './compat.js'; // Antes que undici: en Node 18 falta el global File.
import ipaddr from 'ipaddr.js';
import { AddonError } from './errors.js';

// Cloudflare Workers no expone `node:dns` (ni sockets): el DNS con validación
// de destinos solo se usa para el `dispatcher` de undici en Node. La carga
// dinámica evita que el módulo falle al cargar en Workers, donde el
// `dispatcher` nunca se construye.
let dnsLookup;
try {
  ({ lookup: dnsLookup } = await import('node:dns'));
} catch { dnsLookup = undefined; }

const blocked = () => new AddonError('INVALID_RESPONSE', 'La fuente indicó un destino de red no permitido.', 502);

export function isPublicAddress(address) {
  try {
    // Unicast excluye loopback, privadas, link-local, multicast, CGNAT y rangos reservados.
    // También se rechazan IPv4-mapped, Teredo y 6to4 para evitar rutas hacia IPv4 internas.
    return ipaddr.parse(String(address).replace(/^\[|\]$/g, '')).range() === 'unicast';
  } catch { return false; }
}

/** ¿El host ya es una IP (v4 o v6)? Evita `node:net` en runtimes sin sockets. */
export function isIPAddress(host) {
  try {
    const parsed = ipaddr.parse(String(host).replace(/^\[|\]$/g, ''));
    return parsed.kind() === 'ipv4' || parsed.kind() === 'ipv6';
  } catch { return false; }
}

export function isPublicHttpUrl(value) {
  try {
    const url = new URL(String(value));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (isIPAddress(host)) return isPublicAddress(host);
    return host.includes('.') && !/(?:^|\.)(?:localhost|local|internal|localhost\.localdomain|home\.arpa)$/.test(host);
  } catch { return false; }
}

/** Valida la IP en el lookup que usa el socket; no hay segunda resolución sin validar. */
export function createPublicLookup(lookup = dnsLookup) {
  return (hostname, options, callback) => {
    const opts = typeof options === 'number' ? { family: options } : (options || {});
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!Array.isArray(addresses) || !addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) return callback(blocked());
      const candidates = opts.family ? addresses.filter(item => item.family === opts.family) : addresses;
      if (!candidates.length) return callback(blocked());
      if (opts.all) return callback(null, candidates);
      callback(null, candidates[0].address, candidates[0].family);
    });
  };
}

// En Cloudflare Workers no hay `undici` ni sockets: la plataforma bloquea las
// salidas a IPs privadas/loopback y el `dispatcher` se ignora, así que el
// dispatcher es `undefined` y `fetchUpstream` pasa el fetch global tal cual.
export const publicDispatcher = undiciModule
  ? new undiciModule.Agent({ connect: { lookup: createPublicLookup() } })
  : undefined;

/*
 * El DNS se valida en el `lookup` del socket, no con una resolución previa:
 * entre la comprobación y la conexión no hay una segunda resolución sin
 * validar. Para que se aplique en todos los Node, el transporte del servidor
 * usa `runtimeFetch()` (el fetch de undici); el fetch nativo antiguo podía
 * ignorar el `dispatcher` en algunas rutas. `assertPublicDestination` sigue
 * como comprobación barata del esquema/host antes de encolar la petición.
 */
export function assertPublicDestination(url) {
  if (!isPublicHttpUrl(url)) throw blocked();
}
