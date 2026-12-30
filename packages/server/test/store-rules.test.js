// Property tests for every parser and limit the stores share: ids, quota keys,
// usage periods, retention, conversation ids, the use throttle, money, mappers
// and the database address built from PGPASSWORD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parse } from 'pg-connection-string';
import {
  normId, isQuotaKey, isPrunablePeriod, periodPruned, isRetention, retentionCutoff, parseConversationId,
  shouldTouch, money, count, settingText, toIso, hostKey, fileIdsOf, DAY_MS, TOUCH_INTERVAL_MS, SESSION_ID_MAX,
} from '../../core/src/store-rules.js';
import { bool, intOrNull, tenantRow, usageRow, settingsObject } from '../../core/src/store-rows.js';
import { pgPoolConfig } from '../src/store/pg-store.js';

const RUNS = { numRuns: 500 };

test('a row id is a canonical version-4 UUID, stored lower-case; anything else names no row', () => {
  fc.assert(fc.property(fc.uuid({ version: 4 }), (u) => {
    assert.equal(normId(u.toUpperCase()), u.toLowerCase());
  }), RUNS);
  fc.assert(fc.property(fc.anything(), (v) => {
    const id = normId(v);
    assert.ok(id === null || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id));
  }), RUNS);
  for (const k of ['constructor', '__proto__', 'toString', '', ' ', 'solo:x']) assert.equal(normId(k), null);
});

test('quota keys follow the documented shape and refuse everything else', () => {
  const word = fc.stringMatching(/^[a-z]{1,20}$/);
  const tail = fc.stringMatching(/^[A-Za-z0-9._-]{1,100}$/);
  fc.assert(fc.property(word, fc.option(tail), (w, t) => assert.equal(isQuotaKey(t === null ? w : `${w}:${t}`), true)), RUNS);
  fc.assert(fc.property(fc.string({ maxLength: 140 }), (s) => {
    assert.equal(isQuotaKey(s), /^[a-z]{1,20}(:[A-Za-z0-9._-]{1,100})?$/.test(s));
  }), RUNS);
  for (const k of ['x'.repeat(21), `a:${'b'.repeat(101)}`, 'Global', 'a:', 'a:b:c', '__proto__']) assert.equal(isQuotaKey(k), false, k);
});

test('only day and month periods earlier than the bound are pruned; life never is', () => {
  const date = fc.date({ min: new Date('1990-01-01'), max: new Date('2200-01-01'), noInvalidDate: true });
  fc.assert(fc.property(date, date, fc.boolean(), (a, b, month) => {
    const p = a.toISOString().slice(0, month ? 7 : 10);
    const before = b.toISOString().slice(0, 10);
    assert.equal(periodPruned(p, before), p < before);
    assert.equal(periodPruned('life', before), false);
  }), RUNS);
  fc.assert(fc.property(fc.string(), (s) => assert.equal(isPrunablePeriod(s), /^\d{4}-\d{2}(-\d{2})?$/.test(s))), RUNS);
});

test('retention accepts null or a whole number 0 to 3650, and cuts at exact days', () => {
  fc.assert(fc.property(fc.anything(), (v) => {
    assert.equal(isRetention(v), v === null || (Number.isInteger(v) && v >= 0 && v <= 3650));
  }), RUNS);
  fc.assert(fc.property(fc.integer({ min: 0, max: 3650 }), fc.integer({ min: 0, max: 4e12 }), (d, now) => {
    assert.equal(retentionCutoff(d, now), now - d * DAY_MS);
  }), RUNS);
  assert.equal(retentionCutoff(null, 5), null);
  assert.equal(retentionCutoff(undefined, 5), null);
});

test('a conversation id is a session id of at most 64 characters or solo: and a turn id', () => {
  fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 80 }), (s) => {
    const got = parseConversationId(s);
    if (s.startsWith('solo:')) assert.deepEqual(got, normId(s.slice(5)) ? { solo: normId(s.slice(5)) } : null);
    else assert.deepEqual(got, s.length <= SESSION_ID_MAX ? { session: s } : null);
  }), RUNS);
  fc.assert(fc.property(fc.uuid({ version: 4 }), (u) => assert.deepEqual(parseConversationId(`solo:${u}`), { solo: u })), RUNS);
  for (const v of ['', null, 5, {}]) assert.equal(parseConversationId(v), null);
});

test('a key use is recorded only when a minute has passed since the stored one', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 4e12 }), fc.integer({ min: 0, max: 10 * TOUCH_INTERVAL_MS }), (last, gap) => {
    assert.equal(shouldTouch(new Date(last).toISOString(), last + gap), gap >= TOUCH_INTERVAL_MS);
  }), RUNS);
  assert.equal(shouldTouch(null, 0), true);
  assert.equal(shouldTouch('not a time', 0), true);
});

