// The discovery cache and its reads: declared key, lifetime and
// invalidation; a capped read of every response; one provider's rotation never
// evicts another's entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDiscovery, DISCOVERY_CACHE, SSO_READ_CAP, checkDocument } from '../src/sso/discovery.js';
import { obtainClaims, exchangeCode } from '../src/sso/exchange.js';
import { providerOf, missingReason, publicSummary, defaultDiscovery } from '../src/sso/providers.js';
import { createIdp, json, rsaPair, signJwt, claimsFor } from './helpers/sso-idp.js';

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

test('the cache declares its key, lifetime and invalidation', () => {
  assert.deepEqual([...DISCOVERY_CACHE.key], ['discovery URL']);
  assert.equal(DISCOVERY_CACHE.ttl, 'SSO_DISCOVERY_TTL_MS');
  assert.ok(DISCOVERY_CACHE.invalidateOn.length > 0);
});

test('a change of the declared key (the discovery URL) is a miss; the lifetime ends an entry', async () => {
  const idp = createIdp();
  const c = clock();
  const d = createDiscovery({ ttlMs: 1000, fetcher: idp.fetch, now: c.now });
  await d.get(idp.discoveryUrl('google'));
  assert.equal(idp.calls.length, 2, 'document and key set fetched together');
  await d.get(idp.discoveryUrl('google'));
  assert.equal(idp.calls.length, 2, 'second read is a hit');
  await d.get(idp.discoveryUrl('microsoft'));
  assert.equal(idp.calls.length, 4, 'another discovery URL is a miss');
  c.t += 1001;
  await d.get(idp.discoveryUrl('google'));
  assert.equal(idp.calls.length, 6, 'expired entry is fetched again');
});

test('SSO_DISCOVERY_TTL_MS 0 reuses nothing', async () => {
  const idp = createIdp();
  const d = createDiscovery({ ttlMs: 0, fetcher: idp.fetch });
  await d.get(idp.discoveryUrl('google'));
  await d.get(idp.discoveryUrl('google'));
  assert.equal(idp.calls.length, 4);
});

test('an unknown signing key drops only that provider\'s entry and is verified again once', async () => {
  const idp = createIdp();
  const d = createDiscovery({ ttlMs: 60_000, fetcher: idp.fetch });
  const google = providerOf({ SSO_GOOGLE_CLIENT_ID: 'google-client', SSO_GOOGLE_CLIENT_SECRET: 's', SSO_GOOGLE_DISCOVERY: idp.discoveryUrl('google') }, 'https://er.example.com', 'google');
  await d.get(idp.discoveryUrl('google'));
  await d.get(idp.discoveryUrl('microsoft'));
  const rotated = rsaPair('g2');
  idp.keys.google = [rotated];
  idp.codes.set('c1', signJwt(rotated, claimsFor('google', 'n1')));
  const before = idp.calls.length;
  const claims = await obtainClaims({ discovery: d, fetcher: idp.fetch, provider: google, code: 'c1', nowS: Math.floor(Date.now() / 1000),
    flow: { p: 'google', v: 'verifier', n: 'n1', s: 'st', m: 'signin', exp: 0 } });
  assert.equal(claims.sub, 'g-sub-1');
  const refetched = idp.calls.slice(before).filter((u) => !u.endsWith('/token'));
  assert.deepEqual(refetched, [idp.discoveryUrl('google'), 'https://idp.example.com/google/jwks']);
  assert.equal(d.has(idp.discoveryUrl('microsoft')), true, 'the other provider keeps its entry');
});

test('a key still unknown after the one re-fetch is refused, without a second re-fetch', async () => {
  const idp = createIdp();
  const d = createDiscovery({ ttlMs: 60_000, fetcher: idp.fetch });
  const google = providerOf({ SSO_GOOGLE_CLIENT_ID: 'google-client', SSO_GOOGLE_CLIENT_SECRET: 's', SSO_GOOGLE_DISCOVERY: idp.discoveryUrl('google') }, 'https://er.example.com', 'google');
  idp.codes.set('c1', signJwt(rsaPair('stranger'), claimsFor('google', 'n1')));
  await assert.rejects(obtainClaims({ discovery: d, fetcher: idp.fetch, provider: google, code: 'c1', nowS: Math.floor(Date.now() / 1000),
    flow: { p: 'google', v: 'v', n: 'n1', s: 's', m: 'signin', exp: 0 } }), /signing key not in the key set/);
  assert.equal(idp.calls.filter((u) => u.endsWith('openid-configuration')).length, 2);
});

