// A step that runs after an answer has been made never takes the answer away.
// The steps are found by watching which store methods the answer path calls,
// then faulting each in turn, so a step added later is covered without being
// named here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerApp, askAs } from './helpers/answer-app.js';

const QUESTION = 'Do you deliver on Sundays?';
const CURATED = 'What are your opening hours?';

/** The ways a question is answered, each reaching its own steps. */
const WAYS = {
  'from the pages': { ask: QUESTION, before: async () => {} },
  'from a curated answer': {
    ask: CURATED,
    before: async (a) => { await a.ctx.store.addOverride(a.site.id, { question: CURATED, answer: 'We open at nine.' }); },
  },
};

/** Store methods the answer path calls, over every way a question is answered. */
async function methodsUsed() {
  const seen = [];
  for (const [, way] of Object.entries(WAYS)) {
    const a = await answerApp();
    const store = a.ctx.store;
    try {
      await way.before(a);
      a.ctx.store = new Proxy(store, {
        get: (t, k) => {
          const v = t[k];
          if (typeof v !== 'function') return v;
          return (...args) => { seen.push(String(k)); return v.apply(t, args); };
        },
      });
      const r = await askAs(a, { question: way.ask });
      assert.equal(r.status, 200, `the question was answered ${r.status}: ${r.raw.slice(0, 120)}`);
      await a.ctx.answers.settled();
    } finally { a.ctx.store = store; await a.close(); }
  }
  return [...new Set(seen)];
}

/** Whether a question is answered while the named store method throws. */
async function answeredWhileFaulted(method, way) {
  const a = await answerApp();
  const store = a.ctx.store;
  let reached = false;
  try {
    await way.before(a);
    a.ctx.store = new Proxy(store, {
      get: (t, k) => {
        const v = t[k];
        if (typeof v !== 'function') return v;
        if (String(k) !== method) return v.bind(t);
        return async () => { reached = true; throw new Error(`${method}: the store refused`); };
      },
    });
    const r = await askAs(a, { question: way.ask });
    await a.ctx.answers.settled().catch(() => {});
    return { status: r.status, body: r.body, reached };
  } finally { a.ctx.store = store; await a.close(); }
}

test('the answer path calls store methods to fault', async () => {
  const used = await methodsUsed();
  assert.ok(used.length > 3, `${JSON.stringify(used)}`);
});

test('every way a question is answered is driven here', async () => {
  assert.ok(Object.keys(WAYS).length >= 2, 'one way only');
  for (const [what, way] of Object.entries(WAYS)) {
    const a = await answerApp();
    try {
      await way.before(a);
      const r = await askAs(a, { question: way.ask });
      assert.equal(r.status, 200, `${what}: answered ${r.status}`);
      assert.ok(typeof r.body.answer === 'string' && r.body.answer !== '', `${what}: no answer`);
    } finally { await a.close(); }
  }
});

test('a fault in a step that follows the answer never takes the answer away', async () => {
  const used = await methodsUsed();
  // A read the answer itself needs may refuse the answer; a write that records
  // what has already happened may not.
  const WRITES = used.filter((m) => /^(add|increment|set|patch|touch|prune|purge|update|usage|clear|delete|block)/i.test(m));
  assert.ok(WRITES.length > 1, `the writes found are ${JSON.stringify(WRITES)}`);
  const lost = [];
  let faulted = 0;
  for (const method of WRITES) {
    for (const [what, way] of Object.entries(WAYS)) {
      const out = await answeredWhileFaulted(method, way);
      if (!out.reached) continue; // the step does not run for this way
      faulted += 1;
      if (out.status !== 200 || typeof out.body.answer !== 'string' || out.body.answer === '') {
        lost.push(`${method} (${what}): ${out.status} ${JSON.stringify(out.body).slice(0, 80)}`);
      }
    }
  }
  assert.ok(faulted > 1, `${faulted} steps were reached and faulted`);
  assert.deepEqual(lost, []);
});
