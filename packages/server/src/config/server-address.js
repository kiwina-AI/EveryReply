// The Server Address decision: PUBLIC_URL from the configuration and the
// System screen's saved address. Locked configuration wins; otherwise the most
// recent change wins, and any change to the raw configuration value, even to a
// non-address, puts the configuration back in force.
import { hostLiteral } from '../../../core/src/address-kind.js';
import { cutText } from '../../../core/src/cut.js';

const LOCK_WORDS = new Set(['1', 'true', 'yes', 'on']);

export const RAW_OVER_MAX = 2000;

/** An http(s) address normalised to its origin, or null. @param {unknown} raw */
export function originOf(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch (err) {
    if (err instanceof TypeError) return null; // not a URL
    throw err;
  }
}

/** Whether an address in force needs the operator's attention. @param {string|null} origin */
export function needsAttention(origin) {
  if (!origin) return true;
  const u = new URL(origin);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostLiteral(u.hostname)) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const labels = host.split('.');
  if (labels.length < 2) return true;
  return !/^[a-z][a-z0-9-]*$/.test(labels[labels.length - 1]);
}

/** The Overview row for an address: its level and the dismissal key that covers it. */
export function addressRow(origin) {
  const level = !origin ? 'bad' : needsAttention(origin) ? 'warn' : '';
  return { level, key: level ? `address:${cutText(origin ?? '', 300)}` : null };
}

/**
 * Resolve the address in force.
 * @param {{raw:string, locked:boolean, saved:string|null, over:string|null}} s
 */
export function resolveAddress(s) {
  const cfg = originOf(s.raw);
  if (s.locked && cfg) return { origin: cfg, locked: true };
  const saved = originOf(s.saved);
  // The value saved over is stored cut to its bound: it is compared the same way.
  if (saved && (s.raw === '' || cutText(s.raw, RAW_OVER_MAX) === (s.over ?? ''))) return { origin: saved, locked: false };
  return { origin: cfg, locked: false };
}

/** Whether PUBLIC_URL_LOCKED is on (1, true, yes or on, any case, trimmed). */
export function lockedBy(env) { return LOCK_WORDS.has(String(env?.PUBLIC_URL_LOCKED ?? '').trim().toLowerCase()); }

/**
 * The address in force at start, for ctx.serverAddress.stored.
 * @param {Record<string,any>} env the running environment @param {Record<string,string>} settings
 */
export function addressInForce(env, settings) {
  const raw = typeof env?.PUBLIC_URL === 'string' ? env.PUBLIC_URL : '';
  return resolveAddress({ raw, locked: lockedBy(env), saved: settings?.public_url ?? null, over: settings?.public_url_over ?? null }).origin;
}
