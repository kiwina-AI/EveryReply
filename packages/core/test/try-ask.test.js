import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitDemoQuestion, demoLive, demoNotice } from '../src/try/ask.js';
import { sweepExpired, takeDown } from '../src/try/lifecycle.js';
import { effectiveLimits } from '../src/try/limits.js';
import { demoKey } from '../src/try/keys.js';
import { tryStore, tryConfig, T0 } from './helpers/try-store.js';
import { demoFailure, PROVIDER_FAILURE } from '../src/try/host-choices.js';
import { failureBody } from '../src/answer-failure.js';
import { LlmError, LLM_CODES } from '../src/llm-error.js';
import { t } from '../src/strings.js';

const SECRET = 's3cret';

async function demo(fx, url = 'https://www.shop.example.com/', hours = 24) {
  return (await fx.store.createTenant({ name: 'shop.example.com', site_url: url, robots_mode: 'obey', expires_at: new Date(fx.clock.now() + hours * 3_600_000) })).row;
}

function admit(fx, site, body, o = {}) {
  const config = tryConfig(o.env ?? {});
  return admitDemoQuestion({ site, question: o.question ?? 'When are you open?', body, origin: o.origin ?? null },
    { store: fx.store, config, limits: effectiveLimits(config, o.settings ?? {}), secret: SECRET, now: fx.clock.now });
}

test('a wrong key or origin answers exactly as an unknown id does', async () => {
  const fx = await tryStore();
  try {
    const site = await demo(fx);
    const unknown = { status: 404, body: { error: 'Unknown tenant' } };
    assert.deepEqual(await admit(fx, site, { try_key: `${site.id}.nope` }), unknown);
    assert.deepEqual(await admit(fx, site, {}), unknown);
    const key = await demoKey(SECRET, site.id);
    assert.deepEqual(await admit(fx, site, { try_key: key }, { env: { TRY_ALLOWED_ORIGINS: 'https://try.example.com' } }), unknown);
    assert.equal(await admit(fx, site, { try_key: key }, { env: { TRY_ALLOWED_ORIGINS: 'https://try.example.com' }, origin: 'https://TRY.example.com' }), null);
  } finally { await fx.close(); }
});

test('the length is checked before the quota, and simultaneous questions never pass the quota', async () => {
  const fx = await tryStore();
  try {
    const site = await demo(fx);
    const body = { try_key: await demoKey(SECRET, site.id) };
    const long = await admit(fx, site, body, { question: 'x'.repeat(1001) });
    assert.deepEqual(long, { status: 400, body: { error: 'A question may not exceed 1000 characters.', code: 'question_too_long' } });
    const all = await Promise.all(Array.from({ length: 12 }, () => admit(fx, site, body, { settings: { try_questions_per_demo: '4' } })));
    assert.equal(all.filter((r) => r === null).length, 4);
    assert.deepEqual(all.find((r) => r !== null), { status: 200, body: { error: 'This demonstration has reached its limit of 4 questions.', code: 'demo_limit' } });
    assert.equal((await fx.store.getUsage(`try:asked:${site.id}`, 'life')).calls, 4);
    assert.equal((await fx.store.listTryLog(new Date(0))).length, 9);
  } finally { await fx.close(); }
});

test('expiry is exact', async () => {
  const site = { expires_at: new Date(T0).toISOString() };
  assert.equal(demoLive(site, T0 - 1), true);
  assert.equal(demoLive(site, T0), false);
  assert.equal(demoLive({ expires_at: null }, 0), false);
  assert.equal(demoNotice(''), 'This demo is not operated by or affiliated with this website.');
});

test('a takedown blocks the host first and removes every demonstration of it; a permanent site cannot be taken down', async () => {
  const fx = await tryStore();
  try {
    const a = await demo(fx, 'https://www.shop.example.com/');
    const b = await demo(fx, 'https://shop.example.com/');
    const other = await demo(fx, 'https://other.example.com/');
    const own = (await fx.store.createTenant({ name: 'Own', site_url: 'https://own.example.com/' })).row;
    const order = [];
    const store = new Proxy(fx.store, { get: (s, k) => (k === 'blockDomain' ? async (...x) => { order.push('block'); return s.blockDomain(...x); } : typeof s[k] === 'function' ? s[k].bind(s) : s[k]) });
    const deps = { store, config: tryConfig(), secret: SECRET, deleteSite: async (id) => { order.push('delete'); await fx.store.deleteTenant(id); } };
    assert.equal((await takeDown({ id: own.id, body: { try_key: await demoKey(SECRET, own.id) }, origin: null }, deps)).status, 404);
    assert.equal((await takeDown({ id: a.id, body: { try_key: await demoKey(SECRET, b.id) }, origin: null }, deps)).status, 404);
    assert.deepEqual(await takeDown({ id: a.id, body: { try_key: await demoKey(SECRET, a.id) }, origin: null }, deps), { status: 200, body: { removed: true } });
    assert.deepEqual(order, ['block', 'delete', 'delete']);
    assert.equal(await fx.store.getTenant(b.id), null);
    assert.ok(await fx.store.getTenant(other.id));
    assert.equal(await fx.store.isBlocked('shop.example.com'), true);
  } finally { await fx.close(); }
});

test('the sweep deletes every demonstration whose expiry has passed', async () => {
  const fx = await tryStore();
  try {
    const soon = await demo(fx, 'https://a.example.com/', 1);
    const later = await demo(fx, 'https://b.example.com/', 3);
    fx.clock.t = T0 + 2 * 3_600_000;
    const gone = [];
    assert.equal(await sweepExpired({ store: fx.store, now: fx.clock.now, deleteSite: async (id) => { gone.push(id); await fx.store.deleteTenant(id); } }), 1);
    assert.deepEqual(gone, [soon.id]);
    assert.ok(await fx.store.getTenant(later.id));
  } finally { await fx.close(); }
});

test('a model failure on a demonstration: a spent ceiling is the product\'s body on every host; otherwise each host follows its switch', () => {
  const spent = failureBody(new LlmError('x', { code: LLM_CODES.QUOTA }), { staff: false, demo: true });
  const down = failureBody(new LlmError('x', { code: LLM_CODES.UNAVAILABLE }), { staff: false, demo: true });
  for (const host of /** @type {Array<'node'|'worker'>} */ (Object.keys(PROVIDER_FAILURE))) {
    assert.deepEqual(demoFailure(host, spent), { status: 200, body: spent }, host);
    const got = demoFailure(host, down);
    if (PROVIDER_FAILURE[host] === 'product') assert.deepEqual(got, { status: 200, body: down }, host);
    else assert.deepEqual(got, { status: 503, body: { error: t('worker.error.unavailable'), code: 'llm_unavailable' } }, host);
  }
});
