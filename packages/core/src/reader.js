// fetchPublic: the only reader of addresses a customer, visitor or website
// supplied. Scheme, scope, guard and pinning on every hop, manual
// redirects, byte caps, timeouts, robots.txt and crawl-delay. No switch turns any off.
import { createGuard } from './guard.js';
import { ReadError, READ_CODES, codeOf } from './read-error.js';
import { readCapped, decodeText, PAGE_CAP } from './read-capped.js';
import { inScope, stripCredentials, tryUrl, baseHost } from './scope.js';
import { createRobotsCache, robotsStateOf } from './robots-cache.js';
import { createSpacer, MAX_CRAWL_DELAY_S } from './crawl-spacer.js';
import { isAllowed } from './robots.js';
import { discardBody } from './discard-body.js';
import { cutText } from './cut.js';

export const USER_AGENT = 'Mozilla/5.0 (compatible; EveryReplyBot/0.1; +https://kiwina.ai)';
export const ACCEPT_PAGE = 'text/html,application/xhtml+xml,application/xml';
export const ACCEPT_ROBOTS = 'text/plain';
/** The wire encodings a transport decodes before the body is read (fetch-public.js WIRE_DECODERS). */
export const ACCEPT_ENCODING = 'gzip, deflate, br';
export const MAX_REDIRECTS = 5;
export const TIMEOUTS = Object.freeze({ question: 12000, enrich: 8000, probe: 8000, robots: 8000, preview: 12000 });
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * @typedef {{status:number, statusText?:string, headers:{get(name:string):string|null},
 *   body:any, discard?:() => void}} TransportResponse
 * @typedef {(req:{url:string, headers:Record<string,string>, addresses:string[],
 *   signal:AbortSignal}) => Promise<TransportResponse>} Transport
 * @typedef {{consent?:'owner'|'none', from?:string|null, scope?:string|null,
 *   robots?:'obey'|'warn', lane?:'visitor'|'background', timeoutMs?:number,
 *   cap?:number, accept?:string, signal?:AbortSignal|null}} ReadOptions
 *   signal: the caller's own end of interest; its abort ends the read as a timeout
 */


/** Bot protection: a cf-mitigated header, or 403/503 with cf-ray or x-datadome. */
export function isBotProtection(status, headers) {
  if (headers.get('cf-mitigated') !== null) return true;
  return (status === 403 || status === 503) && (headers.get('cf-ray') !== null || headers.get('x-datadome') !== null);
}

/**
 * @param {{transport:Transport, resolve:import('./guard.js').Resolve,
 *   siteKind?:import('./guard.js').SiteKind, classifyUnknown?:(host:string) => Promise<unknown>, config?:Record<string, any>,
 *   now?:() => number, spacer?:ReturnType<typeof createSpacer>}} deps
 */
