// A flag reads only the words it accepts; any other value gives the default
// and the warning naming the setting, as every other unreadable value does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSetting, withoutComment } from '../src/config.js';

const FLAG = { name: 'PUBLIC_URL_LOCKED', type: 'flag', def: false };
const WORDS = { 1: true, true: true, yes: true, on: true, 0: false, false: false, no: false, off: false };

test('a flag value outside its words is unreadable, never silently off', () => {
  fc.assert(fc.property(fc.string({ maxLength: 12 }), fc.boolean(), (raw, upper) => {
    const text = upper ? raw.toUpperCase() : raw;
    const r = parseSetting(FLAG, text);
    const w = withoutComment(text.trim()).toLowerCase();
    if (w === '') return assert.deepEqual(r, { value: false, unreadable: false });
    if (Object.hasOwn(WORDS, w)) return assert.deepEqual(r, { value: WORDS[w], unreadable: false });
    assert.deepEqual(r, { value: false, unreadable: true });
  }));
  for (const [w, v] of Object.entries(WORDS)) assert.deepEqual(parseSetting(FLAG, w.toUpperCase()), { value: v, unreadable: false });
  assert.deepEqual(parseSetting(FLAG, 'ture'), { value: false, unreadable: true });
});
