// Learning and re-reading a site: the catalogue build, inline or background titles,
// the readability probe, the home-page render after the response, and every
// catalogue write laid onto what is stored, inside the site's queue.
import { HOME_RENDER } from '../../../core/src/render-text.js';
import { buildCatalogue, bindSiteRead } from '../../../core/src/catalogue.js';
import { enrichCatalogue } from '../../../core/src/enrich.js';
import { readPage } from '../../../core/src/page-read.js';
import { probeReadability } from '../../../core/src/readability.js';
import { visibleCatalogue, ruleMatcher } from '../../../core/src/excludes.js';
import { TIMEOUTS } from '../../../core/src/reader.js';
import { pageModel } from '../../../core/src/page-model.js';
import { inScope, baseHost, canonicalUrl, slugOf } from '../../../core/src/scope.js';
import { layOnto, mergeTitles, appendRendered, entriesOf } from './catalogue-merge.js';

export const RENDER_LINKS_MAX = 400;
export { HOME_RENDER };

/** @param {any} site */
export function robotsModeOf(site) { return site?.robots_mode === 'obey' || site?.expires_at ? 'obey' : 'warn'; }

/** Whose word a read of the site stands on: a demonstration's never the website owner's. @param {any} site @returns {'owner'|'none'} */
export function consentOf(site) { return site?.expires_at ? 'none' : 'owner'; }

/** Non-ignored pages of a catalogue. @param {object[]} entries @param {string[]} excludes */
export function countReadable(entries, excludes) {
  return visibleCatalogue(entriesOf(entries), excludes ?? [], Number.MAX_SAFE_INTEGER).visible.length;
}

/**
 * @param {{ctx:any, reader:() => any, siteLocks:any, store:any, config:any, log:any}} d
 */
/**
 * A set that counts: a key added twice stays in until it is deleted twice.
 * @returns {{add:(k:string) => void, delete:(k:string) => void, has:(k:string) => boolean}}
 */
export function countedMarks() {
  /** @type {Map<string, number>} */
  const n = new Map();
  return {
    add: (k) => { n.set(k, (n.get(k) ?? 0) + 1); },
    delete: (k) => { const left = (n.get(k) ?? 0) - 1; if (left > 0) n.set(k, left); else n.delete(k); },
    has: (k) => n.has(k),
  };
}

