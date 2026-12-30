// The administrator's test of keys typed but not saved: a draft is checked with
// its own secret and saved only when the check passes, switching verification
// on when asked; keys a test passed are applied without a second challenge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemApp, as, fakeFetch } from './helpers/system-app.js';

const SAVED = { site_key: '0x4AAA-saved', secret: '0x4BBB-secret-example' };
const DRAFT = { site_key: '0x4AAA-draft', secret: '0x4BBB-other-example' };

async function app(answer, { on = false } = {}) {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const fetchImpl = fakeFetch(answer);
  const a = await systemApp({ fetchImpl, now: () => clock });
  const r = await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { ...SAVED, enabled: on } });
  assert.equal(r.statusCode, 200, r.body);
  const post = (payload) => a.inject({ method: 'POST', url: '/api/turnstile/test', headers: as(a, 'session'), payload });
  const read = async () => (await a.inject({ url: '/api/turnstile', headers: as(a, 'read') })).json();
  return { a, fetchImpl, post, read, tick: (ms) => { clock += ms; } };
}
const secretSent = (f) => new URLSearchParams(String(f.calls.at(-1).init.body)).get('secret') ?? JSON.parse(String(f.calls.at(-1).init.body)).secret;

test('a draft is verified with its own secret and changes nothing when only tested', async () => {
  const { a, fetchImpl, post, read } = await app({ body: { success: true } });
  try {
    const r = await post({ token: 'tok', ...DRAFT });
    assert.equal(r.json().ok, true);
    assert.equal(secretSent(fetchImpl), DRAFT.secret);
    const v = await read();
    assert.deepEqual([v.site_key, v.proved_at, v.enabled], [SAVED.site_key, null, false]);
    assert.equal(await a.store.getSecret('turnstile_secret'), SAVED.secret);
  } finally { await a.close(); }
});

test('a passing draft with apply and enable is saved, proved and switched on; a failing one is not', async () => {
  const pass = await app({ body: { success: true } });
  try {
    const r = await pass.post({ token: 'tok', ...DRAFT, apply: true, enable: true });
    assert.equal(r.json().ok, true);
    const v = await pass.read();
    assert.deepEqual([v.site_key, typeof v.proved_at, v.enabled], [DRAFT.site_key, 'number', true]);
    assert.equal(await pass.a.store.getSecret('turnstile_secret'), DRAFT.secret);
  } finally { await pass.a.close(); }
  for (const answer of [{ body: { success: false, 'error-codes': ['invalid-input-secret'] } }, { body: { success: false, 'error-codes': ['invalid-input-response'] } }, new Error('offline')]) {
    const fail = await app(answer);
    try {
      const r = await fail.post({ token: 'tok', ...DRAFT, apply: true, enable: true });
      assert.equal(r.json().ok, false);
      const v = await fail.read();
      assert.deepEqual([v.site_key, v.proved_at, v.enabled], [SAVED.site_key, null, false]);
      assert.equal(await fail.a.store.getSecret('turnstile_secret'), SAVED.secret);
    } finally { await fail.a.close(); }
  }
});

test('the saved keys switched on through a test are on only when the test passes', async () => {
  const pass = await app({ body: { success: true } });
  try {
    assert.equal((await pass.post({ token: 'tok', enable: true })).json().ok, true);
    assert.equal((await pass.read()).enabled, true);
  } finally { await pass.a.close(); }
  const fail = await app({ body: { success: false, 'error-codes': ['invalid-input-response'] } });
  try {
    assert.equal((await fail.post({ error_code: '110100', enable: true })).json().ok, false);
    assert.equal((await fail.read()).enabled, false);
  } finally { await fail.a.close(); }
});

test('keys a test passed are applied without a challenge for ten minutes, and only those keys', async () => {
  const { a, fetchImpl, post, read, tick } = await app({ body: { success: true } });
  try {
    assert.equal((await post({ token: 'tok', ...DRAFT })).json().ok, true);
    const calls = fetchImpl.calls.length;
    assert.equal((await post({ site_key: DRAFT.site_key, secret: 'other-secret', apply: true })).json().ok, false, 'other keys need a challenge');
    tick(9 * 60 * 1000);
    assert.equal((await post({ ...DRAFT, apply: true, enable: true })).json().ok, true);
    assert.equal(fetchImpl.calls.length, calls + 1, 'only the other keys reached Cloudflare');
    assert.deepEqual([(await read()).site_key, (await read()).enabled], [DRAFT.site_key, true]);
    assert.equal((await post({ ...DRAFT, apply: true })).json().ok, false, 'a tested draft is applied once');
  } finally { await a.close(); }
  const late = await app({ body: { success: true } });
  try {
    await late.post({ token: 'tok', ...DRAFT });
    late.tick(11 * 60 * 1000);
    late.fetchImpl.calls.length = 0;
    await late.post({ ...DRAFT, apply: true });
    assert.equal(late.fetchImpl.calls.length, 1, 'after ten minutes the keys are challenged again');
    assert.equal((await late.read()).site_key, SAVED.site_key);
  } finally { await late.a.close(); }
});

test('a draft key with a space is refused before Cloudflare is asked', async () => {
  const { a, fetchImpl, post } = await app({ body: { success: true } });
  try {
    for (const [payload, field] of [[{ site_key: '0x4 AAA' }, 'site_key'], [{ secret: 'a b' }, 'secret']]) {
      const r = await post({ token: 'tok', ...payload });
      assert.equal(r.statusCode, 400);
      assert.equal(r.json().field, field);
    }
    assert.equal(fetchImpl.calls.length, 0);
  } finally { await a.close(); }
});

test('the reading names how many questions were refused today', async () => {
  const { a, read } = await app({ body: { success: true } }, { on: true });
  try {
    assert.equal((await read()).refused_today, 0);
  } finally { await a.close(); }
});
