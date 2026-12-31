// Building a demonstration after the gate: blocklist, an installation's own
// site, the Crawl-delay ceiling, the whole catalogue with robots obeyed, the
// shallowest pages read inside the time budget, then the temporary site. A
// website that cannot be read is a refusal with one sentence and one code.
import { t } from '../strings.js';
import { buildCatalogue, bindSiteRead } from '../catalogue.js';
import { readPage } from '../page-read.js';
import { pageWords, keywordTitles, eachLimited, ENRICH_CONCURRENCY } from '../enrich.js';
import { TIMEOUTS } from '../reader.js';
import { codeOf, READ_CODES, DNS_FAILURE_CODES } from '../read-error.js';
import { demoHost } from './address.js';
import { demoKey } from './keys.js';
import { recordTryEvent } from './stats.js';

const REFUSING = new Set([401, 403, 405, 406, 451]);
const NETWORK_CODE = /^[A-Z_]{3,40}$/;

/** @typedef {{status:number, body:any}} Answer */

/**
 * The failure code and the visitor's sentence for a website that could not be read.
 * @param {unknown} err @param {string} display @param {boolean|null} [nameMissing] true when a DNS check found no such name
 */
export function buildFailure(err, display, nameMissing = null) {
  const e = /** @type {any} */ (err);
  const code = codeOf(err);
  const say = (key) => t(key, { host: display });
  if (code === READ_CODES.PRIVATE_ADDRESS) return { code: 'private_address', error: say('api.error.try.private-address') };
  if (code === READ_CODES.ROBOTS_DISALLOWED) return { code: 'robots_disallowed', error: say('api.error.try.not-permitted') };
  if (code === READ_CODES.CRAWL_DELAY) return { code: 'robots_crawl_delay', error: say('api.error.try.not-permitted') };
  if (code === READ_CODES.ROBOTS_UNREACHABLE) return { code: 'robots_unreachable', error: say('api.error.try.unreadable') };
  const status = Number.isInteger(e?.status) ? e.status : null;
  if (code === READ_CODES.HTTP_STATUS && status) {
    if (REFUSING.has(status)) return { code: `http_${status}`, error: say('api.error.try.not-permitted') };
    if (status === 429 || status >= 500) return { code: `http_${status}`, error: say('api.error.try.unavailable-site') };
    return { code: `http_${status}`, error: say('api.error.try.unreadable') };
  }
  if (DNS_FAILURE_CODES.has(code)) return { code: `net_${code}`, error: say('api.error.try.not-found') };
  if (code !== 'UNKNOWN' && NETWORK_CODE.test(code)) return { code: `net_${code}`, error: say('api.error.try.unreadable') };
  if (nameMissing === true) return { code: 'net_ENOTFOUND', error: say('api.error.try.not-found') };
  return { code: 'site_unreachable', error: say('api.error.try.unreadable') };
}

/** Whether a failure carries neither an HTTP status nor a network code. @param {unknown} err */
export function failureUnexplained(err) {
  return buildFailure(err, '').code === 'site_unreachable';
}

/** Path depth: the number of non-empty path segments. @param {string} url */
function depthOf(url) {
  try { return new URL(url).pathname.split('/').filter(Boolean).length; } catch { return Number.MAX_SAFE_INTEGER; /* not an address */ }
}

/** The pages read while the visitor waits: all, or the shallowest `max` (catalogue order breaks ties). */
export function inlinePages(entries, max) {
  if (entries.length <= max) return entries.slice();
  return entries.map((e, i) => ({ e, i, d: depthOf(e.url) }))
    .sort((a, b) => a.d - b.d || a.i - b.i).slice(0, Math.max(0, max)).map((x) => x.e);
}

/**
 * Read pages for titles until the budget ends; pages not read by then keep
 * their bare addresses. Only the pages that fit the Crawl-delay are queued.
 * When the budget ends, the reads still in flight are aborted and none starts.
 * @param {{url:string, title:string}[]} entries @param {{readPage:(url:string, signal:AbortSignal) => Promise<any>,
 *   inlineMax:number, delayS:number, budgetMs:number, started:number, now:() => number}} o
 */
