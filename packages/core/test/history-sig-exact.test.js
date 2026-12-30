// A history signature is accepted only when it is exactly the signature: never with anything added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as h from '../src/answer-history.js';

test('a valid signature with a suffix is refused', async () => {
  const key = 'k'.repeat(32);
  const sig = await h.signTurn(key, 'site', 'q', 'a', []);
  const ok = await h.acceptHistory([{ question: 'q', answer: 'a', sources: [], sig }], 'site', key);
  assert.equal(ok.length, 1, 'the plain signature is accepted');
  const bad = await h.acceptHistory([{ question: 'q', answer: 'a', sources: [], sig: sig + 'x' }], 'site', key);
  assert.equal(bad.length, 0);
});
