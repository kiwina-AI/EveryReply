import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBuildGate } from '../src/try/gate.js';
import { buildChallengePasses } from '../src/try/turnstile.js';
import { effectiveLimits } from '../src/try/limits.js';
import { addressKey } from '../src/try/keys.js';
import { tryStore, tryConfig } from './helpers/try-store.js';

const SECRET = 's3cret';
const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

async function gate(fx, body, o = {}) {
  const config = tryConfig(o.env ?? {});
  const deps = { store: fx.store, config, limits: effectiveLimits(config, await fx.store.getSettings()), secret: SECRET,
    now: fx.clock.now, siteverify: o.siteverify ?? (async () => ok({ success: true, action: 'try', hostname: 'try.example.com' })), onHoneypot: o.onHoneypot };
  return runBuildGate({ origin: o.origin ?? null, body, clientAddress: o.ip ?? '203.0.113.7' }, deps);
}

test('with an allowlist a missing or foreign Origin is refused before anything else', async () => {
  const fx = await tryStore();
  try {
    const env = { TRY_ALLOWED_ORIGINS: 'https://Try.Example.com/' };
    assert.equal((await gate(fx, { site_url: 'shop.example.com' }, { env })).answer.status, 403);
    assert.equal((await gate(fx, { site_url: 'shop.example.com' }, { env, origin: 'https://evil.example.com' })).answer.body.code, 'origin_refused');
    assert.equal('origin' in (await gate(fx, { site_url: 'shop.example.com' }, { env, origin: 'https://try.example.com' })), true);
    assert.deepEqual(await fx.store.listTryLog(new Date(0)), []);
  } finally { await fx.close(); }
});

test('a filled honeypot gets a fake success and nothing is built, counted or recorded', async () => {
  const fx = await tryStore();
  try {
    const seen = [];
    const r = await gate(fx, { site_url: 'shop.example.com', website: ' x ' }, { onHoneypot: (c) => seen.push(c) });
    assert.equal(r.answer.status, 200);
    assert.deepEqual(Object.keys(r.answer.body), ['id', 'key', 'host', 'expires_at', 'pages']);
    assert.equal(r.answer.body.host, '');
    assert.equal(r.answer.body.pages, 0);
    assert.deepEqual(seen, ['203.0.113.7']);
    assert.deepEqual(await fx.store.listUsage('try:builds'), []);
    assert.deepEqual(await fx.store.listTryLog(new Date(0)), []);
  } finally { await fx.close(); }
});

test('a mistyped address is recorded but costs the visitor nothing; an empty one is not recorded', async () => {
  const fx = await tryStore();
  try {
    assert.equal((await gate(fx, { site_url: 'not an address' })).answer.status, 400);
    assert.equal((await gate(fx, { site_url: '' })).answer.body.code, 'invalid_url');
    const log = await fx.store.listTryLog(new Date(0));
    assert.deepEqual(log.map((r) => [r.kind, r.host, r.code]), [['build', 'not an address', 'invalid_url']]);
    assert.deepEqual(await fx.store.listUsage(await addressKey(SECRET, '203.0.113.7')), []);
  } finally { await fx.close(); }
});

test('a refused address is logged only by a part that can name a host: never a password, a key or a telephone number', async () => {
  for (const [typed, host] of [['user:pass', ''], ['ftp://user:pass', ''], ['tel:+442079460123', ''], ['mailto:user@secret', 'secret'],
    [['sk', 'ant', 'api03', 'x'.repeat(40)].join('-'), ''], [`ghp${'_'}${'y'.repeat(36)}`, ''], ['bakery,example', 'bakery,example']]) {
    const fx = await tryStore();
    try {
      await gate(fx, { site_url: typed });
      assert.deepEqual((await fx.store.listTryLog(new Date(0))).map((r) => r.host), [host], typed);
    } finally { await fx.close(); }
  }
});

test('with a secret set, a missing, empty or oversized token is refused without asking the verifier', async () => {
  let asked = 0;
  const siteverify = async () => { asked++; return ok({ success: true, action: 'try', hostname: 'try.example.com' }); };
  const base = { secret: 'ts', hostnames: ['try.example.com'], remoteip: null, siteverify };
  for (const token of [undefined, '', 42, 'x'.repeat(2049)]) assert.equal(await buildChallengePasses({ ...base, token }), false);
  assert.equal(await buildChallengePasses({ ...base, hostnames: [], token: 'tok' }), false);
  assert.equal(asked, 0);
  assert.equal(await buildChallengePasses({ ...base, secret: '', token: undefined }), true);
  assert.equal(await buildChallengePasses({ ...base, token: 'tok' }), true);
  assert.equal(await buildChallengePasses({ ...base, token: 'tok', siteverify: async () => ok({ success: true, action: 'login', hostname: 'try.example.com' }) }), false);
  assert.equal(await buildChallengePasses({ ...base, token: 'tok', siteverify: async () => ok({ success: true, action: 'try', hostname: 'evil.example.com' }) }), false);
  assert.equal(await buildChallengePasses({ ...base, token: 'tok', siteverify: async () => ok({ success: false, action: 'try', hostname: 'try.example.com' }) }), false);
  for (const outage of [async () => { throw new Error('down'); }, async () => new Response('busy', { status: 503 }), async () => new Response('<html>', { status: 200 })]) {
    assert.equal(await buildChallengePasses({ ...base, token: 'tok', siteverify: outage }), true);
  }
  assert.equal(await buildChallengePasses({ ...base, token: 'tok', siteverify: async () => ok({ success: false, 'error-codes': ['internal-error'] }) }), true, 'the verifier\'s own failure is an outage');
});

