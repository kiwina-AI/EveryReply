// Linking, unlinking, and what each caller can learn about single sign-on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootSso, claimsFor, cookieOf, signUpThrough } from './helpers/sso-idp.js';

const PW = 'Correct-Horse-9';

/** Claim with a password, returning the session cookie. */
async function claimWithPassword(b) {
  const r = await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'admin@example.com', password: PW } });
  return cookieOf(r, 'er_session');
}

async function keyOf(b, session, scope) {
  const r = await b.inject({ method: 'POST', url: '/api/keys', headers: { cookie: session }, payload: { name: 'k-' + scope, scope } });
  return { authorization: 'Bearer ' + r.json().key };
}

async function link(b, session, id, extra = {}) {
  const st = await b.begin(id, '?mode=link', { cookie: session });
  return b.finish(id, st, claimsFor(id, st.params.get('nonce'), extra), { session });
}

test('a signed-in administrator links an identity: no new session, Account screen, then signs in with it', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    const r = await link(b, session, 'microsoft');
    assert.equal(r.headers.location, '/?sso=linked#password');
    assert.equal(cookieOf(r, 'er_session'), null, 'the link callback issues no session');
    const [admin] = await b.s.ctx.store.listAdmins();
    assert.deepEqual([admin.sso_provider, admin.sso_subject, admin.email], ['microsoft', 'm-sub-1', 'admin@example.com']);
    assert.ok(b.logs.has('sso identity linked', { provider: 'microsoft', email_claim: 'preferred_username' }));
    const st = await b.begin('microsoft');
    const signin = await b.finish('microsoft', st, claimsFor('microsoft', st.params.get('nonce')));
    assert.equal(signin.headers.location, '/#site');
  } finally { await b.close(); }
});

test('a session that ended while at the provider is not resurrected by the flow: sign_in_first on the Account screen', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    const st = await b.begin('google', '?mode=link', { cookie: session });
    await b.inject({ method: 'POST', url: '/api/logout', headers: { cookie: session } });
    const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce')), { session });
    assert.equal(r.headers.location, '/?sso_error=sign_in_first#password');
    assert.equal((await b.s.ctx.store.listAdmins())[0].sso_provider, null);
  } finally { await b.close(); }
});

test('an identity held by another account, or a link that loses the race, is link_conflict, never a 500', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    const store = b.s.ctx.store;
    const realBySso = store.getAdminBySso;
    store.getAdminBySso = async () => ({ id: 'another-account' });
    const held = await link(b, session, 'google');
    assert.equal(held.headers.location, '/?sso_error=link_conflict#password');
    store.getAdminBySso = realBySso;
    const realLink = store.linkAdminSso;
    store.linkAdminSso = async () => ({ ok: false, code: 'conflict' });
    const raced = await link(b, session, 'google');
    assert.equal(raced.statusCode, 302);
    assert.equal(raced.headers.location, '/?sso_error=link_conflict#password');
    store.linkAdminSso = realLink;
    assert.equal(b.logs.find('sso refused: link_conflict').length, 2);
    assert.equal((await store.listAdmins())[0].sso_provider, null);
  } finally { await b.close(); }
});

test('every refused connect lands on the Account screen; a refused sign-in on the console front', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    const st = await b.begin('google', '?mode=link', { cookie: session });
    const cancelled = await b.finish('google', st, {}, { query: '?error=access_denied', session });
    assert.equal(cancelled.headers.location, '/?sso_error=cancelled#password');
    const st2 = await b.begin('google', '?mode=link', { cookie: session });
    const refused = await b.finish('google', st2, claimsFor('google', 'wrong-nonce'), { session });
    assert.equal(refused.headers.location, '/?sso_error=refused#password');
    const st3 = await b.begin('google');
    assert.equal((await b.finish('google', st3, {}, { query: '?error=access_denied' })).headers.location, '/?sso_error=cancelled#site');
  } finally { await b.close(); }
});

test('GET /api/sso tells an anonymous caller only whether SSO is on and the configured ids and labels', async () => {
  const b = await bootSso({ SSO_MICROSOFT_CLIENT_ID: '' });
  try {
    const r = await b.inject({ url: '/api/sso' });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { enabled: true, providers: [{ id: 'google', label: 'Google' }] });
    assert.equal(/google-client|secret|callback|SSO_/.test(r.body), false);
  } finally { await b.close(); }
  const none = await bootSso({ SSO_GOOGLE_CLIENT_ID: '', SSO_MICROSOFT_CLIENT_ID: '' });
  try {
    assert.deepEqual((await none.inject({ url: '/api/sso' })).json(), { enabled: false, providers: [] });
  } finally { await none.close(); }
});

