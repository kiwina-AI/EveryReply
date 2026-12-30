// Preview tickets: a ticket is honoured only
// while its administrator exists, the epoch matches and the holder is active;
// it names one site and one purpose..
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { createPreviewTickets, FRAME_LIFETIME_S, ASK_MAX_S } from '../src/preview/tickets.js';
import { createActivity, GRACE_MS } from '../src/auth/activity.js';
import { signToken, newSession, purposeKey } from '../src/auth/session.js';

const PERIOD = 600000;

function world(o = {}) {
  let clock = o.start ?? 1_800_000_000_000;
  const now = () => clock;
  const admins = new Map([['u1', { id: 'u1', session_epoch: 1 }], ['u2', { id: 'u2', session_epoch: 4 }]]);
  const settings = { idle_timeout_minutes: o.minutes ?? null };
  const store = { async getAdmin(id) { return admins.get(id) ?? null; }, async getSettings() { return settings; } };
  const keys = { session: o.key ?? randomBytes(32) };
  const activity = createActivity({ defaultMs: o.period ?? PERIOD, now, readStoredMinutes: async () => settings.idle_timeout_minutes });
  const tickets = createPreviewTickets({ keys, store, activity }, { now });
  /** The console's authenticated request with a report of activity. */
  const seen = (uid = 'u1', epoch = admins.get(uid).session_epoch) =>
    activity.renewActivity({ uid, epoch, act: Math.floor(clock / 1000), exp: Math.floor(clock / 1000) + 1000 }, '0');
  return { tickets, activity, admins, keys, settings, seen, advance: (ms) => { clock += ms; activity.forgetPeriod(); } };
}

const U1 = { id: 'u1', epoch: 1 };

test('a ticket of an active holder is honoured for its own site and purpose', async () => {
  const w = world();
  w.seen();
  const frame = w.tickets.mintFrame('site-a', U1);
  const ask = await w.tickets.mintAsk('site-a', U1);
  assert.deepEqual(await w.tickets.verifyFrame('site-a', frame), { uid: 'u1', epoch: 1, site: 'site-a' });
  assert.deepEqual(await w.tickets.verifyAsk('site-a', ask), { uid: 'u1', epoch: 1, site: 'site-a' });
});

test('tickets are refused after sign-out (activity forgotten, epoch moved)', async () => {
  const w = world();
  w.seen();
  const frame = w.tickets.mintFrame('site-a', U1);
  const ask = await w.tickets.mintAsk('site-a', U1);
  w.activity.forget('u1');
  assert.equal(await w.tickets.verifyFrame('site-a', frame), null, 'forgotten holder');
  assert.equal(await w.tickets.verifyAsk('site-a', ask), null);
  w.seen();
  w.admins.get('u1').session_epoch = 2;
  assert.equal(await w.tickets.verifyFrame('site-a', frame), null, 'password change or sign-out moves the epoch');
  assert.equal(await w.tickets.verifyAsk('site-a', ask), null);
  w.admins.delete('u1');
  assert.equal(await w.tickets.verifyAsk('site-a', ask), null, 'administrator removed');
});

test('tickets are refused once the holder is idle past the period plus grace', async () => {
  const w = world();
  w.seen();
  w.advance(PERIOD - 60000);
  const ask = await w.tickets.mintAsk('site-a', U1);
  w.advance(60000 + GRACE_MS - 1000);
  assert.ok(await w.tickets.verifyAsk('site-a', ask), 'inside period plus grace');
  w.advance(2000);
  assert.equal(await w.tickets.verifyAsk('site-a', ask), null, 'past period plus grace, before the ticket expires');
  w.seen();
  assert.ok(await w.tickets.verifyAsk('site-a', ask), 'activity reported again revives the holder');
});

test('after a restart tickets are refused until the console reports activity', async () => {
  const key = randomBytes(32);
  const before = world({ key });
  before.seen();
  const frame = before.tickets.mintFrame('site-a', U1);
  const after = world({ key });
  assert.equal(await after.tickets.verifyFrame('site-a', frame), null, 'the activity record is empty after a restart');
  after.seen();
  assert.ok(await after.tickets.verifyFrame('site-a', frame));
});

test('with idle sign-out off the holder is always active and the ask ticket lasts 12 hours', async () => {
  const w = world({ period: 0 });
  const ask = await w.tickets.mintAsk('site-a', U1);
  assert.ok(await w.tickets.verifyAsk('site-a', ask));
  assert.equal(await w.tickets.askLifetimeS(), ASK_MAX_S);
});

