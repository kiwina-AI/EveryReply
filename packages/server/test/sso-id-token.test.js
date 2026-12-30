// ID token verification and the identity taken from it, against keys made here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createHmac } from 'node:crypto';
import { verifyIdToken, identityOf, issuerMatches, expectedIssuer, EMAIL_CLAIMS } from '../src/sso/id-token.js';
import { rsaPair, signJwt, TENANT_ID } from './helpers/sso-idp.js';

const pair = rsaPair('k1');
const other = rsaPair('k2');
const NOW = 1_800_000_000;
const GOOGLE = { keys: [pair.jwk], issuer: 'https://accounts.google.com', clientId: 'google-client', nonce: 'n-1', providerId: 'google', tenant: null, nowS: NOW };
const MS_ISSUER = 'https://login.microsoftonline.com/{tenantid}/v2.0';
const MS = { ...GOOGLE, issuer: MS_ISSUER, clientId: 'ms-client', providerId: 'microsoft', tenant: 'common' };
const good = (extra = {}) => ({ iss: 'https://accounts.google.com', aud: 'google-client', sub: 's-1', nonce: 'n-1', iat: NOW, exp: NOW + 300, ...extra });
const msGood = (extra = {}) => ({ ...good(), iss: `https://login.microsoftonline.com/${TENANT_ID}/v2.0`, aud: 'ms-client', tid: TENANT_ID, ...extra });
const cause = (v) => (v.ok ? 'accepted' : v.cause);

test('an ordinary Google token is accepted and yields its subject', () => {
  const v = verifyIdToken(signJwt(pair, good()), GOOGLE);
  assert.equal(v.ok, true);
  assert.equal(v.ok && v.claims.sub, 's-1');
});

test('the algorithm must be RS256: none and HMAC are refused', () => {
  const [h, p] = signJwt(pair, good()).split('.');
  const none = Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url');
  assert.equal(cause(verifyIdToken(`${none}.${p}.`, GOOGLE)), 'algorithm is not RS256');
  assert.equal(cause(verifyIdToken(`${none}.${p}.x`, GOOGLE)), 'algorithm is not RS256');
  const hs = Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'k1' })).toString('base64url');
  const mac = createHmac('sha256', JSON.stringify(pair.jwk)).update(`${hs}.${p}`).digest('base64url');
  assert.equal(cause(verifyIdToken(`${hs}.${p}.${mac}`, GOOGLE)), 'algorithm is not RS256');
  assert.ok(h);
});

test('the key: kid required, present in the set, RSA, and the signature must verify', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good(), { kid: '' }), GOOGLE)), 'no key id');
  const unknown = verifyIdToken(signJwt(other, good()), GOOGLE);
  assert.equal(cause(unknown), 'signing key not in the key set');
  assert.equal(!unknown.ok && unknown.unknownKey, true);
  const ec = { ...GOOGLE, keys: [{ kid: 'k1', kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }] };
  assert.equal(cause(verifyIdToken(signJwt(pair, good()), ec)), 'signing key is not RSA');
  const forged = signJwt(other, good(), { kid: 'k1' });
  assert.equal(cause(verifyIdToken(forged, GOOGLE)), 'bad signature');
  const [h, , s] = signJwt(pair, good()).split('.');
  const swapped = Buffer.from(JSON.stringify(good({ sub: 'someone-else' }))).toString('base64url');
  assert.equal(cause(verifyIdToken(`${h}.${swapped}.${s}`, GOOGLE)), 'bad signature');
});

test('exp is required and honoured with 60 seconds of allowance', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ exp: undefined })), GOOGLE)), 'exp missing');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ exp: String(NOW + 300) })), GOOGLE)), 'exp missing');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ exp: NOW - 60 })), GOOGLE)), 'accepted');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ exp: NOW - 61 })), GOOGLE)), 'expired');
});

test('a token not yet valid (nbf) or issued in the future (iat) is refused; non-numeric dates decide nothing', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ nbf: NOW + 61 })), GOOGLE)), 'not yet valid');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ nbf: NOW + 60 })), GOOGLE)), 'accepted');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ iat: NOW + 61 })), GOOGLE)), 'issued in the future');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ iat: 'later', nbf: 'later' })), GOOGLE)), 'accepted');
});

test('several audiences need azp equal to the client id; one audience must be ours', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ aud: 'other-client' })), GOOGLE)), 'audience');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ aud: ['google-client', 'other'] })), GOOGLE)), 'audience');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ aud: ['google-client', 'other'], azp: 'other' })), GOOGLE)), 'audience');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ aud: ['google-client', 'other'], azp: 'google-client' })), GOOGLE)), 'accepted');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ aud: ['google-client'] })), GOOGLE)), 'accepted');
});

