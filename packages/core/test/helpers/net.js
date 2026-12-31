// Test doubles for the reader: a scripted transport that records every
// connection it is asked to make, and a resolver answering from a table.
import { isNonPublic } from '../../src/address-kind.js';
import { timed, meetsBound } from './timing.js';

/**
 * The n-th public IPv4 address found by scanning, written nowhere as a literal.
 * @param {number} [n]
 */
export function publicAddress(n = 0) {
  let found = 0;
  for (let a = 1; a < 224; a++) {
    const ip = [a, 1, 2, 3].join('.');
    if (!isNonPublic(ip)) { if (found === n) return ip; found++; }
  }
  throw new Error('no public address');
}

/** Headers object with get(). @param {Record<string, string>} h */
export function headersOf(h = {}) {
  const low = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { get: (n) => (Object.prototype.hasOwnProperty.call(low, n.toLowerCase()) ? low[n.toLowerCase()] : null) };
}

/**
 * A transport answering from routes keyed by full URL (or a function).
 * Unknown addresses answer 404. Every call is recorded.
 * @param {Record<string, any>|((url:string) => any)} routes
 */
export function scriptedTransport(routes) {
  const calls = [];
  const transport = async ({ url, headers, addresses, signal }) => {
    calls.push({ url, headers, addresses });
    const r = typeof routes === 'function' ? routes(url) : routes[url];
    const spec = r === undefined ? { status: 404, body: 'none' } : typeof r === 'string' || r instanceof Uint8Array ? { status: 200, body: r } : r;
    if (spec.throws) throw spec.throws;
    if (spec.hang) {
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
    return { status: spec.status ?? 200, statusText: spec.statusText ?? '', headers: headersOf(spec.headers), body: spec.body ?? '' };
  };
  return { transport, calls };
}

/**
 * A resolver from a table: a name maps to a list, or to a list of lists used in
 * turn (an answer that changes between lookups). Unknown names fail ENOTFOUND.
 * @param {Record<string, string[]|string[][]>} table
 */
export function tableResolver(table) {
  const count = new Map();
  const calls = [];
  const resolve = async (host) => {
    calls.push(host);
    const v = table[host];
    if (!v) { const e = new Error('not found'); /** @type {any} */ (e).code = 'ENOTFOUND'; throw e; }
    if (Array.isArray(v[0])) {
      const i = count.get(host) ?? 0;
      count.set(host, i + 1);
      return /** @type {string[][]} */ (v)[Math.min(i, v.length - 1)];
    }
    return /** @type {string[]} */ (v);
  };
  return { resolve, calls };
}

/**
 * Run a synchronous function and fail if it takes longer than ms.
 * @param {() => any} fn @param {number} ms @param {string} label
 */
export function withinTime(fn, ms, label) {
  let out;
  const missed = meetsBound(() => {
    const took = timed(() => { out = fn(); });
    return took > ms ? `${label} took ${Math.round(took)} ms, limit ${ms} ms` : '';
  });
  if (missed) throw new Error(missed);
  return out;
}

/** Await a promise and fail if it takes longer than ms. */
export async function withinTimeAsync(promise, ms, label) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms`)), ms); });
  try { return await Promise.race([promise, limit]); } finally { clearTimeout(timer); }
}