test('the ask ticket lasts the idle period rounded up, at most 12 hours; the shell ticket 120 s', async () => {
  assert.equal(await world({ period: 600000 }).tickets.askLifetimeS(), 600);
  assert.equal(await world({ period: 1500 }).tickets.askLifetimeS(), 2);
  assert.equal(await world({ period: 1000 }).tickets.askLifetimeS(), ASK_MAX_S, '1 000 ms or less is off');
  assert.equal(await world({ minutes: 1440 }).tickets.askLifetimeS(), ASK_MAX_S, 'capped at 12 hours');
  const w = world();
  w.seen();
  const frame = w.tickets.mintFrame('site-a', U1);
  w.advance(FRAME_LIFETIME_S * 1000 - 1000);
  assert.ok(await w.tickets.verifyFrame('site-a', frame));
  w.advance(2000);
  assert.equal(await w.tickets.verifyFrame('site-a', frame), null, 'expired');
});

test('a ticket is worth nothing across sites and across purposes, and a session is neither', async () => {
  const w = world();
  w.seen();
  const frame = w.tickets.mintFrame('site-a', U1);
  const ask = await w.tickets.mintAsk('site-a', U1);
  assert.equal(await w.tickets.verifyFrame('site-b', frame), null);
  assert.equal(await w.tickets.verifyAsk('site-b', ask), null);
  assert.equal(await w.tickets.verifyAsk('site-a', frame), null, 'a shell ticket is not an ask ticket');
  assert.equal(await w.tickets.verifyFrame('site-a', ask), null, 'an ask ticket is not a shell ticket');
  const session = signToken(w.keys.session, newSession('u1', 1, 1_800_000_000));
  assert.equal(await w.tickets.verifyFrame('site-a', session), null, 'the session cookie is no ticket');
  const sso = signToken(purposeKey(w.keys.session, 'sso-flow'), { t: 'site-a', u: 'u1', e: 1, x: 2_000_000_000 });
  assert.equal(await w.tickets.verifyAsk('site-a', sso), null, 'another purpose key');
});

test('a ticket of another administrator is honoured only for that administrator', async () => {
  const w = world();
  w.seen('u2', 4);
  const ask = await w.tickets.mintAsk('site-a', { id: 'u2', epoch: 4 });
  assert.equal((await w.tickets.verifyAsk('site-a', ask))?.uid, 'u2');
  w.activity.forget('u2');
  assert.equal(await w.tickets.verifyAsk('site-a', ask), null);
});

test('property: an altered ticket or an unreadable value is never honoured', async () => {
  const w = world();
  w.seen();
  const good = w.tickets.mintFrame('site-a', U1);
  await fc.assert(fc.asyncProperty(fc.oneof(
    fc.string({ maxLength: 300 }),
    fc.nat({ max: good.length - 1 }).chain((i) => fc.constantFrom('A', 'b', '.', '_').map((c) => good.slice(0, i) + c + good.slice(i + 1))),
  ), async (v) => {
    if (v === good) return;
    assert.equal(await w.tickets.verifyFrame('site-a', v), null);
  }), { numRuns: 300 });
  for (const v of [null, undefined, 42, {}, [], 'a'.repeat(5000)]) assert.equal(await w.tickets.verifyFrame('site-a', v), null);
});

test('an older cookie from another tab, sent without the idle header, never makes an active administrator inactive', async () => {
  let nowMs = 10_000_000_000;
  const a = createActivity({ defaultMs: PERIOD, readStoredMinutes: async () => null, now: () => nowMs });
  const nowS = Math.floor(nowMs / 1000);
  a.renewActivity({ uid: 'u1', act: nowS - 5 }, '0');
  assert.equal(await a.holderActive('u1'), true);
  a.renewActivity({ uid: 'u1', act: nowS - PERIOD / 1000 - 120 }, undefined);
  assert.equal(await a.holderActive('u1'), true, 'the record moved back to the older cookie');
});

test('a ticket is refused from the second its expiry names, as a session is', async () => {
  const w = world();
  w.seen();
  const frame = w.tickets.mintFrame('site-a', U1);
  w.advance((FRAME_LIFETIME_S - 1) * 1000);
  w.seen();
  assert.ok(await w.tickets.verifyFrame('site-a', frame), 'refused before its expiry');
  w.advance(1000);
  w.seen();
  assert.equal(await w.tickets.verifyFrame('site-a', frame), null, 'honoured in the second its expiry names');
});

test('every expiry in the product is compared one way: the expiry second itself is past', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const roots = ['../src', '../../core/src'].map((r) => new URL(r, import.meta.url).pathname);
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js')) files.push(p); } };
  roots.forEach(walk);
  assert.ok(files.length > 50, 'the sources were not found');
  const late = [];
  for (const f of files) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (/\.(?:x|exp|expires)\s*<\s*(?:Math\.floor\(\s*)?(?:now|nowS|nowMs)\b/.test(line)) late.push(`${f}: ${line.trim()}`);
    }
  }
  assert.deepEqual(late, []);
});