test('the build check judges a reply as the one verifier does: a refusal of the request is a verdict, never an outage', async () => {
  const { verifyTurnstile } = await import('../src/turnstile-verify.js');
  const base = { secret: 'ts', hostnames: ['try.example.com'], remoteip: null, token: 'tok' };
  for (const status of [400, 401, 403, 404, 405, 413, 422, 429, 500, 502, 503]) {
    for (const body of [JSON.stringify({ success: false, 'error-codes': ['invalid-input-secret'] }), 'nope']) {
      const siteverify = async () => new Response(body, { status, headers: { 'content-type': 'application/json' } });
      const judged = await verifyTurnstile({ fetch: siteverify, secret: 'ts', token: 'tok' });
      assert.equal(await buildChallengePasses({ ...base, siteverify }), judged.outcome === 'unknown', `${status} ${body}`);
      assert.equal(judged.outcome === 'unknown', status === 429 || status >= 500, `${status}`);
    }
  }
});

test('the daily total and the per-visitor allowance refuse with their codes, and a refused build hands back its unit', async () => {
  const fx = await tryStore();
  try {
    await fx.store.patchSettings({ try_builds_per_address: '1', try_builds_per_day: '2' });
    assert.ok('origin' in (await gate(fx, { site_url: 'a.example.com' }, { ip: '203.0.113.1' })));
    const again = await gate(fx, { site_url: 'b.example.com' }, { ip: '203.0.113.1' });
    assert.deepEqual([again.answer.status, again.answer.body.code], [429, 'try_address_limit']);
    assert.match(again.answer.body.error, /limit of 1 demonstration per visitor/);
    assert.ok('origin' in (await gate(fx, { site_url: 'c.example.com' }, { ip: '203.0.113.2' })));
    const closed = await gate(fx, { site_url: 'd.example.com' }, { ip: '203.0.113.3' });
    assert.deepEqual([closed.answer.status, closed.answer.body.code], [503, 'try_closed']);
    assert.equal((await fx.store.getUsage('try:builds', '2026-12-01')).calls, 2);
    const log = await fx.store.listTryLog(new Date(0));
    assert.deepEqual(log.map((r) => r.code), ['try_address_limit', 'try_closed']);
  } finally { await fx.close(); }
});

test('a burst of simultaneous builds never passes the daily total', async () => {
  const fx = await tryStore();
  try {
    await fx.store.patchSettings({ try_builds_per_day: '5' });
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => gate(fx, { site_url: 'shop.example.com' }, { ip: `198.51.100.${i}` })));
    assert.equal(all.filter((r) => 'origin' in r).length, 5);
    assert.equal((await fx.store.getUsage('try:builds', '2026-12-01')).calls, 5);
  } finally { await fx.close(); }
});

test('a spent ceiling does not stop building; the switch does', async () => {
  const fx = await tryStore();
  try {
    await fx.store.addUsage('try:spend', '2026-12-01', { cost: 50 });
    assert.ok('origin' in (await gate(fx, { site_url: 'shop.example.com' })));
    const off = await gate(fx, { site_url: 'shop.example.com' }, { env: { DEMO_SPEND_LIMIT: '' } });
    assert.deepEqual([off.answer.status, off.answer.body.code], [503, 'try_unavailable']);
  } finally { await fx.close(); }
});

test('the caller origin: the Origin header wins, a same-origin request without one is admitted, anything else without one is refused', async () => {
  const { callerOrigin, originAllowed, SAME_ORIGIN } = await import('../src/try/origin.js');
  const list = ['https://try.example.com/'];
  const allowed = (origin, fetchSite) => originAllowed(list, callerOrigin({ origin, fetchSite }));
  assert.equal(allowed('https://try.example.com', 'same-site'), true);
  assert.equal(allowed(undefined, 'same-origin'), true);
  assert.equal(allowed('https://evil.example.com', 'same-origin'), false);
  assert.equal(allowed('null', 'same-origin'), false);
  for (const site of [undefined, 'cross-site', 'same-site']) {
    for (const forged of ['same-origin', 'SAME-ORIGIN', ' same-origin', 'try.example.com']) assert.equal(allowed(forged, site), false, `an Origin header of ${JSON.stringify(forged)} (${site})`);
  }
  for (const site of [undefined, null, '', 'cross-site', 'same-site', 'none', 'SAME-ORIGIN']) assert.equal(allowed(undefined, site), false, String(site));
  assert.equal(originAllowed(list, 'same-origin') && SAME_ORIGIN === 'same-origin', true);
});