test('money and counts are always finite numbers; settings are text or refused', () => {
  fc.assert(fc.property(fc.anything(), (v) => {
    assert.ok(Number.isFinite(money(v)));
    const c = count(v);
    assert.ok(Number.isInteger(c) && c >= 0);
    const t = settingText(v);
    assert.ok(t === null || typeof t === 'string');
  }), RUNS);
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 10_000 }), { maxLength: 30 }), (cents) => {
    const sum = cents.reduce((acc, c) => money(acc + money(c / 100)), 0);
    assert.equal(sum, money(cents.reduce((a, c) => a + c, 0) / 100));
  }), RUNS);
  assert.equal(money(0.1 + 0.2), 0.3);
});

test('mappers give one type per field whatever form a back end returns', () => {
  fc.assert(fc.property(fc.constantFrom(true, 'true', 1, '1'), (v) => assert.equal(bool(v, false), true)));
  fc.assert(fc.property(fc.constantFrom(false, 'false', 0, '0'), (v) => assert.equal(bool(v, true), false)));
  fc.assert(fc.property(fc.anything(), (v) => {
    const n = intOrNull(v);
    assert.ok(n === null || Number.isInteger(n));
    const u = usageRow({ cost: v, tokens_in: v, tokens_out: v, calls: v });
    for (const x of Object.values(u)) assert.equal(typeof x, 'number');
  }), RUNS);
  fc.assert(fc.property(fc.date({ noInvalidDate: true, min: new Date(0), max: new Date('9999-12-31') }), (d) => {
    const t = tenantRow({ created_at: d, indexed_at: d.toISOString(), expires_at: d.getTime() });
    assert.equal(t.created_at, d.toISOString());
    assert.equal(t.indexed_at, t.created_at);
    assert.equal(t.expires_at, t.created_at);
  }), RUNS);
  assert.equal(toIso('nonsense'), null);
  const s = settingsObject([['__proto__', 'x'], ['constructor', true], ['n', 5], ['o', { a: 1 }]]);
  assert.deepEqual(Object.entries(s), [['__proto__', 'x'], ['constructor', 'true'], ['n', '5']]);
  assert.equal(Object.getPrototypeOf(s), null);
});

test('only server-minted file ids are reported for unlinking', () => {
  fc.assert(fc.property(fc.array(fc.oneof(fc.uuid({ version: 4 }).map((id) => ({ id })), fc.anything().map((id) => ({ id })), fc.anything())), (list) => {
    for (const id of fileIdsOf(list)) assert.ok(normId(id) === id);
  }), RUNS);
  assert.deepEqual(fileIdsOf([{ id: '../../etc/passwd' }, null, { id: 'constructor' }]), []);
});

test('temporary sites are matched by lower-case host without a leading www', () => {
  assert.equal(hostKey('https://WWW.Example.com/a'), 'example.com');
  assert.equal(hostKey('https://shop.example.com/'), 'shop.example.com');
  assert.equal(hostKey('not a url'), '');
});

test('PGPASSWORD is placed in an address without a password so that every character survives', () => {
  const pw = fc.string({ minLength: 1, maxLength: 40, unit: 'binary' }).filter((s) => !s.includes('\0'));
  fc.assert(fc.property(pw, (password) => {
    const cfg = pgPoolConfig('postgres://everyreply@db:5432/everyreply', password);
    const got = parse(cfg.connectionString);
    assert.deepEqual([got.password, got.user, got.host, got.port, got.database], [password, 'everyreply', 'db', '5432', 'everyreply']);
  }), RUNS);
  assert.equal(pgPoolConfig('postgres://u:own@db/x', 'other').connectionString, 'postgres://u:own@db/x');
  assert.equal(pgPoolConfig('postgres://u@db/x', undefined).connectionString, 'postgres://u@db/x');
  assert.equal(pgPoolConfig('/var/run/postgresql x', 'p').connectionString, '/var/run/postgresql x');
});

test('an address without a user name keeps the client default user when PGPASSWORD is placed in it', async () => {
  const { default: ConnectionParameters } = await import('pg/lib/connection-parameters.js');
  const bare = new ConnectionParameters({ connectionString: 'postgres://db:5432/everyreply' });
  const placed = new ConnectionParameters(pgPoolConfig('postgres://db:5432/everyreply', 'p@ss:/#'));
  assert.equal(placed.user, bare.user);
  assert.notEqual(placed.user, '');
  assert.equal(placed.password, 'p@ss:/#');
});

test('property: every session id a visitor sends is stored as an id the console reads back as that conversation', async () => {
  const fc = (await import('fast-check')).default;
  const { storedSessionId, parseConversationId } = await import('../../core/src/store-rules.js');
  const { conversationIdOf } = await import('../src/sites/conversations.js');
  fc.assert(fc.property(fc.oneof(fc.string({ maxLength: 80 }), fc.string({ maxLength: 70 }).map((s) => 'solo:' + s)), (sent) => {
    const stored = storedSessionId(sent);
    if (stored === null) return;
    const shown = conversationIdOf({ id: '00000000-0000-4000-8000-000000000000', session_id: stored });
    assert.deepEqual(parseConversationId(shown), { session: stored }, `sent ${JSON.stringify(sent)}`);
  }), { numRuns: 400 });
});
