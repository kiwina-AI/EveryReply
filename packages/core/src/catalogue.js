// Catalogue building ("learning" a site): sitemaps first, home-page links when
// sitemaps give nothing, scope before any request, robots in obey mode,
// canonical addresses, a cap that is counted and reported.
import { parseSitemap, looksLikeSitemap } from './sitemap.js';
import { sitemapHints, isAllowed } from './robots.js';
import { inScope, baseHost, canonicalUrl, slugOf, homeUrl, tryUrl, stripCredentials } from './scope.js';
import { pageModel } from './page-model.js';
import { ruleMatcher } from './excludes.js';
import { isAsset } from './action-links.js';

export const WALK = Object.freeze({ maxDocuments: 50, maxQueue: 50, budgetMs: 40000 });
export const THIN_CATALOGUE = 2;

/**
 * @typedef {{url:string, slug:string, title:string}} Entry
 * @typedef {(url:string, opts?:{from?:string, timeoutMs?:number, signal?:AbortSignal|null}) => Promise<{url:string, text:string}>} Read
 * @typedef {(origin:string) => Promise<import('./robots-cache.js').RobotsState>} RobotsFor
 */

/**
 * Walk the sitemaps of an origin. Every address is scope-checked before it is
 * requested; child reads carry the origin as their starting address.
 * @param {string} origin @param {{read:Read, robotsFor:RobotsFor, base:string, maxPages:number, now?:() => number}} deps
 */
export async function walkSitemaps(origin, { read, robotsFor, base, maxPages, now = Date.now }) {
  const started = now();
  const queue = [];
  const queued = new Set();
  const enqueue = (u) => {
    if (queue.length >= WALK.maxQueue || queued.has(u)) return;
    const parsed = tryUrl(u);
    if (!parsed || !inScope(parsed, base)) return;
    queued.add(u);
    queue.push(u);
  };
  try {
    const state = await robotsFor(origin);
    if (state.kind === 'rules') for (const h of sitemapHints(state.text, origin)) enqueue(h);
  } catch { /* robots.txt unread; the fixed sitemap addresses are still tried */ }
  enqueue(origin + '/sitemap.xml');
  enqueue(origin + '/sitemap_index.xml');
  const pages = [];
  const seen = new Set();
  let documents = 0;
  let stopped = null;
  for (let i = 0; i < queue.length; i++) {
    if (documents >= WALK.maxDocuments) { stopped = 'documents'; break; }
    const left = WALK.budgetMs - (now() - started);
    if (left <= 0) { stopped = 'time'; break; }
    if (pages.length >= maxPages) { stopped = 'pages'; break; }
    documents++;
    let doc;
    try {
      doc = await read(queue[i], { from: origin, timeoutMs: Math.min(12000, left) });
    } catch { continue; /* a sitemap that cannot be read is skipped */ }
    const { isIndex, locs, truncated } = parseSitemap(doc.text);
    if (truncated) stopped = stopped ?? 'locs';
    for (const loc of locs) {
      const u = tryUrl(loc, doc.url);
      if (!u || !inScope(u, base)) continue;
      u.hash = '';
      if (isIndex || looksLikeSitemap(u)) { enqueue(u.href); continue; }
      // A file a sitemap lists (a PDF, a picture) is never a page, as on the home page.
      if (isAsset(u) || seen.has(u.href)) continue;
      if (pages.length >= maxPages) { stopped = 'pages'; break; }
      seen.add(u.href);
      pages.push(u.href);
    }
  }
  return { pages, documents, stopped };
}

/**
 * Build a site's catalogue.
 * @param {{siteUrl:string, read:Read, robotsFor:RobotsFor, robotsMode?:'obey'|'warn',
 *   excludes?:string[], maxStored:number, now?:() => number, log?:(event:string, data:object) => void}} o
 */