test('a statistics write that fails never fails the event it records', async () => {
  const { recordTryEvent } = await import('../src/try/stats.js');
  const broken = { addUsage: async () => { throw new Error('store down'); }, addTryLog: async () => { throw new Error('store down'); } };
  for (const ev of [{ kind: 'view' }, { kind: 'build', host: 'bakery.example', code: 'invalid_url' }]) {
    await assert.doesNotReject(recordTryEvent(broken, ev, Date.UTC(2026, 11, 4)), JSON.stringify(ev));
  }
});

test('one module calls the Turnstile verifier and judges its reply', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('../../', import.meta.url).pathname;
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'test', 'build'].includes(e.name)) walk(p); } else if (p.endsWith('.js')) files.push(p); } };
  walk(root);
  assert.ok(files.length > 50, 'the source files were not found');
  const callers = files.filter((f) => /PROVIDER_ENDPOINTS\.turnstile, \{|siteverify\(\s*PROVIDER|\.siteverify\(/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length));
  assert.deepEqual(callers, ['core/src/turnstile-verify.js']);
});

test('a blocked host and an installation\'s own website are refused before any daily unit is taken', async () => {
  const fx = await tryStore();
  try {
    await fx.store.patchSettings({ try_builds_per_address: '1', try_builds_per_day: '1' });
    await fx.store.blockDomain('shop.example.com');
    for (let i = 0; i < 3; i++) {
      const r = await gate(fx, { site_url: 'www.shop.example.com' }, { ip: `203.0.113.${i + 1}` });
      assert.deepEqual([r.answer.status, r.answer.body.code], [422, 'domain_blocked']);
    }
    await fx.store.unblockDomain('shop.example.com');
    await fx.store.createTenant({ name: 'Shop', site_url: 'https://www.shop.example.com/' });
    for (let i = 0; i < 3; i++) {
      const r = await gate(fx, { site_url: 'shop.example.com' }, { ip: `203.0.113.${i + 1}` });
      assert.deepEqual([r.answer.status, r.answer.body.code], [422, 'customer_site']);
    }
    assert.deepEqual((await fx.store.listUsage('try:builds')).map((u) => u.calls).filter(Boolean), []);
    assert.ok('origin' in (await gate(fx, { site_url: 'other.example.com' }, { ip: '203.0.113.9' })), 'the daily unit is still there');
  } finally { await fx.close(); }
});

test('a daily unit counted past the cap whose hand-back fails is still handed back', async () => {
  const fx = await tryStore();
  try {
    await fx.store.patchSettings({ try_builds_per_address: '5', try_builds_per_day: '1' });
    assert.ok('origin' in (await gate(fx, { site_url: 'a.example.com' }, { ip: '203.0.113.1' })));
    const addUsage = fx.store.addUsage.bind(fx.store);
    const getUsage = fx.store.getUsage.bind(fx.store);
    let failed = false;
    // The cap is read as not yet reached, as by a racing build, and the first hand-back fails.
    fx.store.getUsage = async (k, d) => ({ ...(await getUsage(k, d)), calls: 0 });
    fx.store.addUsage = async (k, d, delta) => { if (delta?.calls === -1 && !failed) { failed = true; throw new Error('store down'); } return addUsage(k, d, delta); };
    await assert.rejects(gate(fx, { site_url: 'b.example.com' }, { ip: '203.0.113.2' }), /store down/);
    fx.store.getUsage = getUsage;
    const rows = await fx.store.listUsage('try:builds');
    assert.equal(rows.reduce((n, r) => n + r.calls, 0), 1);
  } finally { await fx.close(); }
});

test('the per-visitor build allowance counts a visitor\'s network: an IPv6 visitor is one /64 however many addresses it uses', async () => {
  const fx = await tryStore();
  try {
    await fx.store.patchSettings({ try_builds_per_address: '1', try_builds_per_day: '50' });
    assert.ok('origin' in (await gate(fx, { site_url: 'a.example.com' }, { ip: '2001:db8:1:2::1' })));
    const again = await gate(fx, { site_url: 'b.example.com' }, { ip: '2001:db8:1:2:ffff::9' });
    assert.deepEqual([again.answer?.status, again.answer?.body.code], [429, 'try_address_limit']);
    assert.ok('origin' in (await gate(fx, { site_url: 'c.example.com' }, { ip: '2001:db8:1:3::1' })), 'another /64 is another visitor');
    assert.equal(await addressKey(SECRET, '203.0.113.7'), await addressKey(SECRET, '::ffff:203.0.113.7'), 'one IPv4 address in any spelling');
  } finally { await fx.close(); }
});
