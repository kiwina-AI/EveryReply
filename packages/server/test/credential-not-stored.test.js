// Every answer that carries a credential a visitor or an operator will present
// again says it is not to be stored, so no shared cache and no browser keeps a
// visitor pass, a session cookie or a setup credential.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { systemApp, as, fakeFetch } from '../../../packages/server/test/helpers/system-app.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SITE_URL = 'https://www.bakery.example';

/** The bakery's installation with visitor verification armed and one site. */
async function armed(answer = { body: { success: true } }) {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const a = await systemApp({ fetchImpl: fakeFetch(answer), now: () => clock });
  const put = await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { site_key: '0x4AAA-example', secret: '0x4BBB-secret-example', enabled: true } });
  assert.equal(put.statusCode, 200, put.body);
  const site = (await a.store.createTenant({ name: 'Bakery', site_url: SITE_URL })).row;
  return { a, site };
}

const pass = (a, id, payload) => a.inject({ method: 'POST', url: `/api/tenants/${id}/pass`, payload });

test('an answer that carries a visitor pass is never stored', async () => {
  const { a, site } = await armed();
  try {
    const out = await pass(a, site.id, { token: 'solved-token' });
    assert.ok(out.json().pass, 'a solved challenge answers with a pass');
    assert.equal(out.headers['cache-control'], 'no-store', 'the answer carrying a visitor pass may be stored by a cache');
  } finally { await a.close(); }
});

test('every answer of the pass route is never stored, whatever the visitor sent', async () => {
  const { a, site } = await armed({ body: { success: false, 'error-codes': ['invalid-input-response'] } });
  try {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom({ token: 'refused-token' }, { error_code: '110200' }, {}, { token: '' }, { token: 'x'.repeat(2048) }),
      async (payload) => {
        const out = await pass(a, site.id, payload);
        assert.equal(out.headers['cache-control'], 'no-store', `the answer to ${JSON.stringify(payload)} may be stored by a cache`);
      },
    ), { numRuns: 10 });
    const unknown = await pass(a, '3f2a9c1e-0000-4000-8000-0000000000ff', {});
    assert.equal(unknown.headers['cache-control'], 'no-store', 'the refusal of an unknown site may be stored by a cache');
  } finally { await a.close(); }
});

test('an answer that hands an operator a session is never stored', async () => {
  const { a } = await armed();
  try {
    const login = await a.inject({ method: 'POST', url: '/api/login', payload: { email: 'admin@example.com', password: 'Correct-Horse-9' } });
    assert.ok(String(login.headers['set-cookie'] ?? '').includes('='), 'signing in sets the session cookie');
    assert.equal(login.headers['cache-control'], 'no-store', 'the answer that sets the session cookie may be stored by a cache');
  } finally { await a.close(); }
});

test('the first administrator\'s answer, which carries a session, is never stored', async () => {
  const a = await systemApp({ signIn: false });
  try {
    const { mintSetupToken } = await import('../../../packages/server/src/auth/setup-token.js');
    const token = await mintSetupToken(a.store, 60_000);
    const out = await a.inject({ method: 'POST', url: '/api/setup', payload: { token, email: 'admin@example.com', password: 'Correct-Horse-9' } });
    assert.ok(String(out.headers['set-cookie'] ?? '').includes('='), 'the first administrator is signed in by the answer');
    assert.equal(out.headers['cache-control'], 'no-store', 'the answer that signs the first administrator in may be stored by a cache');
  } finally { await a.close(); }
});

test('every route open to a caller who is not identified marks a credential answer not to be stored', () => {
  const bad = [];
  const dir = join(ROOT, 'packages/server/src/routes');
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    const path = relative(ROOT, join(dir, name)).split('\\').join('/');
    // The outgoing headers add no-store for an identified caller only: a route open to
    // a caller who is not identified, and handing one a credential, says it itself.
    if (!/access: 'public'/.test(text)) continue;
    // A session handed through the one issuer carries the issuer's no-store, checked below.
    const hands = /setSessionCookie|set-cookie|setCookie|\bpass:\s/i.test(text);
    if (hands && !/no-store/.test(text)) bad.push(path);
  }
  const issuer = readFileSync(join(ROOT, 'packages/server/src/auth/issue.js'), 'utf8');
  assert.match(issuer, /'Set-Cookie'/, 'the session issuer sets no cookie');
  assert.match(issuer, /no-store/, 'the session issuer hands a session without saying the answer is not to be stored');
  const issuing = readdirSync(dir).filter((n) => /\bissueSession\(/.test(readFileSync(join(dir, n), 'utf8')));
  assert.ok(issuing.length >= 2, `${issuing.length} routes hand a session through the issuer`);
  assert.deepEqual(bad, [], 'a route open to a caller who is not identified hands back a credential without saying the answer is not to be stored');
});
