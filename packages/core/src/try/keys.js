// Demonstration keys and the per-visitor digest, signed through the one HMAC
// (byte-identical on Node and Workers). A key is `<id>.<HMAC(secret, "try:" + id)>`
// and is compared in constant time. The address itself is never stored.
import { hmac } from '../hmac.js';
import { safeEqual } from '../safe-equal.js';
import { networkOf } from '../ip.js';

/** The fixed secret of the fake key a filled honeypot receives; it never verifies. */
export const HONEYPOT_SECRET = 'honeypot';
export const KEY_MAX = 300;
export const DIGEST_CHARS = 22;

/** @param {string} secret @param {string} id */
export async function demoKey(secret, id) {
  return `${id}.${await hmac(secret, 'try:' + id)}`;
}

/**
 * Whether a key was made for this demonstration under this secret.
 * @param {string|null|undefined} secret @param {string} id @param {unknown} key
 */
export async function verifyDemoKey(secret, id, key) {
  const usable = typeof secret === 'string' && secret !== '' && secret !== HONEYPOT_SECRET;
  const want = await demoKey(usable ? secret : HONEYPOT_SECRET, String(id));
  const ok = safeEqual(typeof key === 'string' ? key.slice(0, KEY_MAX) : '', want);
  return usable && ok;
}

/** The usage key counting builds from one visitor address. @param {string} secret @param {string} address */
export async function addressKey(secret, address) {
  // Keyed by the visitor's network, as every other per-visitor counter is: an
  // IPv6 visitor is one /64 however many addresses it takes from it.
  return `try:addr:${(await hmac(secret, 'addr:' + networkOf(address))).slice(0, DIGEST_CHARS)}`;
}
