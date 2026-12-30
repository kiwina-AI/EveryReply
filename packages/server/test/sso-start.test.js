// GET /sso/<provider>/start against a booted server and the stand-in provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bootSso, signUpThrough, PUBLIC, IDP } from './helpers/sso-idp.js';

const flowPayload = (cookie) => JSON.parse(Buffer.from(cookie.split('=')[1].split('.')[0], 'base64url').toString('utf8'));

test('a known provider starts a flow: the authorization address, the flow cookie and no-store', async () => {
  const b = await bootSso();
  try {
    const { res, flow, params, loc } = await b.begin('google');
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(loc.origin + loc.pathname, `${IDP}/google/authorize`);
    assert.deepEqual([...params.keys()].sort(), ['client_id', 'code_challenge', 'code_challenge_method', 'nonce', 'prompt',
      'redirect_uri', 'response_mode', 'response_type', 'scope', 'state']);
    assert.equal(params.get('client_id'), 'google-client');
    assert.equal(params.get('redirect_uri'), `${PUBLIC}/sso/google/callback`);
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('scope'), 'openid email profile');
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.equal(params.get('prompt'), 'select_account');
    assert.equal(params.get('response_mode'), 'query');
    for (const k of ['state', 'nonce']) assert.match(params.get(k), /^[A-Za-z0-9_-]{43}$/);
    const raw = [res.headers['set-cookie']].flat().map(String).find((c) => c.startsWith('er_sso='));
    assert.match(raw, /^er_sso=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
    const p = flowPayload(flow);
    assert.equal(p.p, 'google');
    assert.equal(p.m, 'signin');
    assert.equal(p.s, params.get('state'));
    assert.equal(p.n, params.get('nonce'));
    assert.equal(createHash('sha256').update(p.v).digest('base64url'), params.get('code_challenge'));
    assert.ok(Math.abs(p.exp - (Math.floor(Date.now() / 1000) + 600)) <= 2);
    assert.equal(JSON.stringify(res.headers).includes('secret'), false, 'no client secret in the redirect');
  } finally { await b.close(); }
});

test('an unknown provider id: anonymous gets 401 JSON, a signed-in administrator the unknown_provider address', async () => {
  const b = await bootSso();
  try {
    const anon = await b.inject({ url: '/sso/github/start' });
    assert.equal(anon.statusCode, 401);
    assert.equal(anon.json().code, 'unauthenticated');
    const session = await signUpThrough(b, 'google');
    const signed = await b.inject({ url: '/sso/github/start?mode=link', headers: { cookie: session } });
    assert.equal(signed.statusCode, 302);
    assert.equal(signed.headers.location, '/?sso_error=unknown_provider#site');
  } finally { await b.close(); }
});

test('a provider without its secret is not configured, logged; link mode lands on the Account screen', async () => {
  const b = await bootSso({ SSO_MICROSOFT_CLIENT_SECRET: '' });
  try {
    const r = await b.begin('microsoft');
    assert.equal(r.res.headers.location, '/?sso_error=not_configured#site');
    assert.equal(r.flow, null, 'no flow cookie on a refusal');
    assert.ok(b.logs.find('sso refused: not configured').some((l) => l.missing.includes('SSO_MICROSOFT_CLIENT_SECRET')));
    const session = await signUpThrough(b, 'google');
    const link = await b.begin('microsoft', '?mode=link', { cookie: session });
    assert.equal(link.res.headers.location, '/?sso_error=not_configured#password');
  } finally { await b.close(); }
});

test('without a Server Address no provider is configured', async () => {
  const b = await bootSso({ PUBLIC_URL: '' });
  try {
    assert.equal((await b.begin('google')).res.headers.location, '/?sso_error=not_configured#site');
  } finally { await b.close(); }
});

