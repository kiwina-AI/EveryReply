// A question is read the one way everywhere it is typed, signed and replayed:
// what a client keeps for a turn is exactly what the server signed for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askedQuestion, QUESTION_MAX } from '../src/question-max.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

test('property: the question a client keeps reads back to the question the server signed', () => {
  const text = fc.oneof(fc.string({ maxLength: 2600 }), fc.tuple(fc.string({ minLength: QUESTION_MAX - 3, maxLength: QUESTION_MAX - 3 }), fc.constantFrom(' ', '\t', '\n'), fc.string({ maxLength: 40 })).map(([a, w, b]) => a + w + w + b));
  fc.assert(fc.property(text, (typed) => {
    const kept = askedQuestion(typed);
    assert.equal(askedQuestion(kept), kept, 'a replayed question is read differently from the one signed');
    assert.ok(kept.length <= QUESTION_MAX);
    assert.equal(kept, kept.trim());
  }), { numRuns: 400 });
});

function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'test' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every reader of a visitor question goes through the one reading of it', () => {
  const sources = files(join(ROOT, 'packages')).map((p) => ({ p: p.slice(ROOT.length), text: readFileSync(p, 'utf8') }));
  assert.ok(sources.length > 50, `${sources.length} source files`);
  const users = sources.filter((f) => /question-max\.js'/.test(f.text) || /try\/limits\.js'/.test(f.text));
  const bad = users.filter((f) => /cutText\([^;]*\bQUESTION_MAX\b/.test(f.text)).map((f) => f.p);
  assert.deepEqual(bad, [], 'a question is cut to its length outside askedQuestion');
  const readers = sources.filter((f) => /askedQuestion\(/.test(f.text) && !f.p.endsWith('question-max.js')).map((f) => f.p).sort();
  for (const want of ['packages/server/src/routes/ask.js', 'packages/widget/src/browser/chat.js', 'packages/server/ui/console/shell/try-drawer.js']) {
    assert.ok(readers.includes(want), `${want} reads a question without askedQuestion`);
  }
});
