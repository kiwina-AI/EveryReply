import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { admitVisitor, visitorCap } from '../src/admission.js';
import { issuePass, PASS_KEY_SECRET } from '../src/turnstile.js';
import { t } from '../src/strings.js';
import { makeStore } from './llm-fakes.js';

const NOW = Date.UTC(2026, 11, 1, 12);
const NET = '192.0.2.7';
const armedStore = (settings = {}) => makeStore({
  settings: { turnstile_enabled: 'true', turnstile_site_key: 'site-key', ...settings },
  secrets: { turnstile_secret: 'secret', [PASS_KEY_SECRET]: 'pass-key' },
});
const deps = (store, open = false) => ({ store, breaker: { isOpen: () => open }, now: () => NOW });
const ask = (extra = {}) => ({ kind: 'question', siteId: 'site-1', network: NET, ...extra });

test('visitor cap setting: a positive whole number, else none', () => {
  assert.deepEqual([visitorCap(5), visitorCap('7'), visitorCap(2.9), visitorCap(0), visitorCap(' '), visitorCap(null), visitorCap('x')], [5, 7, 2, null, null, null, null]);
  fc.assert(fc.property(fc.anything(), (v) => { const c = visitorCap(v); return c === null || (Number.isInteger(c) && c >= 1 && c <= 10000); }));
});

test('not armed: admitted with no counters touched', async () => {
  const store = makeStore();
  const a = await admitVisitor(ask(), deps(store));
  assert.equal(a.modelAllowed, true);
  await a.spend();
  assert.equal(store.usage.size, 0);
});

test('a valid pass admits without spending the allowance', async () => {
  const store = armedStore();
  const pass = await issuePass('pass-key', 'site-1', NET, 30, NOW);
  const a = await admitVisitor(ask({ pass }), deps(store));
  assert.deepEqual([a.modelAllowed, a.reverify], [true, false]);
  await a.spend();
  assert.equal(store.row(`unverified:site-1:${NET}`), null);
});

test('a presented invalid pass sets reverify and falls to the allowance', async () => {
  const store = armedStore();
  const pass = await issuePass('pass-key', 'site-1', '192.0.2.99', 30, NOW);
  const a = await admitVisitor(ask({ pass }), deps(store));
  assert.deepEqual([a.modelAllowed, a.reverify], [true, true]);
});

test('the unverified allowance is 3 per network per day, then needs_verification', async () => {
  const store = armedStore();
  for (let i = 0; i < 3; i++) { const a = await admitVisitor(ask(), deps(store)); assert.equal(a.modelAllowed, true); await a.spend(); }
  const a = await admitVisitor(ask(), deps(store));
  assert.equal(a.code, 'needs_verification');
  assert.deepEqual(a.refusal, { error: t('api.error.ask.needs-verification'), code: 'needs_verification', sources: [] });
  await a.refused();
  assert.equal(store.row('turnstile:admitted').calls, 3);
  assert.equal(store.row('turnstile:refused').calls, 1);
});

test('the allowance is spent only when the model is reached; a curated answer releases it', async () => {
  const store = armedStore();
  for (let i = 0; i < 5; i++) { const a = await admitVisitor(ask(), deps(store)); assert.equal(a.modelAllowed, true); await a.release(); }
  assert.equal(store.row(`unverified:site-1:${NET}`).calls, 0);
});

test('concurrent requests in flight cannot exceed the allowance or the cap', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 6 }), async (n, cap) => {
    const store = armedStore({ visitor_questions_per_day: cap });
    const all = await Promise.all(Array.from({ length: n }, () => admitVisitor(ask(), deps(store))));
    const admitted = all.filter((a) => a.modelAllowed).length;
    return admitted === Math.min(n, cap, 3);
  }), { numRuns: 40 });
});

test('the breaker open admits without a credential and without spending', async () => {
  const store = armedStore();
  for (let i = 0; i < 6; i++) { const a = await admitVisitor(ask(), deps(store, true)); assert.equal(a.modelAllowed, true); await a.spend(); }
  assert.equal(store.row(`unverified:site-1:${NET}`), null);
});

test('uploads spend the same unverified allowance as questions', async () => {
  const store = armedStore();
  for (const kind of ['question', 'upload', 'upload']) { const a = await admitVisitor(ask({ kind }), deps(store)); await a.spend(); }
  assert.equal((await admitVisitor(ask({ kind: 'question' }), deps(store))).code, 'needs_verification');
});

test('uploads count on their own cap key with the same number', async () => {
  const store = makeStore({ settings: { visitor_questions_per_day: 1 } });
  const q = await admitVisitor(ask(), deps(store)); await q.spend();
  const u = await admitVisitor(ask({ kind: 'upload' }), deps(store));
  assert.equal(u.modelAllowed, true);
  await u.spend();
  assert.equal(store.row(`visitor:upload:site-1:${NET}`).calls, 1);
  assert.equal((await admitVisitor(ask({ kind: 'upload' }), deps(store))).code, 'visitor_limit');
});

