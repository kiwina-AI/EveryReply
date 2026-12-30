// A credential the server refuses (a wrong current password) is shown on its form;
// only a session that is gone returns the console to sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/browser-modules.js';

const STRINGS = readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8');
let next = null;
globalThis.fetch = async (url) => {
  if (String(url).endsWith('strings.json')) return new Response(STRINGS, { status: 200 });
  return new Response(JSON.stringify(next.body), { status: next.status });
};
const { api, onUnauthenticated } = await import('../ui/console/lib/net.js');

test('a refused credential keeps the console where it is; a session gone signs it out', async () => {
  let signedOut = 0;
  onUnauthenticated(() => { signedOut += 1; });
  next = { status: 401, body: { error: 'Current password is wrong.', code: 'bad_credentials' } };
  await assert.rejects(api('/api/password', { method: 'POST', body: {} }), (e) => e.status === 401);
  assert.equal(signedOut, 0, 'a wrong current password does not sign the console out');
  next = { status: 401, body: { error: 'Sign in.', code: 'unauthenticated' } };
  await assert.rejects(api('/api/tenants'), (e) => e.status === 401);
  assert.equal(signedOut, 1);
});
