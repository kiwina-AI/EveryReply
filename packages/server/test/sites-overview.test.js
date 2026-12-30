// The Overview, its attention rows and their dismissal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitesApp, as, addSite, shopWeb } from './helpers/sites-app.js';
import { t, tn } from '../../core/src/strings.js';
import { newId } from '../../core/src/ids.js';
import { sitesOf } from '../src/sites/index.js';
import { attentionRows, splitDismissed, liveDismissals, keyOf } from '../src/sites/attention.js';
import { withDismissal } from '../src/sites/dismissals.js';

const ov = async (a, id) => (await a.inject({ method: 'GET', url: `/api/tenants/${id}/overview`, headers: as(a, 'read') })).json();
const kinds = (o) => o.attention.map((r) => r.kind);

test('the Overview has every figure; no turns gives a dash, not 0% (no ceiling reads null)', async () => {
  const a = await sitesApp({ env: { LLM_PROVIDER: 'openai', LLM_MODEL: 'model-id-example', LLM_API_KEY: 'sk-test-1' } });
  try {
    const id = await addSite(a);
    const o = await ov(a, id);
    assert.deepEqual(o.site, { id, name: 'shop.example.com', url: 'https://shop.example.com/', enabled: true });
    assert.deepEqual(o.pages, { read: 5, total: 5, ignored: 0 });
    assert.deepEqual(o.chats, { week: 0, answered: 0, unanswered: 0, total: 0 });
    assert.equal(o.answered_pct, null);
    assert.equal(o.cost, null);
    assert.deepEqual(o.curated, { total: 0, suggested: 0, in_menu: 0 });
    assert.equal(o.spend.source, 'default');
    assert.equal(o.spend.used, 0);
    assert.equal(o.price.source, 'none');
    assert.deepEqual(kinds(o), ['address', 'turnstile', 'install', 'nobackup']);
    assert.deepEqual((await a.inject({ method: 'GET', url: `/api/tenants/${newId()}/overview`, headers: as(a, 'read') })).json(), { error: t('api.error.generic.no-such-site') });
  } finally { await a.close(); }
});

test('chats this week count conversations; answered and unanswered count turns', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.store.addConversation(id, { question: 'Do you deliver?', answer: 'Yes', sources: ['https://shop.example.com/page-1'], trace: { found: true, tokens: { in: 1000, out: 100 } }, session_id: 's1' });
    await a.store.addConversation(id, { question: 'Open Sunday?', answer: 'No idea', trace: { found: false, tokens: { in: 3000, out: 300 } }, session_id: 's1' });
    await a.store.addConversation(id, { question: 'Open Sunday?', answer: '', closed: true, session_id: 's2' });
    const o = await ov(a, id);
    assert.deepEqual(o.chats, { week: 2, answered: 1, unanswered: 2, total: 3 });
    assert.equal(o.answered_pct, 33);
    assert.deepEqual(o.cost, { measured_on: 2, in_per_1000: 2000000, out_per_1000: 200000 });
    const un = o.attention.filter((r) => r.kind === 'unanswered');
    assert.equal(un.length, 1, 'de-duplicated on the question');
    assert.equal(un[0].key, 'unanswered:open sunday?');
    assert.equal(un[0].detail, t('api.overview.attention.unanswered.detail-closed'), 'the newest is the closed capture');
  } finally { await a.close(); }
});

test('the capped row counts non-ignored pages; its dismissal holds until it grows', async () => {
  const a = await sitesApp({ web: shopWeb(6) });
  try {
    const id = await addSite(a);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: 4 } });
    let o = await ov(a, id);
    const capped = o.attention.find((r) => r.kind === 'capped');
    assert.equal(capped.count, 3);
    assert.equal(capped.title, t('api.overview.attention.capped.title.other', { count: 3 }));
    assert.equal(capped.detail, t('api.overview.attention.capped.detail', { count: 3, total: 7 }));
    const d = await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: ' capped:3 ' } });
    assert.deepEqual(d.json(), { dismissed: ['capped:3'] });
    o = await ov(a, id);
    assert.equal(o.attention.some((r) => r.kind === 'capped'), false);
    assert.equal(o.dismissed.some((r) => r.kind === 'capped'), true);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/page-limit`, headers: as(a, 'full'), payload: { limit: 3 } });
    o = await ov(a, id);
    assert.equal(o.attention.find((r) => r.kind === 'capped').count, 4, 'a worse version reappears');
  } finally { await a.close(); }
});

test('a dismissal is forgotten once its situation ends, so the situation is reported again', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/enabled`, headers: as(a, 'full'), payload: { enabled: false } });
    const off = (await ov(a, id)).attention.find((r) => r.kind === 'off');
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: off.key } });
    assert.deepEqual((await a.store.getTenant(id)).dismissed, [off.key]);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/enabled`, headers: as(a, 'full'), payload: { enabled: true } });
    await sitesOf(a.ctx).dismissals.sweep(id);
    assert.deepEqual((await a.store.getTenant(id)).dismissed, []);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/enabled`, headers: as(a, 'full'), payload: { enabled: false } });
    assert.ok((await ov(a, id)).attention.some((r) => r.kind === 'off'));
  } finally { await a.close(); }
});

test('a dismissal made during a sweep is kept; requests during a sweep fold into one more pass', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    await a.store.updateTenant(id, { dismissed: ['off:gone | gone'] });
    const d = sitesOf(a.ctx).dismissals;
    const p1 = d.sweep(id);
    const p2 = d.sweep(id);
    const p3 = d.sweep(id);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: 'install:kept | kept' } });
    await Promise.all([p1, p2, p3]);
    assert.equal(p1, p2);
    const left = (await a.store.getTenant(id)).dismissed;
    assert.equal(left.includes('off:gone | gone'), false);
  } finally { await a.close(); }
});

