// Visitor verification rules shared by both runtimes: the visitor network key,
// the pass credential (HMAC over site, network and expiry with the dedicated
// turnstile_key secret), the outage breaker, the pass lifetime and the console
// judgement. Nothing a browser reports can open the breaker.
import { networkOf } from './ip.js';
import { hmac } from './hmac.js';
import { safeEqual } from './safe-equal.js';
import { storedFlag } from './spend-store.js';

export const PASS_KEY_SECRET = 'turnstile_key';
export const UNVERIFIED_ALLOWANCE = 3;
const BREAKER_WINDOW_MS = 120_000;
const BREAKER_THRESHOLD = 3;
const BREAKER_OPEN_MS = 300_000;
const DAY_MS = 86_400_000;

/** The visitor network: one rule for every counter, defined in ip.js. */
export { networkOf as networkKey };

/** @param {string} siteId @param {string} network @param {number} expires */
function signedText(siteId, network, expires) { return `v1.${siteId}.${network}.${expires}`; }

/**
 * @param {string} key @param {string} siteId @param {string} network
 * @param {number} ttlMinutes @param {number} nowMs
 */
export async function issuePass(key, siteId, network, ttlMinutes, nowMs) {
  const expires = Math.floor(nowMs / 1000) + ttlMinutes * 60;
  return `v1.${expires}.${await hmac(key, signedText(siteId, network, expires))}`;
}

/**
 * @param {string} key @param {unknown} pass @param {string} siteId @param {string} network @param {number} nowMs
 * @returns {Promise<{ok:boolean, reason:'malformed'|'expired'|'signature'|null}>}
 */
export async function verifyPass(key, pass, siteId, network, nowMs) {
  if (typeof pass !== 'string' || pass.length > 200) return { ok: false, reason: 'malformed' };
  const parts = pass.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !/^\d{1,12}$/.test(parts[1])) return { ok: false, reason: 'malformed' };
  const expires = Number(parts[1]);
  const expected = await hmac(key, signedText(siteId, network, expires));
  const match = safeEqual(parts[2], expected);
  if (expires * 1000 <= nowMs) return { ok: false, reason: 'expired' };
  return match ? { ok: true, reason: null } : { ok: false, reason: 'signature' };
}

/** Pass lifetime: whole minutes 1-1,440; below 1 or unreadable gives 30; above is clamped. */
export function ttlMinutes(stored) {
  const n = typeof stored === 'number' ? stored : typeof stored === 'string' && /^\s*\d+\s*$/.test(stored) ? Number(stored) : NaN;
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(1440, Math.floor(n));
}

/** "Armed": switched on and both keys present. */
export function isArmed(enabled, siteKey, secretSet) {
  return storedFlag(enabled) && typeof siteKey === 'string' && siteKey.trim() !== '' && Boolean(secretSet);
}

/**
 * The outage breaker over our own verification calls: 3 unknown outcomes within
 * 2 minutes open it for 5 minutes; any answered call closes it.
 * @param {() => number} [now] @param {{warn:Function, info?:Function}|null} [log]
 */
export function createBreaker(now = () => Date.now(), log = null) {
  /** @type {number[]} */
  let unknowns = [];
  let openUntil = 0;
  return {
    /** @param {import('./turnstile-verify.js').VerifyResult} result */
    record(result) {
      // Only an answer from our own call to Cloudflare opens or closes the breaker.
      if (result?.local) return;
      const t = now();
      if (result.reachable) {
        if (openUntil > t) log?.info?.({ event: 'turnstile.breaker.closed' });
        unknowns = []; openUntil = 0;
        return;
      }
      // Only the newest few matter to the threshold: the list never outgrows it.
      unknowns = unknowns.filter((x) => t - x < BREAKER_WINDOW_MS).slice(-(BREAKER_THRESHOLD - 1));
      unknowns.push(t);
      if (unknowns.length >= BREAKER_THRESHOLD && openUntil <= t) {
        openUntil = t + BREAKER_OPEN_MS;
        log?.warn({ event: 'turnstile.breaker.open' });
      }
    },
    isOpen() { return openUntil > now(); },
  };
}

/** A fault code that is a bot verdict (codes beginning 300 or 600). */
export function isBotVerdict(code) { return /^(300|600)/.test(String(code ?? '')); }

/**
 * Console judgement: "blocking" only when armed, at least 3 refusals
 * today, none verified today, and a recorded non-verdict fault under 24 hours old.
 * @param {{armed:boolean, refusedToday:number, passedToday:number,
 *   fault:{code:string, host:string|null, at:number}|null, muted:string|null, nowMs:number}} s
 */
export function judgeTurnstile(s) {
  const f = s.fault;
  const blocking = Boolean(s.armed && s.refusedToday >= 3 && s.passedToday === 0 && f
    && !isBotVerdict(f.code) && s.nowMs - f.at < DAY_MS);
  const muted = Boolean(f && s.muted === `${f.code}|${f.host ?? ''}`);
  return { blocking, muted };
}
