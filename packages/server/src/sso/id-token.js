// ID token verification (OpenID Connect Core 3.1.3.7) with node:crypto: RS256
// only, the key named by kid from the provider's key set, the dates with a 60 s
// allowance, audience, issuer and nonce. Every refusal carries a stated cause.
import { createPublicKey, verify } from 'node:crypto';
import { safeEqual } from '../../../core/src/safe-equal.js';
import { normaliseEmail } from '../auth/password-rule.js';

export const SKEW_S = 60;
/** Microsoft's names for every directory at once, whose published issuer is a template. */
const MULTI_DIRECTORY = new Set(['common', 'organizations', 'consumers']);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOOGLE_ISSUER = 'https://accounts.google.com';

/** @typedef {{ok:true, claims:Record<string, any>} | {ok:false, cause:string, unknownKey?:boolean}} Verdict */

/** @param {string} cause @param {{unknownKey?:boolean}} [extra] @returns {Verdict} */
const refuse = (cause, extra = {}) => ({ ok: /** @type {false} */ (false), cause, ...extra });

/** Decode one base64url JSON object part, or null. */
function jsonPart(part) {
  if (typeof part !== 'string' || !/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const v = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

/** The issuer the token must carry, from the published one; null when it cannot be formed. */
export function expectedIssuer(published, claims) {
  if (!published.includes('{tenantid}')) return published;
  if (typeof claims.tid !== 'string' || claims.tid === '') return null;
  return published.split('{tenantid}').join(claims.tid);
}

/** Issuer match: exact, plus the bare Google host for Google alone. */
export function issuerMatches(providerId, published, claims) {
  const want = expectedIssuer(published, claims);
  if (want === null || typeof claims.iss !== 'string') return false;
  if (claims.iss === want) return true;
  return providerId === 'google' && published === GOOGLE_ISSUER && claims.iss === 'accounts.google.com';
}

/** Date claims: exp required; iat and nbf decide only when numeric. */
export function datesHold(claims, nowS) {
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return 'exp missing';
  if (claims.exp + SKEW_S < nowS) return 'expired';
  if (typeof claims.iat === 'number' && claims.iat - SKEW_S > nowS) return 'issued in the future';
  if (typeof claims.nbf === 'number' && claims.nbf - SKEW_S > nowS) return 'not yet valid';
  return null;
}

/** Audience: includes the client id; with several audiences azp must equal it. */
export function audienceHolds(claims, clientId) {
  const aud = typeof claims.aud === 'string' ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud : null;
  if (!aud || !aud.includes(clientId)) return false;
  if (aud.length > 1 && claims.azp !== clientId) return false;
  return true;
}

/** Import one JWK as an RSA public key, or null. */
function rsaKey(jwk) {
  if (!jwk || jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') return null;
  try {
    return createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
  } catch (err) {
    if (err instanceof TypeError || err?.code?.startsWith?.('ERR_')) return null;
    throw err;
  }
}

/**
 * @param {string} token
 * @param {{keys:any[], issuer:string, clientId:string, nonce:string, providerId:string,
 *   tenant?:string|null, nowS:number}} o
 * @returns {Verdict}
 */
export function verifyIdToken(token, o) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) return refuse('not three parts');
  const header = jsonPart(parts[0]);
  const claims = jsonPart(parts[1]);
  if (!header || !claims) return refuse('parts are not JSON objects');
  if (header.alg !== 'RS256') return refuse('algorithm is not RS256');
  if (typeof header.kid !== 'string' || header.kid === '') return refuse('no key id');
  const jwk = o.keys.find((k) => k && k.kid === header.kid);
  if (!jwk) return refuse('signing key not in the key set', { unknownKey: true });
  const key = rsaKey(jwk);
  if (!key) return refuse('signing key is not RSA');
  if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) return refuse('bad signature');
  const ok = verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) return refuse('bad signature');
  const dates = datesHold(claims, o.nowS);
  if (dates) return refuse(dates);
  if (!audienceHolds(claims, o.clientId)) return refuse('audience');
  if (!issuerMatches(o.providerId, o.issuer, claims)) return refuse('issuer');
  // A single directory named by its domain is pinned only by a published issuer naming that directory.
  if (o.providerId === 'microsoft' && o.tenant && !GUID.test(o.tenant) && !MULTI_DIRECTORY.has(o.tenant.toLowerCase()) && o.issuer.includes('{tenantid}')) return refuse('tenant');
  if (o.providerId === 'microsoft' && o.tenant && GUID.test(o.tenant) && typeof claims.tid === 'string'
    && claims.tid.toLowerCase() !== o.tenant.toLowerCase()) return refuse('tenant');
  if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, o.nonce)) return refuse('nonce');
  if (typeof claims.sub !== 'string' || claims.sub === '') return refuse('no subject');
  return { ok: true, claims };
}

export const EMAIL_CLAIMS = Object.freeze(['email', 'preferred_username', 'upn']);

/** Subject, address and the name of the claim that gave the address. */
export function identityOf(claims) {
  for (const name of EMAIL_CLAIMS) {
    // The rule for an administrator's address, whether typed or given by a provider.
    // An address the provider itself marks unverified is not taken as the administrator's.
    if (name === 'email' && claims.email_verified === false) continue;
    const email = normaliseEmail(claims[name]);
    if (email) return { subject: claims.sub, email, emailClaim: name };
  }
  return { subject: claims.sub, email: '', emailClaim: null };
}
