// The end of demonstrations: a takedown by the website's owner (blocklist
// first, so a build in flight cannot slip in, then every demonstration of the
// host), and the sweep of expired ones. Deletion is the host's own site
// deletion, which removes rows, files, conversations and the question counter.
import { isId } from '../ids.js';
import { demoHost } from './address.js';
import { verifyDemoKey } from './keys.js';
import { originAllowed, originRefused } from './origin.js';
import { unknownTenant } from './ask.js';

/**
 * POST /api/try/:id/remove. Works whether or not the feature is switched on.
 * @param {{id:string, body:any, origin:string|null}} input
 * @param {{store:any, config:any, secret:string, deleteSite:(id:string) => Promise<void>}} deps
 */
export async function takeDown(input, deps) {
  if (!originAllowed(deps.config.TRY_ALLOWED_ORIGINS, input.origin)) return originRefused();
  const key = input.body && typeof input.body === 'object' ? input.body.try_key : undefined;
  const id = String(input.id);
  if (!isId(id) || !(await verifyDemoKey(deps.secret, id.toLowerCase(), key))) return unknownTenant();
  const site = await deps.store.getTenant(id);
  if (!site || !site.expires_at) return unknownTenant();
  const host = demoHost(site.site_url);
  if (!host) return unknownTenant();
  await deps.store.blockDomain(host, 'takedown');
  for (const other of await deps.store.temporaryTenantIdsForHost(host)) await deps.deleteSite(other);
  return { status: 200, body: { removed: true } };
}

/**
 * Delete every demonstration whose expiry has passed.
 * @param {{store:any, deleteSite:(id:string) => Promise<void>, now:() => number}} deps
 * @returns {Promise<number>} how many were deleted
 */
export async function sweepExpired(deps) {
  const ids = await deps.store.listExpiredTenantIds(new Date(deps.now()));
  for (const id of ids) await deps.deleteSite(id);
  return ids.length;
}
