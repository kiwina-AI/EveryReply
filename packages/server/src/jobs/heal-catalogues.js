// Stale catalogue heal: once, 5 seconds after start, every site whose catalogue
// has pages but no titles is given titles, one site at a time; one site's
// failure is logged and the sweep goes on.
import { sitesOf } from '../sites/index.js';
import { lacksTitles } from '../sites/catalogue-merge.js';
import { scheduleJob } from './schedule.js';

export const HEAL_DELAY_MS = 5000;

/** One pass over every site. @param {any} ctx @param {any} log */
export async function healCatalogues(ctx, log) {
  const sites = sitesOf(ctx, log);
  for (const s of await ctx.store.listTenants()) {
    try {
      const site = await ctx.store.getTenant(s.id);
      if (site && lacksTitles(site.site_index)) await sites.learner.enrichStored(site.id);
    } catch (err) {
      log.warn({ site: s.id, err: { message: err?.message } }, 'stale index refresh failed');
    }
  }
}

/**
 * Schedule the heal; the timer never keeps the process alive.
 * @param {any} ctx @param {any} log @param {{delayMs?:number}} [o] @returns {() => Promise<void>} stop
 */
export function scheduleCatalogueHeal(ctx, log, o = {}) {
  return scheduleJob(() => healCatalogues(ctx, log).catch((err) => log.warn({ err: { message: err?.message } }, 'stale index refresh failed')),
    o.delayMs ?? HEAL_DELAY_MS, { repeat: false });
}
