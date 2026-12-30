// Visitor verification: the settings routes, the administrator's test, the
// fault reset, and the visitor pass with its fault reports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyPass } from '../../core/src/turnstile.js';
import { dayPeriod } from '../../core/src/spend-store.js';
import { systemApp, as, fakeFetch } from './helpers/system-app.js';

const SITE_URL = 'https://www.bakery.example';

async function armedApp(answer = { body: { success: true } }) {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const fetchImpl = fakeFetch(answer);
  const a = await systemApp({ fetchImpl, now: () => clock });
  const r = await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { site_key: '0x4AAA-example', secret: '0x4BBB-secret-example', enabled: true } });
  assert.equal(r.statusCode, 200, r.body);
  const site = (await a.store.createTenant({ name: 'Bakery', site_url: SITE_URL })).row;
  return { a, site, fetchImpl, tick: (ms) => { clock += ms; }, now: () => clock };
}
const passFor = (a, id, payload, headers = {}) => a.inject({ method: 'POST', url: `/api/tenants/${id}/pass`, headers, payload });
const state = async (a) => (await a.inject({ url: '/api/turnstile', headers: as(a, 'read') })).json();

test('the secret lives in the secrets table, is never returned, and an old settings copy is moved', async () => {
  const a = await systemApp();
  try {
    await a.store.patchSettings({ turnstile_secret: 'legacy-secret-example' });
    const v = await state(a);
    assert.equal(v.secret_set, true);
    assert.equal((await a.store.getSettings()).turnstile_secret, undefined);
    assert.equal(await a.store.getSecret('turnstile_secret'), 'legacy-secret-example');
    const r = await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { secret: 'new-secret-example', site_key: 'site', ttl_minutes: '45' } });
    assert.ok(!r.body.includes('secret-example'));
    assert.equal(r.json().ttl_minutes, 45);
    assert.equal((await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { secret: '' } })).json().secret_set, true, 'an empty secret leaves it');
    assert.equal((await a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload: { secret: null } })).json().secret_set, false, 'null clears it');
  } finally { await a.close(); }
});

test('switching on needs both keys; a changed key clears the proof and the muted fault', async () => {
  const a = await systemApp();
  try {
    const put = (payload) => a.inject({ method: 'PUT', url: '/api/turnstile', headers: as(a, 'session'), payload });
    assert.deepEqual((await put({ enabled: true })).json(), { error: 'Add Cloudflare keys before switching verification on', field: 'site_key' });
    assert.equal((await put({ enabled: true, site_key: 'k' })).json().field, 'secret');
    await put({ site_key: 'k', secret: 's' });
    await a.store.patchSettings({ turnstile_proved_at: '1764547200000', turnstile_muted_fault: '110200|' });
    await put({ ttl_minutes: 10 });
    assert.equal((await state(a)).proved_at, 1764547200000, 'no key changed');
    await put({ site_key: 'k2' });
    const s = await a.store.getSettings();
    assert.equal(s.turnstile_proved_at, undefined);
    assert.equal(s.turnstile_muted_fault, undefined);
  } finally { await a.close(); }
});

test('the pass route: unknown, switched off, not armed, and demonstrations', async () => {
  const t0 = await systemApp({ fetchImpl: fakeFetch({ body: { success: true } }) });
  try {
    const site = (await t0.store.createTenant({ name: 'Bakery', site_url: SITE_URL })).row;
    assert.deepEqual((await passFor(t0, site.id, {})).json(), { required: false }, 'not armed');
    assert.equal((await passFor(t0, 'not-a-uuid', {})).statusCode, 404);
    assert.equal((await passFor(t0, '3f2a9c1e-0000-4000-8000-0000000000ff', {})).json().error, 'Unknown tenant');
  } finally { await t0.close(); }
  const { a, site, fetchImpl } = await armedApp();
  try {
    await a.store.updateTenant(site.id, { enabled: false });
    const off = await passFor(a, site.id, { token: 'tok' });
    assert.equal(off.statusCode, 503);
    assert.deepEqual(off.json(), { error: 'This assistant is currently switched off.', code: 'disabled' });
    const demo = (await a.store.createTenant({ name: 'Demo', site_url: 'https://demo.example.com', expires_at: new Date(Date.now() + 3_600_000).toISOString() })).row;
    const unknown = await passFor(a, demo.id, { error_code: '110200' });
    assert.deepEqual([unknown.statusCode, unknown.json()], [404, { error: 'Unknown tenant' }], 'without the Try feature a demonstration is unknown');
    assert.equal(fetchImpl.calls.length, 0, 'a demonstration is never checked');
    assert.equal((await a.store.getSettings()).turnstile_fault_code, undefined);
  } finally { await a.close(); }
});

