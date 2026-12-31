// The retention sweep, every PURGE_INTERVAL_MS (first run one interval after
// start): turns past each site's retention with their files, then the
// daily visitor, unverified and Turnstile counters older than two days,
// the Try log past its 30 days whether or not the Try feature is installed,
// then the Try feature's own housekeeping when installed.
import { nowMs as clockMs } from '../util/clock.js';
import { dayPeriod } from '../../../core/src/spend-store.js';
import { unlinkAfter } from '../util/unlink-after.js';
import { sitesOf } from '../sites/index.js';
import { LOG_DAYS } from '../../../core/src/try/limits.js';
import { scheduleJob } from './schedule.js';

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
  // A Try log row holds a visitor's question and its answer: it goes at 30 days even where the Try feature was removed.
  const tryLog = await ctx.store.pruneTryLog(new Date(nowMs - LOG_DAYS * DAY_MS));
  if (r.purged || unlinked || counters || tryLog) log.info({ purged: r.purged, files: unlinked, counters, try_log: tryLog }, 'retention sweep');
  if (typeof ctx.tryFeature?.housekeeping === 'function') await ctx.tryFeature.housekeeping(nowMs);
  return { purged: r.purged, files: unlinked, counters };
}

/**
 * @param {any} ctx @param {any} log @param {{intervalMs?:number}} [o] @returns {() => Promise<void>} stop
 */
export function scheduleRetentionSweep(ctx, log, o = {}) {
  return scheduleJob(() => retentionSweep(ctx, log).catch((err) => log.error({ err: { message: err?.message } }, 'retention sweep failed')),
    o.intervalMs ?? ctx.config.PURGE_INTERVAL_MS, { repeat: true });
}
