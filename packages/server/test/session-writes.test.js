// A signed-in operator's settings change only through a request the console
// itself sends: another site's request carries no session, and an upload body is
// not a set of fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerApp, multipart } from './helpers/answer-app.js';

test('a change from another site is not signed in; an upload body is refused; nothing is cleared', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    const url = `/api/tenants/${a.site.id}/greeting`;
    const ok = await a.inject({ method: 'POST', url, headers: { cookie: a.cookie, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, payload: '{"greeting":"Hello"}' });
    assert.equal(ok.statusCode, 200, ok.body);
    for (const site of ['cross-site', 'same-site']) {
      const r = await a.inject({ method: 'POST', url, headers: { cookie: a.cookie, 'content-type': 'application/json', 'sec-fetch-site': site }, payload: '{"greeting":""}' });
      assert.equal(r.statusCode, 401, site);
    }
    const m = multipart({ x: '1' }, []);
    assert.equal((await a.inject({ method: 'POST', url, headers: { cookie: a.cookie, ...m.headers }, payload: m.payload })).statusCode, 400, 'an upload body');
    assert.equal((await a.store.getTenant(a.site.id)).greeting, 'Hello', 'nothing was cleared');
    const get = await a.inject({ method: 'GET', url: `/api/tenants/${a.site.id}/overview`, headers: { cookie: a.cookie, 'sec-fetch-site': 'same-site' } });
    assert.notEqual(get.statusCode, 401, 'a read from the same site still reads');
  } finally { await a.close(); }
});

test('a sign-out sent by another site ends no session, and every reader of the session cookie applies the same rule', async () => {
  const { sourceFiles } = await import('./helpers/source.js');
  const READS = /readCookie\([^)]*SESSION_COOKIE\)/;
  assert.ok(READS.test('readCookie(req.headers.cookie, SESSION_COOKIE)'), 'the search cannot see its own specimen');
  const readers = sourceFiles().filter((f) => READS.test(f.text));
  assert.ok(readers.length >= 2, `${readers.length} readers`);
  for (const f of readers) assert.match(f.text, /changeFromAnotherSite\(/, `${f.path} reads the session cookie without the other-site rule`);
  const a = await answerApp({ allRoutes: true });
  try {
    for (const site of ['cross-site', 'same-site']) {
      await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie: a.cookie, 'sec-fetch-site': site } });
    }
    const still = await a.inject({ method: 'GET', url: `/api/tenants/${a.site.id}/overview`, headers: { cookie: a.cookie } });
    assert.equal(still.statusCode, 200, 'a sign-out from another site ended the session');
  } finally { await a.close(); }
});

test('every POST route that sets or clears a session refuses a request sent by another site', async () => {
  const { sourceFiles } = await import('./helpers/source.js');
  const SETS = /\b(issueSession|clearSession)\(/;
  assert.ok(SETS.test('issueSession(ctx, req, reply, admin)'), 'the search cannot see its own specimen');
  // The single sign-on callback is a navigation from the provider's site by design; its state cookie binds it.
  const BY_NAVIGATION = { 'packages/server/src/sso/callback.js': 'a top-level return from the provider, bound by the flow state' };
  const setters = sourceFiles().filter((f) => f.path.includes('/src/routes/') && SETS.test(f.text) && !(f.path in BY_NAVIGATION));
  assert.ok(setters.length >= 2, `${setters.length} routes`);
  for (const f of setters) assert.match(f.text, /changeFromAnotherSite\(/, `${f.path} sets a session without the other-site rule`);
  const a = await answerApp({ allRoutes: true });
  try {
    for (const site of ['cross-site', 'same-site']) {
      const login = await a.inject({ method: 'POST', url: '/api/login', headers: { 'content-type': 'application/json', 'sec-fetch-site': site }, payload: { email: 'x@example.com', password: 'y' } });
      assert.equal(login.headers['set-cookie'], undefined, `${site} sign-in set a cookie`);
      const out = await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie: a.cookie, 'sec-fetch-site': site } });
      assert.equal(out.headers['set-cookie'], undefined, `${site} sign-out cleared the cookie`);
    }
  } finally { await a.close(); }
});

test('a browser that sends no Sec-Fetch-Site is judged by its Origin: another host, or the opaque origin, carries no session', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    const url = `/api/tenants/${a.site.id}/greeting`;
    const send = (headers, greeting) => a.inject({ method: 'POST', url, headers: { cookie: a.cookie, 'content-type': 'application/json', host: 'er.kiwina.ai', ...headers }, payload: JSON.stringify({ greeting }) });
    assert.equal((await send({ origin: 'https://er.kiwina.ai' }, 'Hello')).statusCode, 200, 'its own origin');
    assert.equal((await send({}, 'Hello')).statusCode, 200, 'no origin at all');
    for (const origin of ['https://www.bakery.example', 'null', 'https://er.kiwina.ai.bakery.example']) {
      assert.equal((await send({ origin }, '')).statusCode, 401, origin);
    }
    assert.equal((await a.store.getTenant(a.site.id)).greeting, 'Hello', 'a change from another site was made');
    const login = await a.inject({ method: 'POST', url: '/api/login', headers: { 'content-type': 'application/json', host: 'er.kiwina.ai', origin: 'https://www.bakery.example' }, payload: '{"email":"owner@bakery.example","password":"x"}' });
    assert.equal(login.headers['set-cookie'], undefined, 'a sign-in sent by another site handed out a session');
  } finally { await a.close(); }
});

test('property: a Host header naming the default port of its scheme names the host the Server Address names', async () => {
  const fc = (await import('fast-check')).default;
  const { hostOf, originHost } = await import('../src/http/client.js');
  const label = fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/);
  fc.assert(fc.property(fc.array(label, { minLength: 1, maxLength: 3 }), fc.constantFrom('http', 'https'), (labels, scheme) => {
    const host = `${labels.join('.')}.example`;
    const port = scheme === 'https' ? 443 : 80;
    assert.equal(hostOf(`${host}:${port}`), originHost(`${scheme}://${host}`));
    assert.equal(hostOf(host), originHost(`${scheme}://${host}`));
    assert.notEqual(hostOf(`${host}:8443`), originHost(`${scheme}://${host}`));
  }));
});

test('the session cookie is marked Secure when the Host header names the Server Address with its default port', async () => {
  const { secureCookie } = await import('../src/http/cookies.js');
  const ctx = { config: {}, publicOrigin: () => 'https://er.kiwina.ai' };
  for (const host of ['er.kiwina.ai', 'er.kiwina.ai:443', 'ER.KIWINA.AI:443']) {
    assert.equal(secureCookie({ headers: { host }, protocol: 'http', socket: {} }, ctx), true, host);
  }
});

test('a sign-out clears a session cookie that cannot be read', async () => {
  const a = await answerApp({ allRoutes: true });
  try {
    for (const cookie of ['er_session=%E0%A4%A', 'theme=dark; er_session=%']) {
      const out = await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie, 'sec-fetch-site': 'same-origin' } });
      assert.equal(out.statusCode, 200);
      assert.match(String(out.headers['set-cookie']), /^er_session=; .*Max-Age=0/, `${cookie}: the cookie was left in place`);
    }
    const none = await a.inject({ method: 'POST', url: '/api/logout', headers: { cookie: 'theme=dark', 'sec-fetch-site': 'same-origin' } });
    assert.equal(none.headers['set-cookie'], undefined, 'a request with no session cookie is given one to clear');
  } finally { await a.close(); }
});
