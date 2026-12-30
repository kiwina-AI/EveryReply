// Forgetting Overview dismissals whose situation has ended: one sweep
// per site at a time, a request during a sweep asks for one more pass,
// and the write re-reads the stored list inside the site's queue so a dismissal
// made meanwhile is kept.
import { servicesOf } from '../services/index.js';
import { attentionInput } from './overview.js';
import { liveDismissals, DISMISSED_MAX } from './attention.js';

/**
 * A site's dismissal list after one change: the key added at the end or
 * removed; at most 200 keys, oldest dropped.
 * @param {string[]} list @param {string} key @param {boolean} on
 */
export function withDismissal(list, key, on) {
  const rest = (Array.isArray(list) ? list : []).filter((k) => k !== key);
  if (on) rest.push(key);
  return rest.slice(Math.max(0, rest.length - DISMISSED_MAX));
}

/** @param {any} ctx @param {{log:any}} sites */
export function createDismissals(ctx, sites) {
  const running = new Map();
  const again = new Set();

  /** One pass over one site. @param {string} id */
  async function sweepOnce(id) {
    const site = await ctx.store.getTenant(id);
    if (!site || !(site.dismissed ?? []).length) return;
    const { rows } = await attentionInput(ctx, site);
    const keep = new Set(liveDismissals(site.dismissed, rows));
    const stale = site.dismissed.filter((k) => !keep.has(k));
    if (!stale.length) return;
    await ctx.siteLocks.siteWrite(ctx.store, id, async (fresh) => {
      const next = (fresh.dismissed ?? []).filter((k) => !stale.includes(k));
      if (next.length !== (fresh.dismissed ?? []).length) await ctx.store.updateTenant(id, { dismissed: next });
    });
  }

  /**
   * Sweep one site; while a sweep runs, further requests fold into one more pass.
   * @param {string} id @returns {Promise<void>}
   */
  function sweep(id) {
    const key = String(id).toLowerCase();
    if (running.has(key)) { again.add(key); return running.get(key); }
    const run = (async () => {
      try {
        do {
          again.delete(key);
          await sweepOnce(key);
        } while (again.has(key));
      } catch (err) {
        sites.log.warn({ site: key, err: { message: err?.message } }, 'dismissal sweep failed');
      } finally {
        running.delete(key);
        again.delete(key);
      }
    })();
    running.set(key, run);
    return run;
  }

  /** The minute sweep: the address row, then every listed site in turn. */
  async function sweepAll() {
    await servicesOf(ctx).publicUrl.sweep();
    for (const s of await ctx.store.listTenants()) await sweep(s.id);
  }

  return { sweep, sweepAll, sweepOnce, get busy() { return running.size; } };
}
