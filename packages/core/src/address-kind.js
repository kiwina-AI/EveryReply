// The non-public address classifier. One list, the complete set of
// non-public ranges; IPv4 carried inside IPv6 is judged by the IPv4 address.
import { parseIp, inCidr } from './ip.js';

/** IPv4 ranges that are not public. */
export const NON_PUBLIC_V4 = Object.freeze([
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '255.255.255.255/32',
  // The rest of the IANA special-purpose registry that serves no website: AS112,
  // AMT and the retired 6to4 anycast.
  '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '192.175.48.0/24',
]);

/** IPv6 ranges that are not public (embedded IPv4 is unwrapped by parseIp first). */
export const NON_PUBLIC_V6 = Object.freeze([
  '::/128', '::1/128', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8',
  '2001:db8::/32', '2002::/16', '2001::/32', '100::/64',
  '::ffff:0:0/96', '::ffff:0:0:0/96', '64:ff9b::/96', '::/96',
  // The rest of the IANA special-purpose registry that is not globally reachable:
  // local-use NAT64, benchmarking, ORCHID and ORCHIDv2, documentation, SRv6 SIDs.
  '64:ff9b:1::/48', '2001:2::/48', '2001:10::/28', '2001:20::/28', '3fff::/20', '5f00::/16',
]);

const LINK_LOCAL = Object.freeze({ 4: ['169.254.0.0/16'], 6: ['fe80::/10'] });

/** @param {string} text */
function toIp(text) {
  return parseIp(text);
}

/**
 * True when the address is link-local (refused for every read).
 * An address that does not parse is treated as link-local: refused.
 * @param {string|import('./ip.js').Ip} address
 */
export function isLinkLocal(address) {
  const ip = typeof address === 'string' ? toIp(address) : address;
  if (!ip) return true;
  return LINK_LOCAL[ip.v].some((c) => inCidr(ip, c));
}

/**
 * True when the address is not public. An address that does not parse is not public.
 * @param {string|import('./ip.js').Ip} address
 */
export function isNonPublic(address) {
  const ip = typeof address === 'string' ? toIp(address) : address;
  if (!ip) return true;
  const list = ip.v === 4 ? NON_PUBLIC_V4 : NON_PUBLIC_V6;
  return list.some((c) => inCidr(ip, c));
}

/**
 * The address written in a URL host, or null when the host is a name.
 * Accepts the WHATWG hostname form, brackets included for IPv6.
 * @param {string} hostname @returns {string|null}
 */
export function hostLiteral(hostname) {
  if (typeof hostname !== 'string' || hostname === '') return null;
  const inner = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (inner.includes(':')) return parseIp(inner) ? inner : null;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(inner) && parseIp(inner) ? inner : null;
}

/**
 * Judge a set of addresses: 'link-local' beats 'private' beats 'public'.
 * An empty set is 'unresolved'.
 * @param {string[]} addresses @returns {'link-local'|'private'|'public'|'unresolved'}
 */
export function judgeAddresses(addresses) {
  if (!addresses || addresses.length === 0) return 'unresolved';
  if (addresses.some((a) => isLinkLocal(a))) return 'link-local';
  if (addresses.some((a) => isNonPublic(a))) return 'private';
  return 'public';
}

/** True for loopback addresses (127.0.0.0/8, ::1, and their embedded forms). */
export function isLoopback(address) {
  const ip = parseIp(address);
  if (!ip) return false;
  return ip.v === 4 ? inCidr(ip, '127.0.0.0/8') : inCidr(ip, '::1/128');
}