export async function readInline(entries, o) {
  let targets = inlinePages(entries, o.inlineMax);
  const left = () => o.budgetMs - (o.now() - o.started);
  if (o.delayS > 0) targets = targets.slice(0, Math.max(0, Math.floor(left() / (o.delayS * 1000))));
  const pages = [];
  const over = new AbortController();
  let timer;
  const reading = eachLimited(targets, ENRICH_CONCURRENCY, async (e) => {
    if (over.signal.aborted || left() <= 0) return;
    try {
      const r = await o.readPage(e.url, over.signal);
      if (!over.signal.aborted) pages.push({ url: e.url, title: r.model.title, words: pageWords(r.model.text) });
    } catch { /* a page that cannot be read, or read past the budget, keeps its bare address */ }
  });
  const budget = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, left())); });
  try { await Promise.race([reading, budget]); } finally {
    clearTimeout(timer);
    over.abort();
  }
  const titles = keywordTitles(pages);
  return entries.map((e) => (titles.has(e.url) ? { ...e, title: titles.get(e.url) } : e));
}

/**
 * @param {{origin:string, display:string}} site
 * @param {{store:any, limits:import('./limits.js').Limits, secret:string, now:() => number,
 *   reader:{fetchPublic:Function, robotsFor:Function}, nameExists?:(host:string) => Promise<boolean|null>,
 *   deleteSite:(id:string) => Promise<void>}} deps
 * @returns {Promise<Answer>}
 */
export async function buildDemonstration(site, deps) {
  const { store, limits } = deps;
  const started = deps.now();
  const host = demoHost(site.origin);
  const display = site.display;
  const refuse = async (code, error) => {
    await recordTryEvent(store, { kind: 'build', host: display || host, code }, deps.now());
    return { status: 422, body: { error, code } };
  };
  if (!host) return refuse('invalid_url', t('api.error.try.invalid-host'));
  const bound = bindSiteRead(deps.reader, { siteUrl: site.origin, consent: 'none', robotsMode: 'obey', timeoutMs: TIMEOUTS.question });
  let robots = null;
  try { robots = await bound.robotsFor(new URL(site.origin).origin); } catch { robots = null; /* unread robots.txt counts as no delay */ }
  const delayS = robots?.kind === 'rules' && typeof robots.delay === 'number' ? robots.delay : 0;
  if (delayS > limits.max_crawl_delay_s) return refuse('robots_crawl_delay', t('api.error.try.robots-crawl-delay'));
  let entries;
  try {
    entries = (await buildCatalogue({ siteUrl: site.origin, read: bound.read, robotsFor: bound.robotsFor, robotsMode: 'obey',
      excludes: [], maxStored: limits.max_pages, now: deps.now })).entries;
  } catch (err) {
    const missing = deps.nameExists && failureUnexplained(err) ? (await deps.nameExists(host)) === false : null;
    const f = buildFailure(err, display, missing);
    return refuse(f.code, f.error);
  }
  if (entries.length === 0) {
    // An empty catalogue from a robots file that could not be read is a site not read, not a refusal by its owner.
    if (robots === null || robots.kind === 'unreachable') {
      const f = buildFailure({ code: READ_CODES.ROBOTS_UNREACHABLE }, display);
      return refuse(f.code, f.error);
    }
    return refuse('robots_disallowed', t('api.error.try.not-permitted', { host: display }));
  }
  const pageOf = (url, signal) => readPage(url, { read: /** @type {any} */ (bound.read), readOptions: { timeoutMs: TIMEOUTS.enrich, signal } });
  const index = await readInline(entries, { readPage: pageOf, inlineMax: limits.inline_max, delayS,
    budgetMs: limits.read_budget_ms, started, now: deps.now });
  const created = await store.createTenant({ name: display, site_url: site.origin, site_index: index, robots_mode: 'obey',
    expires_at: new Date(deps.now() + limits.lifetime_ms).toISOString() });
  if (!created.ok) throw new Error(`try: the demonstration could not be stored (${created.code})`);
  const row = created.row;
  // A takedown that landed while the pages were read wins: the new demonstration is removed at once.
  if (await store.isBlocked(host)) {
    await deps.deleteSite(row.id);
    return refuse('domain_blocked', t('api.error.try.domain-blocked'));
  }
  await recordTryEvent(store, { kind: 'build', host: display, code: 'built', tenantId: row.id }, deps.now());
  return { status: 200, body: { id: row.id, key: await demoKey(deps.secret, row.id), host: row.name,
    expires_at: row.expires_at, pages: index.length } };
}
