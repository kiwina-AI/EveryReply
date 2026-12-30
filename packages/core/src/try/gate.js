// The build gate, cheapest check first and every check before a page is read:
// origin, honeypot, address, switch, browser check, the daily total, the daily
// allowance per visitor, then both counters are taken before building. A
// mistyped address costs the visitor nothing.
import { t, tn } from '../strings.js';
import { newId } from '../ids.js';
import { dayPeriod } from '../spend-store.js';
import { checkSiteAddress, demoHost, displayHost } from './address.js';
import { demoKey, addressKey, HONEYPOT_SECRET } from './keys.js';
import { originAllowed, originRefused } from './origin.js';
import { buildChallengePasses } from './turnstile.js';
import { recordTryEvent } from './stats.js';
import { HOST_LOG_MAX } from './limits.js';
import { withoutKeys } from '../text.js';
import { cutText } from '../cut.js';

/**
 * @typedef {{status:number, body:any}} Answer
 * @typedef {{origin:string|null, body:any, clientAddress:string}} GateInput
 */

/** The fake success a filled honeypot receives: nothing built, nothing counted. @param {any} deps */
async function honeypotAnswer(deps) {
  const id = newId();
  return { status: 200, body: { id, key: await demoKey(HONEYPOT_SECRET, id), host: '',
    expires_at: new Date(deps.now() + deps.limits.lifetime_ms).toISOString(), pages: 0 } };
}

/**
 * Take one unit of a daily counter unless it is spent; the increment returns
 * the new count, and a unit taken past the cap is handed back.
 * @param {any} store @param {string[]} taken @param {string} key @param {string} day @param {number} cap
 */
async function takeUnit(store, taken, key, day, cap) {
  if ((await store.getUsage(key, day)).calls >= cap) return false;
  const after = await store.addUsage(key, day, {});
  // Taken from the moment it is counted: a failed hand-back leaves it with the caller.
  taken.push(key);
  if (after.calls <= cap) return true;
  await store.addUsage(key, day, { calls: -1 });
  taken.pop();
  return false;
}

/**
 * @param {GateInput} input
 * @param {{store:any, config:any, limits:import('./limits.js').Limits, secret:string, now:() => number,
 *   siteverify:any, onHoneypot?:(client:string) => void}} deps
 * @returns {Promise<{answer:Answer}|{origin:string, host:string, display:string}>}
 */
export async function runBuildGate(input, deps) {
  const { store, config, limits } = deps;
  if (!originAllowed(config.TRY_ALLOWED_ORIGINS, input.origin)) return { answer: originRefused() };
  const b = input.body && typeof input.body === 'object' ? input.body : {};
  if (typeof b.website === 'string' && b.website.trim() !== '') {
    deps.onHoneypot?.(input.clientAddress);
    return { answer: await honeypotAnswer(deps) };
  }
  const nowMs = deps.now();
  const checked = checkSiteAddress(b.site_url);
  if (checked.ok === false) {
    const entered = /** @type {{entered:string}} */ (/** @type {unknown} */ (checked)).entered;
    // Only the part that names a host is logged: never a scheme, a user name, a password, a path or a query.
    // Text left holding a colon, an at sign or the shape of a key (a password, a token) is not logged at all.
    const named = entered.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^/?#]*@/, '').replace(/[/?#].*$/s, '').replace(/:\d{1,5}$/, '');
    const host = /[:@]/.test(named) || withoutKeys(named) !== named ? '' : cutText(named, HOST_LOG_MAX);
    if (entered !== '') await recordTryEvent(store, { kind: 'build', host, code: 'invalid_url' }, nowMs);
    return { answer: { status: 400, body: { error: t('api.error.try.invalid-url'), code: 'invalid_url' } } };
  }
  const origin = /** @type {{origin:string}} */ (/** @type {unknown} */ (checked)).origin;
  const host = demoHost(origin);
  const display = displayHost(host);
  const refuse = async (status, key, code, params) => {
    await recordTryEvent(store, { kind: 'build', host: display, code }, nowMs);
    return { answer: { status, body: { error: key(params), code } } };
  };
  if (!limits.on) return refuse(503, () => t('api.error.try.feature-off'), 'try_unavailable');
  const passed = await buildChallengePasses({ secret: config.TURNSTILE_SECRET, hostnames: config.TURNSTILE_HOSTNAMES ?? [],
    token: b.turnstile_token, remoteip: input.clientAddress || null, siteverify: deps.siteverify });
  if (!passed) return refuse(403, () => t('api.error.try.turnstile'), 'turnstile_failed');
  // A website that can never be demonstrated is refused before any daily unit is taken.
  if (host && await store.isBlocked(host)) return refuse(422, () => t('api.error.try.domain-blocked'), 'domain_blocked');
  if (host && (await store.listTenants()).some((s) => demoHost(s.site_url) === host)) return refuse(422, () => t('api.error.try.customer-site'), 'customer_site');
  const day = dayPeriod(nowMs);
  /** @type {string[]} */
  const taken = [];
  const giveBack = async () => {
    for (const key of taken.splice(0).reverse()) {
      try { await store.addUsage(key, day, { calls: -1 }); } catch { /* the store refused the hand-back too; the fault is the caller's to report */ }
    }
  };
  try {
    if (!(await takeUnit(store, taken, 'try:builds', day, limits.builds_per_day))) {
      return refuse(503, () => t('api.error.try.daily-closed'), 'try_closed');
    }
    const perAddress = await addressKey(deps.secret, input.clientAddress);
    if (!(await takeUnit(store, taken, perAddress, day, limits.builds_per_address))) {
      await giveBack();
      const n = limits.builds_per_address;
      return refuse(429, () => tn('api.error.try.address-limit', n), 'try_address_limit');
    }
  } catch (err) {
    await giveBack();
    throw err;
  }
  return { origin, host, display };
}
