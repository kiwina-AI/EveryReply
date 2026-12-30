// Text capture through the headless renderer, for question-time reads and the
// home-page render after learning. In obey mode robots.txt is checked before
// any render; every attempt reads at most RENDER_CAP.
import { readJsonCapped } from './read-capped.js';
import { ReadError, READ_CODES } from './read-error.js';
import { PROVIDER_ENDPOINTS } from './provider-endpoints.js';
import { renderCredentials, RENDER_CAP } from './render.js';

export const QUESTION_RENDER = Object.freeze({ timeoutMs: 8000, attempts: 1 });
export const HOME_RENDER = Object.freeze({ timeoutMs: 30000, attempts: 3 });

/** The request body for a text capture. @param {string} url @param {number} timeoutMs */
export function textRenderBody(url, timeoutMs) {
  return {
    url,
    gotoOptions: { waitUntil: 'networkidle2', timeout: timeoutMs },
    waitForSelector: { selector: 'a[href]', timeout: Math.min(timeoutMs, 25000) },
    waitForTimeout: 3500,
    rejectResourceTypes: ['image', 'font', 'media'],
  };
}

/**
 * @param {{config:Record<string, any>, providerFetch:(purpose:'render', url:string, init?:RequestInit) => Promise<Response>,
 *   checkRobots:(url:URL, consent:string) => Promise<unknown>, log?:any, isPrivate?:(url:string) => boolean|Promise<boolean>}} d
 */
export function createTextRenderer(d) {
  const creds = renderCredentials(d.config);
  const endpoint = creds ? `${PROVIDER_ENDPOINTS.cloudflare}/accounts/${creds.account}/browser-rendering/content` : '';

  async function once(url, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs + 5000);
    try {
      const res = await d.providerFetch('render', endpoint, {
        method: 'POST', signal: ctl.signal,
        headers: { authorization: `Bearer ${creds.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(textRenderBody(url, timeoutMs)),
      });
      if (res.status < 200 || res.status > 299) {
        res.body?.cancel?.().catch(() => { /* the body is already closed */ });
        if (res.status === 401) d.log?.warn({ status: 401, permission: 'Browser Rendering - Edit' }, 'render.unauthorised');
        throw new ReadError(READ_CODES.HTTP_STATUS, { status: res.status, detail: 'renderer refused' });
      }
      const out = await readJsonCapped(res.body, RENDER_CAP);
      if (!out || out.success !== true || typeof out.result !== 'string') throw new ReadError(READ_CODES.EMPTY_BODY, { detail: 'renderer returned no page' });
      return out.result;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Render one address as text-bearing HTML, or null when nothing came back.
   * @param {string} url @param {{robots?:string, consent?:string, timeoutMs?:number, attempts?:number}} [o]
   */
  async function render(url, o = {}) {
    if (!creds) return null;
    // A website at a private address is never sent to the remote renderer: its address stays here.
    if (await d.isPrivate?.(url)) return null;
    if ((o.robots ?? 'obey') === 'obey') await d.checkRobots(new URL(url), o.consent ?? 'none');
    const plan = { ...QUESTION_RENDER, ...o };
    for (let i = 0; i < plan.attempts; i++) {
      try { return await once(url, plan.timeoutMs); } catch (err) {
        if (!(err instanceof ReadError) && err?.name !== 'AbortError') throw err;
        d.log?.warn({ code: err?.code ?? err?.name, attempt: i + 1 }, 'render failed');
      }
    }
    return null;
  }

  return { configured: creds !== null, render };
}
