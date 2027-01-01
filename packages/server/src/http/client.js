// The readers of client-controlled addressing: the caller's address
// and the request protocol. No other code reads req.ip, Host or forwarding headers.
import { callerOrigin } from '../../../core/src/try/origin.js';
import { parseIp, inCidr } from '../../../core/src/ip.js';

const LOOPBACK = ['127.0.0.0/8', '::1/128'];

/** @param {string|undefined} address */
function isLoopback(address) {
  const ip = parseIp(address ?? '');
  return !!ip && LOOPBACK.some((c) => inCidr(ip, c));
}

/**
 * Fastify trustProxy function from TRUST_PROXY: unset = loopback peers only,
 * exactly "1" = every peer, anything else = nobody.
 * @param {string|null} setting
 */
export function trustProxyFn(setting) {
  if (setting === null || setting === undefined || setting === '') return (addr) => isLoopback(addr);
  if (setting === '1') return () => true;
  return () => false;
}

/** @param {any} req */
export function peerTrusted(req, config) {
  return trustProxyFn(config.TRUST_PROXY)(req.socket?.remoteAddress);
}

/**
 * The caller's address, determined once per request the same way everywhere.
 * @param {any} req
 */
export function clientIp(req) {
  if (req.erClientIp !== undefined) return req.erClientIp;
  const cfg = req.server.erConfig;
  let addr = null;
  const header = cfg.CLIENT_IP_HEADER;
  if (header && peerTrusted(req, cfg)) {
    const raw = req.headers[header];
    const first = (Array.isArray(raw) ? raw[0] : raw ?? '').split(',')[0].trim();
    // Only an address is taken from the header: anything else is not the client, and is never logged or counted as one.
    if (first && parseIp(first)) addr = first;
  }
  if (addr === null) addr = req.ip ?? req.socket?.remoteAddress ?? '';
  req.erClientIp = addr;
  return addr;
}

/** The request protocol, following X-Forwarded-Proto only from a trusted peer. */
export function requestProtocol(req) { return req.protocol === 'https' ? 'https' : 'http'; }

/** The Host header when it names a bare host and port, lower-cased; otherwise an empty string. */
export function requestHost(req) {
  const h = req.headers.host;
  // Only a bare host and port is a host: "er.kiwina.ai@evil.example" or "a/b" names none, and no
  // address built from the header can point anywhere but the host the header names.
  return typeof h === 'string' && BARE_HOST.test(h) ? h.toLowerCase() : '';
}

/** A name, an IPv4 address or a bracketed IPv6 address, then an optional port. */
const BARE_HOST = /^(?:[a-z0-9_.-]{1,253}|\[[0-9a-f:.]{2,45}\])(?::\d{1,5})?$/i;

/**
 * The host and port a Host header names, the default port of its scheme left out: er.kiwina.ai:443
 * and er.kiwina.ai name one host. '' for none or an unreadable one.
 * @param {string} host
 */
export function hostOf(host) {
  if (host === '') return '';
  try {
    const http = new URL(`http://${host}`);
    const https = new URL(`https://${host}`);
    return http.port === '' ? http.host : https.port === '' ? https.host : http.host;
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return '';
  }
}

/** The host and port of a web origin, the default port left out; null for an opaque or unreadable origin. @param {string} origin */
export function originHost(origin) {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : null;
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return null;
  }
}

/** The Try routes' caller origin (core try/origin.js callerOrigin) for a Node request. */
export function tryCallerOrigin(req) {
  return callerOrigin({ origin: req.headers.origin, fetchSite: req.headers['sec-fetch-site'] });
}

/** The media type the request declares, as sent (its parameters included). @param {any} req */
export function requestContentType(req) { return String(req.headers['content-type'] ?? ''); }