export function createReader(deps) {
  const config = deps.config ?? {};
  const guard = createGuard({
    resolve: deps.resolve,
    siteKind: deps.siteKind,
    classifyUnknown: deps.classifyUnknown,
    allowPrivateNoConsent: config.DEMO_ALLOW_PRIVATE_ADDRESSES === true,
    now: deps.now,
  });
  const spacer = deps.spacer ?? createSpacer({ now: deps.now });
  const transport = deps.transport;

  /**
   * Request with manual redirects; every hop is judged by the guard first.
   * @param {string} input @param {ReadOptions & {signal:AbortSignal, kind:'page'|'robots'}} o
   * @returns {Promise<{res:TransportResponse, url:URL}>}
   */
  async function follow(input, o) {
    const first = tryUrl(stripCredentials(input));
    if (!first || (first.protocol !== 'http:' && first.protocol !== 'https:')) {
      throw new ReadError(READ_CODES.BAD_URL, { url: cutText(String(input), 2048) });
    }
    first.hash = '';
    if (o.scope && !inScope(first, o.scope)) throw new ReadError(READ_CODES.OUT_OF_SCOPE, { url: first.href });
    const from = o.from ? tryUrl(stripCredentials(o.from)) : null;
    const start = from ?? first;
    const consent = o.consent === 'owner' ? 'owner' : 'none';
    let url = first;
    for (let hop = 0; ; hop++) {
      // The guard judges the hop first: an address it refuses is never read, its robots.txt included.
      const addresses = await guard.approve(url, { consent, start: hop === 0 && !from ? null : start });
      if (o.kind === 'page' && (o.robots ?? 'obey') === 'obey') await obeyRobots(url, consent, o.lane ?? 'background');
      const headers = {
        'user-agent': USER_AGENT,
        accept: o.accept ?? (o.kind === 'robots' ? ACCEPT_ROBOTS : ACCEPT_PAGE),
        'accept-encoding': ACCEPT_ENCODING,
      };
      const res = await transport({ url: url.href, headers, addresses, signal: o.signal });
      const location = res.headers.get('location');
      if (!REDIRECTS.has(res.status) || location === null) return { res, url };
      discardBody(res);
      if (hop >= MAX_REDIRECTS) throw new ReadError(READ_CODES.TOO_MANY_REDIRECTS, { url: url.href });
      const next = tryUrl(location.trim(), url.href);
      if (!next || (next.protocol !== 'http:' && next.protocol !== 'https:')) {
        throw new ReadError(READ_CODES.REDIRECT_LEFT_WEB, { url: url.href });
      }
      next.hash = '';
      next.username = '';
      next.password = '';
      // A scoped read stays in scope on every hop, not only at the first address.
      if (o.scope && !inScope(next, o.scope)) throw new ReadError(READ_CODES.OUT_OF_SCOPE, { url: next.href });
      url = next;
    }
  }

  /**
   * Run fn under a timer and the caller's signal; abort becomes ETIMEDOUT.
   * @param {number} timeoutMs @param {(signal:AbortSignal) => Promise<any>} fn @param {AbortSignal|null} [outer]
   */
  async function timed(timeoutMs, fn, outer = null) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new ReadError(READ_CODES.TIMEOUT)), timeoutMs);
    const expired = new Promise((_, reject) => {
      ctl.signal.addEventListener('abort', () => reject(new ReadError(READ_CODES.TIMEOUT)), { once: true });
    });
    expired.catch(() => { /* observed through the race below */ });
    const stop = () => ctl.abort(new ReadError(READ_CODES.TIMEOUT, { detail: 'caller stopped' }));
    if (outer?.aborted) stop();
    else outer?.addEventListener('abort', stop, { once: true });
    try {
      return await Promise.race([fn(ctl.signal), expired]);
    } catch (err) {
      if (ctl.signal.aborted) throw new ReadError(READ_CODES.TIMEOUT, { cause: err });
      throw err;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
      if (!ctl.signal.aborted) ctl.abort(new ReadError(READ_CODES.TIMEOUT, { detail: 'read finished' }));
    }
  }

  const robots = createRobotsCache({
    now: deps.now,
    load: (origin, consent) => timed(TIMEOUTS.robots, async (signal) => {
      // The robots file is read within its site, as every page is: a redirect off the site is not followed.
      const { res } = await follow(origin + '/robots.txt', { kind: 'robots', consent: /** @type {any} */ (consent), signal, scope: baseHost(origin) });
      try { return await robotsStateOf(res); } finally { discardBody(res); }
    }),
  });

  /** Refuse an address robots.txt disallows (or cannot vouch for); returns the rules state. */
  async function checkRobots(url, consent) {
    const state = await robots.get(url.origin, consent);
    if (state.kind === 'unreachable') throw robots.unreachableError(state, url);
    if (state.kind !== 'none' && !isAllowed(state.rules, url.href)) throw new ReadError(READ_CODES.ROBOTS_DISALLOWED, { url: url.href });
    return state;
  }

  /** Apply robots.txt and crawl-delay for one hop in obey mode. */
  async function obeyRobots(url, consent, lane) {
    const state = await checkRobots(url, consent);
    if (state.kind === 'none') return;
    if (state.delay !== null && state.delay > 0) {
      if (state.delay > MAX_CRAWL_DELAY_S) throw new ReadError(READ_CODES.CRAWL_DELAY, { url: url.href, seconds: state.delay });
      await spacer.wait(url.origin, state.delay * 1000, lane);
    }
  }

  /**
   * Read an address and return its text. A non-2xx answer is a failure carrying
   * its status; the landed URL is the URL after redirects.
   * @param {string} input @param {ReadOptions} [opts] @returns {Promise<{url:string, status:number, text:string, contentType:string|null}>}
   */
  async function fetchPublic(input, opts = {}) {
    return timed(opts.timeoutMs ?? TIMEOUTS.question, async (signal) => {
      const { res, url } = await follow(input, { ...opts, kind: 'page', signal });
      if (res.status < 200 || res.status > 299) {
        discardBody(res);
        throw new ReadError(READ_CODES.HTTP_STATUS, {
          url: url.href, status: res.status, statusText: res.statusText ?? '',
          blocked: isBotProtection(res.status, res.headers),
        });
      }
      const cap = Math.min(opts.cap ?? PAGE_CAP, PAGE_CAP);
      const len = Number(res.headers.get('content-length'));
      let body;
      try {
        body = await readCapped(res.body, {
          cap, mode: 'refuse',
          declaredLength: Number.isFinite(len) && res.headers.get('content-length') !== null ? len : null,
        });
      } catch (err) {
        discardBody(res);
        throw err;
      }
      return { url: url.href, status: res.status, text: decodeText(body.bytes), contentType: res.headers.get('content-type') };
    }, opts.signal ?? null);
  }

  /**
   * The robots.txt state of an origin, as the read would see it.
   * @param {string} origin @param {'owner'|'none'} [consent]
   */
  function robotsFor(origin, consent = 'none') { return robots.get(origin, consent); }

  return { fetchPublic, robotsFor, checkRobots, guard, codeOf };
}
