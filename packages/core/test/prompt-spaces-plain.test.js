// Every space in a line of a model request is the plain space: a no-break or other
// Unicode space in outside text (a page title, a link's label) reaches the request as ' '.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptLine } from '../src/answer-prompt-text.js';

const SPACES = [];
for (let cp = 0; cp <= 0x10ffff; cp += 1) {
  if (cp >= 0xd800 && cp <= 0xdfff) continue;
  const c = String.fromCodePoint(cp);
  if (/\p{Zs}/u.test(c)) SPACES.push(c);
}

test('every Unicode space separator is written as the plain space, one for one', () => {
  assert.ok(SPACES.length > 10);
  for (const c of SPACES) assert.equal(promptLine(`Hours${c}${c}Contact`), 'Hours  Contact', `U+${c.codePointAt(0).toString(16)}`);
});
