import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { recordTryEvent, statsReport, resetStats, tryHousekeeping, demosOf, answeredEvent, FIGURES } from '../src/try/stats.js';
import { effectiveLimits } from '../src/try/limits.js';
import { tryStore, tryConfig, T0 } from './helpers/try-store.js';

const DAY = 86_400_000;
const SITE = { id: '6f1c0b2e-0000-4000-8000-000000000001', name: 'shop.example.com' };

test('every tile is the sum of the daily rows it covers, whatever the events', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.record({ day: fc.nat(40), kind: fc.constantFrom('view', 'build', 'question'),
    ok: fc.boolean(), cost: fc.nat(500) }), { maxLength: 25 }), async (events) => {
    const fx = await tryStore();
    try {
      for (const e of events) {
        fx.clock.t = T0 - e.day * DAY;
        if (e.kind === 'view') await recordTryEvent(fx.store, { kind: 'view' }, fx.clock.t);
        else if (e.kind === 'build') await recordTryEvent(fx.store, { kind: 'build', host: 'shop.example.com', code: e.ok ? 'built' : 'http_403' }, fx.clock.t);
        else await recordTryEvent(fx.store, { kind: 'question', tenantId: SITE.id, host: SITE.name, question: 'q', answer: e.ok ? 'a' : null, code: e.ok ? null : 'demo_limit', cost: null, answered: e.ok }, fx.clock.t);
        if (e.cost) await fx.store.addUsage('try:spend', new Date(fx.clock.t).toISOString().slice(0, 10), { cost: e.cost / 1000 });
      }
      fx.clock.t = T0;
      const r = await statsReport(fx.store, effectiveLimits(tryConfig(), {}), T0, 'read');
      const sum = (rows, f) => Math.round(rows.reduce((s, d) => s + (d[f] ?? 0), 0) * 1e9) / 1e9;
      const week = r.daily.filter((d) => d.day > new Date(T0 - 7 * DAY).toISOString().slice(0, 10));
      return r.daily.length <= 30 && r.daily.every((d, i) => i === 0 || r.daily[i - 1].day > d.day)
        && FIGURES.every((f) => Math.abs(r.periods.month[f] - sum(r.daily, f)) < 1e-9 && Math.abs(r.periods.week[f] - sum(week, f)) < 1e-9
          && r.totals[f] >= r.periods.month[f] - 1e-9)
        && r.daily.every((d) => Object.values(d).every((v) => v !== 0));
    } finally { await fx.close(); }
  }), { numRuns: 15 });
});

test('the report: ceiling near its limit at 90%, the effective limits, access only when asked', async () => {
  const fx = await tryStore();
  try {
    await fx.store.addUsage('try:spend', '2026-12-01', { cost: 1.8 });
    const r = await statsReport(fx.store, effectiveLimits(tryConfig(), { try_questions_per_demo: '7' }), T0, null);
    assert.deepEqual(r.ceiling, { limit: 2, currency: 'USD', spent_today: 1.8, near_limit: true });
    assert.deepEqual(r.limits, { spend_limit: 2, currency: 'USD', builds_per_day: 200, builds_per_address: 3, questions_per_demo: 7 });
    assert.equal('access' in r, false);
    assert.equal(r.log_days, 30);
    assert.equal((await statsReport(fx.store, effectiveLimits(tryConfig(), {}), T0, 'full')).access, 'full');
  } finally { await fx.close(); }
});

test('demonstrations: questions attach to their build, an orphan question gets a built entry, newest first', () => {
  const rows = [
    { kind: 'build', created_at: '2026-12-01T09:00:00.000Z', tenant_id: 'a', host: 'a.example.com', code: 'built' },
    { kind: 'question', created_at: '2026-12-01T09:01:00.000Z', tenant_id: 'a', host: 'a.example.com', question: 'q1', answer: 'x', code: null },
    { kind: 'build', created_at: '2026-12-01T09:02:00.000Z', tenant_id: null, host: 'b.example.com', code: 'http_403' },
    { kind: 'question', created_at: '2026-12-01T09:03:00.000Z', tenant_id: 'z', host: 'z.example.com', question: 'q2', answer: null, code: 'demo_limit' },
    { kind: 'view', created_at: '2026-12-01T09:04:00.000Z' },
  ];
  assert.deepEqual(demosOf(rows), [
    { at: '2026-12-01T09:03:00.000Z', host: 'z.example.com', outcome: 'built', questions: [{ at: '2026-12-01T09:03:00.000Z', question: 'q2', answer: null, code: 'demo_limit' }] },
    { at: '2026-12-01T09:02:00.000Z', host: 'b.example.com', outcome: 'http_403', questions: [] },
    { at: '2026-12-01T09:00:00.000Z', host: 'a.example.com', outcome: 'built', questions: [{ at: '2026-12-01T09:01:00.000Z', question: 'q1', answer: 'x', code: null }] },
  ]);
});

test('an answer counts as answered only with text, no code and found not false; otherwise its code is kept', () => {
  assert.equal(answeredEvent(SITE, 'q', { answer: 'a', found: true }).answered, true);
  assert.deepEqual([answeredEvent(SITE, 'q', { answer: 'a', found: false }).code, answeredEvent(SITE, 'q', { answer: 'a', found: false }).answered], ['not_found', false]);
  assert.equal(answeredEvent(SITE, 'q', { answer: 'a', code: 'site_unreachable', found: false }).code, 'site_unreachable');
  assert.equal(answeredEvent(SITE, 'q', { answer: 'a', found: true, trace: { cost: 0.002 } }).cost, 0.002);
});

test('reset keeps today\'s limit counters; housekeeping prunes the log after 30 days and per-visitor counters after 7', async () => {
  const fx = await tryStore(T0 - 40 * DAY);
  try {
    await recordTryEvent(fx.store, { kind: 'view' }, fx.clock.t);
    fx.clock.t = T0;
    await recordTryEvent(fx.store, { kind: 'view' }, T0);
    for (const [k, p] of [['try:spend', '2026-11-30'], ['try:spend', '2026-12-01'], ['try:builds', '2026-11-30'], ['try:builds', '2026-12-01'],
      ['try:addr:abc', '2026-11-23'], ['try:addr:abc', '2026-11-24'], ['try:asked:x', 'life']]) await fx.store.addUsage(k, p, { cost: 1 });
    assert.deepEqual(await tryHousekeeping(fx.store, T0), { log: 1, addresses: 1 });
    assert.deepEqual((await fx.store.listUsage('try:addr:abc')).map((r) => r.period), ['2026-11-24']);
    await resetStats(fx.store, T0);
    assert.deepEqual(await fx.store.listUsage('stats:try:views'), []);
    assert.deepEqual(await fx.store.listTryLog(new Date(0)), []);
    assert.deepEqual((await fx.store.listUsage('try:spend')).map((r) => r.period), ['2026-12-01']);
    assert.deepEqual((await fx.store.listUsage('try:builds')).map((r) => r.period), ['2026-12-01']);
    assert.equal((await fx.store.listUsage('try:asked:x')).length, 1);
  } finally { await fx.close(); }
});
