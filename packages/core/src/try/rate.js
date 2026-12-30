// The per-minute limits on the Try routes, one list for both hosts (the Node
// limiter and the Worker's counter apply the same buckets, limits and words).
// A limit of 0 is off; the window is RATE_LIMIT_WINDOW_MS.

/** @typedef {{name:string, match:(path:string) => boolean, setting:string, message:string}} TryBucket */

/** @type {TryBucket[]} */
export const TRY_BUCKETS = [
  { name: 'try', match: (p) => p === '/api/try', setting: 'RATE_LIMIT_TRY', message: 'api.error.try.rate-limited' },
  { name: 'tryview', match: (p) => p === '/api/try/view', setting: 'RATE_LIMIT_TRY_VIEW', message: 'api.error.try.rate-limited' },
];

export { ASK_BUCKET } from '../rate-buckets.js';

/** Seconds until a fixed window that started at `start` ends (at least 1). */
export function retryAfter(start, windowMs, nowMs) {
  return Math.max(1, Math.ceil((start + windowMs - nowMs) / 1000));
}
