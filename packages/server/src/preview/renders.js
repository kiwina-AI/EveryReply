// Rendered copies of previewed pages and the per-site render state
// of the Preview. One render per address at a time; a good
// render is fresh for 30 minutes, a failure is remembered for 60 seconds; at
// most 6 are held. States "pending" and "ready" lapse after 90 seconds.
import { cache } from '../../../core/src/cache.js';
import { pageModel } from '../../../core/src/page-model.js';
import { limitConcurrent } from '../util/limit.js';

export const FRESH_MS = 30 * 60000;
export const FAILED_MS = 60000;
export const MAX_RENDERS = 6;
export const WAIT_MS = 1500;
export const STATE_MS = 90000;

/**
 * @typedef {{ok:boolean, html:string|null, at:number, failedAt?:number}} Entry  failedAt: a refresh of a good render failed
 * @param {{renderer:{configured:boolean, render(url:string):Promise<string>},
 *   disk?:{save(url:string, html:string):Promise<boolean>, load():Promise<{url:string, html:string}|null>}|null,
 *   now?:() => number}} deps
 */
export function createRenders({ renderer, disk = null, now = Date.now }) {
  /** Disk writes still in progress; nobody waits for them except settled(). */
  const writes = new Set();
  const entries = cache({ name: 'preview-render', key: ['url'], ttlMs: Number.POSITIVE_INFINITY, max: MAX_RENDERS, now,
    invalidateOn: ['never emptied by an event: entries age by their own fresh and failed periods'] });
  /** @type {Map<string, Promise<Entry>>} */
  const inflight = new Map();
  /** @type {Map<string, {state:'pending'|'ready'|'served', at:number}>} */
  const states = new Map();
  const run = limitConcurrent(2);

  /** @param {string} url @returns {Entry|null} */
  const entryOf = (url) => entries.get({ url }) ?? null;
  /** @param {Entry} e */
  const fresh = (e) => (e.ok
    ? now() - e.at < FRESH_MS || (e.failedAt !== undefined && now() - e.failedAt < FAILED_MS)
    : now() - e.at < FAILED_MS);
  /** @param {string} html @param {string} url */
  const needsRendering = (html, url) => pageModel(html, url).needsRendering;

  /**
   * Start (or join) the render of an address. A render is accepted only when its
   * visible text is at least half the served page's.
   * @param {string} url @param {string} servedHtml @returns {Promise<Entry>}
   */
  function start(url, servedHtml) {
    const running = inflight.get(url);
    if (running) return running;
    const servedVisible = pageModel(servedHtml, url).visibleLength;
    const p = run(() => renderer.render(url)).then(
      (html) => (pageModel(html, url).visibleLength >= servedVisible / 2 ? html : null),
      () => null,
    ).then((html) => {
      const old = entryOf(url);
      /** @type {Entry} */
      let e;
      if (html !== null) e = { ok: true, html, at: now() };
      else if (old?.ok) e = { ...old, failedAt: now() };
      else e = { ok: false, html: null, at: now() };
      entries.set({ url }, e);
      if (html !== null && disk) {
        const write = disk.save(url, html).catch(() => false);
        writes.add(write);
        write.finally(() => writes.delete(write));
      }
      return e;
    }).finally(() => inflight.delete(url));
    inflight.set(url, p);
    return p;
  }

  function prune() {
    for (const [k, v] of states) if (now() - v.at >= STATE_MS) states.delete(k);
  }
  /** @param {string} siteId @param {'pending'|'ready'|'served'} state */
  function setState(siteId, state) {
    prune();
    states.set(siteId, { state, at: now() });
  }
  /** @param {string} siteId @returns {'pending'|'ready'|'served'|'none'} */
  function stateOf(siteId) {
    prune();
    return states.get(siteId)?.state ?? 'none';
  }

  /**
   * The markup to serve for a fetched page, or the holding page.
   * @param {string} siteId @param {string} url the landed address @param {string} servedHtml
   * @returns {Promise<{html:string, rendered:boolean}|{holding:true}>}
   */
  async function choose(siteId, url, servedHtml) {
    const served = { html: servedHtml, rendered: false };
    const e = entryOf(url);
    if (e?.ok) {
      if (!fresh(e) && renderer.configured) start(url, servedHtml);
      return { html: /** @type {string} */ (e.html), rendered: true };
    }
    if (e && fresh(e)) return served;
    if (!renderer.configured || !needsRendering(servedHtml, url)) return served;
    const p = start(url, servedHtml);
    let timer;
    const waited = new Promise((r) => { timer = setTimeout(r, WAIT_MS, null); });
    const done = await Promise.race([p, waited]);
    clearTimeout(timer);
    if (done) return done.ok ? { html: /** @type {string} */ (done.html), rendered: true } : served;
    setState(siteId, 'pending');
    // Ready when a render came back; served when it failed: the holding page gives way to the page as served.
    p.then((e) => { if (e?.ok) setState(siteId, 'ready'); else setState(siteId, 'served'); });
    return { holding: true };
  }

  /** Read the render kept on disk back as stale. */
  async function load() {
    const kept = disk ? await disk.load() : null;
    if (kept) entries.set({ url: kept.url }, { ok: true, html: kept.html, at: Number.NEGATIVE_INFINITY });
    return kept !== null;
  }

  return {
    configured: renderer.configured,
    choose, start, stateOf, setState, load, needsRendering,
    /** Resolves when every disk write started so far has finished. */
    settled: () => Promise.allSettled([...writes]),
    /** A fresh entry (a recent failure included) exists for the address. @param {string} url */
    freshEntry: (url) => { const e = entryOf(url); return !!e && fresh(e); },
    /** @param {string} url */
    entry: entryOf,
  };
}
