// Every way a question reaches the assistant is recorded in Chats, with one
// exception: a staff caller's own preview flag, the Try the assistant drawer,
// which is never saved. The ways are taken from the ask route's own source, so
// a way added later fails this case until it is driven here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerApp, askAs } from './helpers/answer-app.js';

const ROUTE = readFileSync(new URL('../src/routes/ask.js', import.meta.url), 'utf8');
const QUESTION = 'Do you deliver on Sundays?';
const TICKET = 'a-preview-ask-ticket';

/** The ways a question arrives, each with how it is asked and whether Chats keeps it. */
const WAYS = {
  'the widget on the website': { payload: {}, recorded: true },
  'the widget speaking': { payload: { channel: 'voice' }, recorded: true },
  'the bubble inside the Preview screen': { payload: { preview_ask: TICKET }, recorded: true },
  'the Try the assistant drawer': { payload: { preview: true }, staff: true, recorded: false },
};

async function askOneWay(way) {
  const a = await answerApp();
  try {
    // The ticket of a preview ask is verified by the preview service; the stub
    // stands in for that service alone, and the route's own decision is under test.
    a.ctx.previewTickets = { verifyAsk: async (siteId, t) => siteId === a.site.id && t === TICKET };
    const headers = way.staff ? { cookie: a.cookie } : {};
    const r = await askAs(a, { question: QUESTION, ...way.payload }, headers);
    assert.equal(r.status, 200, `answered ${r.status}: ${r.raw.slice(0, 120)}`);
    assert.ok(typeof r.body.answer === 'string' && r.body.answer !== '', 'no answer was given');
    await a.ctx.answers.settled();
    // The store answers the turns themselves; Chats groups them by session.
    const turns = await a.ctx.store.listConversations(a.site.id);
    assert.ok(Array.isArray(turns), `the store answered ${JSON.stringify(turns).slice(0, 80)}`);
    return turns.length;
  } finally { await a.close(); }
}

test('the ways a question arrives are the ways this case drives', () => {
  // Every flag the route reads to decide how a question arrived.
  const flags = [...new Set([...ROUTE.matchAll(/\bb\.([a-z_]+)/g)].map((m) => m[1]))].sort();
  assert.ok(flags.length >= 3, `the route reads ${JSON.stringify(flags)}`);
  const driven = new Set(Object.values(WAYS).flatMap((w) => Object.keys(w.payload)));
  driven.add('question');
  driven.add('history');
  driven.add('session_id');
  driven.add('pass');
  driven.add('sig');
  const unaccounted = flags.filter((f) => !driven.has(f));
  assert.deepEqual(unaccounted, [], 'the route reads a flag about how a question arrived that this case does not drive');
  assert.match(ROUTE, /const record = /, 'the route no longer decides what is recorded in one place');
});

for (const [what, way] of Object.entries(WAYS)) {
  test(`${what}: the question is ${way.recorded ? 'recorded' : 'not recorded'} in Chats`, async () => {
    const turns = await askOneWay(way);
    assert.equal(turns, way.recorded ? 1 : 0, `${what}: Chats holds ${turns} turns`);
  });
}