test('an address dismissal is stored installation-wide, not on the site', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const row = (await ov(a, id)).attention.find((r) => r.kind === 'address');
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: row.key } });
    assert.deepEqual(r.json(), { dismissed: [] });
    assert.equal((await a.store.getSettings()).public_url_dismissed, row.key);
    assert.equal((await ov(a, id)).attention.some((x) => x.kind === 'address'), false);
    await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: row.key, dismissed: false } });
    assert.equal((await a.store.getSettings()).public_url_dismissed, undefined);
    assert.deepEqual((await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: '  ' } })).json(), { error: t('api.error.attention.key-required') });
    assert.deepEqual((await a.inject({ method: 'POST', url: `/api/tenants/${newId()}/attention`, headers: as(a, 'full'), payload: { key: 'x' } })).json(), { error: t('api.error.generic.no-such-site') });
  } finally { await a.close(); }
});

test('a site keeps at most 200 dismissals, the oldest dropped first', () => {
  let list = [];
  for (let i = 0; i < 205; i++) list = withDismissal(list, `k${i}`, true);
  assert.equal(list.length, 200);
  assert.equal(list[0], 'k5');
  assert.deepEqual(withDismissal(['a', 'b'], 'a', false), ['b']);
});

const plan = (primary, backup = null) => ({ backup, diagnosis: { primary, backup: [] } });
const base = { site: { enabled: true }, weekTurns: [], totalTurns: 1, overrides: [], readable: 1, limit: 10, spent: null, turnstile: null, origin: 'https://er.example.com', covered: () => false };

test('provider rows; nokey first, llmconfig bad first or warn appended, nobackup only with a primary key', () => {
  assert.deepEqual(attentionRows({ ...base, plan: plan(['key']) }).map((r) => r.kind), ['nokey']);
  const r1 = attentionRows({ ...base, plan: plan(['key', 'model']) });
  assert.deepEqual(r1.map((r) => [r.kind, r.level]), [['nokey', 'bad'], ['llmconfig', 'bad']]);
  assert.equal(r1[1].detail, t('api.overview.attention.llmconfig.detail', { gaps: 'LLM_MODEL' }));
  const r2 = attentionRows({ ...base, site: { enabled: false }, plan: plan(['account'], { key: 'k' }) });
  assert.deepEqual(r2.map((r) => [r.kind, r.level]), [['off', 'bad'], ['llmconfig', 'warn']]);
  assert.equal(r2[1].detail, t('api.overview.attention.llmconfig.detail', { gaps: t('api.overview.attention.llmconfig.gap.cf-account') }));
  assert.deepEqual(attentionRows({ ...base, plan: plan([]) }).map((r) => [r.kind, r.level]), [['nobackup', 'warn']]);
  assert.deepEqual(attentionRows({ ...base, plan: plan([], { key: 'k' }) }), []);
});

test('turnstile and suggested rows follow their rules', () => {
  const p = plan([], { key: 'k' });
  const ts = (v) => attentionRows({ ...base, plan: p, turnstile: v }).map((r) => [r.kind, r.title, r.level]);
  assert.deepEqual(ts({ armed: false, enabled: true }), [['turnstile', t('api.overview.attention.turnstile-off.title'), 'warn']]);
  assert.deepEqual(ts({ armed: true, muted: true, blocking: true }), []);
  assert.deepEqual(ts({ armed: true, blocking: true }), [['turnstile', t('api.overview.attention.turnstile-blocking.title'), 'bad']]);
  assert.deepEqual(ts({ armed: true, proved_at: null }), [['turnstile', t('api.overview.attention.turnstile-unproved.title'), 'hold']]);
  assert.deepEqual(ts({ armed: true, proved_at: 5 }), []);
  assert.deepEqual(attentionRows({ ...base, plan: p, turnstile: { armed: false }, site: { enabled: true, expires_at: 'x' } }), [], 'never for demonstrations');
  const sug = attentionRows({ ...base, plan: p, overrides: [{ origin: 'suggested', question: 'a' }] });
  assert.equal(sug[0].title, tn('api.overview.attention.suggested.title', 1));
  const spent = attentionRows({ ...base, plan: p, spent: { window: 'month', backup: true } });
  assert.deepEqual([spent[0].level, spent[0].detail], ['hold', t('api.overview.attention.spent.detail-backup', { until: t('api.overview.attention.spent.until-month') })]);
});

test('keys and live dismissals: capped by count, others by kind, title and detail', () => {
  const rows = attentionRows({ ...base, plan: plan([], { key: 'k' }), readable: 15, limit: 10 });
  assert.equal(rows[0].key, 'capped:5');
  assert.deepEqual(liveDismissals(['capped:7', 'capped:2', 'off:x'], rows), ['capped:7']);
  assert.equal(splitDismissed(rows, ['capped:5'], null).attention.length, 0);
  assert.equal(keyOf({ kind: 'off', title: 'A  B', detail: 'C' }), 'off:a b | c');
});

test('a dismissal key is stored at most as long as any row key can be', async () => {
  const { DISMISSAL_KEY_MAX } = await import('../src/routes/overview.js');
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const r = await a.inject({ method: 'POST', url: `/api/tenants/${id}/attention`, headers: as(a, 'full'), payload: { key: `unanswered:${'x'.repeat(500_000)}` } });
    assert.equal(r.statusCode, 200);
    for (const k of r.json().dismissed) assert.ok(k.length <= DISMISSAL_KEY_MAX, String(k.length));
  } finally { await a.close(); }
});
