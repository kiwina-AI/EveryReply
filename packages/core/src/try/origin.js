// The Try pages' origin allowlist, one rule for every Try route on both hosts:
// an empty list allows every caller; otherwise the caller's origin must equal
// one listed origin, compared case-insensitively, and no origin is refused. A
// request the browser marks same-origin comes from a page of the host itself
// and is admitted. callerOrigin is the one reader of a request for this rule.
import { t } from '../strings.js';

/** What callerOrigin answers for a same-origin request with no Origin header (never a real origin: no scheme). */
export const SAME_ORIGIN = 'same-origin';

/** @param {string[]|null|undefined} list @param {unknown} origin */
export function originAllowed(list, origin) {
  const allowed = (list ?? []).map((o) => String(o).trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);
  if (allowed.length === 0 || origin === SAME_ORIGIN) return true;
  if (typeof origin !== 'string' || origin === '') return false;
  return allowed.includes(origin.trim().toLowerCase());
}

/**
 * Where a request comes from: its Origin header; or SAME_ORIGIN when it has
 * none and the browser marks it same-origin (Sec-Fetch-Site), as browsers do
 * for a GET to their own host. Otherwise null, which a non-empty list refuses.
 * @param {{origin:unknown, fetchSite:unknown}} r @returns {string|null}
 */
export function callerOrigin(r) {
  // A header is an origin only in an origin's form (a scheme and a host), never the sentinel's.
  if (typeof r.origin === 'string' && r.origin !== '') return /^[a-z][a-z0-9+.-]*:\/\/[^\s/?#]+$/i.test(r.origin.trim()) ? r.origin : null;
  return r.fetchSite === 'same-origin' ? SAME_ORIGIN : null;
}

/** The 403 an origin outside the list receives. */
export function originRefused() {
  return { status: 403, body: { error: t('api.error.try.origin-refused'), code: 'origin_refused' } };
}
