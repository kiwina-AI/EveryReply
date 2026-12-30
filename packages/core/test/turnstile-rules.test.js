import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { networkKey, issuePass, verifyPass, ttlMinutes, isArmed, createBreaker, judgeTurnstile, isBotVerdict } from '../src/turnstile.js';
import { verifyTurnstile } from '../src/turnstile-verify.js';
import { stubFetch, reply } from './llm-fakes.js';

const KEY = 'pass-key-for-tests';
const NOW = Date.UTC(2026, 11, 1, 12);

test('the network is IPv4 as is, an IPv6 /64, or the embedded IPv4', () => {
  assert.equal(networkKey('192.0.2.7'), '192.0.2.7');
  assert.equal(networkKey('2001:0DB8:0001:00a0:1:2:3:4'), '2001:db8:1:a0::/64');
  assert.equal(networkKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(networkKey('::ffff:192.0.2.9'), '192.0.2.9');
  assert.equal(networkKey('::ffff:c000:209'), '192.0.2.9');
  assert.equal(networkKey('64:ff9b::192.0.2.10'), '192.0.2.10');
  assert.equal(networkKey('not-an-address'), 'not-an-address');
});

test('every address inside one /64 has the same network key', () => {
  const group = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));
  fc.assert(fc.property(fc.array(group, { minLength: 8, maxLength: 8 }), fc.array(group, { minLength: 4, maxLength: 4 }), (a, tail) => {
    if (a[0] === '0') a[0] = '2001';
    const one = networkKey(a.join(':'));
    const two = networkKey([...a.slice(0, 4), ...tail].join(':'));
    return one === two && one.endsWith('::/64');
  }));
});

test('a pass verifies for its site and network until expiry, and names why it fails', async () => {
  const pass = await issuePass(KEY, 'site-1', '192.0.2.7', 30, NOW);
  assert.match(pass, /^v1\.\d+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(await verifyPass(KEY, pass, 'site-1', '192.0.2.7', NOW + 60_000), { ok: true, reason: null });
  assert.equal((await verifyPass(KEY, pass, 'site-2', '192.0.2.7', NOW)).reason, 'signature');
  assert.equal((await verifyPass(KEY, pass, 'site-1', '192.0.2.8', NOW)).reason, 'signature');
  assert.equal((await verifyPass('other-key', pass, 'site-1', '192.0.2.7', NOW)).reason, 'signature');
  assert.equal((await verifyPass(KEY, pass, 'site-1', '192.0.2.7', NOW + 31 * 60_000)).reason, 'expired');
  for (const bad of [null, '', 'v2.1.x', 'v1.x.y', 'v1.1', 'v1.1.2.3', 'x'.repeat(300)]) {
    assert.equal((await verifyPass(KEY, bad, 'site-1', '192.0.2.7', NOW)).reason, 'malformed', String(bad));
  }
});

test('property: any string is a malformed, expired or signature failure, never a pass', async () => {
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 120 }), async (s) => !(await verifyPass(KEY, s, 'site-1', '192.0.2.7', NOW)).ok), { numRuns: 200 });
});

test('pass lifetime: 1 to 1,440 minutes, default 30, clamped above', () => {
  assert.deepEqual([ttlMinutes(undefined), ttlMinutes(0), ttlMinutes('abc'), ttlMinutes(15), ttlMinutes('45'), ttlMinutes(5000)], [30, 30, 30, 15, 45, 1440]);
  fc.assert(fc.property(fc.anything(), (v) => { const n = ttlMinutes(v); return Number.isInteger(n) && n >= 1 && n <= 1440; }));
});

test('armed means switched on and both keys present', () => {
  assert.equal(isArmed('true', 'site-key', 'secret'), true);
  assert.equal(isArmed(true, '', 'secret'), false);
  assert.equal(isArmed(false, 'k', 's'), false);
  assert.equal(isArmed(true, 'k', null), false);
});

test('verification outcomes: genuine, verdicts about us, and unknowns', async () => {
  const cases = [
    [() => reply(200, { success: true }), 'genuine', true],
    [() => reply(200, { success: false, 'error-codes': ['invalid-input-response'] }), 'verdict', true],
    [() => reply(200, { success: false, 'error-codes': ['internal-error'] }), 'unknown', false],
    [() => reply(400, { success: false, 'error-codes': ['invalid-input-secret'] }), 'verdict', true],
    [() => reply(403, 'forbidden'), 'verdict', true],
    [() => reply(429, 'slow'), 'unknown', false],
    [() => reply(502, 'bad gateway'), 'unknown', false],
    [() => new Response('<html>', { status: 200 }), 'unknown', false],
    [() => { throw new TypeError('fetch failed'); }, 'unknown', false],
  ];
  for (const [h, outcome, reachable] of cases) {
    const r = await verifyTurnstile({ fetch: stubFetch(h), secret: 's', token: 'tok', remoteip: '192.0.2.1' });
    assert.deepEqual([r.outcome, r.reachable], [outcome, reachable]);
  }
  const r403 = await verifyTurnstile({ fetch: stubFetch(() => reply(403, 'x')), secret: 's', token: 't' });
  assert.deepEqual(r403.codes, ['http-403']);
});

