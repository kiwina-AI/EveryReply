// Every field of the delivery context is used as the type the contract gives
// it: a field of another type never erases the answer, never throws and never
// changes a refusal into a delivery. The fields are read from the contract's
// own description in the source, so a field added later joins the subjects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { deliverAnswer, ANSWER_TEXT_MAX } from '../../../packages/core/src/answer.js';

const SOURCE = new URL('../../../packages/core/src/answer.js', import.meta.url);

/** Every field of the delivery context, from the contract in the source. */
function contextFields() {
  const text = readFileSync(SOURCE, 'utf8');
  const at = text.indexOf('@typedef {object} DeliveryContext');
  assert.ok(at > 0, 'the delivery context is not described in the source');
  const block = text.slice(at, text.indexOf('*/', at));
  const names = [...block.matchAll(/@property\s+\{[^}]+\}\s+\[?(\w+)\]?/g)].map((m) => m[1]);
  assert.ok(names.length >= 8, `${names.length} fields in the contract`);
  return names;
}

const ANSWER = 'We open at 8 every morning, and the sourdough is out by nine.';
const SOUND = Object.freeze({
  allowed: [], failed: [], grounds: '', citable: [], source: null, found: true, notFound: null, cutOff: null,
});

// Every shape a stored value or a model's reply can arrive in: what a store
// reads back, what JSON parses to, and the dates a store answers with.
const odd = fc.oneof(
  fc.integer(), fc.double({ noNaN: false }), fc.boolean(), fc.constant(null), fc.constant(undefined),
  fc.constant({}), fc.constant({ text: 'x' }), fc.constant([]), fc.constant(['x']), fc.constant(new Date(0)),
);

/**
 * Fields the product builds itself as a list in every path that delivers an
 * answer, and which no stored value or model reply reaches: a value of another
 * type there is a fault in the product, not an input.
 */
const BUILT_AS_A_LIST = new Set(['allowed', 'failed', 'citable']);

test('property: a field of another type never erases a delivered answer', () => {
  const fields = contextFields().filter((f) => !BUILT_AS_A_LIST.has(f));
  assert.ok(fields.length >= 5, `${fields.length} fields driven here`);
  fc.assert(fc.property(fc.constantFrom(...fields), odd, (field, value) => {
    const c = { ...SOUND, truncated: true, cutOff: 'The answer was cut short.', [field]: value };
    let out;
    try { out = deliverAnswer(ANSWER, c); } catch (err) {
      // A field of another type may be refused outright; it may not throw.
      assert.fail(`${field} of another type threw: ${err instanceof Error ? err.name : 'a value'}`);
    }
    assert.equal(typeof out.answer, 'string', `${field}: the answer is no text`);
    assert.ok(out.answer.length <= ANSWER_TEXT_MAX, `${field}: the answer is past the bound`);
    if (out.ok) {
      assert.ok(out.answer.includes('We open at 8'), `${field} of another type erased the answer`);
    } else {
      assert.ok(out.trace.contact_unverified || out.trace.blank_answer, `${field}: a refusal with no reason`);
    }
  }), { numRuns: 400 });
});

test("the bakery's answer survives a cut-off note that is a number", () => {
  const out = deliverAnswer(ANSWER, { ...SOUND, truncated: true, cutOff: 42 });
  assert.ok(out.ok);
  assert.ok(out.answer.startsWith('We open at 8'), 'the note erased the answer');
  assert.ok(out.answer.endsWith('42'), 'the note was dropped');
});

test('property: a refusal answers text whatever type its sentence arrives as', () => {
  fc.assert(fc.property(odd, (value) => {
    const out = deliverAnswer('', { ...SOUND, notFound: value });
    assert.equal(out.ok, false);
    assert.equal(typeof out.answer, 'string', `a refusal answered ${typeof out.answer}`);
  }), { numRuns: 200 });
});
