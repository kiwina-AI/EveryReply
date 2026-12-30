// The Preview service: the previewed page for /demo/:id/site, the render state,
// the warm-up and the start-up read of the kept render. One instance per
// server; server.js keeps it on ctx.preview and its warm-up on ctx.previewWarm.
import { nowMs } from '../util/clock.js';
import { tmpdir } from 'node:os';
import { t } from '../../../core/src/strings.js';
import { baseHost } from '../../../core/src/scope.js';
import { failureSentence } from '../../../core/src/read-failure.js';
import { TIMEOUTS } from '../../../core/src/reader.js';
import { createRenderer } from '../../../core/src/render.js';
import { createProviderFetch } from '../../../core/src/provider-fetch.js';
import { sitesOf } from '../sites/index.js';
import { createRenders } from './renders.js';
import { createRenderDisk, renderDirOf } from './render-disk.js';
import { createWarmUp } from './warm.js';
import { unpreviewable } from './previewable.js';
import { sanitisePreview } from './sanitise.js';
import { robotsModeOf } from '../sites/learn.js';
import { fallbackPage, holdingPage } from '../pages/preview-frames.js';

/**
 * Whether an address is at a private address (never sent to the remote renderer):
 * its recorded classification, else its host resolved here; a name that does not
 * resolve here is not sent either.
 * @param {any} ctx
 */
export function privateAddress(ctx) {
  return async (/** @type {string} */ url) => {
    let host;
    try { host = new URL(url).hostname; } catch { return true; /* not an address */ }
    // A recorded private host is private; any other is resolved again now, a name can change its address.
    if (ctx.sites?.addressKinds?.kindOf(host) === 'private') return true;
    const found = await ctx.sites?.reader?.().guard?.classifyHost(host);
    return found !== 'public';
  };
}

/**
 * @param {any} ctx the server context; pages are read through the server's one outbound reader
 * @param {{fetchImpl?:typeof fetch, renderer?:any, now?:() => number, disk?:any}} [o]
 */
export function createPreview(ctx, o = {}) {
  const now = o.now ?? (() => nowMs(ctx));
  const renderer = o.renderer ?? createRenderer({ config: ctx.config, now, isPrivate: privateAddress(ctx),
    providerFetch: createProviderFetch({ config: ctx.config, fetchImpl: o.fetchImpl }) });
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const storePath = typeof ctx.env?.JSON_STORE_PATH === 'string' && ctx.env.JSON_STORE_PATH.trim() ? ctx.env.JSON_STORE_PATH.trim() : null;
  const disk = o.disk !== undefined ? o.disk
    : createRenderDisk(renderDirOf({ storePath, cwd: process.cwd(), port: ctx.config.PORT, uid, tmp: tmpdir() }), { uid, log: ctx.log });
  const renders = createRenders({ renderer, disk, now });

  /** Read a site's home page under its robots mode, as indexing does. @param {any} site */
  function readHome(site) {
    return sitesOf(ctx, ctx.log).reader().fetchPublic(site.site_url, {
      consent: site.expires_at ? 'none' : 'owner', robots: robotsModeOf(site),
      scope: baseHost(site.site_url), lane: 'visitor', timeoutMs: TIMEOUTS.preview,
    });
  }

  const warm = createWarmUp({ store: ctx.store, renders, readHome, now, log: ctx.log });

  /**
   * The document for the Preview frame: the sanitised page with the assistant,
   * the holding page, or the fallback page.
   * @param {string} siteId @param {string} widgetUrl absolute, with the ask ticket
   * @returns {Promise<string>}
   */
  async function sitePage(siteId, widgetUrl) {
    const site = await ctx.store.getTenant(siteId);
    if (!site || !site.site_url) return fallbackPage({ reason: t('preview.fallback.no-site'), widgetUrl });
    let page;
    try { page = await readHome(site); } catch (err) {
      return fallbackPage({ reason: failureSentence(err, site.site_url), widgetUrl });
    }
    const choice = await renders.choose(siteId, page.url, page.text);
    if ('holding' in choice) return holdingPage();
    const cannot = () => fallbackPage({ reason: t('preview.fallback.unrenderable'),
      closing: t('preview.fallback.unrenderable-closing'), widgetUrl });
    if (unpreviewable(choice.html, choice.rendered, page.url)) return cannot();
    return sanitisePreview(choice.html, { base: page.url, widgetUrl }) ?? cannot();
  }

  return {
    sitePage,
    /** @param {string} siteId */
    // The screen knows pending, ready and none: a failed render is ready for the page as served.
    renderState: (siteId) => { const st = renders.stateOf(siteId); return st === 'served' ? 'ready' : st; },
    warm,
    /** Start-up: read the kept render back as stale. Never throws. */
    load: () => renders.load().catch(() => false),
    renders,
  };
}
