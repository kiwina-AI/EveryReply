// The authorization code exchange (OpenID Connect Core 3.1.3.1) and the ID token
// check against the cached key set, with one re-fetch of this provider's entry
// alone when the token is signed by a key the cached set does not hold.
import { readJsonCapped } from '../../../core/src/read-capped.js';
import { SSO_READ_TIMEOUT_MS, SSO_READ_CAP } from './discovery.js';
import { verifyIdToken } from './id-token.js';
import { discardBody } from '../../../core/src/discard-body.js';

/**
 * POST the code to the token endpoint; returns the id_token or throws with a cause.
 * @param {(url:string, init?:object)=>Promise<any>} fetcher
 */
export async function exchangeCode(fetcher, tokenEndpoint, f) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code: f.code, redirect_uri: f.redirectUri,
    client_id: f.clientId, client_secret: f.clientSecret, code_verifier: f.verifier });
  let res;
  try {
    res = await fetcher(tokenEndpoint, { method: 'POST', body: body.toString(), signal: AbortSignal.timeout(SSO_READ_TIMEOUT_MS),
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' } });
  } catch (err) {
    throw new Error('token endpoint unreachable: ' + String(err?.code ?? err?.name ?? 'error'));
  }
  if (!res.ok) { discardBody(res); throw new Error('token endpoint answered ' + res.status); }
  let out;
  try {
    out = await readJsonCapped(res.body, SSO_READ_CAP);
  } catch (err) {
    throw new Error('token response unreadable: ' + String(err?.code ?? 'error'));
  }
  if (typeof out?.id_token !== 'string' || out.id_token === '') throw new Error('token response has no id_token');
  return out.id_token;
}

/**
 * Exchange and verify. Returns the verified claims or {cause}.
 * @param {{discovery:any, fetcher:(url:string, init?:any)=>Promise<any>, provider:import('./providers.js').Provider,
 *   flow:import('./flow.js').Flow, code:string, nowS:number}} o
 */
export async function obtainClaims(o) {
  const { provider, flow } = o;
  let entry = await o.discovery.get(provider.discoveryUrl);
  const idToken = await exchangeCode(o.fetcher, entry.doc.token_endpoint, { code: o.code, redirectUri: provider.redirectUri,
    clientId: provider.clientId, clientSecret: provider.clientSecret, verifier: flow.v });
  const check = () => verifyIdToken(idToken, { keys: entry.keys, issuer: entry.doc.issuer, clientId: provider.clientId,
    nonce: flow.n, providerId: provider.id, tenant: provider.tenant, nowS: o.nowS });
  let verdict = check();
  if (verdict.ok === false && verdict.unknownKey) {
    o.discovery.drop(provider.discoveryUrl);
    entry = await o.discovery.get(provider.discoveryUrl);
    verdict = check();
  }
  if (verdict.ok === false) throw new Error('id token refused: ' + verdict.cause);
  return verdict.claims;
}
