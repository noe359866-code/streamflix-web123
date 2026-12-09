import './compat.js'; // Antes que undici: en Node 18 falta el global File.
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';
import { AddonError } from './errors.js';

const blocked = () => new AddonError('INVALID_RESPONSE', 'La fuente indicó un destino de red no permitido.', 502);

export function isPublicAddress(address) {
  try {
    // Unicast excluye loopback, privadas, link-local, multicast, CGNAT y rangos reservados.
    // También se rechazan IPv4-mapped, Teredo y 6to4 para evitar rutas hacia IPv4 internas.
    return ipaddr.parse(String(address).replace(/^\[|\]$/g, '')).range() === 'unicast';
  } catch { return false; }
}

export function isPublicHttpUrl(value) {
  try {
    const url = new URL(String(value));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (isIP(host)) return isPublicAddress(host);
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

export const publicDispatcher = new Agent({ connect: { lookup: createPublicLookup() } });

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
