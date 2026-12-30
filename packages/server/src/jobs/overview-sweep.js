// The Overview sweep, every 60 seconds: the Server Address row's dismissal is
// forgotten when the live row changed, then every site's stale
// dismissals. The sweeper runs one pass per site at a time.
import { sitesOf } from '../sites/index.js';

export const OVERVIEW_SWEEP_MS = 60000;

/**
 * @param {any} ctx @param {any} log @param {{intervalMs?:number}} [o] @returns {() => void} stop
 */
export function scheduleOverviewSweep(ctx, log, o = {}) {
  const timer = setInterval(() => {
    sitesOf(ctx, log).dismissals.sweepAll().catch((err) => log.warn({ err: { message: err?.message } }, 'overview sweep failed'));
  }, o.intervalMs ?? OVERVIEW_SWEEP_MS);
  timer.unref();
  return () => clearInterval(timer);
}
