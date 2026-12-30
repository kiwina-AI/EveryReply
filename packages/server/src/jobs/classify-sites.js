// Start-up step 6: load the stored site address classification and classify
// every site that has none yet. A host that does not resolve stays
// unclassified and is classified at its next read.
import { sitesOf } from '../sites/index.js';
import { hostOf } from '../sites/address-kinds.js';

/** @param {any} ctx @param {any} log */
export async function classifySites(ctx, log) {
  const sites = sitesOf(ctx, log);
  await sites.addressKinds.load();
  for (const s of await ctx.store.listTenants()) {
    const host = hostOf(s.site_url);
    if (!host || sites.addressKinds.kindOf(host)) continue;
    try {
      await sites.classifySite(s.site_url);
    } catch (err) {
      log.warn({ site: s.id, err: { message: err?.message } }, 'site address not classified');
    }
  }
}
