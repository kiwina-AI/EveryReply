// A file is taken as a PNG only when all eight signature bytes are present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { isPng, sniffType } from '../src/util/sniff.js';

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

test('property: a PNG is recognised by its full signature, and a change to any one signature byte refuses it', () => {
  fc.assert(fc.property(fc.uint8Array({ minLength: 8, maxLength: 64 }), fc.integer({ min: 0, max: 7 }), fc.integer({ min: 1, max: 255 }), (tail, at, delta) => {
    const good = Uint8Array.from([...SIG, ...tail]);
    assert.equal(isPng(good), true);
    const bad = Uint8Array.from(good);
    bad[at] = (bad[at] + delta) % 256;
    assert.equal(isPng(bad), false);
    assert.notEqual(sniffType(bad)?.mime, 'image/png');
  }), { numRuns: 400 });
});
