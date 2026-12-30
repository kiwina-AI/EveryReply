// A stored hash record is read within bounds: one that asks for more memory
// than any record the product writes is refused without being computed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyRecord } from '../src/auth/hash.js';

test('a stored record asking for gigabytes of memory is refused at once; the product\'s own records verify', async () => {
  const own = await hashPassword('Sourdough-7-Loaves');
  assert.equal(await verifyRecord('Sourdough-7-Loaves', own), true);
  const [, , , , salt, h] = own.split('$');
  const greedy = ['scrypt', 1048576, 32, 1, salt, h].join('$');
  const started = Date.now();
  assert.equal(await verifyRecord('Sourdough-7-Loaves', greedy), false);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});
