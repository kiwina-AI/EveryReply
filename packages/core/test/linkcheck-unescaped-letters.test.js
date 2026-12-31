// An offered address the model writes with its letters unescaped is the same address and is kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkLinks } from '../src/answer-linkcheck.js';

const word = fc.stringOf(fc.constantFrom('é', 'ß', 'ж', 'ש', 'ع', 'a', 'b', '1'), { minLength: 1, maxLength: 12 });

test('an offered address written with its letters unescaped is kept as a link', () => {
  fc.assert(fc.property(word, (w) => {
    const offered = new URL(`https://www.bakery.example/${w}`).href;
    const written = `https://www.bakery.example/${w}`;
    const bare = checkLinks(`See ${written} today.`, [offered]);
    assert.equal(bare.dropped, 0);
    assert.ok(bare.text.includes(offered), bare.text);
    const linked = checkLinks(`See [the menu](${written}) today.`, [offered]);
    assert.equal(linked.dropped, 0);
    assert.ok(linked.text.includes(`[the menu](${offered})`), linked.text);
  }));
});

test('an address that is not offered stays refused whatever its letters', () => {
  const r = checkLinks('See https://www.bakery.example/café today.', [new URL('https://www.bakery.example/thé').href]);
  assert.equal(r.dropped, 1);
});