test('the bare host is accepted for the one provider that publishes it, and nobody else', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ iss: 'accounts.google.com' })), GOOGLE)), 'accepted');
  assert.equal(issuerMatches('microsoft', 'https://accounts.google.com', { iss: 'accounts.google.com' }), false);
  assert.equal(issuerMatches('google', 'https://idp.example.com', { iss: 'idp.example.com' }), false);
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood({ iss: `login.microsoftonline.com/${TENANT_ID}/v2.0` })), MS)), 'issuer');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ iss: 'https://accounts.google.com.example.com' })), GOOGLE)), 'issuer');
});

test('Microsoft {tenantid}: replaced by tid and matched exactly; no tid fails', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), MS)), 'accepted');
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood({ tid: undefined })), MS)), 'issuer');
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood({ tid: 'aaaaaaaa-2222-3333-4444-555555555555' })), MS)), 'issuer');
});

test('a tenant id carrying $& is taken literally in the issuer template', () => {
  const tid = '$&$1$`';
  assert.equal(expectedIssuer(MS_ISSUER, { tid }), 'https://login.microsoftonline.com/$&$1$`/v2.0');
  fc.assert(fc.property(fc.string({ minLength: 1 }), (s) => expectedIssuer(MS_ISSUER, { tid: s }) === `https://login.microsoftonline.com/${s}/v2.0`));
});

test('a tenant named as a domain is pinned by the issuer its discovery publishes, a GUID tenant must equal tid', () => {
  const concrete = MS_ISSUER.split('{tenantid}').join(TENANT_ID);
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), { ...MS, tenant: 'example.com', issuer: concrete })), 'accepted');
  // A discovery that publishes the template for a single directory pins nothing: every directory's token would match.
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), { ...MS, tenant: 'example.com' })), 'tenant');
  for (const every of ['common', 'organizations', 'consumers']) assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), { ...MS, tenant: every })), 'accepted', every);
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), { ...MS, tenant: TENANT_ID.toUpperCase() })), 'accepted');
  const pinned = { ...MS, tenant: 'aaaaaaaa-2222-3333-4444-555555555555' };
  assert.equal(cause(verifyIdToken(signJwt(pair, msGood()), pinned)), 'tenant');
});

test('nonce and subject are required', () => {
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ nonce: 'n-2' })), GOOGLE)), 'nonce');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ nonce: undefined })), GOOGLE)), 'nonce');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ sub: '' })), GOOGLE)), 'no subject');
  assert.equal(cause(verifyIdToken(signJwt(pair, good({ sub: 7 })), GOOGLE)), 'no subject');
});

test('the parser refuses every malformed token without throwing (property)', () => {
  fc.assert(fc.property(fc.oneof(fc.string(), fc.array(fc.string(), { maxLength: 4 }).map((a) => a.join('.')), fc.anything()), (raw) => {
    const v = verifyIdToken(/** @type {any} */ (raw), GOOGLE);
    return v.ok === false && typeof v.cause === 'string';
  }), { numRuns: 500 });
});

test('the address comes from email, else preferred_username, else upn; shapes are exact', () => {
  assert.deepEqual(identityOf({ sub: 's', email: 'a@example.com', preferred_username: 'b@example.com' }), { subject: 's', email: 'a@example.com', emailClaim: 'email' });
  assert.deepEqual(identityOf({ sub: 's', preferred_username: ' Owner@Example.COM ' }), { subject: 's', email: 'owner@example.com', emailClaim: 'preferred_username' });
  assert.deepEqual(identityOf({ sub: 's', email: 'not an address', upn: 'u@example.com' }), { subject: 's', email: 'u@example.com', emailClaim: 'upn' });
  assert.deepEqual(identityOf({ sub: 's', preferred_username: 'owner' }), { subject: 's', email: '', emailClaim: null });
  for (const bad of ['a@@example.com', '@example.com', 'a@', 'a b@example.com', 'a@b@c']) {
    assert.equal(identityOf({ sub: 's', email: bad }).email, '', bad);
  }
});

test('identityOf: any address it returns has exactly the address shape and came from a listed claim (property)', () => {
  const claim = fc.record({ email: fc.string(), preferred_username: fc.string(), upn: fc.string() }, { requiredKeys: [] });
  fc.assert(fc.property(claim, (c) => {
    const who = identityOf({ sub: 's', ...c });
    if (who.email === '') return who.emailClaim === null;
    return /^[^@\s]+@[^@\s]+$/.test(who.email) && who.email === who.email.toLowerCase() && EMAIL_CLAIMS.includes(who.emailClaim);
  }), { numRuns: 500 });
});
