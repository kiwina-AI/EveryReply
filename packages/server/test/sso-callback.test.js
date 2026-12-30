// GET /sso/<provider>/callback: every exit is a no-store redirect that clears the
// flow cookie. Each refusal asserts its recorded cause, not only the shared code
//. The stand-in provider is shaped per provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signToken, purposeKey } from '../src/auth/session.js';
import { bootSso, claimsFor, cookieOf, signUpThrough, signJwt, rsaPair } from './helpers/sso-idp.js';

const CLEARED = 'er_sso=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
const cookies = (r) => [r.headers['set-cookie']].flat().filter(Boolean).map(String);

function assertExit(r, location) {
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, location);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(cookies(r).includes(CLEARED), 'the flow cookie is cleared on every exit');
}

test('sign-up through the provider creates the account with no password and lands on the Overview', async () => {
  const b = await bootSso();
  try {
    const st = await b.begin('google', `?mode=signup&token=${b.token}`);
    const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce')));
    assertExit(r, '/?sso=new#site');
    const me = await b.inject({ url: '/api/me', headers: { cookie: cookieOf(r, 'er_session') } });
    assert.deepEqual(me.json(), { signed_in: true, kind: 'user', email: 'owner@example.com' });
    const [admin] = await b.s.ctx.store.listAdmins();
    assert.deepEqual([admin.password_hash, admin.sso_provider, admin.sso_subject, admin.session_epoch], [null, 'google', 'g-sub-1', 1]);
    assert.ok(b.logs.has('administrator created through sso', { email: 'owner@example.com', email_claim: 'email' }));
    const tokenReq = b.idp.tokenRequests[0];
    assert.equal(tokenReq.grant_type, 'authorization_code');
    assert.equal(tokenReq.redirect_uri, 'https://er.example.com/sso/google/callback');
    assert.match(tokenReq.code_verifier, /^[A-Za-z0-9_-]{43}$/);
    const again = await b.begin('google', `?mode=signup&token=${b.token}`);
    assert.equal(again.res.headers.location, '/?sso_error=setup_closed#site', 'the link is single-use');
  } finally { await b.close(); }
});

test('two sign-up callbacks racing on one link create one administrator', async () => {
  const b = await bootSso();
  try {
    const one = await b.begin('google', `?mode=signup&token=${b.token}`);
    const two = await b.begin('microsoft', `?mode=signup&token=${b.token}`);
    const [r1, r2] = await Promise.all([
      b.finish('google', one, claimsFor('google', one.params.get('nonce'))),
      b.finish('microsoft', two, claimsFor('microsoft', two.params.get('nonce'))),
    ]);
    assert.deepEqual([r1.headers.location, r2.headers.location].sort(), ['/?sso=new#site', '/?sso_error=setup_closed#site']);
    assert.equal(await b.s.ctx.store.countAdmins(), 1);
  } finally { await b.close(); }
});

test('a Microsoft work account with no email claim signs up from preferred_username, and the log names the claim', async () => {
  const b = await bootSso();
  try {
    await signUpThrough(b, 'microsoft');
    const [admin] = await b.s.ctx.store.listAdmins();
    assert.equal(admin.email, 'owner@example.com');
    const line = b.logs.find('administrator created through sso')[0];
    assert.equal(line.email_claim, 'preferred_username');
    assert.equal(JSON.stringify(b.logs.lines).includes('Owner@Example.com'), false, 'the claim value is not logged');
  } finally { await b.close(); }
});

test('sign-up with no address in any claim is no_email, and nothing is created', async () => {
  const b = await bootSso();
  try {
    const st = await b.begin('microsoft', `?mode=signup&token=${b.token}`);
    const r = await b.finish('microsoft', st, claimsFor('microsoft', st.params.get('nonce'), { preferred_username: 'owner' }));
    assertExit(r, '/?sso_error=no_email#site');
    assert.equal(await b.s.ctx.store.countAdmins(), 0);
    assert.ok(b.logs.has('sso refused: no_email'));
  } finally { await b.close(); }
});

test('a linked identity signs in from a browser with no session and lands on #site', async () => {
  const b = await bootSso();
  try {
    await signUpThrough(b, 'google');
    const st = await b.begin('google');
    const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce')));
    assertExit(r, '/#site');
    assert.equal(cookies(r)[0], CLEARED);
    const session = cookieOf(r, 'er_session');
    assert.equal((await b.inject({ url: '/api/me', headers: { cookie: session } })).json().email, 'owner@example.com');
    const [admin] = await b.s.ctx.store.listAdmins();
    assert.ok(admin.last_login_at, 'sign-in records last_login_at');
    assert.ok(b.logs.has('sso sign-in', { provider: 'google', email_claim: 'email' }));
  } finally { await b.close(); }
});

test('an identity that matches no account is not_connected; an email match alone never signs in', async () => {
  const b = await bootSso();
  try {
    await signUpThrough(b, 'google');
    const st = await b.begin('google');
    const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce'), { sub: 'other-sub' }));
    assertExit(r, '/?sso_error=not_connected#site');
    assert.equal(cookieOf(r, 'er_session'), null);
    assert.ok(b.logs.has('sso refused: not_connected'));
  } finally { await b.close(); }
});

