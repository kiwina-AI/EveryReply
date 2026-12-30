import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fc from 'fast-check';
import { hmac } from '../src/hmac.js';
import { demoKey, verifyDemoKey, addressKey, HONEYPOT_SECRET } from '../src/try/keys.js';

test('the HMAC vector "try:abc" under "secret" is byte-identical to Node crypto', async () => {
  const want = createHmac('sha256', 'secret').update('try:abc').digest('base64url');
  assert.equal(await hmac('secret', 'try:abc'), want);
  assert.equal(want, 'lLH99kdUO4rLqHXtJaF1sKlQUE54_mqSu8iwu8iCM5o');
});

test('property: a key verifies only for its own id and secret, and any change refuses it', async () => {
  await fc.assert(fc.asyncProperty(fc.uuid(), fc.uuid(), fc.string({ minLength: 1, maxLength: 40 }), fc.nat(60), async (id, other, secret, at) => {
    fc.pre(secret !== HONEYPOT_SECRET && id !== other);
    const key = await demoKey(secret, id);
    const flipped = key.slice(0, at % key.length) + (key[at % key.length] === 'A' ? 'B' : 'A') + key.slice((at % key.length) + 1);
    return (await verifyDemoKey(secret, id, key)) && !(await verifyDemoKey(secret, other, key))
      && !(await verifyDemoKey(secret + 'x', id, key)) && !(await verifyDemoKey(secret, id, flipped));
  }), { numRuns: 60 });
});

test('the honeypot key never verifies, whatever secret a host uses', async () => {
  const id = '6f1c0b2e-0000-4000-8000-000000000001';
  const fake = await demoKey(HONEYPOT_SECRET, id);
  for (const secret of ['s3cret', HONEYPOT_SECRET, '', null]) assert.equal(await verifyDemoKey(secret, id, fake), false);
  assert.equal(await verifyDemoKey('s3cret', id, undefined), false);
});

test('the per-visitor key is a 22-character digest that never contains the address', async () => {
  await fc.assert(fc.asyncProperty(fc.ipV4(), async (ip) => {
    const k = await addressKey('s3cret', ip);
    return /^try:addr:[A-Za-z0-9_-]{22}$/.test(k) && !k.includes(ip) && k !== (await addressKey('other', ip));
  }), { numRuns: 40 });
});