test('over the daily cap the model question gets the visitor-limit sentence; nothing else is counted', async () => {
  const store = armedStore({ visitor_questions_per_day: 1 });
  await (await admitVisitor(ask(), deps(store))).spend();
  const a = await admitVisitor(ask(), deps(store));
  assert.deepEqual(a.refusal, { answer: t('answer.en.visitor-limit'), code: 'visitor_limit', sources: [] });
  assert.equal(store.row(`unverified:site-1:${NET}`).calls, 1);
  assert.equal(store.row(`visitor:site-1:${NET}`).calls, 1);
});

test('demonstrations and previews are exempt from the cap and the check', async () => {
  const store = armedStore({ visitor_questions_per_day: 1 });
  for (const extra of [{ demo: true }, { preview: true }]) {
    for (let i = 0; i < 4; i++) { const a = await admitVisitor(ask(extra), deps(store)); assert.equal(a.modelAllowed, true); await a.spend(); }
  }
  assert.equal(store.usage.size, 0);
});

test('closed hours are reported with the closed message; capture still needs the cap and the check', async () => {
  const hours = { mode: 'schedule', tz: 'UTC', windows: [{ day: 2, start: '13:00', end: '14:00' }], capture: true, message: '' };
  const store = armedStore({ visitor_questions_per_day: 1 });
  const a = await admitVisitor(ask({ hours }), deps(store));
  assert.deepEqual(a.closed, { message: t('answer.en.closed.capture'), notKept: t('answer.en.closed.default'), capture: true });
  assert.equal(a.modelAllowed, true);
  await a.spend();
  const b = await admitVisitor(ask({ hours }), deps(store));
  assert.equal(b.closed !== null && b.modelAllowed, false);
});

test('spend and release settle once', async () => {
  const store = makeStore({ settings: { visitor_questions_per_day: 5 } });
  const a = await admitVisitor(ask(), deps(store));
  await a.spend(); await a.release(); await a.release();
  assert.equal(store.row(`visitor:site-1:${NET}`).calls, 1);
});

test('a store fault in the bookkeeping after admission (spend, release, refused) never fails the request', async () => {
  const reached = new Set();
  for (const settings of [{ visitor_questions_per_day: '5' }, {}]) {
    for (const open of [true, false]) for (const step of ['spend', 'release', 'refused']) {
      const store = armedStore(settings);
      let a = await admitVisitor(ask({ pass: null }), deps(store, open));
      // For the refusal, the unverified allowance is used up first.
      for (let i = 0; step === 'refused' && a.code !== 'needs_verification' && i < 50; i++) { await a.spend(); a = await admitVisitor(ask({ pass: null }), deps(store, open)); }
      const add = store.usageAdd.bind(store);
      let failed = 0;
      store.usageAdd = async () => { failed += 1; throw Object.assign(new Error('store down'), { code: 'ECONNRESET' }); };
      await assert.doesNotReject(a[step](), `${step} rejected`);
      store.usageAdd = add;
      if (failed) reached.add(step);
    }
  }
  assert.deepEqual([...reached].sort(), ['refused', 'release', 'spend'], 'a step never wrote');
});

test('a store fault during admission or its release never strands a reservation it took', async () => {
  for (const fault of ['turnstile_enabled', 'release']) {
    const store = armedStore({ visitor_questions_per_day: '5' });
    const settingGet = store.settingGet.bind(store);
    const usageAdd = store.usageAdd.bind(store);
    let downs = 0;
    if (fault === 'turnstile_enabled') store.settingGet = async (k) => { if (k === fault) throw new Error('store down'); return settingGet(k); };
    else store.usageAdd = async (k, p, d) => { if (d.calls < 0 && downs++ === 0) throw new Error('store down'); return usageAdd(k, p, d); };
    const capKey = `visitor:site-1:${NET}`;
    if (fault === 'release') {
      const a = await admitVisitor(ask(), deps(store));
      await a.release();
      // The first release write failed: the other reservation is still freed.
      assert.equal(store.row(`unverified:site-1:${NET}`)?.calls ?? 0, 0);
    } else {
      await assert.rejects(admitVisitor(ask(), deps(store)), /store down/);
      assert.equal(store.row(capKey)?.calls ?? 0, 0, 'the reservation taken before the fault is freed');
    }
  }
});

test('a unit counted past the cap whose hand-back fails is still freed: the count ends where it began', async () => {
  const store = armedStore({ visitor_questions_per_day: '1' });
  const usageAdd = store.usageAdd.bind(store);
  const first = await admitVisitor(ask(), deps(store));
  await first.spend();
  const capKey = `visitor:site-1:${NET}`;
  const before = store.row(capKey).calls;
  let failed = false;
  store.usageAdd = async (k, p, d) => { if (d.calls < 0 && !failed) { failed = true; throw new Error('store down'); } return usageAdd(k, p, d); };
  await assert.rejects(admitVisitor(ask(), deps(store)), /store down/);
  assert.equal(store.row(capKey).calls, before);
});