test('a solved challenge gives a pass bound to the site and the network, and proves the keys', async () => {
  const { a, site, now } = await armedApp();
  try {
    const r = await passFor(a, site.id, { token: 'solved-token' });
    const body = r.json();
    assert.equal(body.required, true);
    assert.equal(body.expires_at, Math.floor(now() / 1000) + 30 * 60);
    assert.ok((await verifyPass(a.ctx.keys.turnstile, body.pass, site.id, '127.0.0.1', now())).ok);
    assert.equal((await verifyPass(a.ctx.keys.turnstile, body.pass, site.id, '127.0.0.2', now())).ok, false);
    const v = await state(a);
    assert.equal(v.proved_at, now());
    assert.equal(v.last_pass_at, now());
    assert.equal((await a.store.getUsage('turnstile:passed', dayPeriod(now()))).calls, 1);
  } finally { await a.close(); }
});

test('a fault report is written once a minute, names only this site or server, and admits nobody', async () => {
  const { a, site, tick, now } = await armedApp();
  try {
    const first = await passFor(a, site.id, { error_code: '110200<script>' }, { origin: 'https://shop.bakery.example' });
    assert.deepEqual(first.json(), { required: true, recorded: true });
    let v = await state(a);
    assert.deepEqual(v.fault, { code: '110200script', host: 'shop.bakery.example', at: now() });
    tick(10_000);
    await passFor(a, site.id, { error_code: '999999' }, { origin: 'https://elsewhere.example.org' });
    v = await state(a);
    assert.equal(v.fault.code, '110200script', 'a second report within a minute writes nothing');
    tick(60_000);
    await passFor(a, site.id, { error_code: '999999' }, { origin: 'https://elsewhere.example.org' });
    assert.deepEqual((await state(a)).fault, { code: '999999', host: '', at: now() }, 'another website is never named');
    tick(60_000);
    await passFor(a, site.id, { error_code: '999998' }, { origin: 'https://attacker.example.org', host: 'attacker.example.org' });
    assert.equal((await state(a)).fault.host, '', 'a website named by the Host header the caller wrote is never named');
    assert.equal((await a.store.getUsage('turnstile:reported', dayPeriod(now()))).calls, 4);
    assert.equal(a.ctx.services.breaker.isOpen(), false, 'reports never open the breaker');
    assert.equal((await state(a)).degraded, false);
  } finally { await a.close(); }
});

test('a pass within a minute of the previous one still clears a standing fault', async () => {
  const { a, site, tick } = await armedApp();
  try {
    await passFor(a, site.id, { token: 'one' });
    tick(5_000);
    await passFor(a, site.id, { error_code: '110200' });
    await a.store.patchSettings({ turnstile_muted_fault: '110200|' });
    tick(5_000);
    await passFor(a, site.id, { token: 'two' });
    const s = await a.store.getSettings();
    assert.equal(s.turnstile_fault_code, undefined);
    assert.equal(s.turnstile_muted_fault, undefined);
  } finally { await a.close(); }
});

test('a rejected token is refused; an unknown outcome degrades, and three open the breaker', async () => {
  const rejected = await armedApp({ body: { success: false, 'error-codes': ['invalid-input-response'] } });
  try {
    const r = await passFor(rejected.a, rejected.site.id, { token: 'bad' });
    assert.equal(r.statusCode, 403);
    assert.deepEqual(r.json(), { error: 'This request could not be verified.', code: 'rejected' });
  } finally { await rejected.a.close(); }
  const down = await armedApp(new Error('offline'));
  try {
    for (let i = 0; i < 3; i++) assert.deepEqual((await passFor(down.a, down.site.id, { token: 't' })).json(), { required: false, degraded: true });
    assert.equal((await state(down.a)).degraded, true);
  } finally { await down.a.close(); }
});

