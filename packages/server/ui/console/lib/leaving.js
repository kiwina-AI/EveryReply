// Requests sent while the console page is being left.

/** The browser's whole allowance for requests that outlive their page is 64 KiB: a small change stays well inside it. */
export const KEEPALIVE_MAX = 16384;

/**
 * A small change sent while the page is being left is sent as a request that outlives the page,
 * as a save started on leaving would otherwise be cancelled with it.
 * @param {RequestInit} opts
 */
export function outlivesPage(opts) {
  const method = String(opts.method || 'GET').toUpperCase();
  return method !== 'GET' && typeof document !== 'undefined' && document.visibilityState === 'hidden'
    && (opts.body === undefined || opts.body === null || (typeof opts.body === 'string' && opts.body.length <= KEEPALIVE_MAX));
}