test('the redirect address follows the Server Address in force, not the environment alone', async () => {
  const b = await bootSso();
  try {
    b.s.ctx.publicOrigin = () => 'https://saved.example.com';
    const { params } = await b.begin('google');
    assert.equal(params.get('redirect_uri'), 'https://saved.example.com/sso/google/callback');
  } finally { await b.close(); }
});

test('sign-up needs a valid setup link; a refusal is logged with the client address', async () => {
  const b = await bootSso();
  try {
    for (const q of ['?mode=signup', '?mode=signup&token=short', `?mode=signup&token=${'A'.repeat(43)}`]) {
      const r = await b.begin('google', q);
      assert.equal(r.res.headers.location, '/?sso_error=setup_closed#site', q);
    }
    assert.equal(b.logs.find('sso sign-up refused: setup link not valid').length, 3);
    assert.ok(b.logs.find('sso sign-up refused: setup link not valid').every((l) => l.client === '127.0.0.1'));
    const ok = await b.begin('google', `?mode=signup&token=${b.token}`);
    assert.equal(flowPayload(ok.flow).k, b.token);
    assert.equal(flowPayload(ok.flow).m, 'signup');
  } finally { await b.close(); }
});

test('link needs a signed-in administrator and never replaces a link to another provider', async () => {
  const b = await bootSso();
  try {
    assert.equal((await b.begin('google', '?mode=link')).res.headers.location, '/?sso_error=sign_in_first#site');
    const session = await signUpThrough(b, 'microsoft');
    const other = await b.begin('google', '?mode=link', { cookie: session });
    assert.equal(other.res.headers.location, '/?sso_error=already_linked#password');
    const same = await b.begin('microsoft', '?mode=link', { cookie: session });
    assert.equal(same.res.statusCode, 302);
    assert.ok(same.loc.href.startsWith(`${IDP}/microsoft/authorize`), 'the same provider may be linked again');
    const admins = await b.s.ctx.store.listAdmins();
    assert.equal(flowPayload(same.flow).a, admins[0].id);
  } finally { await b.close(); }
});

test('a provider that cannot be reached is provider_unreachable, logged; in link mode on the Account screen', async () => {
  const b = await bootSso();
  try {
    b.idp.override = async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); };
    assert.equal((await b.begin('google')).res.headers.location, '/?sso_error=provider_unreachable#site');
    assert.ok(b.logs.has('sso refused: provider unreachable', { cause: 'unreachable: ECONNREFUSED' }));
    b.idp.override = async (url) => (url.endsWith('openid-configuration') ? new Response('{"issuer":"x"}') : null);
    assert.equal((await b.begin('google')).res.headers.location, '/?sso_error=provider_unreachable#site');
    assert.ok(b.logs.has('sso refused: provider unreachable', { cause: 'document lacks authorization_endpoint' }));
  } finally { await b.close(); }
});

test('the flow cookie follows the secure-cookie rule', async () => {
  const on = await bootSso({ COOKIE_SECURE: '1' });
  try {
    const raw = [(await on.begin('google')).res.headers['set-cookie']].flat().map(String).find((c) => c.startsWith('er_sso='));
    assert.match(raw, /; Secure$/);
  } finally { await on.close(); }
  const host = await bootSso();
  try {
    const r = await host.inject({ url: '/sso/google/start', headers: { host: 'er.example.com' } });
    const raw = [r.headers['set-cookie']].flat().map(String).find((c) => c.startsWith('er_sso='));
    assert.match(raw, /; Secure$/, 'https Server Address reached on its own host');
  } finally { await host.close(); }
});

test('the sso bucket redirects with Retry-After once the limit is passed', async () => {
  const b = await bootSso({ RATE_LIMIT_SSO: '2' });
  try {
    await b.begin('google');
    await b.inject({ url: '/sso/google/callback' });
    const third = await b.inject({ url: '/sso/microsoft/start' });
    assert.equal(third.statusCode, 302);
    assert.equal(third.headers.location, '/?sso_error=rate_limited');
    assert.ok(Number(third.headers['retry-after']) >= 1);
  } finally { await b.close(); }
});
