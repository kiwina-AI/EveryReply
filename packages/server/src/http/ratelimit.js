// The fixed-window limiter. Every counter is keyed by bucket plus the
// caller's network (networkOf), never by the raw address.
import { networkOf } from '../../../core/src/ip.js';
import { clientIp } from './client.js';
import { redactPath } from './log-redact.js';
import { t } from '../../../core/src/strings.js';
import { PRODUCT_BUCKETS } from '../../../core/src/rate-buckets.js';

/** @typedef {import('../../../core/src/rate-buckets.js').Bucket} Bucket */

/** Product buckets in precedence order; optional features append their own. */
export const BUCKETS = PRODUCT_BUCKETS;

export class Limiter {
  /** @param {{windowMs:number, maxKeys:number, now?:()=>number}} o */
  constructor(o) {
    this.windowMs = o.windowMs;
    this.maxKeys = o.maxKeys;
    this.now = o.now ?? Date.now;
    /** @type {Map<string, {start:number, count:number, limit:number}>} */
    this.table = new Map();
    /** The table size past which the next sweep runs. */
    this.nextSweep = 0;
  }

  /** Count one request; returns seconds to wait when over the limit, else 0. */
  hit(key, limit) {
    const now = this.now();
    let w = this.table.get(key);
    if (!w || now - w.start >= this.windowMs) {
      this.table.delete(key);
      w = { start: now, count: 0, limit };
      this.table.set(key, w);
      this.sweep(now, key);
    }
    w.count += 1;
    w.limit = limit;
    if (w.count <= limit) return 0;
    return Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000));
  }

  /** Current count without counting. */
  count(key) {
    const w = this.table.get(key);
    return w && this.now() - w.start < this.windowMs ? w.count : 0;
  }

  /**
   * Over the cap, drop from the oldest end down to nine tenths of it, never a
   * caller over its limit while the table is within twice the cap. A sweep
   * reads the whole table; whatever it leaves, the next one waits for a tenth of
   * the cap of new keys, which keeps its cost per new key constant even when
   * nothing could be dropped.
   */
  sweep(now, keep = '') {
    if (this.table.size <= Math.max(this.maxKeys, this.nextSweep ?? 0)) return;
    const tenth = Math.max(1, Math.ceil(this.maxKeys / 10));
    this.drop(now, keep, tenth);
    this.nextSweep = this.table.size + tenth;
  }

  /** @param {number} now @param {string} keep @param {number} tenth */
  drop(now, keep, tenth) {
    // At least one key stays: the one just counted is never swept with the rest.
    const target = Math.max(1, Math.floor(this.maxKeys * 0.9));
    const live = (/** @type {{start:number}} */ w) => now - w.start < this.windowMs;
    // Expired windows go first, then caller keys still under their limit: a caller
    // over its limit keeps its count, and flooding the table cannot set it free.
    // Every expired window goes, wherever it sits: a clock that stepped back leaves one behind a live window.
    for (const [k, w] of this.table) if (!live(w)) this.table.delete(k);
    for (const [k, w] of this.table) {
      if (this.table.size <= target) return;
      if (k !== keep && w.count <= w.limit) this.table.delete(k);
    }
    // What is left is callers over their limit. Each cost more requests than its limit to get there, and each
    // leaves when its window ends; only past twice the cap do the oldest entries of the table go first,
    // down to a tenth of the cap below twice the cap.
    if (this.table.size <= this.maxKeys * 2) return;
    for (const [k] of this.table) {
      if (this.table.size <= Math.max(this.maxKeys, this.maxKeys * 2 - tenth)) return;
      if (k !== keep) this.table.delete(k);
    }
  }
}

/** The network key for the caller of a request. */
export function visitorKey(req) { return networkOf(clientIp(req)); }

/**
 * Fastify onRequest stage. Buckets with a limit of 0 are off.
 * @param {ReadonlyArray<Bucket>} buckets
 */
export function rateLimitHook(limiter, buckets, config, log) {
  // A bucket whose setting is not a number would silently never limit: refuse to start instead.
  for (const b of buckets) {
    if (typeof config[b.setting] !== 'number') throw new Error(`rate limit: ${b.setting} is not a configured number`);
  }
  return async (req, reply) => {
    // A CORS preflight is not a request for the resource and spends nothing.
    if (req.method === 'OPTIONS') return;
    const path = req.erPath;
    const bucket = buckets.find((b) => b.match(path));
    if (!bucket) return;
    const limit = config[bucket.setting];
    if (limit === 0) return;
    const wait = limiter.hit(`${bucket.name}:${visitorKey(req)}`, limit);
    if (!wait) return;
    log.warn({ client: clientIp(req), path: redactPath(path), limit }, 'rate limited');
    reply.header('Retry-After', String(wait));
    if (bucket.redirect) return reply.redirect(bucket.redirect, 302);
    return reply.code(429).send({ error: t(bucket.message), code: 'rate_limited', retry_after: wait });
  };
}
