// The site services shared by the site routes and the background jobs: the
// outbound reader for site reads, the address classification, the learner,
// the dismissal sweeper and the upload folder. One instance per server, kept
// on ctx.sites; built here on first use when server.js has not built it.
import { nowMs } from '../util/clock.js';
import { resolve } from 'node:path';
import { createFetchPublic } from '../fetch-public.js';
import { createAddressKinds, hostOf } from './address-kinds.js';
import { createLearner } from './learn.js';
import { createSiteLocks } from './site-write.js';
import { createDismissals } from './dismissals.js';

/**
 * @param {any} ctx server context; ctx.fetchTransport and ctx.resolve, when set,
 *   replace the network transport and name resolution (tests); ctx.transportLayer,
 *   when set at boot, wraps the transport
 * @param {{log?:any}} [o]
 */
export function createSites(ctx, o = {}) {
  const log = o.log ?? ctx.log ?? { warn() {}, info() {}, error() {} };
  if (!ctx.siteLocks) ctx.siteLocks = createSiteLocks();
  const addressKinds = createAddressKinds({ store: ctx.store });

  /** The fetchPublic reader: ctx.fetchPublic when present, else one built here. */
  function reader() {
    if (!ctx.fetchPublic) {
      ctx.fetchPublic = createFetchPublic({
        config: ctx.config, siteKind: (h) => addressKinds.kindOf(h),
        classifyUnknown: (h) => addressKinds.classify(h, (x) => ctx.fetchPublic.guard.classifyHost(x)),
        ...(ctx.fetchTransport ? { transport: ctx.fetchTransport } : {}),
        ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
        ...(ctx.transportLayer ? { layer: ctx.transportLayer } : {}),
      });
    }
    return ctx.fetchPublic;
  }

  /** Classify a site's host as public or private and remember it. @param {string} siteUrl */
  async function classifySite(siteUrl) {
    const host = hostOf(siteUrl);
    if (!host) return null;
    if (!addressKinds.loaded) await addressKinds.load();
    return addressKinds.classify(host, (h) => reader().guard.classifyHost(h));
  }

  const sites = {
    log,
    addressKinds,
    reader,
    classifySite,
    uploadDir: resolve(String(ctx.config.UPLOAD_DIR ?? './data/uploads')),
    now: () => nowMs(ctx),
    learner: createLearner({ ctx, reader, siteLocks: ctx.siteLocks, store: ctx.store, config: ctx.config, log }),
    dismissals: /** @type {any} */ (null),
  };
  sites.dismissals = createDismissals(ctx, sites);
  return sites;
}

/** @typedef {ReturnType<typeof createSites>} Sites */

/** The site services of this server. @param {any} ctx @param {any} [log] @returns {Sites} */
export function sitesOf(ctx, log) {
  if (!ctx.sites) ctx.sites = createSites(ctx, { log });
  return ctx.sites;
}