test('GET /api/sso/status: the full configuration for a session, refused to a key, never a secret', async () => {
  const b = await bootSso({ SSO_MICROSOFT_CLIENT_ID: '', SSO_MICROSOFT_CLIENT_SECRET: '' });
  try {
    const session = await claimWithPassword(b);
    const r = await b.inject({ url: '/api/sso/status', headers: { cookie: session } });
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(r.json(), {
      public_url: 'https://er.example.com', enabled: true,
      providers: [
        { id: 'google', label: 'Google', tenant: null, configured: true, redirect_uri: 'https://er.example.com/sso/google/callback', reason: null },
        { id: 'microsoft', label: 'Microsoft', tenant: 'common', configured: false, redirect_uri: 'https://er.example.com/sso/microsoft/callback',
          reason: 'SSO_MICROSOFT_CLIENT_ID and SSO_MICROSOFT_CLIENT_SECRET are not set.' },
      ],
      linked: null, has_password: true,
    });
    const secret = b.s.ctx.config.SSO_GOOGLE_CLIENT_SECRET;
    assert.equal(r.body.includes(secret), false);
    const byKey = await b.inject({ url: '/api/sso/status', headers: await keyOf(b, session, 'full') });
    assert.equal(byKey.statusCode, 403);
    assert.deepEqual(byKey.json(), { error: 'Only a signed-in admin can read the sign-on settings.' });
    assert.equal((await b.inject({ url: '/api/sso/status' })).statusCode, 401);
  } finally { await b.close(); }
});

test('unlink: nothing linked is ok; an account with no password is would_lock_out', async () => {
  const b = await bootSso();
  try {
    const session = await signUpThrough(b, 'google');
    const status = (await b.inject({ url: '/api/sso/status', headers: { cookie: session } })).json();
    assert.deepEqual([status.linked, status.has_password], [{ provider: 'google', label: 'Google' }, false]);
    const r = await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: { cookie: session } });
    assert.equal(r.statusCode, 409);
    assert.deepEqual(r.json(), { error: 'A password must be set before the provider is disconnected.', code: 'would_lock_out' });
    assert.equal((await b.s.ctx.store.listAdmins())[0].sso_provider, 'google');
  } finally { await b.close(); }
});

test('unlink removes the link, keeps the password and the session, and logs the provider', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    await link(b, session, 'google');
    const r = await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: { cookie: session } });
    assert.deepEqual(r.json(), { ok: true, linked: null });
    assert.ok(b.logs.has('sso identity unlinked', { provider: 'google', email: 'admin@example.com' }));
    assert.equal((await b.inject({ url: '/api/me', headers: { cookie: session } })).json().signed_in, true, 'the session epoch is unchanged');
    const [admin] = await b.s.ctx.store.listAdmins();
    assert.deepEqual([admin.sso_provider, admin.sso_subject, Boolean(admin.password_hash)], [null, null, true]);
    assert.deepEqual((await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: { cookie: session } })).json(), { ok: true, linked: null });
  } finally { await b.close(); }
});

test('a full key unlinks on an installation with one account; a read key and a second account are refused', async () => {
  const b = await bootSso();
  try {
    const session = await claimWithPassword(b);
    await link(b, session, 'google');
    const read = await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: await keyOf(b, session, 'read') });
    assert.equal(read.statusCode, 403);
    assert.equal(read.json().code, 'read_only_key');
    const full = await keyOf(b, session, 'full');
    const store = b.s.ctx.store;
    const realList = store.listAdmins;
    store.listAdmins = async () => [...await realList.call(store), { id: 'second' }];
    const two = await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: full });
    assert.equal(two.statusCode, 403);
    assert.deepEqual(two.json(), { error: 'Only a signed-in admin can change the sign-on settings.' });
    store.listAdmins = realList;
    const ok = await b.inject({ method: 'POST', url: '/api/sso/unlink', headers: full });
    assert.deepEqual(ok.json(), { ok: true, linked: null });
    assert.ok(b.logs.has('sso identity unlinked', { provider: 'google', by: 'key' }));
    assert.equal((await store.listAdmins())[0].sso_provider, null);
  } finally { await b.close(); }
});
