// A step after an answer never takes the answer away: the failure path guards the Try bookkeeping as the success path does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('every call of the Try feature\'s afterAsk goes through afterAnswer', () => {
  const src = readFileSync(new URL('../src/answers/ask-flow.js', import.meta.url), 'utf8');
  const calls = src.match(/tryFeature\.afterAsk\(/g) ?? [];
  assert.ok(calls.length >= 2, `${calls.length} calls`);
  const guarded = src.match(/afterAnswer\('[^']+', \(\) => ctx\.tryFeature\.afterAsk\(/g) ?? [];
  assert.equal(guarded.length, calls.length);
});
