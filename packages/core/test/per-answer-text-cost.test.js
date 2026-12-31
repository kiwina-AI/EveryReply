// What one answer costs grows no faster than the text of the answer and its grounds.
// Subjects are found by search: every function the delivery path calls with the
// model's text, the answer being built or the grounds is measured at two text sizes,
// and one left unmeasured fails the first case by name. A text four times longer
// may cost about four times as much, never sixteen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLinks } from '../src/answer-linkcheck.js';
import { checkContacts, groundsIndex, foldContacts, phoneRuns, emailsIn } from '../src/answer-contacts.js';
import { cutText } from '../src/cut.js';
import { checkVoice } from '../src/answer-voice.js';
import { meetsBound } from './helpers/timing.js';

const SITE = 'https://www.bakery.example';

/** A text of the shape an answer carries: web addresses, telephone numbers and email addresses. */
function answerText(chars) {
  const parts = [];
  for (let i = 0; parts.join(' ').length < chars; i++) {
    parts.push(`see ${SITE}/menu/${i}?call=0312345${i % 10} or write to branch${i}@bakery.example or call 03-123 45 6${i % 10}`);
  }
  return parts.join(' ').slice(0, chars);
}

const INDEX = groundsIndex('');
const ALLOWED = Array.from({ length: 50 }, (_, i) => `${SITE}/menu/${i}`);

/** One measured subject: the call, given a text of n characters. */
const MEASURED = Object.freeze({
  checkLinks: (text) => checkLinks(text, ALLOWED),
  checkVoice: (text) => checkVoice(text, [{ label: 'Book a table', url: `${SITE}/menu/1` }]),
  checkContacts: (text) => checkContacts(text, INDEX),
  groundsIndex: (text) => groundsIndex(text),
  cutText: (text) => cutText(text, Math.floor(text.length / 2)),
  foldContacts: (text) => foldContacts(text),
  phoneRuns: (text) => phoneRuns(text),
  emailsIn: (text) => emailsIn(text),
});

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DELIVERY = readFileSync(join(ROOT, 'packages/core/src/answer.js'), 'utf8');
const TEXT_ARGUMENT = /\b(raw|links\.text|contacts\.text|c\.grounds|answer|note)\b/;

test('every function the delivery path calls with a text of its own is measured here', () => {
  const imported = new Set([...DELIVERY.matchAll(/import \{([^}]*)\} from/g)].flatMap((m) => m[1].split(',').map((x) => x.trim())));
  assert.ok(imported.size >= 3, `${[...imported].join(', ')}`);
  const called = new Set();
  // One level of nesting, for a call whose text argument is itself a call.
  for (const m of DELIVERY.matchAll(/\b([a-z][A-Za-z0-9]*)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    if (TEXT_ARGUMENT.test(m[2]) && imported.has(m[1])) called.add(m[1]);
  }
  assert.ok(called.size >= 3, `${[...called].join(', ')}`);
  assert.deepEqual([...called].filter((name) => !MEASURED[name]), [], 'a per-answer call over a text with no measurement here');
});

/** The quickest of three runs, in milliseconds. */
function cost(run, text) {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const started = performance.now();
    run(text);
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

test('a text four times longer costs about four times as much, never sixteen', () => {
  // Past the delivery bound of 64 KiB on purpose: the rule is how the work
  // grows with the text, not what today's bound happens to allow.
  const small = answerText(64 * 1024);
  const large = answerText(256 * 1024);
  const grown = [];
  for (const [name, run] of Object.entries(MEASURED)) {
    const missed = meetsBound(() => {
      const a = cost(run, small);
      const b = cost(run, large);
      // The floor keeps a measurement of a few microseconds from deciding anything.
      const allowed = Math.max(4 * a * 2, a + 25);
      return b > allowed ? `${name}: ${a.toFixed(1)} ms at 64 KiB and ${b.toFixed(1)} ms at 256 KiB` : '';
    });
    if (missed) grown.push(missed);
  }
  assert.deepEqual(grown, []);
});
