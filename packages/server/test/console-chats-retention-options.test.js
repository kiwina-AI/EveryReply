// The Chats retention choice always shows the stored period: one the list does
// not offer, set through the API, is never displayed as another choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { t, tn } from '../../core/src/strings.js';
import { retentionOptions } from '../ui/console/screens/chats-retention.js';

test('property: every stored period from 0 to 3650 days, or forever, is exactly one choice, in order', () => {
  fc.assert(fc.property(fc.oneof(fc.integer({ min: 0, max: 3650 }).map(String), fc.constant('forever')), (ret) => {
    const opts = retentionOptions(ret, t, tn);
    assert.equal(opts.filter(([v]) => v === ret).length, 1, `stored ${ret} is a choice`);
    assert.equal(new Set(opts.map(([v]) => v)).size, opts.length);
    const days = opts.map(([v]) => v).filter((v) => v !== 'forever').map(Number);
    assert.deepEqual(days, [...days].sort((a, b) => a - b));
    assert.equal(opts.at(-1)[0], 'forever');
    for (const [, label] of opts) assert.ok(label && !label.includes('{'), label);
  }), { numRuns: 400 });
  assert.equal(retentionOptions('30', t, tn).length, 6);
});
