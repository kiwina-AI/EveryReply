import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { EDITABLE, limitValue, effectiveLimits, parseLimitsPatch, trySpendCeiling, tryOn } from '../src/try/limits.js';
import { tn } from '../src/strings.js';
import { tryConfig } from './helpers/try-store.js';

test('the switch: only DEMO_SPEND_LIMIT above zero turns demonstrations on', () => {
  for (const v of [undefined, '', '  ', '0', '-1', 'abc', '5mb']) assert.equal(tryOn(tryConfig({ DEMO_SPEND_LIMIT: v })), false, String(v));
  for (const v of ['0.01', '2', '+3.5']) assert.equal(tryOn(tryConfig({ DEMO_SPEND_LIMIT: v })), true, v);
});

const ENV = { spend_limit: 'DEMO_SPEND_LIMIT', builds_per_day: 'DEMO_BUILDS_PER_DAY', builds_per_address: 'DEMO_BUILDS_PER_ADDRESS', questions_per_demo: 'DEMO_QUESTIONS' };

test('property: a stored limit is used only inside its bounds and only while the environment has the feature on', () => {
  fc.assert(fc.property(fc.constantFrom(...EDITABLE), fc.oneof(fc.double({ noNaN: true }), fc.integer({ min: -10, max: 200000 }), fc.string()), (l, raw) => {
    const settings = { [l.setting]: String(raw) };
    const v = limitValue(String(raw), l);
    const inBounds = v !== null && v >= l.min && v <= l.max && (!l.integer || Number.isInteger(v));
    const on = effectiveLimits(tryConfig(), settings)[l.field];
    const off = effectiveLimits(tryConfig({ DEMO_SPEND_LIMIT: '' }), settings)[l.field];
    const envValue = tryConfig()[ENV[l.field]];
    return (v === null || inBounds) && on === (v ?? envValue) && off === (l.field === 'spend_limit' ? 0 : envValue);
  }));
});

test('the demonstrations ceiling is zero, never absent, while the feature is off', () => {
  assert.deepEqual(trySpendCeiling(effectiveLimits(tryConfig({ DEMO_SPEND_LIMIT: '' }), { try_spend_limit: '9' })),
    { key: 'try:spend', amount: 0, window: 'day', currency: 'USD' });
  assert.deepEqual(trySpendCeiling(effectiveLimits(tryConfig({ DEMO_SPEND_CURRENCY: 'eur' }), { try_spend_limit: '1.5' })),
    { key: 'try:spend', amount: 1.5, window: 'day', currency: 'EUR' });
});

test('a limits change stores every field or none, and names the first refused field', () => {
  assert.deepEqual(parseLimitsPatch({ spend_limit: 3, questions_per_demo: '7', builds_per_day: null, builds_per_address: '' }),
    { ok: true, patch: { try_spend_limit: '3', try_questions_per_demo: '7' } });
  const bad = parseLimitsPatch({ spend_limit: 0, builds_per_day: 0 });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.body, { error: 'The daily spending limit must be a number between 0.01 and 10000.', code: 'invalid_limit', field: 'spend_limit' });
  assert.equal(parseLimitsPatch({ builds_per_address: 2.5 }).body.error, 'The number of demonstrations per visitor per day must be a whole number between 1 and 1000.');
  assert.deepEqual(parseLimitsPatch({}).body, { error: 'No limit was provided.', code: 'invalid_limit' });
  assert.deepEqual(parseLimitsPatch(null).body.code, 'invalid_limit');
});

test('a limit of one is written in the singular', () => {
  assert.equal(tn('api.error.try.address-limit', 1), 'The daily limit of 1 demonstration per visitor has been reached. A further demonstration may be created tomorrow.');
  assert.equal(tn('api.error.try.address-limit', 3), 'The daily limit of 3 demonstrations per visitor has been reached. A further demonstration may be created tomorrow.');
  assert.match(tn('api.error.try.demo-limit', 1), /limit of 1 question\.$/);
  assert.match(tn('api.error.try.demo-limit', 2), /limit of 2 questions\.$/);
});