export async function buildCatalogue(o) {
  const siteUrl = stripCredentials(o.siteUrl);
  const site = tryUrl(siteUrl);
  if (!site) throw new TypeError('catalogue: site address does not parse');
  const base = baseHost(siteUrl);
  const obey = (o.robotsMode ?? 'obey') === 'obey';
  const excludes = o.excludes ?? [];
  const walkLimit = o.maxStored + 1;
  const deps = { read: o.read, robotsFor: o.robotsFor, base, maxPages: walkLimit, now: o.now };
  let found = (await walkSitemaps(site.origin, deps)).pages;
  let source = 'sitemap';
  if (found.length === 0) {
    source = 'links';
    const home = await o.read(siteUrl, {});
    found = pageModel(home.text, home.url).hrefs.filter((h) => inScope(h, base));
    const landed = tryUrl(home.url);
    if (found.length === 0 && landed && landed.origin !== site.origin && inScope(landed, base)) {
      found = (await walkSitemaps(landed.origin, deps)).pages;
      source = 'sitemap';
    }
  }
  const allowed = await robotsFilter(found, obey, o.robotsFor, { now: o.now });
  const seen = new Set();
  /** @type {Entry[]} */
  const all = [];
  const ignored = ruleMatcher(excludes);
  for (const url of allowed) {
    if (!inScope(url, base) || ignored(url) !== null) continue;
    const c = canonicalUrl(url, siteUrl);
    if (!c || seen.has(c)) continue;
    seen.add(c);
    all.push({ url: c, slug: slugOf(c), title: '' });
  }
  const homeCanon = canonicalUrl(homeUrl(siteUrl), siteUrl);
  const hasHome = all.some((e) => e.url === homeCanon);
  if (!hasHome && ignored(homeCanon) === null && (await robotsFilter([homeCanon], obey, o.robotsFor)).length) {
    all.unshift({ url: homeCanon, slug: 'home', title: '' });
  }
  const available = all.length;
  const entries = all.slice(0, o.maxStored);
  const capped = available > o.maxStored;
  const truncations = capped ? [{ what: 'catalogue', kept: entries.length, total: available }] : [];
  if (entries.length <= THIN_CATALOGUE) o.log?.('catalogue.suspicious', { site: site.origin, count: entries.length });
  return { entries, available, capped, source, truncations };
}

/**
 * In obey mode keep only the addresses robots.txt allows (scope is checked by
 * the caller first); an unreachable robots.txt allows nothing.
 * @param {string[]} urls @param {boolean} obey @param {RobotsFor} robotsFor
 * @param {{now?:() => number, budgetMs?:number}} [o] the robots reads stop at the budget (WALK.budgetMs by default)
 */
export async function robotsFilter(urls, obey, robotsFor, o = {}) {
  if (!obey) return urls;
  const now = o.now ?? Date.now;
  const deadline = now() + (o.budgetMs ?? WALK.budgetMs);
  const byOrigin = new Map();
  const out = [];
  for (const url of urls) {
    // Matching rules costs time too: past the budget, no further address is admitted.
    if (now() > deadline) break;
    const u = tryUrl(url);
    if (!u) continue;
    if (!byOrigin.has(u.origin)) {
      // Past the budget, an origin whose robots.txt is not yet read is treated as unread: nothing allowed.
      if (now() > deadline) byOrigin.set(u.origin, { kind: 'unreachable', code: null });
      else {
        try { byOrigin.set(u.origin, await robotsFor(u.origin)); } catch { byOrigin.set(u.origin, { kind: 'unreachable', code: null }); /* robots.txt unread, nothing allowed */ }
      }
    }
    const state = byOrigin.get(u.origin);
    if (state.kind === 'none' || (state.kind === 'rules' && isAllowed(state.rules, url))) out.push(url);
  }
  return out;
}

/**
 * Bind the reader to one site: its consent, robots mode and scope, background
 * lane. The result feeds buildCatalogue and enrichment.
 * @param {{fetchPublic:Function, robotsFor:Function}} reader
 * @param {{siteUrl:string, consent:'owner'|'none', robotsMode?:'obey'|'warn', timeoutMs?:number}} site
 * @returns {{read:Read, robotsFor:RobotsFor}}
 */
export function bindSiteRead(reader, { siteUrl, consent, robotsMode = 'obey', timeoutMs = 12000 }) {
  const scope = baseHost(siteUrl);
  return {
    read: (url, o = {}) => reader.fetchPublic(url, {
      consent, robots: robotsMode, scope, lane: 'background', from: o.from ?? null, timeoutMs: o.timeoutMs ?? timeoutMs,
      signal: o.signal ?? null,
    }),
    robotsFor: (origin) => reader.robotsFor(origin, consent),
  };
}
