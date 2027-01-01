// Preview warm-up: prepare the
// render of the first site's home page before the Preview screen is opened.
// It never fails or delays the request that triggered it.

export const LOCKOUT_MS = 20000;
export const MEMORY_MS = 5 * 60000;

/**
 * @param {{store:{listTenants():Promise<any[]>, getTenant(id:string):Promise<any>},
 *   renders:{configured:boolean, freshEntry(url:string):boolean, needsRendering(html:string, url:string):boolean,
 *     start(url:string, html:string):Promise<any>},
 *   readHome:(site:any) => Promise<{url:string, text:string}>, now?:() => number, log?:any}} deps
 * @returns {(() => void) & {settled:() => Promise<void>, remembered:() => number}}
 */
export function createWarmUp({ store, renders, readHome, now = Date.now, log = null }) {
  let running = null;
  let lastStart = Number.NEGATIVE_INFINITY;
  /** Per website address: the address the last fetch landed on, and a quiet-until time. */
  /** @type {Map<string, {landed?:string, quietUntil?:number}>} */
  const memory = new Map();

  async function once() {
    const first = (await store.listTenants())[0];
    if (!first || !first.site_url) return;
    const siteUrl = first.site_url;
    // Only the first site's current address is remembered: an address it no longer has is forgotten.
    if (!memory.has(siteUrl)) memory.clear();
    const m = memory.get(siteUrl) ?? {};
    if (m.landed && renders.freshEntry(m.landed)) return;
    if (m.quietUntil !== undefined && now() < m.quietUntil) return;
    const site = (await store.getTenant(first.id)) ?? first;
    let page;
    try { page = await readHome(site); } catch (err) {
      memory.set(siteUrl, { quietUntil: now() + MEMORY_MS });
      return;
    }
    if (!renders.needsRendering(page.text, page.url)) {
      memory.set(siteUrl, { landed: page.url, quietUntil: now() + MEMORY_MS });
      return;
    }
    memory.set(siteUrl, { landed: page.url });
    if (renders.freshEntry(page.url)) return;
    renders.start(page.url, page.text);
    lastStart = now();
  }

  const warm = () => {
    if (!renders.configured || running || now() - lastStart < LOCKOUT_MS) return;
    running = once().catch((err) => { log?.warn?.({ err: err?.code ?? String(err) }, 'preview warm-up skipped'); })
      .finally(() => { running = null; });
  };
  /** Resolves when the warm-up in progress (if any) has finished; for tests. */
  warm.settled = () => running ?? Promise.resolve();
  /** The addresses remembered; for tests. */
  warm.remembered = () => memory.size;
  return warm;
}
