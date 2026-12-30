// The build form's browser check. Skipped without a secret; refused without a
// token, with an oversized token or with no permitted hostnames; an outage of the
// verifier passes (the spending ceiling still holds). The call goes through the
// provider fetch for purpose "turnstile", which permits only the siteverify address.
import { verifyTurnstile } from '../turnstile-verify.js';

export const BUILD_VERIFY_TIMEOUT_MS = 10_000;
export const TOKEN_MAX = 2048;

/**
 * @param {{secret:string|null|undefined, hostnames:string[], token:unknown, remoteip:string|null,
 *   siteverify:(url:string, init:RequestInit) => Promise<Response>}} o
 * @returns {Promise<boolean>} true when the build may go on
 */
export async function buildChallengePasses(o) {
  if (!o.secret) return true;
  const token = o.token;
  if (typeof token !== 'string' || token === '' || token.length > TOKEN_MAX || o.hostnames.length === 0) return false;
  // The verification call judges the reply: an outage passes, a verdict (a wrong
  // secret among them) refuses, and a genuine token must name this form and host.
  const r = await verifyTurnstile({ fetch: o.siteverify, secret: o.secret, token, remoteip: o.remoteip, timeoutMs: BUILD_VERIFY_TIMEOUT_MS });
  if (r.outcome === 'unknown') return true;
  return r.outcome === 'genuine' && r.action === 'try' && o.hostnames.includes(r.hostname ?? '');
}
