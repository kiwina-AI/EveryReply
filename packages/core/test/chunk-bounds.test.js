// Every bound of the chunking holds in the unit it is written in: a chunk, its
// overlap and a word's pieces are measured as the text's own length is, and no
// piece splits a character. The bounds are read from the chunking's own table,
// so a bound added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { CHUNK, chunkText } from '../../../packages/core/src/chunk.js';

const SOURCE = new URL('../../../packages/core/src/chunk.js', import.meta.url);
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The text of each chunk, whatever shape the chunking returns. */
const textsOf = (chunks) => chunks.map((c) => (typeof c === 'string' ? c : String(c.text ?? '')));

test('every bound of the chunking is driven here', () => {
  const names = Object.keys(CHUNK);
  assert.ok(names.length >= 4, `${names.length} bounds in the chunking`);
  assert.deepEqual(names.filter((n) => !['min', 'max', 'overlap', 'word'].includes(n)), [],
    'a bound of the chunking is not driven here');
  const text = readFileSync(SOURCE, 'utf8');
  // The chunking measures in the text's own units throughout: a count of code
  // points is a second unit, and a bound read in one and applied in the other
  // overruns. Walking the characters of a string keeps them whole without one.
  const counts = [...text.matchAll(/Array\.from\(|\[\.\.\.[A-Za-z_$][\w$]*\]|codePointAt\(/g)].map((m) => m[0]);
  assert.deepEqual(counts, [], 'the chunking counts code points where its bounds are written in units');
});

test('property: no chunk is longer than the bound, and no chunk splits a character', () => {
  const piece = fc.oneof(
    fc.string({ minLength: 1, maxLength: 40 }),
    fc.constant('\u{1F35E}'.repeat(900)),
    fc.constant('a' + '\u{1F35E}'.repeat(900)),
    fc.constant('é'.repeat(1600)),
    fc.constant('word '.repeat(400)),
  );
  fc.assert(fc.property(fc.array(piece, { minLength: 1, maxLength: 6 }), (parts) => {
    const texts = textsOf(chunkText(parts.join(' ')));
    for (const t of texts) {
      assert.ok(t.length <= CHUNK.max, `a chunk of ${t.length} units is past the bound of ${CHUNK.max}`);
      assert.ok(!LONE.test(t), 'a chunk holds half a character');
    }
  }), { numRuns: 120 });
});

test("a word of the bakery's menu written in two-unit characters stays inside the bound", () => {
  const word = 'a' + '\u{1F35E}'.repeat(2000);
  const texts = textsOf(chunkText(`The bakery sells ${word} every morning.`));
  assert.ok(texts.length > 1, 'the word was not split at all');
  for (const t of texts) {
    assert.ok(t.length <= CHUNK.max, `a chunk of ${t.length} units is past the bound of ${CHUNK.max}`);
    assert.ok(!LONE.test(t), 'a chunk holds half a character');
  }
});
