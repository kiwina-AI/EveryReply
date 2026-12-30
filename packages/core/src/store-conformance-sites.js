// Conformance cases: opening, sites, the primary-site rule, deletion and the
// not-found answer for every id that names no row.
import { BAD_IDS, primary, temporary, attachment, resolvesTo, START_MS } from './store-conformance-kit.js';
import { newId, isId } from './ids.js';

const iso = (ms) => new Date(ms).toISOString();
const HOUR = 3_600_000;

/** @type {import('./store-conformance.js').Case[]} */
export const siteCases = [
  {
    title: 'a store opens, keeps what was written, and opens again in place',
    methods: ['init', 'close'],
    async run({ s, assert, reopen }) {
      const t = await primary(s);
      await s.patchSettings({ public_url: 'https://er.example.com' });
      const again = await reopen();
      assert.equal((await again.getTenant(t.id)).name, 'shop.example.com');
      assert.equal((await again.getSettings()).public_url, 'https://er.example.com');
    },
  },
  {
    title: 'a new site reads back every field with the documented defaults and types',
    methods: ['createTenant', 'getTenant'],
    async run({ s, assert }) {
      const r = await s.createTenant({ name: 'Shop', site_url: 'https://shop.example.com/',
        site_index: [{ url: 'https://shop.example.com/', slug: 'home', title: '', text: 'old key kept' }] });
      assert.equal(r.ok, true);
      const t = await s.getTenant(r.row.id);
      assert.deepEqual(t, {
        id: r.row.id, name: 'Shop', site_url: 'https://shop.example.com/',
        site_index: [{ url: 'https://shop.example.com/', slug: 'home', title: '', text: 'old key kept' }],
        indexed_at: iso(START_MS), retention_days: 30, enabled: true, excludes: [], dismissed: [],
        greeting: '', site_links: [], hours: null, bot_title: '', accent_color: null, widget_position: null,
        search_limit: null, bubble_icon: null, bubble_image: null, robots_mode: null, expires_at: null,
        created_at: iso(START_MS),
      });
      assert.deepEqual(r.row, t);
      assert.equal(await s.getTenant(r.row.id.toUpperCase()).then((x) => x?.id), r.row.id);
    },
  },
  {
    title: 'only one primary site can exist, decided at the write, and temporary sites are never gated',
    methods: ['createTenant'],
    async run({ s, assert, clock }) {
      const both = await Promise.all([1, 2, 3].map((n) => s.createTenant({ name: `s${n}`, site_url: 'https://shop.example.com/' })));
      assert.equal(both.filter((r) => r.ok).length, 1);
      assert.deepEqual(both.filter((r) => !r.ok).map((r) => r.code), ['exists', 'exists']);
      const tmp = await temporary(s, clock);
      assert.equal(tmp.expires_at, iso(START_MS + 24 * HOUR));
      assert.equal(tmp.robots_mode, 'obey');
    },
  },
  {
    title: 'the site list carries exactly the listed fields, counts its own rows and never a temporary site',
    methods: ['listTenants'],
    async run({ s, assert, clock }) {
      const t = await primary(s);
      await temporary(s, clock);
      await s.updateTenant(t.id, { bubble_image: 'iVBORw0KGgo=' });
      await s.addOverride(t.id, { question: 'Q', answer: 'A' });
      await s.addDocument(t.id, { name: 'a.txt', bytes: 3, chunks: [{ text: 'x'.repeat(50), header: 'a' }] });
      await s.addConversation(t.id, { question: 'q', answer: 'a' });
      await s.addConversation(t.id, { question: 'q2', answer: 'a2' });
      const list = await s.listTenants();
      assert.equal(list.length, 1);
      assert.deepEqual(Object.keys(list[0]).sort(), ['accent_color', 'bot_title', 'bubble_icon', 'bubble_image',
        'conversations', 'created_at', 'docs', 'enabled', 'excludes', 'greeting', 'hours', 'id', 'indexed_at',
        'name', 'overrides', 'pages', 'retention_days', 'search_limit', 'site_links', 'site_url', 'widget_position']);
      assert.equal(list[0].bubble_image, true);
      assert.deepEqual([list[0].pages, list[0].overrides, list[0].docs, list[0].conversations], [0, 1, 1, 2]);
      // A conversation is counted as the Chats screen groups it: the turns of one session are one.
      await s.addConversation(t.id, { question: 'q3', answer: 'a3', session_id: 'sess-1' });
      await s.addConversation(t.id, { question: 'q4', answer: 'a4', session_id: 'sess-1' });
      await s.addConversation(t.id, { question: 'q5', answer: 'a5', session_id: '' });
      assert.equal((await s.listTenants())[0].conversations, 4);
      // A picture is listed only when one is stored: an empty value is none, as the picture route reads it.
      await s.updateTenant(t.id, { bubble_image: '' });
      assert.equal((await s.listTenants())[0].bubble_image, false);
      await s.setSiteIndex(t.id, [{ url: 'https://shop.example.com/a' }, { url: 'https://shop.example.com/b' }]);
      assert.equal((await s.listTenants())[0].pages, 2);
    },
  },
  {
    title: 'every patchable site field round-trips with its type, nulls included',
    methods: ['updateTenant'],
    async run({ s, assert }) {
      const t = await primary(s);
      const patch = {
        name: 'Renamed', site_url: 'https://shop.example.com/new', enabled: false,
        excludes: ['/blog/*'], dismissed: ['capped:5000'], greeting: 'Hello', bot_title: 'Ask us',
        site_links: [{ text: 'Call', url: 'tel:+15550100' }],
        hours: { mode: 'schedule', tz: 'Asia/Jerusalem', windows: [{ day: 1, start: '09:00', end: '17:00' }], capture: true, message: '' },
        accent_color: '#0066d6', widget_position: 'left', search_limit: 12, bubble_icon: 'help',
        bubble_image: 'iVBORw0KGgo=', robots_mode: null,
      };
      const got = await s.updateTenant(t.id, patch);
      for (const [k, v] of Object.entries(patch)) assert.deepEqual(got[k], v, k);
      assert.deepEqual(await s.getTenant(t.id), got);
      const cleared = await s.updateTenant(t.id, { hours: null, accent_color: null, search_limit: null, bubble_image: null, greeting: '' });
      assert.deepEqual([cleared.hours, cleared.accent_color, cleared.search_limit, cleared.bubble_image, cleared.greeting],
        [null, null, null, null, '']);
      let refused = false;
      try { await s.updateTenant(t.id, { id: newId() }); } catch { refused = true; }
      assert.equal(refused, true, 'the id is not patchable');
    },
  },
  {
    title: 'a catalogue write sets indexed_at, keeps extra keys, and reports not found for a site that is gone',
    methods: ['setSiteIndex'],
    async run({ s, assert, clock }) {
      const t = await primary(s);
      clock.advance(5000);
      const index = [{ url: 'https://shop.example.com/', title: 'Home', text: 'legacy' }, { url: 'https://shop.example.com/a' }];
      const got = await s.setSiteIndex(t.id, index);
      assert.deepEqual(got.site_index, index);
      assert.equal(got.indexed_at, iso(START_MS + 5000));
      await s.deleteTenant(t.id);
      await resolvesTo(assert, s.setSiteIndex(t.id, index), null, 'gone');
    },
  },
  {
    title: 'deleting a site removes its rows, quota and usage, and returns every file its rows named',
    methods: ['deleteTenant'],
    async run({ s, assert }) {
      const t = await primary(s);
      const up = newId(), att = newId();
      await s.addConversation(t.id, { question: '[menu.pdf]', answer: 'ok', attachment: attachment(up) });
      await s.addConversation(t.id, { question: 'bad file id', answer: 'ok', attachment: attachment('../../etc/passwd') });
      const o = await s.addOverride(t.id, { question: 'Q', answer: 'A' });
      await s.setOverrideAttachment(t.id, o.id, attachment(att));
      await s.setQuota(`tenant:${t.id}`, { amount: 5, window: 'day', currency: 'USD' });
      for (const k of [`tenant:${t.id}`, `visitor:${t.id}:192.0.2.1`, `visitor:upload:${t.id}:192.0.2.1`, `unverified:${t.id}:192.0.2.1`, 'global']) {
        await s.addUsage(k, '2026-01-15', { cost: 1 });
      }
      const gone = await s.deleteTenant(t.id);
      assert.deepEqual(gone.files.sort(), [up, att].sort());
      assert.equal(await s.getTenant(t.id), null);
      assert.deepEqual(await s.listOverrides(t.id), []);
      assert.equal(await s.countConversations(t.id), 0);
      assert.equal(await s.getQuota(`tenant:${t.id}`), null);
      assert.deepEqual(await s.listUsage(`visitor:${t.id}:192.0.2.1`), []);
      assert.deepEqual(await s.listUsage(`tenant:${t.id}`), []);
      assert.equal((await s.getUsage('global', '2026-01-15')).calls, 1);
      await resolvesTo(assert, s.deleteTenant(t.id), null, 'second delete');
      assert.equal((await s.createTenant({ name: 'again', site_url: 'https://shop.example.com/' })).ok, true);
    },
  },
  {
    title: 'expired temporary sites are listed and pruned with their files and try:asked counter',
    methods: ['listExpiredTenantIds', 'pruneExpiredTenants', 'temporaryTenantIdsForHost'],
    async run({ s, assert, clock }) {
      const p = await primary(s);
      const a = await temporary(s, clock, 'https://www.example.com/', 1);
      const b = await temporary(s, clock, 'https://example.com/shop', 48);
      const f = newId();
      await s.addConversation(a.id, { question: 'q', answer: 'a', attachment: attachment(f) });
      await s.addUsage(`try:asked:${a.id}`, 'life', {});
      assert.deepEqual((await s.temporaryTenantIdsForHost('example.com')).sort(), [a.id, b.id].sort());
      assert.deepEqual((await s.temporaryTenantIdsForHost('WWW.Example.com')).sort(), [a.id, b.id].sort());
      assert.deepEqual(await s.temporaryTenantIdsForHost('shop.example.com'), []);
      assert.deepEqual(await s.listExpiredTenantIds(), []);
      clock.advance(HOUR);
      assert.deepEqual(await s.listExpiredTenantIds(), [a.id]);
      assert.deepEqual(await s.listExpiredTenantIds(new Date(clock.now() + 48 * HOUR)), [a.id, b.id].sort());
      const out = await s.pruneExpiredTenants();
      assert.deepEqual(out, { ids: [a.id], files: [f] });
      assert.equal(await s.getTenant(a.id), null);
      assert.deepEqual(await s.listUsage(`try:asked:${a.id}`), []);
      assert.ok(await s.getTenant(b.id));
      assert.ok(await s.getTenant(p.id));
      assert.deepEqual(await s.pruneExpiredTenants(), { ids: [], files: [] });
    },
  },
  {
    title: 'an id that names no row answers not found in every read and write, never an error',
    methods: ['getTenant', 'updateTenant', 'setSiteIndex', 'setRetention', 'deleteTenant', 'listOverrides',
      'getOverride', 'addOverride', 'addOverrides', 'updateOverride', 'setOverrideMenu', 'setOverrideAttachment',
      'incrementOverrideHits', 'deleteOverride', 'listDocuments', 'listDocumentChunks', 'getDocument',
      'addDocument', 'deleteDocument', 'addConversation', 'listConversations', 'countConversations',
      'getConversation', 'deleteConversation', 'getAdmin', 'setAdminPassword', 'bumpSessionEpoch', 'linkAdminSso',
      'unlinkAdminSso', 'touchAdminLogin'],
    async run({ s, assert }) {
      const t = await primary(s);
      const o = await s.addOverride(t.id, { question: 'Q', answer: 'A' });
      const nf = { ok: false, code: 'not_found' };
      for (const bad of BAD_IDS) {
        /** @type {[string, () => Promise<any>, any][]} */
        const calls = [
          ['getTenant', () => s.getTenant(bad), null], ['updateTenant', () => s.updateTenant(bad, { name: 'x' }), null],
          ['setSiteIndex', () => s.setSiteIndex(bad, []), null], ['setRetention', () => s.setRetention(bad, 7), null],
          ['deleteTenant', () => s.deleteTenant(bad), null], ['listOverrides', () => s.listOverrides(bad), []],
          ['getOverride', () => s.getOverride(bad, o.id), null], ['getOverride id', () => s.getOverride(t.id, bad), null],
          ['addOverride', () => s.addOverride(bad, { question: 'q', answer: 'a' }), null],
          ['addOverrides', () => s.addOverrides(bad, [{ question: 'q', answer: 'a' }]), null],
          ['updateOverride', () => s.updateOverride(t.id, bad, { answer: 'b' }), null],
          ['setOverrideMenu', () => s.setOverrideMenu(bad, o.id, true), nf],
          ['setOverrideMenu id', () => s.setOverrideMenu(t.id, bad, true), nf],
          ['setOverrideAttachment', () => s.setOverrideAttachment(t.id, bad, null), null],
          ['incrementOverrideHits', () => s.incrementOverrideHits(t.id, bad), null],
          ['deleteOverride', () => s.deleteOverride(bad, o.id), null], ['deleteOverride id', () => s.deleteOverride(t.id, bad), null],
          ['listDocuments', () => s.listDocuments(bad), []], ['listDocumentChunks', () => s.listDocumentChunks(bad), []],
          ['getDocument', () => s.getDocument(t.id, bad), null],
          ['addDocument', () => s.addDocument(bad, { name: 'a', bytes: 1, chunks: [] }), null],
          ['deleteDocument', () => s.deleteDocument(t.id, bad), null],
          ['addConversation', () => s.addConversation(bad, { question: 'q', answer: 'a' }), null],
          ['listConversations', () => s.listConversations(bad), []], ['countConversations', () => s.countConversations(bad), 0],
          ['getConversation', () => s.getConversation(t.id, bad), null],
          ['deleteConversation', () => s.deleteConversation(bad, 'session-1'), null],
          ['deleteConversation solo', () => s.deleteConversation(t.id, `solo:${bad}`), isId(bad) ? { deleted: 0, files: [] } : null],
          ['getAdmin', () => s.getAdmin(bad), null], ['setAdminPassword', () => s.setAdminPassword(bad, 'h'), null], ['bumpSessionEpoch', () => s.bumpSessionEpoch(bad), null],
          ['linkAdminSso', () => s.linkAdminSso(bad, 'google', 'sub'), nf], ['unlinkAdminSso', () => s.unlinkAdminSso(bad), null],
          ['touchAdminLogin', () => s.touchAdminLogin(bad), null],
        ];
        for (const [name, call, want] of calls) await resolvesTo(assert, call(), want, `${name}(${JSON.stringify(bad)})`);
      }
      assert.equal((await s.getOverride(t.id, o.id)).question, 'Q');
      assert.equal((await s.listTenants()).length, 1);
    },
  },
];
