// The visitor verification state the console reads, and the writes shared by
// the console routes and the visitor pass. The secret lives in the secrets
// table only and is reported as secret_set.
import { ttlMinutes, isArmed, judgeTurnstile } from '../../../core/src/turnstile.js';
import { storedFlag, dayPeriod } from '../../../core/src/spend-store.js';
import { cutText } from '../../../core/src/cut.js';

export const SECRET_NAME = 'turnstile_secret';
export const COUNTERS = Object.freeze(['turnstile:passed', 'turnstile:admitted', 'turnstile:refused', 'turnstile:reported']);
export const FAULT_FIELDS = Object.freeze(['turnstile_fault_code', 'turnstile_fault_host', 'turnstile_fault_at']);

/** Epoch milliseconds from a stored value, or null. */
export function epochOf(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,16}$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The recorded fault, or null. @param {Record<string,string>} s */
export function faultOf(s) {
  const code = s.turnstile_fault_code;
  if (typeof code !== 'string' || code === '') return null;
  return { code, host: s.turnstile_fault_host ?? '', at: epochOf(s.turnstile_fault_at) ?? 0 };
}

/**
 * GET /api/turnstile. Reading the settings moves a secret an older version left
 * there into the secrets table.
 * @param {import('../store/interface.js').Store} store @param {{isOpen:()=>boolean}} breaker @param {number} nowMs
 */
export async function turnstileView(store, breaker, nowMs) {
  const s = await store.getSettings();
  const secretSet = Boolean(await store.getSecret(SECRET_NAME));
  const siteKey = s.turnstile_site_key ?? '';
  const armed = isArmed(s.turnstile_enabled, siteKey, secretSet);
  const today = dayPeriod(nowMs);
  const fault = faultOf(s);
  const refusedToday = (await store.getUsage('turnstile:refused', today)).calls ?? 0;
  const j = judgeTurnstile({
    armed,
    refusedToday,
    passedToday: (await store.getUsage('turnstile:passed', today)).calls ?? 0,
    fault, muted: s.turnstile_muted_fault ?? null, nowMs,
  });
  return {
    enabled: storedFlag(s.turnstile_enabled), site_key: siteKey, secret_set: secretSet,
    ttl_minutes: ttlMinutes(s.turnstile_ttl_minutes), armed, proved_at: epochOf(s.turnstile_proved_at),
    degraded: breaker.isOpen(), last_pass_at: epochOf(s.turnstile_last_pass_at),
    muted: j.muted, blocking: j.blocking, fault, refused_today: refusedToday,
  };
}

/** Keep only A-Z a-z 0-9 and hyphen, at most 20 characters. */
export function cleanCode(v) { return typeof v === 'string' ? v.replace(/[^A-Za-z0-9-]/g, '').slice(0, 20) : ''; }

/** A token as sent: the first 4,096 characters of a string, else empty. */
export function cleanToken(v) { return typeof v === 'string' ? cutText(v, 4096) : ''; }
