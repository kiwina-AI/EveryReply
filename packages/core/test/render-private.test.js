// A website at a private address is never sent to the remote renderer, from
// either renderer the product has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextRenderer } from '../src/render-text.js';
import { createRenderer } from '../src/render.js';

const config = { CF_ACCOUNT_ID: 'acct', CF_BROWSER_TOKEN: 'token-for-the-test' };

test('neither renderer sends a private address to the remote renderer', async () => {
  let sent = 0;
  const providerFetch = async () => { sent += 1; return new Response(JSON.stringify({ success: true, result: '<p>x</p>' }), { status: 200 }); };
  const isPrivate = (u) => new URL(u).hostname === 'intranet.bakery.example';
  const text = createTextRenderer({ config, providerFetch, checkRobots: async () => {}, isPrivate });
  assert.equal(await text.render('http://intranet.bakery.example/', { robots: 'warn' }), null);
  const page = createRenderer({ config, providerFetch, isPrivate });
  await assert.rejects(page.render('http://intranet.bakery.example/'));
  assert.equal(sent, 0, 'a private address reached the remote renderer');
  await text.render('https://www.bakery.example/', { robots: 'warn' });
  assert.ok(sent > 0, 'a public address was not rendered either');
});

test('the server reads an address as private from its record, else from its resolution here, and an unresolved name as private', async () => {
  const { privateAddress } = await import('../../server/src/preview/service.js');
  const kinds = { 'www.bakery.example': 'public', 'intranet.bakery.example': 'private' };
  const resolved = { 'www.bakery.example': 'public', 'shop.bakery.example': 'public', 'files.bakery.example': 'private', 'moved.bakery.example': 'private' };
  kinds['moved.bakery.example'] = 'public';
  const ctx = { sites: { addressKinds: { kindOf: (h) => kinds[h] }, reader: () => ({ guard: { classifyHost: async (h) => resolved[h] ?? null } }) } };
  const isPrivate = privateAddress(ctx);
  assert.equal(await isPrivate('https://www.bakery.example/'), false);
  assert.equal(await isPrivate('https://intranet.bakery.example/'), true);
  assert.equal(await isPrivate('https://shop.bakery.example/menu'), false);
  assert.equal(await isPrivate('https://files.bakery.example/'), true, 'an unrecorded host resolving private');
  assert.equal(await isPrivate('https://nowhere.bakery.example/'), true, 'a name that does not resolve here');
  assert.equal(await isPrivate('not an address'), true);
  assert.equal(await isPrivate('https://moved.bakery.example/'), true, 'a host recorded public that resolves private now');
});
