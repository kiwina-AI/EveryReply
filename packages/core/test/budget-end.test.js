// A budget is counted only while it lasts: the number of near-match repairs
// left never falls below zero, however many addresses an answer carries, and
// never more repairs are attempted than the budget allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { checkLinks, REPAIR_ATTEMPTS_MAX } from '../../../packages/core/src/answer-linkcheck.js';

const SOURCE = new URL('../../../packages/core/src/answer-linkcheck.js', import.meta.url);
const ALLOWED = new Set(['https://www.bakery.example/menu', 'https://www.bakery.example/order']);

test('a budget is never spent past its end', () => {
  const text = readFileSync(SOURCE, 'utf8');
  // A count read and spent in one step spends it whether any was left.
  const bad = [...text.matchAll(/\b(?:budget|left|remaining)[\w.]*\s*(?:--|\+\+)\s*[<>=]/g)].map((m) => m[0]);
  assert.deepEqual(bad, [], 'a budget is read and spent in one step, which spends it when none is left');
});

/** An answer naming addresses near the allowed ones, each one a repair to attempt. */
const nearMiss = fc.array(
  fc.integer({ min: 1, max: 400 }).map((n) => `https://www.bakery.example/menu${n}`),
  { minLength: 1, maxLength: 120 },
).map((urls) => urls.map((u) => `See ${u} for more.`).join(' '));

test('property: however many addresses an answer carries, no more repairs are made than the budget allows', () => {
  fc.assert(fc.property(nearMiss, (answer) => {
    const out = checkLinks(answer, new Set([...ALLOWED]));
    const made = Array.isArray(out.rewritten) ? out.rewritten.length : Number(out.rewritten ?? 0);
    assert.ok(made <= REPAIR_ATTEMPTS_MAX, `${made} repairs were made against a budget of ${REPAIR_ATTEMPTS_MAX}`);
    assert.ok(typeof out.text === 'string');
  }), { numRuns: 100 });
});

test("an answer of the bakery naming more addresses than the budget still keeps the addresses it may", () => {
  const near = Array.from({ length: REPAIR_ATTEMPTS_MAX + 40 }, (_, i) => `https://www.bakery.example/menu${i + 1}`);
  const answer = `${near.map((u) => `See ${u}.`).join(' ')} And https://www.bakery.example/order for orders.`;
  const out = checkLinks(answer, new Set([...ALLOWED]));
  assert.ok(out.text.includes('https://www.bakery.example/order'), 'an allowed address was dropped once the budget ran out');
});
