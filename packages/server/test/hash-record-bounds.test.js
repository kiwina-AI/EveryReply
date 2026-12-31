// A stored hash record is read within bounds: one that asks for more memory
// than any record the product writes is refused without being computed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyRecord } from '../src/auth/hash.js';
import { timedAsync, meetsBoundAsync } from '../../core/test/helpers/timing.js';

test('a stored record asking for gigabytes of memory is refused at once; the product\'s own records verify', async () => {
  const own = await hashPassword('Sourdough-7-Loaves');
  assert.equal(await verifyRecord('Sourdough-7-Loaves', own), true);
  const [, , , , salt, h] = own.split('$');
  const greedy = ['scrypt', 1048576, 32, 1, salt, h].join('$');
  assert.equal(await verifyRecord('Sourdough-7-Loaves', greedy), false);
  assert.equal(await meetsBoundAsync(async () => { const ms = await timedAsync(() => verifyRecord('Sourdough-7-Loaves', greedy)); return ms < 1000 ? '' : `${Math.round(ms)} ms`; }), '');
});