test('the discovery document and the key set are each read under the 256 KiB cap', async () => {
  const big = 'x'.repeat(SSO_READ_CAP + 1);
  for (const which of ['openid-configuration', 'jwks']) {
    const idp = createIdp();
    idp.override = async (url) => (url.endsWith(which) ? json(`{"pad":"${big}"}`) : null);
    const d = createDiscovery({ ttlMs: 1000, fetcher: idp.fetch });
    await assert.rejects(d.get(idp.discoveryUrl('google')), /unreadable: TOO_LARGE/, which);
  }
  const idp = createIdp();
  idp.override = async (url) => (url.endsWith('jwks') ? json({ keys: idp.keys.google.map((k) => k.jwk), pad: 'y'.repeat(SSO_READ_CAP - 2000) }) : null);
  assert.ok((await createDiscovery({ ttlMs: 1000, fetcher: idp.fetch }).get(idp.discoveryUrl('google'))).keys.length, 'an ordinary document under the cap is read');
});

test('the token exchange reads at most 256 KiB, posts the specified form, and carries a timeout', async () => {
  let seen;
  const fetcher = async (url, init) => { seen = init; return json(`{"id_token":"${'z'.repeat(SSO_READ_CAP)}"}`); };
  await assert.rejects(exchangeCode(fetcher, 'https://idp.example.com/token', { code: 'c', redirectUri: 'https://er.example.com/sso/google/callback',
    clientId: 'id', clientSecret: 'sec', verifier: 'v' }), /TOO_LARGE/);
  assert.ok(seen.signal instanceof AbortSignal);
  assert.equal(seen.method, 'POST');
  assert.equal(seen.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(seen.body)), { grant_type: 'authorization_code', code: 'c',
    redirect_uri: 'https://er.example.com/sso/google/callback', client_id: 'id', client_secret: 'sec', code_verifier: 'v' });
  await assert.rejects(exchangeCode(async () => json({ error: 'x' }, 400), 'https://idp.example.com/token', {}), /answered 400/);
  await assert.rejects(exchangeCode(async () => json({ access_token: 'a' }), 'https://idp.example.com/token', {}), /no id_token/);
});

test('a document lacking any required field, or naming a plain-http endpoint, is a failure', () => {
  const doc = { issuer: 'https://idp.example.com', authorization_endpoint: 'https://idp.example.com/a', token_endpoint: 'https://idp.example.com/t', jwks_uri: 'https://idp.example.com/k' };
  assert.equal(checkDocument(doc), doc);
  for (const f of Object.keys(doc)) assert.throws(() => checkDocument({ ...doc, [f]: undefined }), new RegExp('lacks ' + f));
  assert.throws(() => checkDocument({ ...doc, token_endpoint: 'http://idp.example.com/t' }), /not an https address/);
  assert.throws(() => checkDocument([]), /not an object/);
});

test('every read carries a timeout signal and a failure of the network is a stated failure', async () => {
  const signals = [];
  const idp = createIdp();
  const d = createDiscovery({ ttlMs: 1000, fetcher: async (u, init) => { signals.push(init.signal); return idp.fetch(u, init); } });
  await d.get(idp.discoveryUrl('google'));
  assert.equal(signals.length, 2);
  assert.ok(signals.every((s) => s instanceof AbortSignal));
  const down = createDiscovery({ ttlMs: 1000, fetcher: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } });
  await assert.rejects(down.get('https://idp.example.com/x'), /unreachable: ECONNREFUSED/);
});

test('configuration: trimmed values, the Server Address origin, default discovery addresses', () => {
  const p = providerOf({ SSO_MICROSOFT_CLIENT_ID: ' id ', SSO_MICROSOFT_CLIENT_SECRET: ' s ', SSO_MICROSOFT_TENANT: 'example.com' }, 'https://er.example.com', 'microsoft');
  assert.equal(p.clientId, 'id');
  assert.equal(p.redirectUri, 'https://er.example.com/sso/microsoft/callback');
  assert.equal(p.discoveryUrl, 'https://login.microsoftonline.com/example.com/v2.0/.well-known/openid-configuration');
  assert.equal(defaultDiscovery('microsoft', 'a/b?c'), 'https://login.microsoftonline.com/a%2Fb%3Fc/v2.0/.well-known/openid-configuration');
  assert.equal(defaultDiscovery('google'), 'https://accounts.google.com/.well-known/openid-configuration');
  assert.equal(providerOf({ SSO_MICROSOFT_CLIENT_ID: 'id', SSO_MICROSOFT_CLIENT_SECRET: 's' }, null, 'microsoft').tenant, 'common');
  assert.equal(providerOf({ SSO_GOOGLE_CLIENT_ID: 'id', SSO_GOOGLE_CLIENT_SECRET: 's' }, 'ftp://er.example.com', 'google').configured, false);
  assert.deepEqual(publicSummary({ SSO_GOOGLE_CLIENT_ID: 'id', SSO_GOOGLE_CLIENT_SECRET: 's' }, null), { enabled: false, providers: [] });
});

test('the missing-variables sentence names one, two or three variables', () => {
  assert.equal(missingReason([]), null);
  assert.equal(missingReason(['PUBLIC_URL']), 'PUBLIC_URL is not set.');
  assert.equal(missingReason(['A', 'B']), 'A and B are not set.');
  assert.equal(missingReason(['A', 'B', 'C']), 'A, B and C are not set.');
});
