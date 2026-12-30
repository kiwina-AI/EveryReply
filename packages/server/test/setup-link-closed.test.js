// A presented setup link costs the server nothing once setup is closed: the
// installation is asked whether an administrator exists before the stored
// record is read and before any key is derived. The checkers of a setup link
// are found by searching the source, so a route added later joins the subjects
// on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mintSetupToken, validateSetupToken } from '../src/auth/setup-token.js';
import { sourceFiles, hits } from './helpers/source.js';

const MODULE = readFileSync(new URL('../src/auth/setup-token.js', import.meta.url), 'utf8');
const files = sourceFiles();

/** A store that records every call the link check makes. */
function spyStore({ admins = 0, secret = null } = {}) {
  const calls = [];
  return {
    calls,
    async countAdmins() { calls.push('countAdmins'); return admins; },
    async getSecret(name) { calls.push(`getSecret:${name}`); return secret; },
    async setSecret(name, value) { calls.push(`setSecret:${name}`); secret = String(value); },
    admins(n) { admins = n; return this; },
  };
}

test('the stored setup record is read in one place, and no other place checks a presented link', () => {
  // Not a checker of a presented link, with the reason: the store conformance
  // suite drives a store's own reads and writes, never a link anybody presents.
  const NOT_A_CHECKER = { 'packages/core/src/store-conformance-system.js': 'the store conformance suite, which drives a store and never a presented link' };
  assert.ok(/getSecret\('setup_token'\)/.test("await store.getSecret('setup_token')") && /validateSetupToken\(/.test('validateSetupToken(store, t)'), 'the search cannot see its own specimens');
  const readers = hits(files, /getSecret\('setup_token'\)/, (f) => f.path in NOT_A_CHECKER);
  assert.ok(readers.length >= 2, `the setup record is read in ${readers.length} places`);
  for (const line of readers) assert.ok(line.startsWith('packages/server/src/auth/setup-token.js:'), line);
  const callers = hits(files, /validateSetupToken\(/, (f) => f.path === 'packages/server/src/auth/setup-token.js');
  assert.ok(callers.length >= 3, `callers found: ${callers.join(' | ')}`);
});

test('the administrator count is read before any record is read or any key derived', () => {
  const lines = MODULE.split('\n');
  const inValidate = lines.findIndex((l) => l.includes('export async function validateSetupToken'));
  assert.ok(inValidate > 0);
  const tail = lines.slice(inValidate);
  const count = tail.findIndex((l) => /countAdmins\(\)/.test(l));
  const record = tail.findIndex((l) => /getSecret\('setup_token'\)/.test(l));
  const derive = tail.findIndex((l) => /verifyRecord\(|dummyKeyRecord\(/.test(l));
  assert.ok(count >= 0 && record >= 0 && derive >= 0, `count ${count}, record ${record}, derive ${derive}`);
  assert.ok(count < record, 'the record is read before the administrator count');
  assert.ok(count < derive, 'a key is derived before the administrator count');
});

test('a link presented to a closed installation is refused without reading the record', async () => {
  const store = spyStore();
  const token = await mintSetupToken(store, 60_000);
  store.admins(1);
  store.calls.length = 0;
  assert.equal(await validateSetupToken(store, token), null, 'a closed installation accepted a setup link');
  assert.deepEqual(store.calls, ['countAdmins'], `the calls made were ${store.calls.join(', ')}`);
});

test('a link presented to an installation awaiting setup is checked against the record', async () => {
  const store = spyStore();
  const token = await mintSetupToken(store, 60_000);
  store.calls.length = 0;
  const claim = await validateSetupToken(store, token);
  assert.ok(claim && typeof claim.secret === 'string', 'the right link was refused');
  assert.ok(store.calls.includes('getSecret:setup_token'), `the calls made were ${store.calls.join(', ')}`);
  assert.ok(claim.expires > Date.now(), 'the claim has no future expiry');
});

test('a wrong link of the right shape costs the same as the right one while setup is open', async () => {
  const store = spyStore();
  await mintSetupToken(store, 60_000);
  store.calls.length = 0;
  const wrong = 'A'.repeat(43);
  assert.equal(await validateSetupToken(store, wrong), null);
  const madeForWrong = store.calls.join(',');
  store.calls.length = 0;
  const right = await mintSetupToken(store, 60_000);
  store.calls.length = 0;
  await validateSetupToken(store, right);
  assert.equal(store.calls.join(','), madeForWrong, 'a wrong link and the right link make different calls');
});

test('a link of the wrong shape never reaches the store', async () => {
  const store = spyStore();
  await mintSetupToken(store, 60_000);
  store.calls.length = 0;
  assert.equal(await validateSetupToken(store, 'short'), null);
  assert.deepEqual(store.calls, [], `the calls made were ${store.calls.join(', ')}`);
});
