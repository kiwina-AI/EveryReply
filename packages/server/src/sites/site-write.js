// The per-site write order: every write to a site takes the site's lock,
// re-reads the site (404 when gone) and hands the fresh row to the work. Writes
// to one site never interleave; writes to different sites run freely.
import { isId } from '../../../core/src/ids.js';

export function createSiteLocks() {
  /** @type {Map<string, Promise<unknown>>} */
  const tails = new Map();

  /** Run fn while holding the lock for one site id. */
  function withSiteLock(id, fn) {
    const prev = tails.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    tails.set(id, tail);
    tail.then(() => { if (tails.get(id) === tail) tails.delete(id); });
    return run;
  }

  /**
   * @template T
   * @param {any} store
   * @param {string} id
   * @param {(site:any) => Promise<T>} fn
   * @returns {Promise<{gone:true} | {gone:false, value:T}>}
   */
  async function siteWrite(store, id, fn) {
    if (!isId(id)) return { gone: true };
    return /** @type {any} */ (withSiteLock(id.toLowerCase(), async () => {
      const site = await store.getTenant(id);
      if (!site) return { gone: true };
      return { gone: false, value: await fn(site) };
    }));
  }

  return { withSiteLock, siteWrite };
}