test('the verification call is form-encoded with secret, response and remoteip', async () => {
  const f = stubFetch(() => reply(200, { success: true }));
  await verifyTurnstile({ fetch: f, secret: 'sec', token: 'tok', remoteip: '192.0.2.1' });
  assert.equal(f.calls[0].url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(f.calls[0].init.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[0].init.body)), { secret: 'sec', response: 'tok', remoteip: '192.0.2.1' });
  const none = stubFetch(() => reply(200, { success: true }));
  assert.equal((await verifyTurnstile({ fetch: none, secret: '', token: 'tok' })).outcome, 'verdict');
  assert.equal(none.calls.length, 0);
});

test('breaker: 3 unknowns within 2 minutes open it for 5 minutes; an answer closes it', () => {
  let clock = 0;
  const logs = [];
  const b = createBreaker(() => clock, { warn: (o) => logs.push(o.event), info: (o) => logs.push(o.event) });
  const unknown = { outcome: 'unknown', reachable: false, codes: [] };
  b.record(unknown); clock += 60_000; b.record(unknown); clock += 61_000; b.record(unknown);
  assert.equal(b.isOpen(), false, 'the first unknown fell out of the window');
  b.record(unknown);
  assert.equal(b.isOpen(), true);
  clock += 299_000;
  assert.equal(b.isOpen(), true);
  clock += 2_000;
  assert.equal(b.isOpen(), false);
  b.record(unknown); b.record(unknown); b.record(unknown);
  assert.equal(b.isOpen(), true);
  b.record({ outcome: 'verdict', reachable: true, codes: ['invalid-input-secret'] });
  assert.equal(b.isOpen(), false);
  assert.deepEqual(logs, ['turnstile.breaker.open', 'turnstile.breaker.open', 'turnstile.breaker.closed']);
});

test('verdicts never open the breaker, however many', () => {
  const b = createBreaker(() => 0);
  for (let i = 0; i < 50; i++) b.record({ outcome: 'verdict', reachable: true, codes: ['invalid-input-secret'] });
  assert.equal(b.isOpen(), false);
});

test('blocking needs armed, 3 refusals, none verified, a recent non-verdict fault', () => {
  const base = { armed: true, refusedToday: 3, passedToday: 0, fault: { code: '110200', host: 'www.example.com', at: NOW - 1000 }, muted: null, nowMs: NOW };
  assert.equal(judgeTurnstile(base).blocking, true);
  assert.equal(judgeTurnstile({ ...base, refusedToday: 2 }).blocking, false);
  assert.equal(judgeTurnstile({ ...base, passedToday: 1 }).blocking, false);
  assert.equal(judgeTurnstile({ ...base, armed: false }).blocking, false);
  assert.equal(judgeTurnstile({ ...base, fault: { ...base.fault, code: '300030' } }).blocking, false);
  assert.equal(judgeTurnstile({ ...base, fault: { ...base.fault, at: NOW - 86_400_000 } }).blocking, false);
  assert.equal(judgeTurnstile({ ...base, muted: '110200|www.example.com' }).muted, true);
  assert.equal(isBotVerdict('600010'), true);
});

test('the breaker keeps only what its threshold needs and opens exactly as one counting every unknown would', () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 90000 }), fc.boolean()), { maxLength: 200 }), (steps) => {
    let t = 0;
    const b = createBreaker(() => t);
    let all = [], openUntil = 0;
    for (const [dt, reachable] of steps) {
      t += dt;
      if (reachable) { all = []; openUntil = 0; } else {
        all = all.filter((x) => t - x < 120000); all.push(t);
        if (all.length >= 3 && openUntil <= t) openUntil = t + 300000;
      }
      b.record({ outcome: reachable ? 'genuine' : 'unknown', reachable, codes: [] });
      if (b.isOpen() !== (openUntil > t)) return false;
    }
    return true;
  }), { numRuns: 500 });
});

test('property: only a success code answering success is a genuine verification; any other code below 400 is no answer', async () => {
  const status = fc.oneof(fc.integer({ min: 200, max: 299 }), fc.integer({ min: 300, max: 399 }));
  await fc.assert(fc.asyncProperty(status, async (code) => {
    const body = JSON.stringify({ success: true, hostname: 'www.bakery.example', action: 'try' });
    const res = new Response([204, 205].includes(code) ? null : body, { status: code === 304 ? 200 : code, headers: { location: 'https://www.bakery.example/' } });
    if (code === 304) Object.defineProperty(res, 'status', { value: 304 });
    const r = await verifyTurnstile({ fetch: async () => res, secret: 's', token: 'tok' });
    const expect = code >= 300 ? 'unknown' : [204, 205].includes(code) ? 'unknown' : 'genuine';
    assert.equal(r.outcome, expect, String(code));
  }), { numRuns: 80 });
});
