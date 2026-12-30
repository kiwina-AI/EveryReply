// A value the product reads as a list is read as a list: a stored row, a model's
// reply or a caller's body holding a number, a word or an object where a list
// belongs leaves the answer delivered, never a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { deliverAnswer } from '../../../packages/core/src/answer.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURDOUGH = 'https://www.bakery.example/sourdough';
/** Everything a stored row or a reply can hold where a list belongs. */
const NOT_A_LIST = [5, 0, -1, {}, { length: 2 }, true, '', 'https://www.bakery.example/sourdough', null, undefined, NaN];
const context = (failed) => ({ allowed: [SOURDOUGH], grounds: '', citable: [], failed });
/** Values spread for their characters, which a word is: the module made the word itself. */
const SPREADS_A_WORD = { 'packages/core/src/answer-match.js': 'the value is a word the module itself cut from the question' };

test("a delivery whose list of failed pages is not a list still answers the bakery's visitor", () => {
  for (const failed of NOT_A_LIST) {
    let out;
    assert.doesNotThrow(() => { out = deliverAnswer('Fresh bread from six.', context(failed)); },
      `a delivery with ${JSON.stringify(failed) ?? String(failed)} where the failed pages belong threw`);
    assert.equal(out.ok, true, `the answer was not delivered with ${String(failed)} where the failed pages belong`);
    assert.ok(out.answer.includes('Fresh bread from six.'), 'the answer text was lost');
  }
});

test('a real list of failed pages is still kept out of the offered pages', () => {
  const out = deliverAnswer(`Our sourdough: ${SOURDOUGH}`, context([SOURDOUGH]));
  assert.ok(!out.answer.includes(SOURDOUGH), 'a page that failed to read is not offered');
  const kept = deliverAnswer(`Our sourdough: ${SOURDOUGH}`, context([]));
  assert.ok(kept.answer.includes(SOURDOUGH), 'a page that was read is offered');
});

test('whatever is stored where a list belongs, the answer is delivered', () => {
  fc.assert(fc.property(
    fc.oneof(fc.integer(), fc.double(), fc.boolean(), fc.string(), fc.object(), fc.constant(null), fc.constant(undefined), fc.array(fc.string())),
    (failed) => {
      let out;
      assert.doesNotThrow(() => { out = deliverAnswer('Fresh bread from six.', context(failed)); }, 'a delivery threw on a value where a list belongs');
      assert.equal(out.ok, true, 'the answer was not delivered');
    },
  ), { numRuns: 300 });
});

test("a delivery whose list of pages that may be cited is not a list still answers the bakery's visitor", () => {
  for (const citable of NOT_A_LIST) {
    let out;
    assert.doesNotThrow(() => { out = deliverAnswer('Fresh bread from six.', { allowed: [SOURDOUGH], grounds: '', failed: [], citable }); },
      `a delivery with ${String(citable)} where the pages that may be cited belong threw`);
    assert.equal(out.ok, true, `the answer was not delivered with ${String(citable)} where the pages that may be cited belong`);
  }
});

test('every list the product reads from a stored row, a reply or a body is read as a list', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        for (const [i, line] of text.split('\n').entries()) {
          // A list made out of a value from outside: the value must be a list first.
          const m = /(?:new Set|\[\s*\.\.\.)\(?\s*([a-z]\w*(?:\.\w+)+)\s*(?:\?\?|\)|,|\])/.exec(line);
          if (!m) continue;
          const value = m[1];
          if (/^(?:this|ctx|config|process|Object|Array|JSON|Math)\b/.test(value)) continue;
          if (/Array\.isArray|\.map\(|\.filter\(|\.split\(|\.match\(|entriesOf|\|\| \[\]/.test(line)) continue;
          if (Object.hasOwn(SPREADS_A_WORD, path)) continue;
          bad.push(`${path}:${i + 1}: ${value}`);
        }
      }
    }
  };
  for (const pkg of ['core', 'server', 'widget', 'worker', 'try']) {
    const dir = join(ROOT, 'packages', pkg, 'src');
    try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* a package without a source folder */ }
  }
  assert.deepEqual(bad, [], 'a value from outside is read as a list without being one');
});
