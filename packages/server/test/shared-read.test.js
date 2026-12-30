// Two reads of one address share one request only when they would be sent
// alike: the sign-in form's read, which must not return the console to
// sign-in, never receives the answer of a signed-in read, and the reverse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../packages/server/test/helpers/browser-modules.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const STRINGS = readFileSync(fileURLToPath(new URL('../../../packages/core/strings.json', import.meta.url)), 'utf8');
let answer = null;
let sent = 0;
globalThis.fetch = /** @type {any} */ (async (url) => {
  if (String(url).endsWith('strings.json')) return new Response(STRINGS, { status: 200 });
  sent += 1;
  await new Promise((r) => setTimeout(r, 20));
  return new Response(JSON.stringify(answer.body), { status: answer.status });
});

const { api, onUnauthenticated } = await import('../../../packages/server/ui/console/lib/net.js');

test("the sign-in form's read never returns the console to sign-in through another read", async () => {
  let signedOut = 0;
  onUnauthenticated(() => { signedOut += 1; });
  answer = { status: 401, body: { error: 'Sign in.', code: 'unauthenticated' } };
  sent = 0;
  const open = api('/api/tenants', { auth: false }).catch((e) => e);
  const signedIn = api('/api/tenants').catch((e) => e);
  const [a, b] = await Promise.all([open, signedIn]);
  assert.equal(a.status, 401, 'the open read was refused');
  assert.equal(b.status, 401, 'the signed-in read was refused');
  assert.equal(signedOut, 1, `the console was returned to sign-in ${signedOut} times for two reads, one of them the sign-in form's`);
  assert.equal(sent, 2, `two reads that would be sent differently shared one request (${sent} sent)`);
});

test('two reads that would be sent alike still share one request', async () => {
  answer = { status: 200, body: { tenants: [] } };
  sent = 0;
  const [a, b] = await Promise.all([api('/api/tenants'), api('/api/tenants')]);
  assert.deepEqual(a, b, 'two alike reads give the same answer');
  assert.equal(sent, 1, `two alike reads share one request (${sent} sent)`);
});

test('two reads of the sign-in form share one request between themselves', async () => {
  answer = { status: 200, body: { enabled: false, providers: [] } };
  sent = 0;
  await Promise.all([api('/api/sso', { auth: false }), api('/api/sso', { auth: false })]);
  assert.equal(sent, 1, `two reads of the sign-in form share one request (${sent} sent)`);
});

test('a read of another address is never shared', async () => {
  answer = { status: 200, body: { ok: true } };
  sent = 0;
  await Promise.all([api('/api/tenants'), api('/api/me')]);
  assert.equal(sent, 2, `two reads of different addresses shared one request (${sent} sent)`);
});
