// Identification of the caller: an API key judged alone when a Bearer header is
// present, else the session cookie. No failure reason ever reaches the caller.
import { verifyRecord, dummyKeyRecord } from './hash.js';
import { readSession, readCookie, SESSION_COOKIE } from './session.js';
import { visitorKey } from '../http/ratelimit.js';
import { requestHost, hostOf, originHost } from '../http/client.js';
import { bearerValue } from '../../../core/src/bearer.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A change sent by another site (the browser says cross-site or same-site): it
 * never rides on the session cookie, on any route that reads that cookie.
 * A browser that sends no Sec-Fetch-Site is judged by its Origin: an origin on
 * another host, or the opaque origin "null", is another site.
 * @param {{method:string, headers:Record<string, any>}} req
 */
export function changeFromAnotherSite(req) {
  if (SAFE_METHODS.has(req.method)) return false;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) return site === 'cross-site' || site === 'same-site';
  const origin = req.headers.origin;
  if (origin === undefined) return false;
  return originHost(String(origin)) !== hostOf(requestHost(req));
}

const KEY_SHAPE = /^er_([0-9a-f]{12})_[A-Za-z0-9_-]{32,256}$/;

/**
 * @param {{store:any, config:any, limiter:any, activity:any, keys:{session:Buffer}, now?:()=>number}} ctx
 */
export function createIdentify(ctx) {
  const now = ctx.now ?? Date.now;

  function bearerOf(req) {
    return bearerValue(req.headers.authorization);
  }

  async function identifyKey(req, value) {
    const m = KEY_SHAPE.exec(value);
    if (!m) return null;
    const failKey = 'key:' + visitorKey(req);
    const allowance = ctx.config.RATE_LIMIT_KEY_FAILURES;
    if (allowance !== 0 && ctx.limiter.count(failKey) >= allowance) return null;
    const row = await ctx.store.getApiKey(m[1]);
    const usable = row && !row.revoked_at;
    const ok = await verifyRecord(value.slice(16), usable ? row.key_hash : await dummyKeyRecord());
    if (!usable || !ok) {
      // The limit given is the one the check above enforces: a network at its allowance is over
      // its limit in the table, and a flood of other keys cannot sweep its count away.
      ctx.limiter.hit(failKey, allowance === 0 ? Number.MAX_SAFE_INTEGER : allowance - 1);
      return null;
    }
    ctx.store.touchApiKey(row.prefix).catch((err) => req.log.warn({ err: err?.code }, 'api key use not recorded'));
    return { kind: 'key', prefix: row.prefix, name: row.name, scope: row.scope === 'read' ? 'read' : 'full' };
  }

  async function identifySession(req) {
    if (changeFromAnotherSite(req)) return null;
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!token) return null;
    const s = readSession(ctx.keys.session, token, Math.floor(now() / 1000));
    if (!s) return null;
    const period = await ctx.activity.periodMs();
    if (!ctx.activity.fresh(s.act * 1000, period)) return null;
    const admin = await ctx.store.getAdmin(s.uid);
    if (!admin || admin.session_epoch !== s.epoch) return null;
    const renewal = ctx.activity.renewActivity(s, req.headers['x-er-idle']);
    return { kind: 'user', id: admin.id, email: admin.email, scope: 'full', session: { ...s, act: renewal.act }, reissue: renewal.reissue };
  }

  /** @returns {Promise<any>} the caller, or null when anonymous */
  async function identify(req) {
    if (req.erCaller !== undefined) return req.erCaller;
    const bearer = bearerOf(req);
    const caller = bearer !== null ? await identifyKey(req, bearer) : await identifySession(req);
    req.erCaller = caller;
    return caller;
  }

  /** Whether a Bearer header was presented at all. */
  identify.hasBearer = (req) => bearerOf(req) !== null;
  return identify;
}
