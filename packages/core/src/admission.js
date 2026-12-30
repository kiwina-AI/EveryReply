// admitVisitor: the one admission check for visitor questions and
// uploads - opening hours, the visitor daily cap and the visitor check. Counters
// are reserved before the model call, in flight included, and either
// spent (model reached, file kept) or released; uploads count on their own cap
// key and on the shared unverified allowance.
import { isOpenNow, closedMessage } from './hours.js';
import { dayPeriod } from './spend-store.js';
import { UNVERIFIED_ALLOWANCE, verifyPass, isArmed, PASS_KEY_SECRET } from './turnstile.js';
import { randomToken } from './hmac.js';
import { t } from './strings.js';

/**
 * @typedef {import('./spend-store.js').SpendStore} AdmissionStore
 * @typedef {{kind:'question'|'upload', siteId:string, hours?:any, demo?:boolean, preview?:boolean,
 *   network:string, pass?:string|null, blank?:boolean}} AdmissionInput
 * @typedef {{store:AdmissionStore, breaker:{isOpen:() => boolean}, now?:() => number,
 *   log?:{info:Function}|null}} AdmissionDeps
 */

/** Setting visitor_questions_per_day: a positive number (floored) or no cap. */
export function visitorCap(stored) {
  const n = typeof stored === 'number' ? stored : typeof stored === 'string' && stored.trim() !== '' ? Number(stored) : NaN;
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(10_000, Math.floor(n));
}

/** @param {AdmissionStore} store @param {{key:string, period:string}[]} held @param {string} key @param {string} period @param {number} limit */
async function reserve(store, held, key, period, limit) {
  const row = await store.usageAdd(key, period, { calls: 1 });
  // Held from the moment it is counted: a failed hand-back leaves it with the caller to free.
  const r = { key, period };
  held.push(r);
  if (row.calls > limit) {
    await store.usageAdd(key, period, { calls: -1 });
    held.splice(held.indexOf(r), 1);
    return null;
  }
  return r;
}

/**
 * @param {AdmissionInput} input @param {AdmissionDeps} deps
 */
export async function admitVisitor(input, deps) {
  const { store } = deps;
  /** Bookkeeping after the decision (spend, release, refused): a store fault is logged and never fails the request. @param {() => Promise<unknown>} step */
  const quietly = async (step) => {
    try { await step(); } catch (err) { /** @type {any} */ (deps.log)?.warn?.({ event: 'admission.bookkeeping-failed', code: /** @type {any} */ (err)?.code ?? null }, 'admission count not written'); }
  };
  const nowMs = (deps.now ?? (() => Date.now()))();
  const period = dayPeriod(nowMs);
  // A blank question is refused after the hours are judged: it never holds an allowance.
  const exempt = Boolean(input.demo || input.preview || input.blank);
  const closed = isOpenNow(input.hours, nowMs) ? null : { message: closedMessage(input.hours), notKept: closedMessage(input.hours, { saved: false }), capture: input.hours?.capture === true };
  /** @type {{key:string, period:string}[]} */
  const held = [];
  let onAllowance = false, reverify = false;
  /** @type {null|'visitor_limit'|'needs_verification'} */
  let code = null;

  /** Frees every reservation held so far; a store fault on one never strands the others. */
  const freeHeld = async () => { for (const h of held.splice(0)) await quietly(() => store.usageAdd(h.key, h.period, { calls: -1 })); };
  if (!exempt) try {
    const cap = visitorCap(await store.settingGet('visitor_questions_per_day'));
    if (cap !== null) {
      const capKey = input.kind === 'upload' ? `visitor:upload:${input.siteId}:${input.network}` : `visitor:${input.siteId}:${input.network}`;
      if (!(await reserve(store, held, capKey, period, cap))) code = 'visitor_limit';
    }
    const armed = isArmed(await store.settingGet('turnstile_enabled'), await store.settingGet('turnstile_site_key'), await store.secretGet('turnstile_secret'));
    if (code === null && armed) {
      let valid = false;
      if (typeof input.pass === 'string' && input.pass !== '') {
        const key = await store.secretGetOrCreate(PASS_KEY_SECRET, () => randomToken(32));
        valid = (await verifyPass(key, input.pass, input.siteId, input.network, nowMs)).ok;
        reverify = !valid;
      }
      if (!valid && deps.breaker.isOpen()) {
        deps.log?.info({ event: 'turnstile.admitted.breaker-open', site: input.siteId });
      } else if (!valid) {
        if (await reserve(store, held, `unverified:${input.siteId}:${input.network}`, period, UNVERIFIED_ALLOWANCE)) onAllowance = true;
        else code = 'needs_verification';
      }
    }
    if (code !== null) {
      await freeHeld();
      onAllowance = false;
    }
  } catch (err) {
    await freeHeld();
    throw err;
  }

  let settled = false;
  return {
    closed,
    reverify,
    /** Whether a question may reach the model (curated answers are always given). */
    modelAllowed: code === null,
    code,
    /** The visitor sentence for a refused model question. */
    refusal: code === 'visitor_limit' ? { answer: t('answer.en.visitor-limit'), code, sources: [] }
      : code === 'needs_verification' ? { error: t('api.error.ask.needs-verification'), code, sources: [] } : null,
    /** The model was reached or the file kept: the reservations stand. */
    async spend() {
      if (settled) return;
      settled = true;
      if (onAllowance) await quietly(() => store.usageAdd('turnstile:admitted', period, { calls: 1 }));
    },
    /**
     * Nothing was spent (curated answer, no model reached): free the reservations.
     */
    async release() {
      if (settled) return;
      settled = true;
      await freeHeld();
    },
    /** A model question was answered needs_verification. */
    async refused() {
      if (code === 'needs_verification') await quietly(() => store.usageAdd('turnstile:refused', period, { calls: 1 }));
    },
  };
}
