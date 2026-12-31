// The Turnstile verification call (siteverify). It reports genuine, a
// verdict, or unknown; only unknown outcomes of our own calls feed the breaker
//. On the plain-fetch allow-list in provider-endpoints.js.
import { readJsonCapped } from './read-capped.js';
import { PROVIDER_ENDPOINTS } from './provider-endpoints.js';
import { discardBody } from './discard-body.js';

export const VERIFY_TIMEOUT_MS = 6_000;
const REPLY_CAP = 64 * 1024;

/**
 * @typedef {{outcome:'genuine'|'verdict'|'unknown', reachable:boolean, local?:boolean, codes:string[], hostname?:string, action?:string}} VerifyResult
 *   hostname and action: as the verifier returned them for a genuine token
 */

/**
 * @param {{fetch:Function, secret:string|null|undefined, token:string|null|undefined,
 *   remoteip?:string|null, timeoutMs?:number}} input
 * @returns {Promise<VerifyResult>}
 */
export async function verifyTurnstile(input) {
  const { fetch, secret, token } = input;
  // Decided here without asking Cloudflare: says nothing about whether Cloudflare answers.
  if (!secret || !token) return { outcome: 'verdict', reachable: true, local: true, codes: [secret ? 'missing-input-response' : 'missing-input-secret'] };
  const form = new URLSearchParams({ secret, response: token });
  if (input.remoteip) form.set('remoteip', input.remoteip);
  let res;
  try {
    // The secret goes only to Cloudflare's own address, whatever a caller passes.
    res = await fetch(PROVIDER_ENDPOINTS.turnstile, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(input.timeoutMs ?? VERIFY_TIMEOUT_MS),
    });
  } catch {
    return { outcome: 'unknown', reachable: false, codes: [] }; // network failure or timeout
  }
  if (res.status === 429 || res.status >= 500) { discardBody(res); return { outcome: 'unknown', reachable: false, codes: [] }; }
  // Only a success code carries a verdict of success: any other answer below 400 (a redirect) is no answer from the service.
  if (res.status < 200 || (res.status >= 300 && res.status < 400)) { discardBody(res); return { outcome: 'unknown', reachable: false, codes: [] }; }
  let body = null;
  try {
    body = await readJsonCapped(res.body, REPLY_CAP);
  } catch {
    body = null; // unreadable or malformed body
  }
  const codes = Array.isArray(body?.['error-codes']) ? body['error-codes'].map(String).slice(0, 10) : [];
  if (res.status >= 400) return { outcome: 'verdict', reachable: true, codes: codes.length ? codes : [`http-${res.status}`] };
  if (!body || typeof body !== 'object') return { outcome: 'unknown', reachable: false, codes: [] };
  if (body.success === true) {
    const hostname = typeof body.hostname === 'string' ? body.hostname.toLowerCase() : '';
    return { outcome: 'genuine', reachable: true, codes: [], hostname, action: typeof body.action === 'string' ? body.action : '' };
  }
  if (codes.includes('internal-error')) return { outcome: 'unknown', reachable: false, codes };
  return { outcome: 'verdict', reachable: true, codes };
}
