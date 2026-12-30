// A value kept to be compared later is compared in the form it was kept: the
// address saved over is stored cut to its bound, and a configured address
// longer than that bound still matches the value stored, so the address the
// operator saved stays in force.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { resolveAddress, RAW_OVER_MAX } from '../../../packages/server/src/config/server-address.js';
import { cutText } from '../../../packages/core/src/cut.js';

const SAVED = 'https://er.kiwina.ai';
const CONFIGURED = 'https://www.bakery.example';

/** A configured address padded past the bound with a query a reader keeps. */
function longRaw(length) {
  const base = `${CONFIGURED}/?p=`;
  return base + 'a'.repeat(Math.max(0, length - base.length));
}

test('property: the address saved over stays in force however long the configured address is', () => {
  fc.assert(fc.property(fc.integer({ min: 20, max: RAW_OVER_MAX * 2 + 50 }), (length) => {
    const raw = longRaw(length);
    // The installation saved its own address over the configured one, as the console stores it.
    const over = cutText(raw, RAW_OVER_MAX);
    const out = resolveAddress({ raw, locked: false, saved: SAVED, over });
    assert.equal(out.origin, SAVED, `a configured address of ${raw.length} characters put the saved address aside`);
    assert.equal(out.locked, false);
  }), { numRuns: 300 });
});

test('a configured address the operator never saved over is the address in force', () => {
  const raw = longRaw(RAW_OVER_MAX + 100);
  const out = resolveAddress({ raw, locked: false, saved: SAVED, over: cutText(`${CONFIGURED}/other`, RAW_OVER_MAX) });
  assert.equal(out.origin, CONFIGURED, 'a configured address that was never saved over was put aside');
});

test("the bakery's installation keeps its saved address when PUBLIC_URL (config file) runs past the bound", () => {
  const raw = longRaw(RAW_OVER_MAX + 1);
  const out = resolveAddress({ raw, locked: false, saved: SAVED, over: cutText(raw, RAW_OVER_MAX) });
  assert.equal(out.origin, SAVED, 'the saved address was dropped');
});

test('a locked configured address is still in force', () => {
  const out = resolveAddress({ raw: longRaw(RAW_OVER_MAX + 1), locked: true, saved: SAVED, over: null });
  assert.equal(out.origin, CONFIGURED);
  assert.equal(out.locked, true);
});
