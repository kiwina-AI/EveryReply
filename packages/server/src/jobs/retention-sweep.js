// The retention sweep, every PURGE_INTERVAL_MS (first run one interval after
// start): turns past each site's retention with their files, then the
// daily visitor, unverified and Turnstile counters older than two days,
// then the Try feature's own housekeeping when installed.
import { nowMs as clockMs } from '../util/clock.js';
import { dayPeriod } from '../../../core/src/spend-store.js';
import { unlinkAfter } from '../util/unlink-after.js';
import { sitesOf } from '../sites/index.js';

export const PRUNED_PREFIXES = Object.freeze(['visitor:', 'unverified:', 'turnstile:']);
const DAY_MS = 86400000;

/** One sweep. @param {any} ctx @param {any} log @param {number} [nowMs] */
export async function retentionSweep(ctx, log, nowMs = clockMs(ctx)) {
  const sites = sitesOf(ctx, log);
  const r = await ctx.store.purgeConversations(new Date(nowMs));
  const unlinked = await unlinkAfter(sites.uploadDir, r.files, log);
  const before = dayPeriod(nowMs - 2 * DAY_MS);
  let counters = 0;
  for (const p of PRUNED_PREFIXES) counters += await ctx.store.pruneUsage(p, before);
  if (r.purged || unlinked || counters) log.info({ purged: r.purged, files: unlinked, counters }, 'retention sweep');
  if (typeof ctx.tryFeature?.housekeeping === 'function') await ctx.tryFeature.housekeeping(nowMs);
  return { purged: r.purged, files: unlinked, counters };
}

/**
 * @param {any} ctx @param {any} log @param {{intervalMs?:number}} [o] @returns {() => void} stop
 */
export function scheduleRetentionSweep(ctx, log, o = {}) {
  const timer = setInterval(() => {
    retentionSweep(ctx, log).catch((err) => log.error({ err: { message: err?.message } }, 'retention sweep failed'));
  }, o.intervalMs ?? ctx.config.PURGE_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