test('the administrator test: missing keys, success, wrong secret, unreachable, and the probe without a token', async () => {
  const none = await systemApp();
  try {
    const r = await none.inject({ method: 'POST', url: '/api/turnstile/test', headers: as(none, 'session'), payload: {} });
    assert.deepEqual([r.statusCode, r.json()], [400, { ok: false, error: 'Save both Cloudflare keys before testing' }]);
  } finally { await none.close(); }
  const cases = [
    [{ body: { success: true } }, { token: 'ok' }, (b) => assert.equal(b.ok, true) || assert.equal(typeof b.proved_at, 'number')],
    [{ status: 403, body: {} }, { token: 'x' }, (b) => assert.deepEqual(b, { ok: false, error: 'Cloudflare does not accept the secret key', refused: 'secret-key' })],
    [{ body: { success: false, 'error-codes': ['invalid-input-secret'] } }, {}, (b) => assert.deepEqual(b, { ok: false, error: 'Cloudflare does not accept the secret key', refused: 'secret-key' })],
    [new Error('offline'), { token: 'x' }, (b) => assert.deepEqual(b, { ok: false, error: 'Cloudflare could not be reached. Try again in a moment' })],
    [{ body: { success: false, 'error-codes': ['timeout-or-duplicate', 'bad-request'] } }, { token: 'x' }, (b) => assert.equal(b.error, 'Cloudflare rejected the challenge (timeout-or-duplicate,bad-request)')],
    [{ body: { success: false, 'error-codes': ['invalid-input-response'] } }, { error_code: '110200!' }, (b) => assert.equal(b.error,
      'The secret key is accepted. The challenge could not run on this page (110200). Check that the site key allows the domain er.example.com')],
    // A code that names its own cause is answered with that cause, never with the domain list.
    [{ body: { success: false, 'error-codes': ['invalid-input-response'] } }, { error_code: '110100' }, (b) => assert.equal(b.error, 'The site key is not valid for this website (110100)')],
    [{ body: { success: false, 'error-codes': ['invalid-input-response'] } }, { error_code: '400020' }, (b) => assert.equal(b.error, 'The site key is not valid for this website (400020)')],
    [{ body: { success: false, 'error-codes': ['invalid-input-response'] } }, { error_code: '110600' }, (b) => assert.equal(b.error, 'The challenge did not finish in the visitor\'s browser (110600)')],
  ];
  for (const [answer, payload, check] of cases) {
    const { a } = await armedApp(answer);
    try {
      const r = await a.inject({ method: 'POST', url: '/api/turnstile/test', headers: { ...as(a, 'session'), host: 'er.example.com:8080' }, payload });
      assert.equal(r.statusCode, 200);
      check(r.json());
    } finally { await a.close(); }
  }
});

test('blocking only with refusals, no verified visitor, and a recent fault that is not a bot verdict; clearing mutes it', async () => {
  const { a, site, now } = await armedApp();
  try {
    const today = dayPeriod(now());
    await a.store.addUsage('turnstile:refused', today, { calls: 3 });
    await passFor(a, site.id, { error_code: '110200' });
    assert.equal((await state(a)).blocking, true);
    const cleared = await a.inject({ method: 'DELETE', url: '/api/turnstile/fault', headers: as(a, 'session') });
    assert.equal(cleared.json().fault, null);
    assert.equal(cleared.json().blocking, false);
    assert.equal((await a.store.getUsage('turnstile:refused', today)).calls, 0);
    assert.equal((await a.store.getSettings()).turnstile_muted_fault, '110200|');
    await a.store.patchSettings({ turnstile_fault_code: '110200', turnstile_fault_host: '', turnstile_fault_at: String(now()) });
    assert.equal((await state(a)).muted, true);
    await a.store.addUsage('turnstile:refused', today, { calls: 3 });
    await a.store.patchSettings({ turnstile_fault_code: '300010' });
    assert.equal((await state(a)).blocking, false, 'a bot verdict is not a blocked visitor');
    await a.store.patchSettings({ turnstile_fault_code: '110200' });
    await a.store.addUsage('turnstile:passed', today, { calls: 1 });
    assert.equal((await state(a)).blocking, false, 'a visitor verified today is not a blocked visitor');
  } finally { await a.close(); }
});
