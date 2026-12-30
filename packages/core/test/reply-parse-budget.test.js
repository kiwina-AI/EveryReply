// One model reply is handed at most the one parse budget the reply reader declares,
// however many candidate texts the reply offers. The readers are found by
// searching the module's exports and the budget is read from the module itself,
// so a reader or a candidate loop added later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as reader from '../src/llm-json.js';

const SOURCE = readFileSync(new URL('../src/llm-json.js', import.meta.url), 'utf8');

/** The budget the module declares, read from its own source. */
const BUDGET = (() => {
  const m = SOURCE.match(/const PARSE_BUDGET = ([\d *]+);/);
  assert.ok(m, 'the module declares no parse budget');
  return m[1].split('*').map((n) => Number(n.trim())).reduce((a, b) => a * b, 1);
})();


/** Every exported reader of a model reply, by search rather than by name. */
const READERS = [...new Set([...SOURCE.matchAll(/^export function (\w+)/gm)].map((m) => m[1]))].sort();

/** A reply of many candidate texts, each shaped as JSON that never closes. */
function hostileReply(fences, size) {
  return ('```' + '{"a":"' + 'y'.repeat(size)).repeat(fences);
}

/** The characters handed to the JSON parser while the function runs. */
function handedTo(fn) {
  const real = JSON.parse;
  let handed = 0;
  JSON.parse = (text, ...rest) => {
    handed += String(text).length;
    throw new SyntaxError('counted by the case'); // the cost is the characters handed over, not the parse
  };
  try { fn(); } finally { JSON.parse = real; }
  return handed;
}

test('every reader of a reply is driven by this case', () => {
  assert.ok(READERS.length >= 2, `readers found: ${READERS.join(', ')}`);
  assert.ok(/\bPARSE_BUDGET\b[\s\S]*\bPARSE_BUDGET\b/.test(SOURCE), 'the module uses no declared budget');
});

test('one reply is handed at most the budgets the module declares, whatever the reader', () => {
  const reply = hostileReply(16, 1_500_000);
  let reached = 0;
  for (const name of READERS) {
    const fn = reader[name];
    if (typeof fn !== 'function') continue;
    const handed = handedTo(() => { try { fn(reply); } catch { /* a reader may refuse the reply; the cost is what matters */ } });
    reached += handed > 0 ? 1 : 0;
    assert.ok(handed <= BUDGET, `${name} handed ${handed} characters, where one budget of ${BUDGET} is declared`);
  }
  assert.ok(reached > 0, 'no reader reached the JSON parser: the case would hold on a reader that parses nothing');
});

test('the characters handed over do not grow with the number of candidate texts', () => {
  const handed = [2, 8, 16].map((fences) => {
    const reply = hostileReply(fences, 24_000_000 / fences);
    return handedTo(() => { try { reader.readModelJson(reply); } catch { /* the reply is not a schema reply */ } });
  });
  for (const n of handed) assert.ok(n <= BUDGET, `handed ${n} characters for a reply of 24 million`);
  assert.ok(handed.some((n) => n > 0), 'no reply reached the parser');
});

test('a reply whose fence holds an object is still read', () => {
  const out = reader.readModelJson('text before\n```json\n{"answer":"We open at nine.","found":true}\n```\ntext after');
  assert.equal(typeof out, 'object');
  assert.equal(out.answer ?? out.value?.answer ?? out.json?.answer, 'We open at nine.');
});