test('no flow, a forged flow, an expired flow or another provider\'s flow is not_started_here', async () => {
  const b = await bootSso();
  try {
    assertExit(await b.inject({ url: '/sso/google/callback?code=c&state=s' }), '/?sso_error=not_started_here#site');
    const st = await b.begin('google');
    const forged = st.flow.slice(0, -2) + (st.flow.endsWith('AA') ? 'BB' : 'AA');
    assertExit(await b.inject({ url: `/sso/google/callback?code=c&state=${st.params.get('state')}`, headers: { cookie: forged } }), '/?sso_error=not_started_here#site');
    const key = purposeKey(b.s.ctx.keys.session, 'sso-flow');
    const old = signToken(key, { p: 'google', v: 'v', n: 'n', s: 's', m: 'signin', exp: Math.floor(Date.now() / 1000) - 1 });
    assertExit(await b.inject({ url: '/sso/google/callback?code=c&state=s', headers: { cookie: `er_sso=${old}` } }), '/?sso_error=not_started_here#site');
    const noToken = signToken(key, { p: 'google', v: 'v', n: 'n', s: 's', m: 'signup', exp: Math.floor(Date.now() / 1000) + 60 });
    assertExit(await b.inject({ url: '/sso/google/callback?code=c&state=s', headers: { cookie: `er_sso=${noToken}` } }), '/?sso_error=not_started_here#site');
    const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce')), { path: 'microsoft' });
    assertExit(r, '/?sso_error=not_started_here#site');
    assert.equal(b.idp.tokenRequests.length, 0, 'no code was exchanged');
    assert.equal(b.logs.find('sso refused: not_started_here').length, 5);
  } finally { await b.close(); }
});

test('the provider\'s error: access_denied is cancelled, anything else refused; logged cut to 64 characters', async () => {
  const b = await bootSso();
  try {
    const st = await b.begin('google');
    assertExit(await b.finish('google', st, {}, { query: '?error=access_denied' }), '/?sso_error=cancelled#site');
    const long = 'server_error ' + 'refused by policy '.repeat(8);
    assertExit(await b.finish('google', st, {}, { query: `?error=${long}` }), '/?sso_error=refused#site');
    assert.equal(b.logs.find('sso refused by the provider')[1].error, long.slice(0, 64));
  } finally { await b.close(); }
});

test('a state that differs is not_started_here (logged); no code is refused (logged)', async () => {
  const b = await bootSso();
  try {
    const st = await b.begin('google');
    assertExit(await b.finish('google', st, claimsFor('google', 'x'), { state: 'other-state' }), '/?sso_error=not_started_here#site');
    assert.ok(b.logs.has('sso refused: state differs'));
    assertExit(await b.finish('google', st, {}, { query: `?state=${st.params.get('state')}` }), '/?sso_error=refused#site');
    assert.ok(b.logs.has('sso refused: no code'));
  } finally { await b.close(); }
});

test('a provider configured at start but not at the callback is not_configured', async () => {
  const b = await bootSso();
  try {
    const st = await b.begin('google');
    b.s.ctx.publicOrigin = () => null;
    assertExit(await b.finish('google', st, claimsFor('google', st.params.get('nonce'))), '/?sso_error=not_configured#site');
  } finally { await b.close(); }
});

test('each token refusal records its own cause', async () => {
  const b = await bootSso();
  try {
    await signUpThrough(b, 'google');
    const cases = [
      [{ nonce: 'wrong' }, {}, 'id token refused: nonce'],
      [{ aud: 'someone-else' }, {}, 'id token refused: audience'],
      [{ iss: 'https://idp.example.com' }, {}, 'id token refused: issuer'],
      [{ exp: Math.floor(Date.now() / 1000) - 120 }, {}, 'id token refused: expired'],
      [{}, { header: { alg: 'HS256' } }, 'id token refused: algorithm is not RS256'],
      [{}, { pair: rsaPair('g1') }, 'id token refused: bad signature'],
      [{}, { token: 'not-a-token' }, 'id token refused: not three parts'],
    ];
    for (const [extra, opts, want] of cases) {
      const st = await b.begin('google');
      const r = await b.finish('google', st, claimsFor('google', st.params.get('nonce'), extra), opts);
      assertExit(r, '/?sso_error=refused#site');
      assert.equal(b.logs.find('sso refused: token').at(-1).cause, want);
      assert.equal(cookieOf(r, 'er_session'), null);
    }
    const st = await b.begin('google');
    const r = await b.inject({ url: `/sso/google/callback?code=unknown-code&state=${st.params.get('state')}`, headers: { cookie: st.flow } });
    assertExit(r, '/?sso_error=refused#site');
    assert.equal(b.logs.find('sso refused: token').at(-1).cause, 'token endpoint answered 400');
    const good = await b.begin('google');
    assertExit(await b.finish('google', good, claimsFor('google', good.params.get('nonce'))), '/#site');
  } finally { await b.close(); }
});

test('a flow cannot be replayed: the same callback twice signs in once', async () => {
  const b = await bootSso();
  try {
    await signUpThrough(b, 'google');
    const st = await b.begin('google');
    const claims = claimsFor('google', st.params.get('nonce'));
    b.idp.codes.set('fixed', signJwt(b.idp.keys.google[0], claims));
    const url = `/sso/google/callback?code=fixed&state=${st.params.get('state')}`;
    const first = await b.inject({ url, headers: { cookie: st.flow } });
    assertExit(first, '/#site');
    const second = await b.inject({ url, headers: { cookie: CLEARED.split(';')[0] } });
    assertExit(second, '/?sso_error=not_started_here#site');
  } finally { await b.close(); }
});
