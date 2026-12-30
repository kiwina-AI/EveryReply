// Conformance cases: administrators and the setup claim, API keys, settings,
// secrets, quotas, usage counters, blocked domains and the try log.
import { plain, START_MS } from './store-conformance-kit.js';

const iso = (ms) => new Date(ms).toISOString();
const PROTO = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
const TOKEN = (expires, hash = 'pbkdf2$100000$c2FsdA$aGFzaA') => JSON.stringify({ hash, expires });

/** @type {import('./store-conformance.js').Case[]} */
export const systemCases = [
  {
    title: 'the setup claim is single-use and atomic: one administrator from many concurrent claims',
    methods: ['claimSetup', 'countAdmins', 'listAdmins', 'getAdmin', 'getAdminByEmail'],
    async run({ s, assert }) {
      const secret = TOKEN(START_MS + 60_000);
      await s.setSecret('setup_token', secret);
      assert.deepEqual(await s.claimSetup({ secret: 'other', expires: START_MS + 60_000 }, { email: 'a@example.com', password_hash: 'h' }), { ok: false, code: 'closed' });
      assert.deepEqual(await s.claimSetup({ secret, expires: START_MS }, { email: 'a@example.com', password_hash: 'h' }), { ok: false, code: 'closed' }, 'expired');
      const all = await Promise.all([1, 2, 3, 4].map((n) => s.claimSetup({ secret, expires: START_MS + 60_000 }, { email: ` Owner${n}@Example.COM `, password_hash: 'scrypt$x' })));
      const won = all.filter((r) => r.ok);
      assert.equal(won.length, 1);
      assert.equal(await s.countAdmins(), 1);
      assert.equal(await s.getSecret('setup_token'), null);
      const a = won[0].row;
      assert.deepEqual(a, { id: a.id, email: a.email, password_hash: 'scrypt$x', sso_provider: null, sso_subject: null,
        session_epoch: 1, created_at: iso(START_MS), last_login_at: null });
      assert.ok(/^owner[1-4]@example\.com$/.test(a.email));
      assert.deepEqual(await s.getAdminByEmail(`  ${a.email.toUpperCase()} `), a);
      assert.deepEqual(await s.listAdmins(), [a]);
      assert.deepEqual(await s.getAdmin(a.id), a);
      assert.equal(await s.getAdminByEmail(''), null);
      await s.setSecret('setup_token', secret);
      assert.deepEqual(await s.claimSetup({ secret, expires: START_MS + 60_000 }, { email: 'b@example.com' }), { ok: false, code: 'closed' }, 'an administrator exists');
    },
  },
  {
    title: 'passwords bump the session epoch; sign-in time, SSO link uniqueness, unlink and removal',
    methods: ['setAdminPassword', 'bumpSessionEpoch', 'touchAdminLogin', 'linkAdminSso', 'getAdminBySso', 'unlinkAdminSso', 'deleteAllAdmins'],
    async run({ s, assert, clock }) {
      await s.setSecret('setup_token', TOKEN(START_MS + 1));
      const a = (await s.claimSetup({ secret: TOKEN(START_MS + 1), expires: START_MS + 1 },
        { email: 'a@example.com', sso_provider: 'google', sso_subject: 'sub-1' })).row;
      assert.deepEqual([a.password_hash, a.sso_provider, a.sso_subject], [null, 'google', 'sub-1']);
      assert.deepEqual(await s.getAdminBySso('google', 'sub-1'), a);
      assert.equal(await s.getAdminBySso('microsoft', 'sub-1'), null);
      const p = await s.setAdminPassword(a.id, 'scrypt$1');
      assert.deepEqual([p.password_hash, p.session_epoch], ['scrypt$1', 2]);
      assert.equal((await s.setAdminPassword(a.id, 'scrypt$2')).session_epoch, 3);
      assert.equal((await s.bumpSessionEpoch(a.id)).session_epoch, 4);
      assert.equal(await s.bumpSessionEpoch('not-an-id'), null);
      clock.advance(10);
      assert.equal((await s.touchAdminLogin(a.id)).last_login_at, iso(START_MS + 10));
      const before = await s.getAdmin(a.id);
      assert.deepEqual(await s.unlinkAdminSso(a.id), before, 'the row as it was, provider included');
      assert.equal((await s.getAdmin(a.id)).sso_provider, null);
      assert.equal((await s.linkAdminSso(a.id, 'microsoft', 'm-1')).ok, true);
      assert.deepEqual(await s.linkAdminSso(a.id, 'microsoft', 'm-1').then((r) => r.ok), true, 're-linking the same identity');
      assert.equal(await s.deleteAllAdmins(), 1);
      assert.equal(await s.countAdmins(), 0);
      assert.equal(await s.getAdmin(a.id), null);
    },
  },
  {
    title: 'API keys: hash only on lookup, newest first, use recorded at most once a minute, revoked once',
    methods: ['createApiKey', 'getApiKey', 'listApiKeys', 'touchApiKey', 'revokeApiKey'],
    async run({ s, assert, clock }) {
      const k1 = await s.createApiKey({ prefix: '0123456789ab', name: 'ci', key_hash: 'pbkdf2$100000$a$b', scope: 'read' });
      assert.deepEqual(k1, { ok: true, row: { prefix: '0123456789ab', name: 'ci', scope: 'read', created_at: iso(START_MS), last_used_at: null, revoked_at: null } });
      assert.deepEqual(await s.createApiKey({ prefix: '0123456789ab', name: 'x', key_hash: 'h', scope: 'full' }), { ok: false, code: 'exists' });
      clock.advance(1);
      await s.createApiKey({ prefix: 'ba9876543210', name: 'full', key_hash: 'h2', scope: 'full' });
      assert.deepEqual((await s.listApiKeys()).map((k) => k.prefix), ['ba9876543210', '0123456789ab']);
      assert.ok((await s.listApiKeys()).every((k) => !('key_hash' in k)));
      assert.equal((await s.getApiKey('0123456789ab')).key_hash, 'pbkdf2$100000$a$b');
      assert.equal(await s.getApiKey('__proto__'), null);
      assert.equal(await s.touchApiKey('0123456789ab'), true);
      clock.advance(59_999);
      assert.equal(await s.touchApiKey('0123456789ab'), false);
      clock.advance(1);
      assert.equal(await s.touchApiKey('0123456789ab'), true);
      assert.equal((await s.getApiKey('0123456789ab')).last_used_at, iso(clock.now()));
      assert.equal(await s.touchApiKey('ffffffffffff'), false);
      assert.equal(await s.revokeApiKey('0123456789ab'), true);
      assert.equal(await s.revokeApiKey('0123456789ab'), false);
      assert.equal(await s.revokeApiKey('ffffffffffff'), false);
      assert.equal((await s.getApiKey('0123456789ab')).revoked_at, iso(clock.now()));
    },
  },
  {
    title: 'settings are text, patched all or none, deleted by null, and prototype names are ordinary keys',
    methods: ['getSettings', 'patchSettings'],
    async run({ s, assert }) {
      assert.deepEqual(plain(await s.getSettings()), {});
      const after = await s.patchSettings({ turnstile_enabled: true, visitor_questions_per_day: 20, public_url: 'https://er.example.com', unknown_name: 'kept' });
      assert.deepEqual(plain(after), { turnstile_enabled: 'true', visitor_questions_per_day: '20', public_url: 'https://er.example.com', unknown_name: 'kept' });
      let refused = false;
      try { await s.patchSettings({ public_url: 'https://other.example.com', bad: { nested: 1 } }); } catch { refused = true; }
      assert.equal(refused, true);
      assert.equal((await s.getSettings()).public_url, 'https://er.example.com', 'a refused patch changes nothing');
      await s.patchSettings({ public_url: null });
      assert.equal('public_url' in plain(await s.getSettings()), false);
      for (const k of PROTO) assert.equal(Object.hasOwn(await s.getSettings(), k), false);
      await s.patchSettings(Object.fromEntries(PROTO.map((k) => [k, `v-${k}`])));
      const got = await s.getSettings();
      for (const k of PROTO) assert.equal(Object.getOwnPropertyDescriptor(got, k)?.value, `v-${k}`);
      assert.equal(got.unknown_name, 'kept');
    },
  },
  {
    title: 'a Turnstile secret left among settings moves to the secrets on first read',
    methods: ['getSettings', 'getSecret'],
    async run({ s, assert }) {
      await s.patchSettings({ turnstile_secret: '0x4AAA-secret', turnstile_site_key: 'site' });
      assert.deepEqual(plain(await s.getSettings()), { turnstile_site_key: 'site' });
      assert.equal(await s.getSecret('turnstile_secret'), '0x4AAA-secret');
    },
  },
  {
    title: 'secrets: get-or-create calls the generator only when absent and yields one value under concurrency',
    methods: ['getSecret', 'setSecret', 'deleteSecret', 'getOrCreateSecret'],
    async run({ s, assert }) {
      let calls = 0;
      const gen = async () => `v${++calls}`;
      const all = await Promise.all([1, 2, 3, 4, 5].map(() => s.getOrCreateSecret('session_key', gen)));
      assert.equal(new Set(all).size, 1);
      const before = calls;
      assert.equal(await s.getOrCreateSecret('session_key', gen), all[0]);
      assert.equal(calls, before, 'the generator is not called when the secret exists');
      for (const k of PROTO) assert.equal(await s.getSecret(k), null);
      await s.setSecret('constructor', 'c');
      assert.equal(await s.getSecret('constructor'), 'c');
      assert.equal(await s.getSecret('session_key'), all[0]);
      assert.equal(await s.deleteSecret('constructor'), true);
      assert.equal(await s.deleteSecret('constructor'), false);
      await s.setSecret('turn_key', 'a');
      await s.setSecret('turn_key', 'b');
      assert.equal(await s.getSecret('turn_key'), 'b');
    },
  },
  {
    title: 'quotas round-trip with a numeric amount; null deletes; malformed keys name nothing',
    methods: ['getQuota', 'setQuota', 'listQuotas'],
    async run({ s, assert }) {
      assert.equal(await s.getQuota('global'), null);
      assert.equal(await s.setQuota('global', { amount: 2.5, window: 'month', currency: 'EUR' }), true);
      assert.deepEqual(await s.getQuota('global'), { amount: 2.5, window: 'month', currency: 'EUR' });
      await s.setQuota('try:spend', { amount: 0, window: 'day', currency: 'USD' });
      assert.deepEqual(plain(await s.listQuotas()), { global: { amount: 2.5, window: 'month', currency: 'EUR' }, 'try:spend': { amount: 0, window: 'day', currency: 'USD' } });
      for (const bad of ['', 'GLOBAL', '__proto__', 'a:b c', 'x'.repeat(21)]) {
        assert.equal(await s.setQuota(bad, { amount: 1, window: 'day', currency: 'USD' }), false, bad);
        assert.equal(await s.getQuota(bad), null, bad);
      }
      assert.equal(await s.getQuota('constructor'), null);
      await s.setQuota('global', null);
      assert.equal(await s.getQuota('global'), null);
    },
  },
  {
    title: 'usage increments are atomic, read back as numbers, zero when absent, oldest period first',
    methods: ['addUsage', 'getUsage', 'listUsage', 'clearUsage', 'deleteUsageKey', 'deleteUsagePrefix'],
    async run({ s, assert }) {
      assert.deepEqual(await s.getUsage('global', '2026-01-15'), { cost: 0, in: 0, out: 0, calls: 0 });
      assert.deepEqual(await s.addUsage('global', '2026-01-15', { cost: 0.1, in: 10, out: 5 }), { cost: 0.1, in: 10, out: 5, calls: 1 });
      assert.deepEqual(await s.addUsage('global', '2026-01-15', { cost: 0.2 }), { cost: 0.3, in: 10, out: 5, calls: 2 });
      await Promise.all(Array.from({ length: 30 }, () => s.addUsage('global', '2026-01-15', { cost: 0.5, in: 1, out: 1 })));
      assert.deepEqual(await s.getUsage('global', '2026-01-15'), { cost: 15.3, in: 40, out: 35, calls: 32 });
      assert.equal((await s.addUsage('held', 'd', { calls: 2 })).calls, 2);
      assert.equal((await s.addUsage('held', 'd', { calls: -1 })).calls, 1);
      assert.equal((await s.addUsage('held', 'd', { calls: -5 })).calls, 0, 'a release never goes below zero');
      assert.equal((await s.addUsage('refund', 'd', { cost: -3 })).cost, 0, 'a cost never goes below zero, on a new row');
      await s.addUsage('refund', 'd', { cost: 1 });
      assert.equal((await s.addUsage('refund', 'd', { cost: -5 })).cost, 0, 'a cost never goes below zero, on an existing row');
      await Promise.all(Array.from({ length: 10 }, () => s.addUsage('held', 'd', { calls: 1 })));
      assert.equal((await s.getUsage('held', 'd')).calls, 10);
      await Promise.all(Array.from({ length: 10 }, () => s.addUsage('held', 'd', { calls: -1 })));
      assert.equal((await s.getUsage('held', 'd')).calls, 0);
      await s.addUsage('global', '2026-01', { cost: 1 });
      await s.addUsage('global', '2025-12-31', {});
      await s.addUsage('global', 'life', {});
      assert.deepEqual((await s.listUsage('global')).map((u) => u.period), ['2025-12-31', '2026-01', '2026-01-15', 'life']);
      assert.deepEqual((await s.listUsage('global'))[1], { period: '2026-01', cost: 1, in: 0, out: 0, calls: 1 });
      for (const k of PROTO) {
        assert.deepEqual(await s.getUsage(k, '2026-01-15'), { cost: 0, in: 0, out: 0, calls: 0 });
        assert.deepEqual(await s.getUsage('global', k), { cost: 0, in: 0, out: 0, calls: 0 });
      }
      assert.equal((await s.addUsage('__proto__', 'constructor', {})).calls, 1);
      assert.equal((await s.getUsage('__proto__', 'constructor')).calls, 1);
      assert.equal(await s.clearUsage('global', 'life'), true);
      assert.equal(await s.clearUsage('global', 'life'), false);
      await s.addUsage('stats:try:views', '2026-01-15', {});
      await s.addUsage('stats:try:built', '2026-01-15', {});
      assert.equal(await s.deleteUsagePrefix('stats:try:'), 2);
      assert.equal(await s.deleteUsageKey('global'), 3);
      assert.deepEqual(await s.listUsage('global'), []);
    },
  },
  {
    title: 'usage prune removes only day and month periods earlier than the bound, under the prefix only',
    methods: ['pruneUsage'],
    async run({ s, assert }) {
      for (const [k, p] of [['visitor:a', '2026-01-12'], ['visitor:a', '2026-01-13'], ['visitor:a', '2026-01-15'],
        ['visitor:a', '2025-12'], ['visitor:a', 'life'], ['visitor:a', '2026-1-1'], ['global', '2026-01-01'], ['try:asked:x', 'life']]) {
        await s.addUsage(k, p, {});
      }
      assert.equal(await s.pruneUsage('visitor:', '2026-01-13'), 2);
      assert.deepEqual((await s.listUsage('visitor:a')).map((u) => u.period), ['2026-01-13', '2026-01-15', '2026-1-1', 'life']);
      assert.equal((await s.listUsage('global')).length, 1);
      assert.equal(await s.pruneUsage('try:', '9999-12-31'), 0);
      assert.equal(await s.pruneUsage('visitor:', '2026-01-13'), 0);
    },
  },
  {
    title: 'blocked domains keep the first reason and time, and prototype names are neither blocked nor blocking',
    methods: ['blockDomain', 'isBlocked', 'listBlockedDomains', 'unblockDomain'],
    async run({ s, assert, clock }) {
      const b = await s.blockDomain('example.com');
      assert.deepEqual(b, { domain: 'example.com', reason: 'takedown', created_at: iso(START_MS) });
      clock.advance(5);
      assert.deepEqual(await s.blockDomain('example.com', 'abuse'), b);
      for (const k of PROTO) assert.equal(await s.isBlocked(k), false, k);
      await s.blockDomain('constructor', 'abuse');
      assert.equal(await s.isBlocked('constructor'), true);
      assert.equal(await s.isBlocked('toString'), false);
      assert.deepEqual((await s.listBlockedDomains()).map((x) => x.domain), ['example.com', 'constructor']);
      assert.equal(await s.unblockDomain('example.com'), true);
      assert.equal(await s.unblockDomain('example.com'), false);
      assert.equal(await s.isBlocked('example.com'), false);
    },
  },
  {
    title: 'every try log field round-trips; listing since a time is oldest first; prune removes older rows',
    methods: ['addTryLog', 'listTryLog', 'pruneTryLog'],
    async run({ s, assert, clock }) {
      const site = '3f1c2a9e-0000-4000-8000-000000000001';
      const a = await s.addTryLog({ kind: 'build', host: 'example.com', code: 'ok', tenant_id: site });
      clock.advance(1000);
      const q = await s.addTryLog({ kind: 'question', tenant_id: site, host: 'example.com', question: 'Q', answer: 'A', code: 'not_found', cost: 0.0042 });
      const v = await s.addTryLog({ kind: 'view' });
      assert.deepEqual(q, { id: q.id, created_at: iso(START_MS + 1000), kind: 'question', tenant_id: site, host: 'example.com',
        question: 'Q', answer: 'A', code: 'not_found', cost: 0.0042 });
      assert.deepEqual(v, { id: v.id, created_at: iso(START_MS + 1000), kind: 'view', tenant_id: null, host: null,
        question: null, answer: null, code: null, cost: null });
      assert.deepEqual(await s.listTryLog(START_MS), [a, q, v]);
      assert.deepEqual(await s.listTryLog(iso(START_MS + 1)), [q, v]);
      let refused = false;
      try { await s.addTryLog({ host: 'example.com' }); } catch { refused = true; }
      assert.equal(refused, true, 'a row without a kind is refused');
      assert.equal(await s.pruneTryLog(START_MS + 1000), 1);
      assert.deepEqual(await s.listTryLog(0), [q, v]);
      assert.equal(await s.pruneTryLog(START_MS + 2000), 2);
    },
  },
];