export function createLearner(d) {
  const { store, config } = d;
  /** Sites whose titles are being fetched in the background. */
  /** Enrichments running per site: two at once for one site keep it enriching until the last ends. */
  const enriching = countedMarks();
  /** Background work, for tests and shutdown. */
  const pending = new Set();
  const inlineMax = () => config.ENRICH_INLINE_MAX;

  /** @param {string} siteUrl @param {'obey'|'warn'} robotsMode @param {number} timeoutMs @param {'owner'|'none'} consent */
  function bound(siteUrl, robotsMode, timeoutMs, consent) {
    return bindSiteRead(d.reader(), { siteUrl, consent, robotsMode, timeoutMs });
  }

  /** @param {string} siteUrl @param {'obey'|'warn'} mode @param {number} timeoutMs @param {'owner'|'none'} consent */
  function pageReader(siteUrl, mode, timeoutMs, consent) {
    const b = bound(siteUrl, mode, timeoutMs, consent);
    return (url) => readPage(url, { read: /** @type {any} */ (b.read), readOptions: { timeoutMs } });
  }

  /** Build the catalogue (no ignore rules: stored whole). Read failures throw. @param {string} siteUrl @param {'obey'|'warn'} robotsMode @param {'owner'|'none'} consent */
  async function build(siteUrl, robotsMode, consent) {
    const b = bound(siteUrl, robotsMode, TIMEOUTS.question, consent);
    return buildCatalogue({
      siteUrl, read: b.read, robotsFor: b.robotsFor, robotsMode, excludes: [], maxStored: config.INDEX_MAX_STORED,
      log: (event, data) => d.log.warn({ ...data, event }, 'catalogue suspicious'),
    });
  }

  /** Titles for the non-ignored entries, read now. @param {string} siteUrl @param {'obey'|'warn'} robotsMode @param {any[]} entries @param {string[]} excludes @param {'owner'|'none'} consent */
  async function enrich(siteUrl, robotsMode, entries, excludes, consent) {
    return enrichCatalogue(entries, { readPage: pageReader(siteUrl, robotsMode, TIMEOUTS.enrich, consent), max: config.INDEX_ENRICH_MAX, excludes });
  }

  /** Whether the count of readable pages is enriched inside the request. @param {number} n */
  function inline(n) { return n >= 1 && n <= inlineMax(); }

  /** The readability probe of a learn. @param {string} siteUrl @param {'obey'|'warn'} robotsMode @param {any[]} entries @param {boolean} enrichedAny @param {'owner'|'none'} consent */
  async function probe(siteUrl, robotsMode, entries, enrichedAny, consent) {
    const read = pageReader(siteUrl, robotsMode, TIMEOUTS.probe, consent);
    return probeReadability(entries, { readText: async (url) => (await read(url)).model.text, enrichedAny });
  }

  /** Keep a promise in the pending set; failures are logged. @param {string} what @param {() => Promise<any>} fn */
  function background(what, fn) {
    const p = Promise.resolve().then(fn).catch((err) => d.log.warn({ err: { message: err?.message, code: err?.code } }, what));
    pending.add(p);
    p.finally(() => pending.delete(p));
    return p;
  }

  /**
   * Fetch titles for a stored catalogue and merge them in by address, inside
   * the site's queue. Marks the site as enriching meanwhile.
   * @param {string} id
   */
  async function enrichStored(id) {
    const site = await store.getTenant(id);
    if (!site) return;
    const key = String(id).toLowerCase();
    enriching.add(key);
    try {
      const snapshot = entriesOf(site.site_index);
      const r = await enrich(site.site_url, robotsModeOf(site), snapshot, site.excludes, consentOf(site));
      const before = new Map(snapshot.map((e) => [e.url, e.title ?? '']));
      const found = new Map();
      for (const e of r.entries) if (e.title && e.title !== before.get(e.url)) found.set(e.url, e.title);
      if (found.size === 0) return;
      await d.siteLocks.siteWrite(store, id, async (fresh) => store.setSiteIndex(id, mergeTitles(fresh.site_index, found, before)));
    } finally {
      enriching.delete(key);
    }
  }

  /**
   * The address a site's home page lands on after its redirects, or the site's own address when it cannot be read.
   * @param {string} siteUrl @param {'obey'|'warn'} mode @param {'owner'|'none'} consent
   */
  async function landedAt(siteUrl, mode, consent) {
    try {
      const r = await bound(siteUrl, mode, TIMEOUTS.question, consent).read(siteUrl);
      return typeof r?.url === 'string' && r.url !== '' ? r.url : siteUrl;
    } catch { return siteUrl; }
  }

  /**
   * Render the home page once: action links become site_links, pages the
   * render reveals are enriched (ignore rules honoured) and appended.
   * @param {string} id
   */
  async function renderHome(id) {
    const renderer = d.ctx.renderer;
    const site = await store.getTenant(id);
    if (!site || !renderer || typeof renderer.render !== 'function') return;
    const mode = robotsModeOf(site);
    // The home page is rendered, and its relative links read, at the address its redirects land on.
    const home = await landedAt(site.site_url, mode, consentOf(site));
    const html = await renderer.render(home, { robots: mode, consent: consentOf(site), ...HOME_RENDER });
    if (typeof html !== 'string' || html === '') return;
    const model = pageModel(html, home);
    const links = model.actionLinks.map((l) => ({ text: l.label, url: l.url }));
    const base = baseHost(site.site_url);
    const known = new Set(entriesOf(site.site_index).map((e) => e.url));
    const fresh = [];
    const ignored = ruleMatcher(site.excludes ?? []);
    for (const h of model.hrefs) {
      if (fresh.length >= RENDER_LINKS_MAX) break;
      const c = inScope(h, base) ? canonicalUrl(h, site.site_url) : null;
      // A page the ignore rules cover is not added to the catalogue, found by rendering or not.
      if (!c || known.has(c) || ignored(c) !== null) continue;
      known.add(c);
      fresh.push({ url: c, slug: slugOf(c), title: '' });
    }
    const titled = fresh.length ? (await enrich(site.site_url, mode, fresh, site.excludes, consentOf(site))).entries : [];
    // The page as rendered now names the action links: one it no longer shows is not kept.
    const linkKey = (/** @type {any} */ list) => JSON.stringify((Array.isArray(list) ? list : []).map((l) => [l?.text, l?.url]));
    const sameAs = (/** @type {any} */ row) => linkKey(links) === linkKey(row?.site_links);
    if (sameAs(site) && !titled.length) return;
    await d.siteLocks.siteWrite(store, id, async (now) => {
      // Compared with the row as stored now, not as read before the render.
      if (!sameAs(now)) await store.updateTenant(id, { site_links: links });
      // The ignore rules as stored now: a rule saved during the render covers what it revealed.
      const kept = titled.filter((e) => ruleMatcher(now.excludes ?? [])(e.url) === null);
      if (kept.length) await store.setSiteIndex(id, appendRendered(now.site_index, kept, config.INDEX_MAX_STORED));
    });
  }

  /**
   * Lay a fresh catalogue onto the stored one; the caller holds the site's lock
   * and passes the site as re-read inside it.
   * @param {any} now @param {object[]} entries @param {{keepRendered:boolean, patch?:object}} o
   */
  async function layAndStore(now, entries, o) {
    if (o.patch) await store.updateTenant(now.id, o.patch);
    return store.setSiteIndex(now.id, layOnto(now.site_index, entries, { keepRendered: o.keepRendered, max: config.INDEX_MAX_STORED }));
  }

  /** After a learn or re-read: background titles when not inline, then the render. */
  function after(id, readable) {
    const tasks = async () => {
      if (readable > inlineMax()) await enrichStored(id);
      await renderHome(id);
    };
    return background('site read follow-up failed', tasks);
  }

  return {
    build, enrich, inline, probe, after, enrichStored, renderHome,
    layAndStore,
    background,
    isEnriching: (id) => enriching.has(String(id).toLowerCase()),
    /** Resolve when every background task started so far has finished. */
    async idle() { while (pending.size) await Promise.allSettled([...pending]); },
  };
}
